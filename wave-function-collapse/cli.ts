import { writePngFile } from "./src/image";
import { runSelfTest } from "./src/selfTest";
import type { AdjacencyRules, Direction } from "./src/types";
import { DIRECTIONS } from "./src/types";
import { analyzeImage } from "./src/wfc";

const argv = process.argv.slice(2);

if (argv.includes("--self-test")) {
  runSelfTest();
  console.log("self-test passed");
  process.exit(0);
}

if (argv.includes("--help") || argv.length === 0) {
  console.log(`Usage: tsx cli.ts <input.png|jpg> <output.png> [options]

Options:
  --width <px>          Collapse width in pixels (default 128)
  --height <px>         Collapse height in pixels (default 128)
  --pattern-size <n>    Sprite size. 3 keeps small shapes; 2 is finer texture (default 3)
  --colors <n>          Palette size. Omit to choose automatically.
  --symmetry <1|2|4|8>  Also learn mirrors and rotations (default 1)
  --seed <n>
  --weight-power <n>    How strongly common sprites win. 1 is frequency, 0 is uniform (default 0.5)
  --attempts <n>        Restarts after a contradiction (default 8)
  --pixel-scale <n>     Nearest-neighbor enlarge the PNG (default 1)
  --periodic-input
  --periodic-output
  --sample <path>       Write the indexed sample the sprites came from
  --sprites <path>      Write a sheet of every learned sprite
  --sprite-scale <n>    Sprite sheet pixel scale (default 6)
`);
  process.exit(argv.includes("--help") ? 0 : 1);
}

const input = positional(argv)[0];
const output = positional(argv)[1];
if (!input || !output) {
  throw new Error("Pass an input image and an output PNG path. Try --help.");
}

const width = takeNumber(argv, "--width") ?? 128;
const height = takeNumber(argv, "--height") ?? 128;
const patternSize = takeNumber(argv, "--pattern-size");
const colors = takeNumber(argv, "--colors");
const seed = takeNumber(argv, "--seed");
const attempts = takeNumber(argv, "--attempts");
const weightPower = takeNumber(argv, "--weight-power");
const pixelScale = takeNumber(argv, "--pixel-scale");
const spriteScale = takeNumber(argv, "--sprite-scale") ?? 6;
const symmetry = readSymmetry(takeNumber(argv, "--symmetry"));

const started = Date.now();
const learned = analyzeImage(input, {
  patternSize,
  colors,
  symmetry,
  periodicInput: argv.includes("--periodic-input"),
});
const analyzedSeconds = (Date.now() - started) / 1000;
const generated = learned.generate({
  width,
  height,
  seed,
  maxAttempts: attempts,
  weightPower,
  pixelScale,
  periodicOutput: argv.includes("--periodic-output"),
  outputPath: output,
});

const samplePath = takeString(argv, "--sample");
if (samplePath) writePngFile(samplePath, learned.samplePng());
const spritesPath = takeString(argv, "--sprites");
if (spritesPath) writePngFile(spritesPath, learned.spriteSheetPng(spriteScale));

console.log(
  [
    `sample ${learned.sampleWidth}x${learned.sampleHeight} scale ${learned.sampleScale}`,
    `palette ${learned.colorCount}`,
    `sprites ${learned.sprites.length}`,
    `mean neighbors ${meanDegree(learned.rules).toFixed(1)}`,
    `grid ${generated.gridWidth}x${generated.gridHeight}`,
    `png ${generated.width}x${generated.height}`,
    `attempts ${generated.attempts}`,
    `seed ${generated.seed}`,
    `analyzed in ${analyzedSeconds.toFixed(1)}s`,
    `finished in ${((Date.now() - started) / 1000).toFixed(1)}s`,
    `wrote ${output}`,
  ].join("\n"),
);

function positional(args: string[]): string[] {
  const values: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--periodic-input" || arg === "--periodic-output") continue;
    if (arg.startsWith("--")) {
      i += 1;
      continue;
    }
    values.push(arg);
  }
  return values;
}

function takeNumber(args: string[], flag: string): number | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value)) throw new Error(`Expected a number after ${flag}`);
  return value;
}

function takeString(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Expected a value after ${flag}`);
  return value;
}

function readSymmetry(value: number | undefined): 1 | 2 | 4 | 8 | undefined {
  if (value === undefined) return undefined;
  if (value === 1 || value === 2 || value === 4 || value === 8) return value;
  throw new Error("symmetry must be 1, 2, 4, or 8");
}

function meanDegree(rules: AdjacencyRules): number {
  let total = 0;
  let count = 0;
  for (const direction of DIRECTIONS) {
    total += degree(rules, direction);
    count += rules[direction].length;
  }
  if (count === 0) return 0;
  return total / count;
}

function degree(rules: AdjacencyRules, direction: Direction): number {
  let total = 0;
  for (const neighbors of rules[direction]) total += neighbors.length;
  return total;
}
