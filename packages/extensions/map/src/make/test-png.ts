// SPDX-License-Identifier: GPL-3.0-or-later

// For the tests: reads the pictures png.ts writes. Not part of the program.

import { crc32, inflateSync } from "node:zlib";
import { expect } from "vitest";

/** Reads a file of one byte a pixel by the letter of the standard: the pixels and the chunks. */
export function readPng(bytes: Uint8Array): {
  width: number;
  height: number;
  pixels: Uint8Array;
  chunks: Map<string, Uint8Array>;
} {
  const file = Buffer.from(bytes);
  expect(file.subarray(0, 8).toString("latin1")).toBe("\x89PNG\r\n\x1a\n");
  const chunks = new Map<string, Uint8Array>();
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    const name = file.subarray(at + 4, at + 8).toString("latin1");
    const data = file.subarray(at + 8, at + 8 + length);
    expect(file.readUInt32BE(at + 8 + length), name).toBe(
      crc32(file.subarray(at + 4, at + 8 + length)),
    );
    chunks.set(name, new Uint8Array(data));
    at += 12 + length;
  }
  const header = Buffer.from(chunks.get("IHDR")!);
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const rows = inflateSync(chunks.get("IDAT")!);
  expect(rows).toHaveLength(height * (width + 1));
  const pixels = new Uint8Array(width * height);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (width + 1)]!;
    for (let x = 0; x < width; x++) {
      const a = x > 0 ? pixels[y * width + x - 1]! : 0;
      const b = y > 0 ? pixels[(y - 1) * width + x]! : 0;
      const c = x > 0 && y > 0 ? pixels[(y - 1) * width + x - 1]! : 0;
      const by = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter]!;
      pixels[y * width + x] = rows[y * (width + 1) + 1 + x]! + by;
    }
  }
  return { width, height, pixels, chunks };
}
