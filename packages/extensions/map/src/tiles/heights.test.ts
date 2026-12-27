// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type { Tile } from "./grid.ts";
import { TILE_SIDE, TileHeights, openHeightTile } from "./heights.ts";
import { heightTile } from "./test-tiles.ts";

const Z = 6;
const SIDE = 2 ** Z * TILE_SIDE;
/** The place in the middle of a pixel of the level. */
const placeOf = (x: number, y: number): [longitude: number, latitude: number] => [
  ((x + 0.5) / SIDE - 0.5) * 360,
  (Math.atan(Math.sinh((0.5 - (y + 0.5) / SIDE) * 2 * Math.PI)) * 180) / Math.PI,
];
const tile = (
  x: number,
  y: number,
  height: (x: number, y: number) => number,
): [Tile, Float32Array] => [
  { z: Z, x, y },
  Float32Array.from({ length: TILE_SIDE ** 2 }, (_, i) =>
    height(i % TILE_SIDE, Math.floor(i / TILE_SIDE)),
  ),
];
const sea = { at: () => -1 };

describe("a tile of heights", () => {
  it("is read in metres", () => {
    const heights = openHeightTile(heightTile((x, y) => x + 2 * y))!;
    expect(heights).toHaveLength(TILE_SIDE ** 2);
    expect(heights[8 * TILE_SIDE + 5]).toBe(21);
  });

  it("with heights no place has is no tile", () => {
    // Red is 128 for the sea: anything else is a mountain of thousands of metres.
    const file = heightTile(() => 0);
    expect(openHeightTile(file)).not.toBeNull();
    expect(openHeightTile(file.subarray(0, 60))).toBeNull();
    expect(openHeightTile(new TextEncoder().encode("Tile not found"))).toBeNull();
  });
});

describe("the heights of a level of tiles", () => {
  // One slope over both, and over the edge between them.
  const field = new TileHeights(
    Z,
    [tile(33, 20, (x, y) => x + y), tile(34, 20, (x, y) => 512 + x + y)],
    40,
    sea,
  );

  it("are those of the pixels, and between them", () => {
    const [x, y] = [33 * 512, 20 * 512];
    expect(field.at(...placeOf(x + 100, y + 50))).toBeCloseTo(150, 3);
    expect(field.at(...placeOf(x + 100.5, y + 50))).toBeCloseTo(150.5, 3);
    expect(field.at(...placeOf(x + 100, y + 50.25))).toBeCloseTo(150.25, 2);
    // Over the edge from one tile to the next.
    for (const away of [-1, -0.75, -0.5, -0.25, 0])
      expect(field.at(...placeOf(x + 512 + away, y + 50))).toBeCloseTo(562 + away, 3);
    expect(field.cell).toBeCloseTo((360 / SIDE) * Math.cos((40 * Math.PI) / 180), 9);
  });

  it("are those beside where there is no tile", () => {
    expect(field.at(...placeOf(36 * 512, 20 * 512 + 9))).toBe(-1);
    expect(field.at(0, 88)).toBe(-1);
    expect(field.at(0, -90)).toBe(-1);
    // Half a pixel from the edge there is one tile, and no other.
    const edge = field.at(...placeOf(33 * 512 - 0.4, 20 * 512 + 9));
    expect(Math.abs(edge - 9)).toBeLessThanOrEqual(1);
  });

  it("go on over the date line", () => {
    const both = new TileHeights(
      Z,
      [tile(63, 20, (x) => x - 512), tile(0, 20, (x) => x)],
      40,
      sea,
    );
    for (const x of [SIDE - 2, SIDE - 1.5, SIDE - 1, SIDE - 0.5, SIDE, SIDE + 1.5]) {
      const [longitude, latitude] = placeOf(x, 20 * 512 + 30);
      expect(both.at(longitude, latitude)).toBeCloseTo(x - SIDE, 3);
      expect(both.at(longitude - 360, latitude)).toBeCloseTo(x - SIDE, 3);
    }
  });
});
