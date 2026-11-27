import { encodePng, readImage, scaleNearest, writePngFile, type RgbaImage } from "./image";
import { countUnique, downscaleIndexed, indexExact, quantize, type IndexedImage } from "./quantize";
import type {
  AdjacencyRules,
  AnalyzeOptions,
  GenerateOptions,
  Generation,
  ImageSource,
  Rgba,
  Sprite,
} from "./types";

const DX = [-1, 0, 1, 0] as const;
const DY = [0, 1, 0, -1] as const;
const OPPOSITE = [2, 3, 0, 1] as const;
const COLOR_TRIES = [32, 24, 20, 16, 12, 8];

type Symmetry = 1 | 2 | 4 | 8;

type Extracted = {
  patterns: Uint16Array[];
  weights: number[];
};

type Fitted = {
  indexed: IndexedImage;
  patterns: Uint16Array[];
  weights: Float64Array;
  patternSize: number;
  scale: number;
};

export type WaveModel = {
  readonly palette: Rgba[];
  readonly sprites: Sprite[];
  readonly rules: AdjacencyRules;
  readonly patternSize: number;
  readonly sampleWidth: number;
  readonly sampleHeight: number;
  readonly sampleScale: number;
  readonly colorCount: number;
  generate(options: GenerateOptions): Generation;
  /** The indexed sample the sprites were learned from. */
  samplePng(): Buffer;
  /** Every distinct sprite, packed into one PNG. */
  spriteSheetPng(pixelScale?: number): Buffer;
};

/**
 * Read an image, learn the distinct NxN sprites, and record which sprites
 * may touch on each side.
 */
export function analyzeImage(image: ImageSource, options: AnalyzeOptions = {}): WaveModel {
  const source = readImage(image);
  const fitted = fitSample(source, normalizeAnalyze(options));
  const propagator = buildPropagator(fitted.patterns, fitted.patternSize);
  const sprites = fitted.patterns.map((pixels, id) => ({
    id,
    pixels: Array.from(pixels),
    weight: fitted.weights[id],
  }));
  const rules = toRules(propagator);
  const palette = fitted.indexed.palette;
  const { patternSize } = fitted;

  return {
    palette,
    sprites,
    rules,
    patternSize,
    sampleWidth: fitted.indexed.width,
    sampleHeight: fitted.indexed.height,
    sampleScale: fitted.scale,
    colorCount: palette.length,
    samplePng() {
      return renderIndexed(fitted.indexed);
    },
    spriteSheetPng(pixelScale = 4) {
      return renderSpriteSheet(fitted.patterns, palette, patternSize, pixelScale);
    },
    generate(generateOptions) {
      return collapse(fitted, propagator, generateOptions);
    },
  };
}

function normalizeAnalyze(options: AnalyzeOptions) {
  const patternSize = options.patternSize ?? 3;
  const symmetry = options.symmetry ?? 1;
  const maxSprites = options.maxSprites ?? 8000;
  const periodicInput = options.periodicInput ?? false;
  if (!Number.isInteger(patternSize) || patternSize < 2) {
    throw new Error("patternSize must be an integer of 2 or more");
  }
  if (symmetry !== 1 && symmetry !== 2 && symmetry !== 4 && symmetry !== 8) {
    throw new Error("symmetry must be 1, 2, 4, or 8");
  }
  if (!Number.isInteger(maxSprites) || maxSprites < 1) {
    throw new Error("maxSprites must be an integer of 1 or more");
  }
  return {
    patternSize,
    symmetry,
    maxSprites,
    periodicInput,
    colors: options.colors,
  };
}

function fitSample(source: RgbaImage, options: ReturnType<typeof normalizeAnalyze>): Fitted {
  if (source.width < options.patternSize || source.height < options.patternSize) {
    throw new Error("Image is smaller than patternSize");
  }
  const limits = colorLimits(countUnique(source), options.colors);
  const palettes = new Map<string, IndexedImage>();
  let scale = 1;
  let smallestOver = 0;
  while (true) {
    for (const limit of limits) {
      const indexed = indexedAtScale(source, limit, scale, palettes);
      if (indexed.width < options.patternSize || indexed.height < options.patternSize) continue;
      const extracted = extractPatterns(indexed, options.patternSize, options.periodicInput, options.symmetry);
      if (extracted.patterns.length <= options.maxSprites) {
        return {
          indexed,
          patterns: extracted.patterns,
          weights: Float64Array.from(extracted.weights),
          patternSize: options.patternSize,
          scale,
        };
      }
      smallestOver = extracted.patterns.length;
    }
    const next = scale * 2;
    const nextWidth = Math.floor(source.width / next);
    const nextHeight = Math.floor(source.height / next);
    if (nextWidth < options.patternSize || nextHeight < options.patternSize) {
      throw new Error(
        `This image produces ${smallestOver} sprites, above maxSprites of ${options.maxSprites}. Raise maxSprites, lower patternSize, or lower colors.`,
      );
    }
    scale = next;
  }
}

function indexedAtScale(
  source: RgbaImage,
  limit: number | null,
  scale: number,
  palettes: Map<string, IndexedImage>,
): IndexedImage {
  const key = limit === null ? "exact" : String(limit);
  let full = palettes.get(key);
  if (!full) {
    full = limit === null ? indexExact(source) : quantize(source, limit);
    palettes.set(key, full);
  }
  if (scale === 1) return full;
  return downscaleIndexed(full, scale);
}

function colorLimits(unique: number, requested: number | undefined): Array<number | null> {
  if (requested !== undefined) {
    if (!Number.isInteger(requested) || requested < 2) {
      throw new Error("colors must be an integer of 2 or more");
    }
    if (requested >= unique) return [null];
    return [requested];
  }
  if (unique <= 48) return [null];
  const limits = COLOR_TRIES.filter((count) => count < unique);
  if (limits.length === 0) return [null];
  return limits;
}

function extractPatterns(
  indexed: IndexedImage,
  n: number,
  periodicInput: boolean,
  symmetry: Symmetry,
): Extracted {
  const { indices, width, height } = indexed;
  const patterns: Uint16Array[] = [];
  const weights: number[] = [];
  const ids = new Map<string, number>();
  const scratch = new Uint16Array(n * n);
  const yLimit = periodicInput ? height : height - n + 1;
  const xLimit = periodicInput ? width : width - n + 1;

  const addPattern = (pixels: Uint16Array) => {
    const key = patternKey(pixels);
    const existing = ids.get(key);
    if (existing === undefined) {
      ids.set(key, patterns.length);
      patterns.push(pixels);
      weights.push(1);
      return;
    }
    weights[existing] += 1;
  };

  for (let y = 0; y < yLimit; y++) {
    for (let x = 0; x < xLimit; x++) {
      let cursor = 0;
      for (let dy = 0; dy < n; dy++) {
        for (let dx = 0; dx < n; dx++) {
          scratch[cursor] = readIndex(indices, width, height, x + dx, y + dy, periodicInput);
          cursor += 1;
        }
      }
      for (const copy of oriented(scratch, n, symmetry)) addPattern(copy);
    }
  }

  if (patterns.length === 0) {
    throw new Error("No sprites could be read from this image");
  }
  return { patterns, weights };
}

function oriented(source: Uint16Array, n: number, symmetry: Symmetry): Uint16Array[] {
  if (symmetry === 1) return [source.slice()];
  const reflected = reflect(source, n);
  const rot90 = rotate(source, n);
  const rot90Reflected = reflect(rot90, n);
  const rot180 = rotate(rot90, n);
  const rot180Reflected = reflect(rot180, n);
  const rot270 = rotate(rot180, n);
  const rot270Reflected = reflect(rot270, n);
  const all = [
    source.slice(),
    reflected,
    rot90,
    rot90Reflected,
    rot180,
    rot180Reflected,
    rot270,
    rot270Reflected,
  ];
  return all.slice(0, symmetry);
}

function rotate(source: Uint16Array, n: number): Uint16Array {
  const result = new Uint16Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      result[x + y * n] = source[n - 1 - y + x * n];
    }
  }
  return result;
}

function reflect(source: Uint16Array, n: number): Uint16Array {
  const result = new Uint16Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      result[x + y * n] = source[n - 1 - x + y * n];
    }
  }
  return result;
}

function readIndex(
  indices: Uint16Array,
  width: number,
  height: number,
  x: number,
  y: number,
  periodic: boolean,
): number {
  let sx = x;
  let sy = y;
  if (periodic) {
    sx %= width;
    if (sx < 0) sx += width;
    sy %= height;
    if (sy < 0) sy += height;
  }
  return indices[sy * width + sx];
}

function patternKey(pixels: Uint16Array): string {
  let key = "";
  for (let i = 0; i < pixels.length; i++) key += String.fromCharCode(pixels[i]);
  return key;
}

function buildPropagator(patterns: Uint16Array[], n: number): Int32Array[][] {
  const count = patterns.length;
  const propagator: Int32Array[][] = new Array(4);
  for (let d = 0; d < 4; d++) {
    const dx = DX[d];
    const dy = DY[d];
    const buckets = new Map<string, number[]>();
    const firstKeys = new Array<string>(count);
    for (let t = 0; t < count; t++) {
      const secondKey = overlapKey(patterns[t], n, dx, dy, true);
      const bucket = buckets.get(secondKey);
      if (bucket) bucket.push(t);
      else buckets.set(secondKey, [t]);
      firstKeys[t] = overlapKey(patterns[t], n, dx, dy, false);
    }
    const lists = new Array<Int32Array>(count);
    for (let t = 0; t < count; t++) {
      const matches = buckets.get(firstKeys[t]);
      const list = matches ? Int32Array.from(matches) : new Int32Array(0);
      if (list.length > 65535) {
        throw new Error("A sprite has more than 65535 neighbors. Lower maxSprites.");
      }
      lists[t] = list;
    }
    propagator[d] = lists;
  }
  return propagator;
}

function overlapKey(pattern: Uint16Array, n: number, dx: number, dy: number, second: boolean): string {
  const xmin = dx < 0 ? 0 : dx;
  const xmax = dx < 0 ? n + dx : n;
  const ymin = dy < 0 ? 0 : dy;
  const ymax = dy < 0 ? n + dy : n;
  let key = "";
  for (let y = ymin; y < ymax; y++) {
    for (let x = xmin; x < xmax; x++) {
      const sx = second ? x - dx : x;
      const sy = second ? y - dy : y;
      key += String.fromCharCode(pattern[sx + n * sy]);
    }
  }
  return key;
}

function toRules(propagator: Int32Array[][]): AdjacencyRules {
  return {
    left: propagator[0].map((list) => Array.from(list)),
    down: propagator[1].map((list) => Array.from(list)),
    right: propagator[2].map((list) => Array.from(list)),
    up: propagator[3].map((list) => Array.from(list)),
  };
}

type Runtime = {
  wave: Uint8Array;
  compatible: Uint16Array;
  sumsOfOnes: Int32Array;
  sumsOfWeights: Float64Array;
  sumsOfWeightLogWeights: Float64Array;
  entropies: Float64Array;
  distribution: Float64Array;
  stackI: number[];
  stackT: number[];
};

function collapse(fitted: Fitted, propagator: Int32Array[][], options: GenerateOptions): Generation {
  const width = options.width;
  const height = options.height;
  const n = fitted.patternSize;
  const periodic = options.periodicOutput ?? false;
  const pixelScale = options.pixelScale ?? 1;
  const maxAttempts = options.maxAttempts ?? 8;
  const weightPower = options.weightPower ?? 0.5;
  const seed = options.seed ?? Math.floor(Math.random() * 0x7fffffff);
  assertGenerate(width, height, n, pixelScale, maxAttempts, weightPower);

  const spriteCount = fitted.patterns.length;
  const bytes = width * height * spriteCount * 9;
  if (bytes > 1_500_000_000) {
    throw new Error(
      `Generating ${width}x${height} with ${spriteCount} sprites needs about ${Math.round(bytes / 1e6)}MB. Use a smaller width and height.`,
    );
  }

  const weights = scaleWeights(fitted.weights, weightPower);
  const weightLogWeights = new Float64Array(spriteCount);
  let sumOfWeights = 0;
  let sumOfWeightLogWeights = 0;
  for (let t = 0; t < spriteCount; t++) {
    const weightedLog = weights[t] * Math.log(weights[t]);
    weightLogWeights[t] = weightedLog;
    sumOfWeights += weights[t];
    sumOfWeightLogWeights += weightedLog;
  }
  const startingEntropy = Math.log(sumOfWeights) - sumOfWeightLogWeights / sumOfWeights;
  const cellCount = width * height;
  const runtime: Runtime = {
    wave: new Uint8Array(cellCount * spriteCount),
    compatible: new Uint16Array(cellCount * spriteCount * 4),
    sumsOfOnes: new Int32Array(cellCount),
    sumsOfWeights: new Float64Array(cellCount),
    sumsOfWeightLogWeights: new Float64Array(cellCount),
    entropies: new Float64Array(cellCount),
    distribution: new Float64Array(spriteCount),
    stackI: [],
    stackT: [],
  };

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const observed = collapseOnce({
      runtime,
      propagator,
      weights,
      weightLogWeights,
      sumOfWeights,
      sumOfWeightLogWeights,
      startingEntropy,
      width,
      height,
      n,
      periodic,
      spriteCount,
      seed: seed + attempt,
    });
    if (observed === "impossible") {
      throw new Error(
        "These sprites cannot tile an image of this size. Try a larger output, periodicOutput, or a smaller patternSize.",
      );
    }
    if (!observed) continue;
    const rgba = renderObserved(observed, fitted.patterns, fitted.indexed.palette, width, height, n);
    const scaled = scaleNearest(rgba, width, height, pixelScale);
    const png = encodePng(scaled.data, scaled.width, scaled.height);
    if (options.outputPath) writePngFile(options.outputPath, png);
    return {
      png,
      width: scaled.width,
      height: scaled.height,
      gridWidth: width,
      gridHeight: height,
      pixelScale,
      seed: seed + attempt,
      attempts: attempt + 1,
      cells: observed,
    };
  }

  throw new Error(
    `Could not finish a ${width}x${height} image in ${maxAttempts} attempts. Try a different seed, a larger output, or fewer colors.`,
  );
}

function assertGenerate(
  width: number,
  height: number,
  n: number,
  pixelScale: number,
  maxAttempts: number,
  weightPower: number,
) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < n || height < n) {
    throw new Error(`width and height must be integers of at least ${n}`);
  }
  if (!Number.isInteger(pixelScale) || pixelScale < 1) {
    throw new Error("pixelScale must be an integer of 1 or more");
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error("maxAttempts must be an integer of 1 or more");
  }
  if (!Number.isFinite(weightPower) || weightPower < 0) {
    throw new Error("weightPower must be 0 or greater");
  }
}

function scaleWeights(counts: Float64Array, power: number): Float64Array {
  if (power === 1) return counts;
  const weights = new Float64Array(counts.length);
  for (let i = 0; i < counts.length; i++) {
    if (power === 0) weights[i] = 1;
    else weights[i] = counts[i] ** power;
  }
  return weights;
}

type CollapseInput = {
  runtime: Runtime;
  propagator: Int32Array[][];
  weights: Float64Array;
  weightLogWeights: Float64Array;
  sumOfWeights: number;
  sumOfWeightLogWeights: number;
  startingEntropy: number;
  width: number;
  height: number;
  n: number;
  periodic: boolean;
  spriteCount: number;
  seed: number;
};

function collapseOnce(input: CollapseInput): Int32Array | "impossible" | null {
  const { runtime, width, height, n, periodic, spriteCount } = input;
  const random = mulberry32(input.seed);
  const open = (x: number, y: number) => periodic || (x + n <= width && y + n <= height);

  const ban = (i: number, t: number) => {
    const waveIndex = i * spriteCount + t;
    if (runtime.wave[waveIndex] === 0) return;
    runtime.wave[waveIndex] = 0;
    const compatibleIndex = waveIndex * 4;
    runtime.compatible[compatibleIndex] = 0;
    runtime.compatible[compatibleIndex + 1] = 0;
    runtime.compatible[compatibleIndex + 2] = 0;
    runtime.compatible[compatibleIndex + 3] = 0;
    runtime.stackI.push(i);
    runtime.stackT.push(t);
    runtime.sumsOfOnes[i] -= 1;
    runtime.sumsOfWeights[i] -= input.weights[t];
    runtime.sumsOfWeightLogWeights[i] -= input.weightLogWeights[t];
    if (runtime.sumsOfOnes[i] <= 0 || runtime.sumsOfWeights[i] <= 0) {
      runtime.entropies[i] = 0;
      return;
    }
    const sum = runtime.sumsOfWeights[i];
    runtime.entropies[i] = Math.log(sum) - runtime.sumsOfWeightLogWeights[i] / sum;
  };

  const propagate = () => {
    while (runtime.stackI.length > 0) {
      const t1 = runtime.stackT.pop() as number;
      const i1 = runtime.stackI.pop() as number;
      const x1 = i1 % width;
      const y1 = Math.floor(i1 / width);
      for (let d = 0; d < 4; d++) {
        const i2 = neighborCell(x1, y1, d, width, height, n, periodic);
        if (i2 === null) continue;
        const allowed = input.propagator[d][t1];
        for (let cursor = 0; cursor < allowed.length; cursor++) {
          const t2 = allowed[cursor];
          if (runtime.wave[i2 * spriteCount + t2] === 0) continue;
          const slot = (i2 * spriteCount + t2) * 4 + d;
          const next = runtime.compatible[slot] - 1;
          runtime.compatible[slot] = next;
          if (next === 0) ban(i2, t2);
        }
      }
    }
  };

  const clear = (): boolean => {
    runtime.stackI.length = 0;
    runtime.stackT.length = 0;
    for (let i = 0; i < width * height; i++) {
      runtime.sumsOfOnes[i] = spriteCount;
      runtime.sumsOfWeights[i] = input.sumOfWeights;
      runtime.sumsOfWeightLogWeights[i] = input.sumOfWeightLogWeights;
      runtime.entropies[i] = input.startingEntropy;
      for (let t = 0; t < spriteCount; t++) {
        runtime.wave[i * spriteCount + t] = 1;
        const base = (i * spriteCount + t) * 4;
        for (let d = 0; d < 4; d++) {
          runtime.compatible[base + d] = input.propagator[OPPOSITE[d]][t].length;
        }
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!open(x, y)) continue;
        const i = x + y * width;
        for (let t = 0; t < spriteCount; t++) {
          if (lacksSupport(x, y, t, input.propagator, width, height, n, periodic)) ban(i, t);
        }
      }
    }
    propagate();
    return !contradicted(open, runtime.sumsOfOnes, width, height);
  };

  if (!clear()) return "impossible";

  while (true) {
    const node = nextNode(open, runtime, width, height, random);
    if (node === "contradiction") return null;
    if (node === "done") return snapshot(open, runtime, width, height, spriteCount);
    const chosen = pickWeighted(runtime.wave, runtime.distribution, input.weights, node * spriteCount, random);
    for (let t = 0; t < spriteCount; t++) {
      if (t !== chosen) ban(node, t);
    }
    propagate();
    if (contradicted(open, runtime.sumsOfOnes, width, height)) return null;
  }
}

function lacksSupport(
  x: number,
  y: number,
  t: number,
  propagator: Int32Array[][],
  width: number,
  height: number,
  n: number,
  periodic: boolean,
): boolean {
  if ((periodic || x < width - n) && propagator[2][t].length === 0) return true;
  if ((periodic || y > 0) && propagator[3][t].length === 0) return true;
  if ((periodic || x > 0) && propagator[0][t].length === 0) return true;
  if ((periodic || y < height - n) && propagator[1][t].length === 0) return true;
  return false;
}

function neighborCell(
  x: number,
  y: number,
  d: number,
  width: number,
  height: number,
  n: number,
  periodic: boolean,
): number | null {
  let x2 = x + DX[d];
  let y2 = y + DY[d];
  if (!periodic && (x2 < 0 || y2 < 0 || x2 + n > width || y2 + n > height)) return null;
  if (x2 < 0) x2 += width;
  else if (x2 >= width) x2 -= width;
  if (y2 < 0) y2 += height;
  else if (y2 >= height) y2 -= height;
  return x2 + y2 * width;
}

function contradicted(
  open: (x: number, y: number) => boolean,
  sumsOfOnes: Int32Array,
  width: number,
  height: number,
): boolean {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!open(x, y)) continue;
      if (sumsOfOnes[x + y * width] === 0) return true;
    }
  }
  return false;
}

function nextNode(
  open: (x: number, y: number) => boolean,
  runtime: Runtime,
  width: number,
  height: number,
  random: () => number,
): number | "contradiction" | "done" {
  let min = 1e4;
  let argmin = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!open(x, y)) continue;
      const i = x + y * width;
      const remaining = runtime.sumsOfOnes[i];
      if (remaining === 0) return "contradiction";
      if (remaining === 1) continue;
      const entropy = runtime.entropies[i];
      if (entropy > min) continue;
      const noise = 1e-6 * random();
      if (entropy + noise < min) {
        min = entropy + noise;
        argmin = i;
      }
    }
  }
  if (argmin < 0) return "done";
  return argmin;
}

function pickWeighted(
  wave: Uint8Array,
  distribution: Float64Array,
  weights: Float64Array,
  base: number,
  random: () => number,
): number {
  let sum = 0;
  for (let t = 0; t < weights.length; t++) {
    const weight = wave[base + t] ? weights[t] : 0;
    distribution[t] = weight;
    sum += weight;
  }
  let threshold = random() * sum;
  for (let t = 0; t < weights.length; t++) {
    threshold -= distribution[t];
    if (threshold <= 0 && distribution[t] > 0) return t;
  }
  for (let t = weights.length - 1; t >= 0; t--) {
    if (wave[base + t]) return t;
  }
  return 0;
}

function snapshot(
  open: (x: number, y: number) => boolean,
  runtime: Runtime,
  width: number,
  height: number,
  spriteCount: number,
): Int32Array | null {
  const observed = new Int32Array(width * height);
  observed.fill(-1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!open(x, y)) continue;
      const i = x + y * width;
      if (runtime.sumsOfOnes[i] !== 1) return null;
      const base = i * spriteCount;
      for (let t = 0; t < spriteCount; t++) {
        if (runtime.wave[base + t] === 0) continue;
        observed[i] = t;
        break;
      }
      if (observed[i] < 0) return null;
    }
  }
  return observed;
}

function renderObserved(
  observed: Int32Array,
  patterns: Uint16Array[],
  palette: Rgba[],
  width: number,
  height: number,
  n: number,
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const dy = overlapOffset(y, height, n);
    for (let x = 0; x < width; x++) {
      const dx = overlapOffset(x, width, n);
      const sprite = observed[x - dx + (y - dy) * width];
      const color = palette[patterns[sprite][dx + dy * n]];
      const offset = (y * width + x) * 4;
      rgba[offset] = color[0];
      rgba[offset + 1] = color[1];
      rgba[offset + 2] = color[2];
      rgba[offset + 3] = color[3];
    }
  }
  return rgba;
}

function overlapOffset(position: number, size: number, n: number): number {
  if (position >= size - n + 1) return n - 1;
  return 0;
}

function renderIndexed(indexed: IndexedImage): Buffer {
  const rgba = new Uint8Array(indexed.width * indexed.height * 4);
  for (let i = 0; i < indexed.indices.length; i++) {
    const color = indexed.palette[indexed.indices[i]];
    const offset = i * 4;
    rgba[offset] = color[0];
    rgba[offset + 1] = color[1];
    rgba[offset + 2] = color[2];
    rgba[offset + 3] = color[3];
  }
  return encodePng(rgba, indexed.width, indexed.height);
}

function renderSpriteSheet(patterns: Uint16Array[], palette: Rgba[], n: number, pixelScale: number): Buffer {
  if (!Number.isInteger(pixelScale) || pixelScale < 1) {
    throw new Error("pixelScale must be an integer of 1 or more");
  }
  const columns = Math.max(1, Math.ceil(Math.sqrt(patterns.length)));
  const rows = Math.ceil(patterns.length / columns);
  const cell = n * pixelScale;
  const sheetWidth = columns * cell;
  const sheetHeight = rows * cell;
  const rgba = new Uint8Array(sheetWidth * sheetHeight * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba[i + 3] = 255;
  for (let id = 0; id < patterns.length; id++) {
    const originX = (id % columns) * cell;
    const originY = Math.floor(id / columns) * cell;
    blitSprite(rgba, sheetWidth, patterns[id], palette, n, originX, originY, pixelScale);
  }
  return encodePng(rgba, sheetWidth, sheetHeight);
}

function blitSprite(
  rgba: Uint8Array,
  sheetWidth: number,
  pattern: Uint16Array,
  palette: Rgba[],
  n: number,
  originX: number,
  originY: number,
  pixelScale: number,
) {
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const color = palette[pattern[x + y * n]];
      paintCell(rgba, sheetWidth, originX + x * pixelScale, originY + y * pixelScale, pixelScale, color);
    }
  }
}

function paintCell(
  rgba: Uint8Array,
  sheetWidth: number,
  originX: number,
  originY: number,
  pixelScale: number,
  color: Rgba,
) {
  for (let y = 0; y < pixelScale; y++) {
    for (let x = 0; x < pixelScale; x++) {
      const offset = ((originY + y) * sheetWidth + originX + x) * 4;
      rgba[offset] = color[0];
      rgba[offset + 1] = color[1];
      rgba[offset + 2] = color[2];
      rgba[offset + 3] = color[3];
    }
  }
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
