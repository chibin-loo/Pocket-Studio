// Turns pixel art that Claude writes as text into real PNG pictures.

import { crc32, deflateSync } from "node:zlib";
import { RobloxError } from "./roblox.ts";

/** A sprite as Claude draws it: one text character for each pixel. */
export interface Sprite {
  name: string;
  /** The color of each character, such as { "R": "#ff0000" }. "." is always see-through. */
  palette: Record<string, string>;
  /** The rows of the picture, from top to bottom. */
  rows: string[];
}

interface Pixels {
  width: number;
  height: number;
  /** Red, green, blue and opacity of each pixel, from 0 to 255. */
  data: Uint8Array;
}

export const MAX_SPRITE_SIZE = 64;
const PREVIEW_SIZE = 128;
const PREVIEW_BACKGROUND = 128; // gray, so that both dark and light outlines show up

/** Reads the drawing. Mistakes are all named at once, so that one more try is enough. */
export function readSprite({ name, palette, rows }: Sprite): Pixels {
  const problems: string[] = [];
  const colors = new Map<string, number[]>([[".", [0, 0, 0, 0]]]);
  for (const [key, color] of Object.entries(palette)) {
    const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
    if ([...key].length !== 1 || key === ".") problems.push(`"${key}" can't be a palette key: use one character other than "."`);
    else if (!hex) problems.push(`"${color}" is not a color such as #ff0000`);
    else colors.set(key, (hex[1]! + (hex[2] ?? "ff")).match(/../g)!.map((part) => parseInt(part, 16)));
  }

  const lines = rows.map((row) => [...row]);
  const height = lines.length;
  const width = lines[0]?.length ?? 0;
  if (width < 1 || width > MAX_SPRITE_SIZE || height > MAX_SPRITE_SIZE) {
    problems.push(`it is ${width}x${height} pixels, but must be from 1x1 to ${MAX_SPRITE_SIZE}x${MAX_SPRITE_SIZE}`);
  }
  const unknown = new Set<string>();
  lines.forEach((line, index) => {
    if (line.length !== width) problems.push(`row ${index + 1} has ${line.length} characters, but row 1 has ${width}`);
    for (const pixel of line) if (!colors.has(pixel)) unknown.add(pixel);
  });
  if (unknown.size > 0) problems.push(`these characters are not in the palette: ${[...unknown].join(" ")}`);
  if (problems.length > 0) {
    throw new RobloxError(`The sprite "${name}" has mistakes, so nothing was uploaded: ${problems.slice(0, 20).join("; ")}.`);
  }
  const data = new Uint8Array(width * height * 4);
  lines.flat().forEach((pixel, index) => data.set(colors.get(pixel)!, index * 4));
  return { width, height, data };
}

/** A bigger copy on a gray background, so that Claude can see what it drew. */
export function previewOf({ width, height, data }: Pixels): Pixels {
  const scale = Math.max(1, Math.floor(PREVIEW_SIZE / Math.max(width, height)));
  const preview = { width: width * scale, height: height * scale, data: new Uint8Array(width * height * scale * scale * 4) };
  // Cloudflare's free plan allows little processing time, so this fills whole pixels and
  // copies whole rows instead of going through every color of every pixel.
  const pixels = new Uint32Array(preview.data.buffer);
  const color = new Uint8Array(4);
  const colorAsPixel = new Uint32Array(color.buffer);
  color[3] = 255;
  for (let y = 0; y < height; y++) {
    const start = y * scale * preview.width;
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const opacity = data[from + 3]! / 255;
      for (let part = 0; part < 3; part++) color[part] = data[from + part]! * opacity + PREVIEW_BACKGROUND * (1 - opacity);
      pixels.fill(colorAsPixel[0]!, start + x * scale, start + (x + 1) * scale);
    }
    for (let copy = 1; copy < scale; copy++) pixels.copyWithin(start + copy * preview.width, start, start + preview.width);
  }
  return preview;
}

/** Writes a PNG file. Format: https://www.w3.org/TR/png-3/ */
export function toPng({ width, height, data }: Pixels): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6], 8); // 8 bits for each of red, green, blue and opacity

  // Every row starts with a 0, which means that it is stored without a filter.
  const rowLength = width * 4;
  const lines = new Uint8Array((rowLength + 1) * height);
  for (let y = 0; y < height; y++) lines.set(data.subarray(y * rowLength, (y + 1) * rowLength), y * (rowLength + 1) + 1);

  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(lines)),
    chunk("IEND", new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let position = 0;
  for (const part of parts) {
    png.set(part, position);
    position += part.length;
  }
  return png;
}

/** One part of a PNG file: its length, type and content, then a checksum. */
function chunk(type: string, content: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(content.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, content.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(content, 8);
  view.setUint32(content.length + 8, crc32(bytes.subarray(4, content.length + 8)));
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}
