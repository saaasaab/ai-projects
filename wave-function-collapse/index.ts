import { analyzeImage } from "./src/wfc";
import type { WaveFunctionCollapseOptions, WaveFunctionCollapseResult } from "./src/types";

export { analyzeImage } from "./src/wfc";
export { DIRECTIONS } from "./src/types";
export type { WaveModel } from "./src/wfc";
export type {
  AdjacencyRules,
  AnalyzeOptions,
  Direction,
  GenerateOptions,
  Generation,
  ImageSource,
  Rgba,
  Sprite,
  WaveFunctionCollapseOptions,
  WaveFunctionCollapseResult,
} from "./src/types";

/**
 * Learn sprites and adjacency from an image, then collapse a new image.
 *
 * Call `analyzeImage` first when you want to inspect the sprites and rules,
 * or generate more than once from the same sample.
 *
 * @example
 * const learned = analyzeImage("map.jpg", { colors: 16 });
 * learned.sprites;
 * learned.rules.right[0];
 * learned.generate({ width: 128, height: 128, seed: 1, outputPath: "generated.png" });
 */
export default function waveFunctionCollapse(options: WaveFunctionCollapseOptions): WaveFunctionCollapseResult {
  const learned = analyzeImage(options.image, options);
  const generated = learned.generate(options);
  return {
    png: generated.png,
    width: generated.width,
    height: generated.height,
    gridWidth: generated.gridWidth,
    gridHeight: generated.gridHeight,
    pixelScale: generated.pixelScale,
    seed: generated.seed,
    attempts: generated.attempts,
    cells: generated.cells,
    palette: learned.palette,
    sprites: learned.sprites,
    rules: learned.rules,
    patternSize: learned.patternSize,
    sampleWidth: learned.sampleWidth,
    sampleHeight: learned.sampleHeight,
    sampleScale: learned.sampleScale,
    colorCount: learned.colorCount,
  };
}
