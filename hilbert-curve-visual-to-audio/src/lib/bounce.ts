export type BounceShape = 'circle' | 'square' | 'triangle';

export type BounceState = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  shape: BounceShape;
  lastTime: number | null;
};

const COLORS = ['#ffe600', '#58c4dc', '#ff6b8a', '#8dff6b', '#ffb020'];
const SHAPES: BounceShape[] = ['circle', 'square', 'triangle'];

export function createBounce(): BounceState {
  return {
    x: 0.22,
    y: 0.28,
    vx: 0.13,
    vy: 0.09,
    size: 0.18,
    color: COLORS[0] ?? '#ffe600',
    shape: 'circle',
    lastTime: null,
  };
}

export function stepBounce(state: BounceState, now: number): void {
  if (state.lastTime == null) {
    state.lastTime = now;
    return;
  }
  const dt = Math.min(0.05, (now - state.lastTime) / 1000);
  state.lastTime = now;
  const half = state.size / 2;
  let x = state.x + state.vx * dt;
  let y = state.y + state.vy * dt;
  let hitX = false;
  let hitY = false;
  if (x < half) {
    x = half;
    state.vx = Math.abs(state.vx);
    hitX = true;
  } else if (x > 1 - half) {
    x = 1 - half;
    state.vx = -Math.abs(state.vx);
    hitX = true;
  }
  if (y < half) {
    y = half;
    state.vy = Math.abs(state.vy);
    hitY = true;
  } else if (y > 1 - half) {
    y = 1 - half;
    state.vy = -Math.abs(state.vy);
    hitY = true;
  }
  state.x = x;
  state.y = y;
  if (!hitX && !hitY) {
    return;
  }
  state.color = nextItem(COLORS, state.color);
  if (hitX && hitY) {
    state.shape = nextItem(SHAPES, state.shape);
  }
}

export function drawBounce(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: BounceState,
): void {
  ctx.fillStyle = '#07080c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = state.color;
  const span = Math.min(width, height);
  const cx = state.x * width;
  const cy = state.y * height;
  drawShape(ctx, state.shape, cx, cy, state.size * span);
}

let sampleCanvas: HTMLCanvasElement | null = null;

export function bounceFrame(state: BounceState, size = 256): HTMLCanvasElement {
  if (!sampleCanvas || sampleCanvas.width !== size || sampleCanvas.height !== size) {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = size;
    sampleCanvas.height = size;
  }
  const ctx = sampleCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create a 2D context.');
  }
  drawBounce(ctx, size, size, state);
  return sampleCanvas;
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: BounceShape,
  cx: number,
  cy: number,
  size: number,
): void {
  const half = size / 2;
  if (shape === 'circle') {
    ctx.beginPath();
    ctx.arc(cx, cy, half, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  if (shape === 'square') {
    ctx.fillRect(cx - half, cy - half, size, size);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy - half);
  ctx.lineTo(cx + half, cy + half);
  ctx.lineTo(cx - half, cy + half);
  ctx.closePath();
  ctx.fill();
}

function nextItem<T>(items: readonly T[], current: T): T {
  const index = items.indexOf(current);
  const next = items[(index + 1) % items.length];
  if (next === undefined) {
    return items[0] as T;
  }
  return next;
}

function assertBounce(): void {
  const state = createBounce();
  state.x = 0.95;
  state.y = 0.5;
  state.vx = 0.4;
  state.vy = 0;
  state.size = 0.2;
  state.lastTime = 0;
  const before = state.color;
  stepBounce(state, 1000);
  const limit = 1 - state.size / 2;
  if (state.vx >= 0) {
    throw new Error('A shape hitting the right edge should reverse.');
  }
  if (state.x > limit + 0.001) {
    throw new Error('A shape should stay inside the frame.');
  }
  if (state.color === before) {
    throw new Error('A wall hit should change the color.');
  }

  const corner = createBounce();
  corner.x = 0.95;
  corner.y = 0.95;
  corner.vx = 0.4;
  corner.vy = 0.4;
  corner.size = 0.2;
  corner.lastTime = 0;
  stepBounce(corner, 1000);
  const shape: BounceShape = corner.shape;
  if (shape !== 'square') {
    throw new Error('A corner hit should swap the shape.');
  }
}

assertBounce();
