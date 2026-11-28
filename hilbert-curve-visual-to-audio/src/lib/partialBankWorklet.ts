declare const sampleRate: number;

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void;

const TABLE_SIZE = 2048;
const RELEASE_SECONDS = 0.9;
const ATTACK_SECONDS = 0.05;
const STOP_SECONDS = 0.08;
const OUTPUT_GAIN = 0.22;

class PartialBankProcessor extends AudioWorkletProcessor {
  private wave = new Float32Array(TABLE_SIZE);
  private increments = new Float32Array(0);
  private phases = new Float32Array(0);
  private amps = new Float32Array(0);
  private targets = new Float32Array(0);
  private active = new Int32Array(0);
  private activeCount = 0;
  private attackStep = 0;
  private releaseStep = 0;
  private pruneCountdown = 0;

  constructor() {
    super();
    for (let i = 0; i < TABLE_SIZE; i += 1) {
      this.wave[i] = Math.sin((i / TABLE_SIZE) * Math.PI * 2);
    }
    this.attackStep = this.stepFor(ATTACK_SECONDS);
    this.releaseStep = this.stepFor(RELEASE_SECONDS);
    this.port.onmessage = (event: MessageEvent) => {
      this.onMessage(event.data);
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]?.[0];
    if (!out) {
      return true;
    }
    const count = this.activeCount;
    if (count === 0) {
      out.fill(0);
      return true;
    }
    const wave = this.wave;
    const phases = this.phases;
    const amps = this.amps;
    const targets = this.targets;
    const active = this.active;
    const attackStep = this.attackStep;
    const releaseStep = this.releaseStep;
    for (let i = 0; i < out.length; i += 1) {
      let sum = 0;
      for (let n = 0; n < count; n += 1) {
        const k = active[n] ?? 0;
        const target = targets[k] ?? 0;
        let amp = amps[k] ?? 0;
        const step = target > amp ? attackStep : releaseStep;
        amp += (target - amp) * step;
        amps[k] = amp;
        const idx = ((phases[k] ?? 0) * TABLE_SIZE) | 0;
        sum += amp * (wave[idx & (TABLE_SIZE - 1)] ?? 0);
        let phase = (phases[k] ?? 0) + (this.increments[k] ?? 0);
        if (phase >= 1) {
          phase -= 1;
        }
        phases[k] = phase;
      }
      out[i] = Math.tanh(sum * OUTPUT_GAIN);
    }
    this.pruneCountdown -= 1;
    if (this.pruneCountdown <= 0) {
      this.rebuildActive();
      this.pruneCountdown = 64;
    }
    return true;
  }

  private stepFor(seconds: number): number {
    return 1 - Math.exp(-1 / (sampleRate * seconds));
  }

  private onMessage(data: unknown): void {
    if (!data || typeof data !== 'object') {
      return;
    }
    const message = data as { type?: string; freqs?: Float32Array; targets?: Float32Array };
    if (message.type === 'setup' && message.freqs) {
      this.setup(message.freqs);
      return;
    }
    if (message.type === 'targets' && message.targets) {
      this.releaseStep = this.stepFor(RELEASE_SECONDS);
      this.applyTargets(message.targets);
      return;
    }
    if (message.type === 'silence') {
      this.releaseStep = this.stepFor(STOP_SECONDS);
      this.targets.fill(0);
      this.rebuildActive();
    }
  }

  private setup(freqs: Float32Array): void {
    const count = freqs.length;
    this.increments = new Float32Array(count);
    this.phases = new Float32Array(count);
    this.amps = new Float32Array(count);
    this.targets = new Float32Array(count);
    this.active = new Int32Array(count);
    this.activeCount = 0;
    for (let i = 0; i < count; i += 1) {
      const freq = freqs[i] ?? 0;
      this.increments[i] = freq / sampleRate;
      this.phases[i] = Math.random();
    }
  }

  private applyTargets(targets: Float32Array): void {
    if (targets.length !== this.targets.length) {
      return;
    }
    this.targets.set(targets);
    this.rebuildActive();
    this.pruneCountdown = 64;
  }

  private rebuildActive(): void {
    const count = this.targets.length;
    let n = 0;
    for (let i = 0; i < count; i += 1) {
      const target = this.targets[i] ?? 0;
      const amp = this.amps[i] ?? 0;
      if (target < 0.0008 && amp < 0.0008) {
        this.amps[i] = 0;
        continue;
      }
      this.active[n] = i;
      n += 1;
    }
    this.activeCount = n;
  }
}

registerProcessor('partial-bank', PartialBankProcessor);
