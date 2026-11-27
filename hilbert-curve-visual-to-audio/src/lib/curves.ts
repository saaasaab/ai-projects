export function gridSize(order: number): number {
  return 1 << order;
}

function rotate(n: number, x: number, y: number, rx: number, ry: number): [number, number] {
  if (ry !== 0) {
    return [x, y];
  }
  let nextX = x;
  let nextY = y;
  if (rx === 1) {
    nextX = n - 1 - x;
    nextY = n - 1 - y;
  }
  return [nextY, nextX];
}

/** Map distance along an order-n Hilbert curve to integer grid coords. y = 0 is the bottom row. */
export function d2xy(order: number, d: number): [number, number] {
  const n = gridSize(order);
  let x = 0;
  let y = 0;
  let t = d;
  for (let s = 1; s < n; s *= 2) {
    const rx = 1 & (t >> 1);
    const ry = 1 & (t ^ rx);
    const rotated = rotate(s, x, y, rx, ry);
    x = rotated[0] + s * rx;
    y = rotated[1] + s * ry;
    t >>= 2;
  }
  return [x, y];
}

export function xy2d(order: number, startX: number, startY: number): number {
  const n = gridSize(order);
  let x = startX;
  let y = startY;
  let d = 0;
  for (let s = n >> 1; s > 0; s >>= 1) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    const rotated = rotate(s, x, y, rx, ry);
    x = rotated[0];
    y = rotated[1];
  }
  return d;
}

export function curvePath(order: number): Array<[number, number]> {
  const n = gridSize(order);
  const path: Array<[number, number]> = [];
  const count = n * n;
  for (let d = 0; d < count; d += 1) {
    path.push(d2xy(order, d));
  }
  return path;
}

function assertCurves(): void {
  for (let order = 1; order <= 6; order += 1) {
    const n = gridSize(order);
    const count = n * n;
    const seen = new Set<string>();
    for (let d = 0; d < count; d += 1) {
      const [x, y] = d2xy(order, d);
      if (xy2d(order, x, y) !== d) {
        throw new Error(`Hilbert inverse failed at order ${order} d=${d}`);
      }
      seen.add(`${x},${y}`);
    }
    if (seen.size !== count) {
      throw new Error(`Hilbert curve is not bijective at order ${order}`);
    }
  }
}

assertCurves();
