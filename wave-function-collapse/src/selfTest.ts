import { decodePng, encodePng } from "./image";
import type { AdjacencyRules, Rgba } from "./types";
import { analyzeImage } from "./wfc";
import waveFunctionCollapse from "../index";

export function runSelfTest() {
  testSolidColor();
  testStripes();
  testPeriodicStripes();
  testAdjacencyAndRules();
}

function testSolidColor() {
  const png = fill(6, 6, [220, 30, 30, 255]);
  const learned = analyzeImage(png, { patternSize: 2 });
  assert(learned.sprites.length === 1, "a solid image should learn one sprite");
  assert(learned.rules.right[0].includes(0), "the solid sprite should allow itself on the right");
  const generated = learned.generate({ width: 8, height: 8, seed: 1 });
  const image = decodePng(generated.png);
  for (let i = 0; i < image.width * image.height; i++) {
    assert(sameColor(image.data, i, [220, 30, 30, 255]), "solid output should stay red");
  }
  const viaDefault = waveFunctionCollapse({
    image: png,
    width: 4,
    height: 4,
    patternSize: 2,
    seed: 2,
  });
  assert(viaDefault.sprites.length === 1, "the default export should learn the same solid sprite");
  assert(viaDefault.attempts >= 1, "generation should report how many attempts it used");
}

function testStripes() {
  const learned = analyzeImage(stripes(8, 8), { patternSize: 2 });
  assert(learned.sprites.length === 2, "two-row stripes should learn two sprites");
  assertRulesAreSymmetric(learned.rules);
  const generated = learned.generate({ width: 10, height: 10, seed: 3 });
  assert(generated.cells[0] >= 0, "the top-left cell should collapse to a sprite");
  assert(generated.cells[generated.gridWidth - 1] === -1, "the right edge is filled from its neighbor");
  assertAlternatingRows(generated.png, learned.palette);
}

function testPeriodicStripes() {
  const learned = analyzeImage(stripes(8, 8), { patternSize: 2 });
  const generated = learned.generate({
    width: 10,
    height: 10,
    seed: 4,
    periodicOutput: true,
  });
  for (let i = 0; i < generated.cells.length; i++) {
    assert(generated.cells[i] >= 0, "periodic output should choose a sprite in every cell");
  }
  assertAlternatingRows(generated.png, learned.palette);
}

function testAdjacencyAndRules() {
  const learned = analyzeImage(patch(), { patternSize: 2, colors: 4 });
  assertRulesAreSymmetric(learned.rules);
  const generated = learned.generate({ width: 12, height: 12, seed: 5 });
  const width = generated.gridWidth;
  const height = generated.gridHeight;
  const n = learned.patternSize;
  const open = (x: number, y: number) => x + n <= width && y + n <= height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!open(x, y)) continue;
      const sprite = generated.cells[x + y * width];
      if (open(x + 1, y)) {
        const right = generated.cells[x + 1 + y * width];
        assert(learned.rules.right[sprite].includes(right), "a right neighbor broke the learned rules");
      }
      if (open(x, y + 1)) {
        const below = generated.cells[x + (y + 1) * width];
        assert(learned.rules.down[sprite].includes(below), "a lower neighbor broke the learned rules");
      }
    }
  }
  const image = decodePng(generated.png);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x >= width - n + 1 ? n - 1 : 0;
      const dy = y >= height - n + 1 ? n - 1 : 0;
      const sprite = learned.sprites[generated.cells[x - dx + (y - dy) * width]];
      const color = learned.palette[sprite.pixels[dx + dy * n]];
      assert(sameColor(image.data, x + y * width, color), "a rendered pixel did not match its sprite");
    }
  }
}

function stripes(width: number, height: number): Buffer {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const green = y % 2 === 0;
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      rgba[offset] = green ? 40 : 150;
      rgba[offset + 1] = green ? 170 : 90;
      rgba[offset + 2] = green ? 40 : 40;
      rgba[offset + 3] = 255;
    }
  }
  return encodePng(rgba, width, height);
}

function patch(): Buffer {
  const width = 6;
  const height = 6;
  const colors: Rgba[] = [
    [200, 40, 40, 255],
    [40, 160, 60, 255],
    [40, 80, 200, 255],
  ];
  const ids = [
    0, 0, 0, 1, 1, 2, 0, 0, 1, 1, 2, 2, 0, 1, 1, 2, 2, 2, 1, 1, 2, 2, 2, 0, 1, 2, 2, 2, 0, 0, 2, 2, 2, 0, 0, 0,
  ];
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < ids.length; i++) {
    const color = colors[ids[i]];
    rgba[i * 4] = color[0];
    rgba[i * 4 + 1] = color[1];
    rgba[i * 4 + 2] = color[2];
    rgba[i * 4 + 3] = color[3];
  }
  return encodePng(rgba, width, height);
}

function fill(width: number, height: number, color: Rgba): Buffer {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = color[0];
    rgba[i * 4 + 1] = color[1];
    rgba[i * 4 + 2] = color[2];
    rgba[i * 4 + 3] = color[3];
  }
  return encodePng(rgba, width, height);
}

function assertAlternatingRows(png: Buffer, palette: Rgba[]) {
  const image = decodePng(png);
  const rowColor = (y: number) => [image.data[y * image.width * 4], image.data[y * image.width * 4 + 1], image.data[y * image.width * 4 + 2]];
  for (let y = 0; y < image.height; y++) {
    const first = rowColor(y);
    for (let x = 0; x < image.width; x++) {
      const offset = (y * image.width + x) * 4;
      assert(image.data[offset] === first[0] && image.data[offset + 1] === first[1], "a stripe row should be one color");
    }
    const known = palette.some((color) => color[0] === first[0] && color[1] === first[1] && color[2] === first[2]);
    assert(known, "a stripe pixel used a color that was not in the sample");
    if (y === 0) continue;
    const previous = rowColor(y - 1);
    assert(previous[0] !== first[0] || previous[1] !== first[1], "stripe rows should alternate");
  }
}

function assertRulesAreSymmetric(rules: AdjacencyRules) {
  assertOpposite(rules, "right", "left");
  assertOpposite(rules, "left", "right");
  assertOpposite(rules, "down", "up");
  assertOpposite(rules, "up", "down");
}

function assertOpposite(rules: AdjacencyRules, direction: "left" | "down" | "right" | "up", opposite: "left" | "down" | "right" | "up") {
  for (let sprite = 0; sprite < rules[direction].length; sprite++) {
    for (const neighbor of rules[direction][sprite]) {
      assert(rules[opposite][neighbor].includes(sprite), `${direction} rules should mirror ${opposite} rules`);
    }
  }
}

function sameColor(data: Uint8Array, pixel: number, color: Rgba): boolean {
  const offset = pixel * 4;
  return data[offset] === color[0] && data[offset + 1] === color[1] && data[offset + 2] === color[2] && data[offset + 3] === color[3];
}

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}
