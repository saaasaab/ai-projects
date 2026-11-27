export type Rgba = [number, number, number, number];

export type ImageSource = string | Uint8Array;

export type Sprite = {
  id: number;
  /** Palette indices, row-major. Length is patternSize * patternSize. */
  pixels: number[];
  /** How many times this sprite occurred in the sample. */
  weight: number;
};

export const DIRECTIONS = ["left", "down", "right", "up"] as const;

export type Direction = (typeof DIRECTIONS)[number];

/**
 * rules[direction][spriteId] lists sprites allowed to sit on that side.
 * Order is left, down, right, up.
 */
export type AdjacencyRules = Record<Direction, ReadonlyArray<ReadonlyArray<number>>>;

export type AnalyzeOptions = {
  /** Edge length of each learned sprite. 3 keeps small shapes; 2 is finer texture. Default 3. */
  patternSize?: number;
  /**
   * 1 keeps the sample orientation. 2 adds mirrors, 4 adds rotations,
   * 8 adds both. Maps should stay at 1. Default 1.
   */
  symmetry?: 1 | 2 | 4 | 8;
  /**
   * Quantize the sample to this many colors before learning sprites.
   * Omit it to keep palettes that are already small, and to reduce photos automatically.
   */
  colors?: number;
  /** Treat the sample as wrapping when reading edge sprites. Default false. */
  periodicInput?: boolean;
  /**
   * Largest number of sprites to build rules for.
   * Bigger samples are scaled down until they fit. Default 8000.
   */
  maxSprites?: number;
};

export type GenerateOptions = {
  /** Collapse grid width, in pixels. */
  width: number;
  /** Collapse grid height, in pixels. */
  height: number;
  /** Nearest-neighbor scale applied to the PNG. The grid stays width by height. Default 1. */
  pixelScale?: number;
  seed?: number;
  /**
   * Exponent applied to how often a sprite appeared.
   * 1 keeps common sprites common. 0 picks every sprite equally.
   * Values below 1 let rare sprites, such as shores and objects, show up
   * in samples that are mostly one color. Default 0.5.
   */
  weightPower?: number;
  /** How many times to restart after a contradiction. Default 8. */
  maxAttempts?: number;
  /** Wrap the output so the edges match. Default false. */
  periodicOutput?: boolean;
  /** Write the PNG here as well as returning it. */
  outputPath?: string;
};

export type Generation = {
  png: Buffer;
  /** PNG width, after pixelScale. */
  width: number;
  /** PNG height, after pixelScale. */
  height: number;
  gridWidth: number;
  gridHeight: number;
  pixelScale: number;
  seed: number;
  attempts: number;
  /**
   * Chosen sprite id per grid cell, row-major.
   * With periodicOutput off, the right and bottom edges are filled from a neighbor
   * and stay -1.
   */
  cells: Int32Array;
};

export type WaveFunctionCollapseOptions = AnalyzeOptions &
  GenerateOptions & {
    image: ImageSource;
  };

export type WaveFunctionCollapseResult = Generation & {
  palette: Rgba[];
  sprites: Sprite[];
  rules: AdjacencyRules;
  patternSize: number;
  sampleWidth: number;
  sampleHeight: number;
  /** 1 means the sample was used at its original size. */
  sampleScale: number;
  colorCount: number;
};
