import type { RgbaImage } from "./image";
import type { Rgba } from "./types";

export type IndexedImage = {
  width: number;
  height: number;
  indices: Uint16Array;
  palette: Rgba[];
};

type HistColor = {
  r: number;
  g: number;
  b: number;
  a: number;
  count: number;
};

type Channel = "r" | "g" | "b" | "a";

type Box = {
  colors: HistColor[];
  count: number;
  rmin: number;
  rmax: number;
  gmin: number;
  gmax: number;
  bmin: number;
  bmax: number;
  amin: number;
  amax: number;
};

export function countUnique(image: RgbaImage): number {
  const seen = new Set<number>();
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    seen.add(pack(data[i], data[i + 1], data[i + 2], data[i + 3]));
  }
  return seen.size;
}

export function indexExact(image: RgbaImage): IndexedImage {
  const { histogram, useAlpha } = buildHistogram(image);
  if (histogram.size > 65535) {
    throw new Error("This image has more than 65535 colors. Pass colors to quantize it before learning sprites.");
  }
  void useAlpha;
  const lookup = new Map<number, number>();
  const palette: Rgba[] = [];
  for (const [key, color] of histogram) {
    lookup.set(key, palette.length);
    palette.push([color.r, color.g, color.b, color.a]);
  }
  return {
    width: image.width,
    height: image.height,
    indices: paintIndices(image, lookup),
    palette,
  };
}

export function downscaleIndexed(indexed: IndexedImage, factor: number): IndexedImage {
  if (!Number.isInteger(factor) || factor < 2) {
    throw new Error("downscale factor must be an integer of 2 or more");
  }
  const width = Math.floor(indexed.width / factor);
  const height = Math.floor(indexed.height / factor);
  if (width < 1 || height < 1) {
    throw new Error("Image is too small to downscale");
  }
  const indices = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      indices[y * width + x] = blockMode(indexed, x * factor, y * factor, factor);
    }
  }
  return { width, height, indices, palette: indexed.palette };
}

export function quantize(image: RgbaImage, colorCount: number): IndexedImage {
  if (!Number.isInteger(colorCount) || colorCount < 2) {
    throw new Error("colors must be an integer of 2 or more");
  }
  const { histogram, useAlpha } = buildHistogram(image);
  if (histogram.size <= colorCount) return indexExact(image);

  const boxes = [makeBox([...histogram.values()])];
  while (boxes.length < colorCount) {
    const pick = widestBox(boxes, useAlpha);
    if (!pick) break;
    const parts = splitBox(boxes[pick.index], pick.channel);
    if (!parts) break;
    boxes.splice(pick.index, 1, parts[0], parts[1]);
  }

  const palette = boxes.map(averageColor);
  const lookup = new Map<number, number>();
  for (const color of histogram.values()) {
    lookup.set(pack(color.r, color.g, color.b, color.a), nearest(color, palette));
  }
  return {
    width: image.width,
    height: image.height,
    indices: paintIndices(image, lookup),
    palette,
  };
}

function buildHistogram(image: RgbaImage): { histogram: Map<number, HistColor>; useAlpha: boolean } {
  const histogram = new Map<number, HistColor>();
  const data = image.data;
  let useAlpha = false;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a !== 255) useAlpha = true;
    const key = pack(r, g, b, a);
    const existing = histogram.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    histogram.set(key, { r, g, b, a, count: 1 });
  }
  return { histogram, useAlpha };
}

function paintIndices(image: RgbaImage, lookup: Map<number, number>): Uint16Array {
  const indices = new Uint16Array(image.width * image.height);
  const data = image.data;
  for (let i = 0; i < indices.length; i++) {
    const offset = i * 4;
    const id = lookup.get(pack(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]));
    if (id === undefined) {
      throw new Error("A pixel color was missing from the palette");
    }
    indices[i] = id;
  }
  return indices;
}

function blockMode(indexed: IndexedImage, originX: number, originY: number, factor: number): number {
  const counts = new Map<number, number>();
  let best = 0;
  let bestCount = 0;
  for (let y = 0; y < factor; y++) {
    const row = (originY + y) * indexed.width + originX;
    for (let x = 0; x < factor; x++) {
      const id = indexed.indices[row + x];
      const count = (counts.get(id) ?? 0) + 1;
      counts.set(id, count);
      if (count <= bestCount) continue;
      bestCount = count;
      best = id;
    }
  }
  return best;
}

function widestBox(boxes: Box[], useAlpha: boolean): { index: number; channel: Channel } | null {
  let bestIndex = -1;
  let bestRange = 0;
  let bestChannel: Channel | null = null;
  for (let i = 0; i < boxes.length; i++) {
    const channel = longestChannel(boxes[i], useAlpha);
    if (!channel) continue;
    const range = channelRange(boxes[i], channel);
    if (range <= bestRange) continue;
    bestIndex = i;
    bestRange = range;
    bestChannel = channel;
  }
  if (bestIndex < 0 || !bestChannel) return null;
  return { index: bestIndex, channel: bestChannel };
}

function splitBox(box: Box, channel: Channel): [Box, Box] | null {
  const colors = box.colors;
  colors.sort((left, right) => channelValue(left, channel) - channelValue(right, channel));
  const half = box.count / 2;
  let consumed = 0;
  let index = 0;
  for (let i = 0; i < colors.length; i++) {
    consumed += colors[i].count;
    index = i + 1;
    if (consumed >= half) break;
  }
  if (index <= 0 || index >= colors.length) return null;
  return [makeBox(colors.slice(0, index)), makeBox(colors.slice(index))];
}

function longestChannel(box: Box, useAlpha: boolean): Channel | null {
  let best: Channel | null = null;
  let bestRange = 0;
  const channels: Channel[] = useAlpha ? ["r", "g", "b", "a"] : ["r", "g", "b"];
  for (const channel of channels) {
    const range = channelRange(box, channel);
    if (range <= bestRange) continue;
    best = channel;
    bestRange = range;
  }
  return best;
}

function makeBox(colors: HistColor[]): Box {
  let count = 0;
  let rmin = 255;
  let rmax = 0;
  let gmin = 255;
  let gmax = 0;
  let bmin = 255;
  let bmax = 0;
  let amin = 255;
  let amax = 0;
  for (const color of colors) {
    count += color.count;
    if (color.r < rmin) rmin = color.r;
    if (color.r > rmax) rmax = color.r;
    if (color.g < gmin) gmin = color.g;
    if (color.g > gmax) gmax = color.g;
    if (color.b < bmin) bmin = color.b;
    if (color.b > bmax) bmax = color.b;
    if (color.a < amin) amin = color.a;
    if (color.a > amax) amax = color.a;
  }
  return { colors, count, rmin, rmax, gmin, gmax, bmin, bmax, amin, amax };
}

function averageColor(box: Box): Rgba {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (const color of box.colors) {
    r += color.r * color.count;
    g += color.g * color.count;
    b += color.b * color.count;
    a += color.a * color.count;
  }
  return [
    clampByte(Math.round(r / box.count)),
    clampByte(Math.round(g / box.count)),
    clampByte(Math.round(b / box.count)),
    clampByte(Math.round(a / box.count)),
  ];
}

function nearest(color: HistColor, palette: Rgba[]): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < palette.length; i++) {
    const candidate = palette[i];
    const dr = color.r - candidate[0];
    const dg = color.g - candidate[1];
    const db = color.b - candidate[2];
    const da = color.a - candidate[3];
    const distance = dr * dr + dg * dg + db * db + da * da;
    if (distance >= bestDistance) continue;
    bestDistance = distance;
    best = i;
  }
  return best;
}

function channelRange(box: Box, channel: Channel): number {
  if (channel === "r") return box.rmax - box.rmin;
  if (channel === "g") return box.gmax - box.gmin;
  if (channel === "b") return box.bmax - box.bmin;
  return box.amax - box.amin;
}

function channelValue(color: HistColor, channel: Channel): number {
  if (channel === "r") return color.r;
  if (channel === "g") return color.g;
  if (channel === "b") return color.b;
  return color.a;
}

function pack(r: number, g: number, b: number, a: number): number {
  return ((r * 256 + g) * 256 + b) * 256 + a;
}

function clampByte(value: number): number {
  if (value < 0) return 0;
  if (value > 255) return 255;
  return value;
}
