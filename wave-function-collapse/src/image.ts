import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { decode } from "jpeg-js";
import { PNG } from "pngjs";
import type { ImageSource } from "./types";

export type RgbaImage = {
  width: number;
  height: number;
  data: Uint8Array;
};

export function readImage(source: ImageSource): RgbaImage {
  const bytes = typeof source === "string" ? readFileSync(source) : toBuffer(source);
  if (isPng(bytes)) return decodePng(bytes);
  if (isJpeg(bytes)) return decodeJpeg(bytes);
  throw new Error("Image must be a PNG or JPEG");
}

export function decodePng(bytes: Buffer): RgbaImage {
  const png = PNG.sync.read(bytes);
  return {
    width: png.width,
    height: png.height,
    data: Uint8Array.from(png.data),
  };
}

export function encodePng(rgba: Uint8Array, width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  png.data.set(rgba);
  return PNG.sync.write(png);
}

export function writePngFile(path: string, png: Buffer) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, png);
}

export function scaleNearest(
  rgba: Uint8Array,
  width: number,
  height: number,
  scale: number,
): { data: Uint8Array; width: number; height: number } {
  if (scale === 1) return { data: rgba, width, height };
  const scaledWidth = width * scale;
  const scaledHeight = height * scale;
  const data = new Uint8Array(scaledWidth * scaledHeight * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 4;
      paintBlock(data, scaledWidth, x * scale, y * scale, scale, rgba, source);
    }
  }
  return { data, width: scaledWidth, height: scaledHeight };
}

function paintBlock(
  dest: Uint8Array,
  destWidth: number,
  originX: number,
  originY: number,
  scale: number,
  source: Uint8Array,
  sourceOffset: number,
) {
  const r = source[sourceOffset];
  const g = source[sourceOffset + 1];
  const b = source[sourceOffset + 2];
  const a = source[sourceOffset + 3];
  for (let y = 0; y < scale; y++) {
    for (let x = 0; x < scale; x++) {
      const offset = ((originY + y) * destWidth + originX + x) * 4;
      dest[offset] = r;
      dest[offset + 1] = g;
      dest[offset + 2] = b;
      dest[offset + 3] = a;
    }
  }
}

function decodeJpeg(bytes: Buffer): RgbaImage {
  const decoded = decode(bytes, {
    useTArray: true,
    formatAsRGBA: true,
    maxMemoryUsageInMB: 512,
  });
  return {
    width: decoded.width,
    height: decoded.height,
    data: decoded.data,
  };
}

function toBuffer(source: Uint8Array): Buffer {
  if (Buffer.isBuffer(source)) return source;
  return Buffer.from(source.buffer, source.byteOffset, source.byteLength);
}

function isPng(bytes: Buffer): boolean {
  return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

function isJpeg(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
