// SPDX-License-Identifier: GPL-3.0-or-later

// Lossless WebP read to the number (docs/adr/0088-finer-heights.md): small pictures of
// numbers made up for this, written by Google's own library in ways that between them use
// all of the format; and files that are not what they should be.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { heightTile } from "./test-tiles.ts";
import { readWebp, type Pixels } from "./webp.ts";

const file = async (name: string): Promise<Uint8Array> =>
  new Uint8Array(await readFile(new URL(`./fixtures/${name}.webp`, import.meta.url)));
const any = (): boolean => true;

/** The first digits of the checksum of the numbers, red, green, blue and opacity in turn. */
function sum({ argb }: Pixels): string {
  const bytes = new Uint8Array(4 * argb.length);
  for (const [i, pixel] of argb.entries())
    bytes.set([pixel >>> 16, pixel >>> 8, pixel, pixel >>> 24], 4 * i);
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

/** With the checksums of the numbers the files were written from. */
const FILES = [
  // A part of it transparent.
  ["clear", 24, 18, "ed60c376933b9414"],
  ["flat", 512, 512, "efdb7d4e10440aa0"],
  // Several sets of codes, copies from near and far, a cache of colours, and all the ways
  // to expect a pixel from those beside it: these and the next.
  ["heights", 160, 120, "07257f80df8ab3a8"],
  ["photo", 96, 96, "1b791df1ced2530a"],
  // Numbers in a list of 2, 4, 13 and 200 colours: eight, four, two and one to a pixel.
  ["list2", 61, 40, "ce4dd73371946041"],
  ["list4", 61, 40, "86339ac8bac7f11b"],
  ["list13", 61, 40, "9d3601b12b65c7ce"],
  ["list200", 90, 40, "92487249e7f638f3"],
  ["mixed", 130, 90, "69d5397e24d0eaae"],
  ["noise", 40, 30, "b96ce37eb5a9a3c8"],
] as const;

describe("a lossless WebP file", () => {
  it.each(FILES)("%s is read to the number", async (name, width, height, numbers) => {
    const picture = readWebp(await file(name), any);
    expect(picture).toMatchObject({ width, height });
    expect(sum(picture!)).toBe(numbers);
  });

  it("has the numbers that the tests' own writer gave it", () => {
    const height = (x: number, y: number): number => (x * 5 + y * 3) % 2048;
    const { argb } = readWebp(heightTile(height), any)!;
    // The same for four rows at a time.
    for (const [x, y] of [
      [0, 0],
      [511, 0],
      [3, 4],
      [200, 300],
      [511, 508],
    ] as const)
      expect(argb[y * 512 + x]! & 0xffffff).toBe((32768 + height(x, y)) * 256);
    expect(argb[7 * 512 + 3]).toBe(argb[4 * 512 + 3]);
  });

  it("of another size is not read at all", async () => {
    const asked: number[][] = [];
    const isExpected = (...size: number[]): boolean => {
      asked.push(size);
      return false;
    };
    expect(readWebp(await file("heights"), isExpected)).toBeNull();
    expect(asked).toEqual([[160, 120]]);
  });

  it("that is something else is no picture", () => {
    const text = (words: string): Uint8Array => new TextEncoder().encode(words);
    for (const bytes of [
      new Uint8Array(0),
      text("Tile not found"),
      text("<!doctype html><title>Sign in</title>"),
      text("RIFF\u0010\0\0\0WEBPVP8 \u0004\0\0\0lossy"),
      text("RIFF\u0010\0\0\0WEBPVP8L"),
    ])
      expect(readWebp(bytes, any)).toBeNull();
  });

  it("that is damaged or cut short never throws, and takes no longer than a whole one", async () => {
    const whole = await Promise.all(["heights", "photo", "list13", "clear"].map(file));
    // The same damage in every run.
    let seed = 1;
    const random = (below: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % below;
    };
    let unread = 0;
    for (let i = 0; i < 1500; i++) {
      const bytes = whole[i % whole.length]!.slice();
      // Mostly near the start, where the codes are.
      for (let n = 0; n <= i % 5; n++)
        bytes[20 + random(i % 3 === 0 ? bytes.length - 20 : 60)] = random(256);
      const part = i % 4 === 0 ? bytes.subarray(0, random(bytes.length)) : bytes;
      if (readWebp(part, (w, h) => w * h <= 512 * 512) === null) unread++;
    }
    expect(unread).toBeGreaterThan(500);
  });
});
