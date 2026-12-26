// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { writePng } from "./png.ts";
import { readPng } from "./test-png.ts";

describe("a picture written as PNG", () => {
  it("is read back the same, with its colours and how opaque they are", async () => {
    let seed = 5;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const [width, height] of [
      [1, 1],
      [7, 3],
      [64, 40],
    ] as const) {
      // Even slopes, and noise that no filter helps with.
      const pixels = Uint8Array.from({ length: width * height }, (_, i) =>
        i < (width * height) / 2 ? (i % width) * 2 + 40 : 256 * random(),
      );
      const colours = Uint8Array.from({ length: 1024 }, (_, i) => (i * 7) % 256);
      const read = readPng(await writePng(pixels, width, height, colours));
      expect(read).toMatchObject({ width, height, pixels });
      expect([...read.chunks.keys()]).toEqual(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
      expect([...read.chunks.get("IHDR")!].slice(8)).toEqual([8, 3, 0, 0, 0]);
      const [rgb, opaque] = [read.chunks.get("PLTE")!, read.chunks.get("tRNS")!];
      for (let i = 0; i < 256; i++)
        expect([...rgb.subarray(3 * i, 3 * i + 3), opaque[i]]).toEqual([
          ...colours.subarray(4 * i, 4 * i + 4),
        ]);
    }
  });
});
