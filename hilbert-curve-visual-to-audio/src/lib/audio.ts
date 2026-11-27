import { d2xy, gridSize } from './curves';

export const FREQ_MIN = 110;
export const FREQ_MAX = 3520;
const FFT_SIZE = 32768;

function hashPhase(index: number): number {
  let x = Math.imul(index + 1, 1597334677);
  x ^= x >>> 16;
  x = Math.imul(x, 2246822519);
  x ^= x >>> 13;
  return ((x >>> 0) / 4294967296) * Math.PI * 2;
}

function bitReverse(valuesReal: Float64Array, valuesImag: Float64Array): void {
  const n = valuesReal.length;
  let j = 0;
  for (let i = 1; i < n; i += 1) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const real = valuesReal[i] ?? 0;
      valuesReal[i] = valuesReal[j] ?? 0;
      valuesReal[j] = real;
      const imag = valuesImag[i] ?? 0;
      valuesImag[i] = valuesImag[j] ?? 0;
      valuesImag[j] = imag;
    }
  }
}

function ifft(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  bitReverse(real, imag);
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j += 1) {
        const uRe = real[i + j] ?? 0;
        const uIm = imag[i + j] ?? 0;
        const vRe0 = real[i + j + half] ?? 0;
        const vIm0 = imag[i + j + half] ?? 0;
        const vRe = vRe0 * wRe - vIm0 * wIm;
        const vIm = vRe0 * wIm + vIm0 * wRe;
        real[i + j] = uRe + vRe;
        imag[i + j] = uIm + vIm;
        real[i + j + half] = uRe - vRe;
        imag[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
  for (let i = 0; i < n; i += 1) {
    real[i] = (real[i] ?? 0) / n;
    imag[i] = (imag[i] ?? 0) / n;
  }
}

export function frequencyForIndex(index: number, count: number): number {
  if (count <= 1) {
    return FREQ_MIN;
  }
  const t = index / (count - 1);
  return FREQ_MIN * (FREQ_MAX / FREQ_MIN) ** t;
}

export function synthesizeChord(luma: Float32Array, order: number, sampleRate: number): Float32Array {
  const n = gridSize(order);
  const count = n * n;
  const real = new Float64Array(FFT_SIZE);
  const imag = new Float64Array(FFT_SIZE);
  const nyquist = FFT_SIZE / 2;
  for (let d = 0; d < count; d += 1) {
    const [x, y] = d2xy(order, d);
    const amp = luma[y * n + x] ?? 0;
    if (amp < 0.02) {
      continue;
    }
    const freq = frequencyForIndex(d, count);
    const bin = Math.round((freq * FFT_SIZE) / sampleRate);
    if (bin <= 0 || bin >= nyquist) {
      continue;
    }
    const phase = hashPhase(d);
    const mag = amp * amp;
    const re = mag * Math.cos(phase);
    const im = mag * Math.sin(phase);
    real[bin] = (real[bin] ?? 0) + re;
    imag[bin] = (imag[bin] ?? 0) + im;
    real[FFT_SIZE - bin] = (real[FFT_SIZE - bin] ?? 0) + re;
    imag[FFT_SIZE - bin] = (imag[FFT_SIZE - bin] ?? 0) - im;
  }
  ifft(real, imag);
  const out = new Float32Array(FFT_SIZE);
  let peak = 0;
  for (let i = 0; i < FFT_SIZE; i += 1) {
    const sample = real[i] ?? 0;
    out[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) {
      peak = abs;
    }
  }
  if (peak < 1e-8) {
    return out;
  }
  const scale = 0.35 / peak;
  for (let i = 0; i < FFT_SIZE; i += 1) {
    out[i] = (out[i] ?? 0) * scale;
  }
  return out;
}

type ChordVoice = {
  source: AudioBufferSourceNode;
  gain: GainNode;
};

type PendingChord = {
  luma: Float32Array;
  order: number;
};

const CHORD_FADE_SECONDS = 0.28;

export class SightSoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private chordBus: GainNode | null = null;
  private active: ChordVoice | null = null;
  private fading: ChordVoice | null = null;
  private pending: PendingChord | null = null;
  private fadeTimer: number | null = null;
  private chordToken = 0;
  private traceOsc: OscillatorNode | null = null;
  private traceGain: GainNode | null = null;
  private traceToken = 0;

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
    if (!this.chordBus) {
      return;
    }
    this.stopTrace();
    if (this.fading) {
      this.pending = { luma, order };
      return;
    }
    const samples = synthesizeChord(luma, order, ctx.sampleRate);
    if (!this.active) {
      const voice = this.startVoice(ctx, samples);
      const now = ctx.currentTime;
      voice.gain.gain.setValueAtTime(0, now);
      voice.gain.gain.linearRampToValueAtTime(1, now + 0.06);
      this.active = voice;
      return;
    }
    this.crossfadeTo(ctx, samples);
  }

  stopChord(): void {
    this.chordToken += 1;
    this.pending = null;
    if (this.fadeTimer != null) {
      window.clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    const fading = this.fading;
    const active = this.active;
    this.fading = null;
    this.active = null;
    if (fading) {
      this.releaseVoice(fading);
    }
    if (!this.ctx || !active) {
      return;
    }
    const now = this.ctx.currentTime;
    active.gain.gain.cancelScheduledValues(now);
    active.gain.gain.setValueAtTime(Math.max(active.gain.gain.value, 0.0001), now);
    active.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    window.setTimeout(() => {
      this.releaseVoice(active);
    }, 70);
  }

  private startVoice(ctx: AudioContext, samples: Float32Array): ChordVoice {
    if (!this.chordBus) {
      throw new Error('Chord output is not ready.');
    }
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(this.chordBus);
    source.start();
    return { source, gain };
  }

  private crossfadeTo(ctx: AudioContext, samples: Float32Array): void {
    if (!this.active) {
      return;
    }
    const now = ctx.currentTime;
    const incoming = this.startVoice(ctx, samples);
    const outgoing = this.active;
    incoming.gain.gain.setValueAtTime(0, now);
    incoming.gain.gain.linearRampToValueAtTime(1, now + CHORD_FADE_SECONDS);
    const level = outgoing.gain.gain.value;
    const from = level < 0.05 ? 1 : level;
    outgoing.gain.gain.cancelScheduledValues(now);
    outgoing.gain.gain.setValueAtTime(from, now);
    outgoing.gain.gain.linearRampToValueAtTime(0, now + CHORD_FADE_SECONDS);
    this.active = incoming;
    this.fading = outgoing;
    this.chordToken += 1;
    const token = this.chordToken;
    this.fadeTimer = window.setTimeout(() => {
      if (token !== this.chordToken) {
        return;
      }
      this.finishCrossfade();
    }, CHORD_FADE_SECONDS * 1000 + 40);
  }

  private finishCrossfade(): void {
    this.fadeTimer = null;
    if (this.fading) {
      this.releaseVoice(this.fading);
      this.fading = null;
    }
    const next = this.pending;
    this.pending = null;
    if (!next) {
      return;
    }
    void this.playChord(next.luma, next.order);
  }

  private releaseVoice(voice: ChordVoice): void {
    voice.source.onended = null;
    voice.source.stop();
    voice.source.disconnect();
    voice.gain.disconnect();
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
}
