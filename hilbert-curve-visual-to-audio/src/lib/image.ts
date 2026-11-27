import { createBounce, drawBounce } from './bounce';

export const PRESETS = [
  { id: 'face', label: 'Face' },
  { id: 'circle', label: 'Circle' },
  { id: 'bounce', label: 'Bounce' },
  { id: 'bar-h', label: 'Horizontal bar' },
  { id: 'bar-v', label: 'Vertical bar' },
  { id: 'corner', label: 'Corner' },
  { id: 'diagonal', label: 'Diagonal' },
  { id: 'gradient', label: 'Gradient' },
] as const;

export type PresetId = (typeof PRESETS)[number]['id'];

const PRESET_SIZE = 256;
let sampleCanvas: HTMLCanvasElement | null = null;
let presetCanvas: HTMLCanvasElement | null = null;

function canvas(existing: HTMLCanvasElement | null, size: number): HTMLCanvasElement {
  if (existing && existing.width === size && existing.height === size) {
    return existing;
  }
  const next = existing ?? document.createElement('canvas');
  next.width = size;
  next.height = size;
  return next;
}

function fillBackground(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.fillStyle = '#07080c';
  ctx.fillRect(0, 0, size, size);
}

export function drawPreset(id: PresetId, size: number = PRESET_SIZE): HTMLCanvasElement {
  presetCanvas = canvas(presetCanvas, size);
  const ctx = presetCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create a 2D context.');
  }
  fillBackground(ctx, size);
  ctx.fillStyle = '#f4f0e6';
  const mid = size / 2;
  if (id === 'circle') {
    ctx.beginPath();
    ctx.arc(mid, mid, size * 0.28, 0, Math.PI * 2);
    ctx.fill();
    return presetCanvas;
  }
  if (id === 'bounce') {
    drawBounce(ctx, size, size, createBounce());
    return presetCanvas;
  }
  if (id === 'face') {
    ctx.beginPath();
    ctx.arc(mid, mid, size * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#07080c';
    ctx.beginPath();
    ctx.arc(mid - size * 0.12, mid - size * 0.08, size * 0.055, 0, Math.PI * 2);
    ctx.arc(mid + size * 0.12, mid - size * 0.08, size * 0.055, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = size * 0.045;
    ctx.strokeStyle = '#07080c';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(mid, mid + size * 0.04, size * 0.16, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    return presetCanvas;
  }
  if (id === 'bar-h') {
    ctx.fillRect(size * 0.12, mid - size * 0.08, size * 0.76, size * 0.16);
    return presetCanvas;
  }
  if (id === 'bar-v') {
    ctx.fillRect(mid - size * 0.08, size * 0.12, size * 0.16, size * 0.76);
    return presetCanvas;
  }
  if (id === 'corner') {
    ctx.fillRect(0, size * 0.62, size * 0.38, size * 0.38);
    return presetCanvas;
  }
  if (id === 'diagonal') {
    ctx.save();
    ctx.translate(mid, mid);
    ctx.rotate(-Math.PI / 4);
    ctx.fillRect(-size * 0.55, -size * 0.07, size * 1.1, size * 0.14);
    ctx.restore();
    return presetCanvas;
  }
  const gradient = ctx.createLinearGradient(0, 0, size, 0);
  gradient.addColorStop(0, '#07080c');
  gradient.addColorStop(1, '#f4f0e6');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return presetCanvas;
}

export function sampleToLuma(
  source: CanvasImageSource,
  n: number,
  invert: boolean,
): Float32Array {
  sampleCanvas = canvas(sampleCanvas, n);
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not create a 2D context.');
  }
  ctx.clearRect(0, 0, n, n);
  ctx.drawImage(source, 0, 0, n, n);
  const { data } = ctx.getImageData(0, 0, n, n);
  const luma = new Float32Array(n * n);
  for (let iy = 0; iy < n; iy += 1) {
    for (let ix = 0; ix < n; ix += 1) {
      const p = (iy * n + ix) * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      let y = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      if (invert) {
        y = 1 - y;
      }
      const mathY = n - 1 - iy;
      luma[mathY * n + ix] = y;
    }
  }
  return luma;
}

export function lumaToImageData(luma: Float32Array, n: number): ImageData {
  const pixels = new Uint8ClampedArray(n * n * 4);
  for (let iy = 0; iy < n; iy += 1) {
    for (let ix = 0; ix < n; ix += 1) {
      const mathY = n - 1 - iy;
      const y = luma[mathY * n + ix] ?? 0;
      const v = Math.round(y * 255);
      const p = (iy * n + ix) * 4;
      pixels[p] = v;
      pixels[p + 1] = v;
      pixels[p + 2] = v;
      pixels[p + 3] = 255;
    }
  }
  return new ImageData(pixels, n, n);
}

export function amplitudesAlongCurve(
  luma: Float32Array,
  n: number,
  path: Array<[number, number]>,
): Float32Array {
  const amps = new Float32Array(path.length);
  for (let i = 0; i < path.length; i += 1) {
    const point = path[i];
    if (!point) {
      continue;
    }
    const [x, y] = point;
    amps[i] = luma[y * n + x] ?? 0;
  }
  return amps;
}
