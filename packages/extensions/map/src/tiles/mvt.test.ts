// SPDX-License-Identifier: GPL-3.0-or-later

// The reader of vector tiles (docs/adr/0089-details-for-a-map.md), on tiles written here:
// what is in them, and that it takes whatever it is given.

import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readVectorTile, unpacked } from "./mvt.ts";
import { smallCountry, tileOf, vectorTile } from "./test-vector.ts";

const TOWN = {
  type: "point",
  id: 2 ** 40 + 1,
  tags: { name: "Ålesund", rank: -3, isOld: true, share: 0.25 },
  parts: [[10, 4000]],
} as const;
const FILE = vectorTile([
  { name: "place", features: [TOWN] },
  {
    name: "water",
    features: [
      {
        type: "area",
        parts: [
          [0, 0, 100, 0, 100, 100, 0, 100],
          [20, 20, 20, 40, 40, 40],
        ],
      },
      { type: "line", parts: [[-5, 7, 9000, -3, 12, 12]] },
    ],
  },
]);
const ALL = new Set(["place", "water"]);

describe("a vector tile", () => {
  it("is points, lines and areas with what they say of themselves", () => {
    const [place, water] = readVectorTile(FILE, ALL)!;
    const [town] = place!.features;
    expect([place!.name, place!.extent]).toEqual(["place", 4096]);
    expect([town!.type, town!.id, town!.parts()]).toEqual([
      "point",
      2 ** 40 + 1,
      [[10, 4000]],
    ]);
    expect(
      ["name", "rank", "isOld", "share", "none"].map((key) => town!.tag(key)),
    ).toEqual(["Ålesund", -3, true, 0.25, undefined]);
    const [lake, river] = water!.features;
    // The last point of a ring is not the first again.
    expect(lake!.parts()).toEqual([
      [0, 0, 100, 0, 100, 100, 0, 100],
      [20, 20, 20, 40, 40, 40],
    ]);
    expect([river!.id, river!.tag("name")]).toEqual([null, undefined]);
    expect(river!.parts()).toEqual([[-5, 7, 9000, -3, 12, 12]]);
  });

  it("is read for the layers that are wanted", () => {
    expect(readVectorTile(FILE, new Set(["water"]))!.map(({ name }) => name)).toEqual([
      "water",
    ]);
    expect(readVectorTile(FILE, new Set())).toEqual([]);
    expect(readVectorTile(new Uint8Array(0), ALL)).toEqual([]);
  });

  it("is taken as it is, whatever it is", () => {
    const text = new TextEncoder().encode("<html>Not found</html>");
    expect(readVectorTile(text, ALL)).toBeNull();
    /** Reads all there is of it. */
    const readAll = (bytes: Uint8Array): number => {
      let points = 0;
      for (const { features } of readVectorTile(bytes, ALL) ?? [])
        for (const feature of features) {
          for (const key of ["name", "rank", "share"]) feature.tag(key);
          for (const part of feature.parts()) points += part.length / 2;
        }
      return points;
    };
    // Cut short, and with every byte another.
    for (let i = 0; i < FILE.length; i++) {
      expect(readAll(FILE.slice(0, i))).toBeLessThan(20);
      for (const byte of [0, 1, 127, 128, 255]) {
        const bytes = FILE.slice();
        bytes[i] = byte;
        // Never more points than there are bytes for.
        expect(readAll(bytes)).toBeLessThan(FILE.length);
      }
    }
    // A command that says it is followed by as many points as there can be.
    const many = vectorTile([
      { name: "water", features: [{ type: "line", parts: [[1, 1, 2, 2]] }] },
    ]);
    const at = many.lastIndexOf(8 + 2);
    many.set([0xff, 0xff], at);
    expect(readAll(many)).toBeLessThan(many.length);
    // Places as far off as numbers go.
    const far = vectorTile([
      { name: "water", features: [{ type: "line", parts: [[1, 1, 2 ** 45, 2]] }] },
    ]);
    expect(readVectorTile(far, ALL)![0]!.features[0]!.parts()).toEqual([]);
    // Something random.
    let seed = 7;
    const next = (): number => (seed = (seed * 48271) % 2147483647);
    for (let n = 0; n < 200; n++)
      expect(readAll(Uint8Array.from({ length: 300 }, () => next() & 255))).toBeLessThan(
        300,
      );
  });

  it("may be packed, but not to fill the memory", async () => {
    const packed = new Uint8Array(gzipSync(FILE));
    expect(await unpacked(FILE, 10_000)).toEqual(FILE);
    expect(await unpacked(packed, 10_000)).toEqual(FILE);
    expect(await unpacked(packed, FILE.length - 1)).toBeNull();
    expect(await unpacked(packed.slice(0, 60), 10_000)).toBeNull();
    const bomb = new Uint8Array(gzipSync(new Uint8Array(50_000_000)));
    expect(bomb.length).toBeLessThan(100_000);
    expect(await unpacked(bomb, 1_000_000)).toBeNull();
  });

  it("has what there is of a small country in it", () => {
    const things = smallCountry([10, 60]);
    // The tile the town is in.
    const tile = { z: 9, x: 270, y: 148 };
    const layers = readVectorTile(
      tileOf(tile, things),
      new Set(things.map(({ layer }) => layer)),
    )!;
    expect(layers.map(({ name }) => name)).toContain("transportation");
  });
});
