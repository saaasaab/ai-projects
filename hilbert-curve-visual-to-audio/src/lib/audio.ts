import { d2xy, gridSize } from './curves';

/** Bottom of the first octave. Start of the curve, at every order. */
export const FREQ_MIN = 220;
/** Top of the last octave. End of the curve, at every order. */
export const FREQ_MAX = 14080;

/** 220–440, 440–880, … up to FREQ_MAX. */
export const OCTAVE_COUNT = Math.round(Math.log2(FREQ_MAX / FREQ_MIN));

/** Pixel change that starts a pitch. */
const MOTION_ON = 0.12;
/** Pixel change that still counts as movement once a pitch is sounding. */
const MOTION_OFF = 0.08;
/** Still frames in a row before a pitch is allowed to fade. */
const QUIET_FRAMES = 3;
/** How fast the loudness follows recent pixel change. */
const CHANGE_BLEND = 0.5;

export function frequencyForIndex(index: number, count: number): number {
  if (count <= 1) {
    return FREQ_MIN;
  }
  const t = index / (count - 1);
  return FREQ_MIN * 2 ** (t * OCTAVE_COUNT);
}

/** Octave that contains this pitch, as [low, high] in Hz. The top endpoint stays in the last octave. */
export function octaveBandForFrequency(freq: number): [number, number] {
  let octave = Math.floor(Math.log2(freq / FREQ_MIN));
  if (octave < 0) {
    octave = 0;
  }
  if (octave >= OCTAVE_COUNT) {
    octave = OCTAVE_COUNT - 1;
  }
  const low = FREQ_MIN * 2 ** octave;
  return [low, low * 2];
}

export class SightSoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private chordBus: GainNode | null = null;
  private bank: AudioWorkletNode | null = null;
  private bankLoading: Promise<AudioWorkletNode> | null = null;
  private traceOsc: OscillatorNode | null = null;
  private traceGain: GainNode | null = null;
  private traceToken = 0;
  private prevLuma: Float32Array | null = null;
  private changeAvg: Float32Array | null = null;
  private held: Uint8Array | null = null;
  private quietCount: Uint8Array | null = null;
  private motionOrder = -1;
  private anyHeld = false;
  private lastLuma: Float32Array | null = null;
  private lastFrameAt = 0;
  private settleTimer: number | null = null;
  private freqOrder = -1;
  private freqCount = 0;
  private lastSent: Float32Array | null = null;

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 44100;
  }

  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      this.chordBus = this.ctx.createGain();
      this.chordBus.connect(this.master);
      this.traceGain = this.ctx.createGain();
      this.traceGain.gain.value = 0;
      this.traceGain.connect(this.master);
      this.traceOsc = this.ctx.createOscillator();
      this.traceOsc.type = 'sine';
      this.traceOsc.frequency.value = FREQ_MIN;
      this.traceOsc.connect(this.traceGain);
      this.traceOsc.start();
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  setVolume(volume: number): void {
    if (!this.master || !this.ctx) {
      return;
    }
    this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.03);
  }

  async playChord(luma: Float32Array, order: number): Promise<void> {
    const ctx = await this.ensure();
    await this.ensureBank(ctx);
    this.stopTrace();
    this.pushChord(luma, order, true);
  }

  stopChord(): void {
    this.clearSettle();
    this.resetMotion();
    this.bank?.port.postMessage({ type: 'silence' });
  }

  async playTrace(luma: Float32Array, order: number): Promise<void> {
    const ctx = await this.ensure();
    if (!this.traceOsc || !this.traceGain) {
      return;
    }
    this.stopChord();
    this.traceToken += 1;
    const token = this.traceToken;
    const n = gridSize(order);
    const count = n * n;
    const duration = Math.min(10, Math.max(3.5, count * 0.018));
    const dt = duration / count;
    const start = ctx.currentTime + 0.02;
    this.traceGain.gain.cancelScheduledValues(start);
    this.traceOsc.frequency.cancelScheduledValues(start);
    this.traceGain.gain.setValueAtTime(0, start);
    for (let d = 0; d < count; d += 1) {
      const [x, y] = d2xy(order, d);
      const amp = luma[y * n + x] ?? 0;
      const t = start + d * dt;
      const freq = frequencyForIndex(d, count);
      this.traceOsc.frequency.setValueAtTime(freq, t);
      const gain = amp < 0.04 ? 0.0001 : 0.0001 + amp * 0.28;
      this.traceGain.gain.setValueAtTime(gain, t);
    }
    const end = start + duration;
    this.traceGain.gain.setValueAtTime(0.0001, end);
    window.setTimeout(() => {
      if (token !== this.traceToken) {
        return;
      }
      this.traceGain?.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    }, duration * 1000 + 40);
  }

  stopTrace(): void {
    this.traceToken += 1;
    if (!this.ctx || !this.traceGain) {
      return;
    }
    this.traceGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.traceGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
  }

  stop(): void {
    this.stopChord();
    this.stopTrace();
  }

  private async ensureBank(ctx: AudioContext): Promise<AudioWorkletNode> {
    if (this.bank) {
      return this.bank;
    }
    if (!this.bankLoading) {
      this.bankLoading = this.createBank(ctx);
    }
    return this.bankLoading;
  }

  private async createBank(ctx: AudioContext): Promise<AudioWorkletNode> {
    await ctx.audioWorklet.addModule(new URL('./partialBankWorklet.ts', import.meta.url));
    const node = new AudioWorkletNode(ctx, 'partial-bank', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    if (!this.chordBus) {
      throw new Error('Chord output is not ready.');
    }
    node.connect(this.chordBus);
    this.bank = node;
    return node;
  }

  private pushChord(luma: Float32Array, order: number, fromFrame: boolean): void {
    if (fromFrame) {
      this.lastFrameAt = performance.now();
    }
    this.lastLuma = luma;
    const targets = this.motionTargets(luma, order);
    this.publish(order, targets);
    if (this.anyHeld) {
      this.scheduleSettle();
    }
  }

  private motionTargets(luma: Float32Array, order: number): Float32Array {
    const count = luma.length;
    const targets = new Float32Array(count);
    if (!this.prevLuma || this.prevLuma.length !== count || this.motionOrder !== order) {
      this.prevLuma = new Float32Array(luma);
      this.changeAvg = new Float32Array(count);
      this.held = new Uint8Array(count);
      this.quietCount = new Uint8Array(count);
      this.motionOrder = order;
      this.anyHeld = false;
      return targets;
    }
    const held = this.held;
    const quietCount = this.quietCount;
    const prev = this.prevLuma;
    const changeAvg = this.changeAvg;
    if (!held || !quietCount || !changeAvg) {
      return targets;
    }
    let anyHeld = false;
    for (let i = 0; i < count; i += 1) {
      const amp = luma[i] ?? 0;
      const delta = Math.abs(amp - (prev[i] ?? 0));
      const level = this.averagedChange(changeAvg, i, delta);
      if (held[i] !== 1) {
        if (delta < MOTION_ON) {
          continue;
        }
        held[i] = 1;
        quietCount[i] = 0;
        targets[i] = level;
        anyHeld = true;
        continue;
      }
      if (delta >= MOTION_OFF) {
        quietCount[i] = 0;
        targets[i] = level;
        anyHeld = true;
        continue;
      }
      const quiet = (quietCount[i] ?? 0) + 1;
      quietCount[i] = quiet;
      if (quiet >= QUIET_FRAMES) {
        held[i] = 0;
        continue;
      }
      targets[i] = level;
      anyHeld = true;
    }
    prev.set(luma);
    this.anyHeld = anyHeld;
    return targets;
  }

  private averagedChange(changeAvg: Float32Array, index: number, delta: number): number {
    const prev = changeAvg[index] ?? 0;
    const avg = prev + (delta - prev) * CHANGE_BLEND;
    if (avg < 0.004) {
      changeAvg[index] = 0;
      return 0;
    }
    const level = Math.min(1, avg);
    changeAvg[index] = level;
    return level;
  }

  private publish(order: number, pixelTargets: Float32Array): void {
    if (!this.bank) {
      return;
    }
    const n = gridSize(order);
    const count = n * n;
    if (this.freqOrder !== order || this.freqCount !== count) {
      const freqs = new Float32Array(count);
      for (let d = 0; d < count; d += 1) {
        freqs[d] = frequencyForIndex(d, count);
      }
      const setupFreqs = new Float32Array(freqs);
      this.bank.port.postMessage({ type: 'setup', freqs: setupFreqs }, [setupFreqs.buffer]);
      this.freqOrder = order;
      this.freqCount = count;
      this.lastSent = null;
    }
    const ordered = new Float32Array(count);
    for (let d = 0; d < count; d += 1) {
      const [x, y] = d2xy(order, d);
      ordered[d] = pixelTargets[y * n + x] ?? 0;
    }
    if (this.sameTargets(ordered)) {
      return;
    }
    this.lastSent = ordered;
    const payload = new Float32Array(ordered);
    this.bank.port.postMessage({ type: 'targets', targets: payload }, [payload.buffer]);
  }

  private sameTargets(next: Float32Array): boolean {
    const prev = this.lastSent;
    if (!prev || prev.length !== next.length) {
      return false;
    }
    for (let i = 0; i < next.length; i += 1) {
      if (Math.abs((next[i] ?? 0) - (prev[i] ?? 0)) > 0.03) {
        return false;
      }
    }
    return true;
  }

  private scheduleSettle(): void {
    if (this.settleTimer != null) {
      return;
    }
    this.settleTimer = window.setTimeout(() => {
      this.settleTimer = null;
      if (!this.lastLuma || this.motionOrder < 0) {
        return;
      }
      if (performance.now() - this.lastFrameAt < 90) {
        if (this.anyHeld) {
          this.scheduleSettle();
        }
        return;
      }
      this.pushChord(this.lastLuma, this.motionOrder, false);
    }, 120);
  }

  private clearSettle(): void {
    if (this.settleTimer == null) {
      return;
    }
    window.clearTimeout(this.settleTimer);
    this.settleTimer = null;
  }

  private resetMotion(): void {
    this.prevLuma = null;
    this.changeAvg = null;
    this.held = null;
    this.quietCount = null;
    this.motionOrder = -1;
    this.anyHeld = false;
    this.lastLuma = null;
    this.lastSent = null;
    this.freqOrder = -1;
    this.freqCount = 0;
  }
}
