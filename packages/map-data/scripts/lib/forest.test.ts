// SPDX-License-Identifier: GPL-3.0-or-later

// From pictures of the land cover to forest that ends at the shore.

import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { type Edge, edgesWhere, polygonsWithHoles } from "./clip.ts";
import { Contour, type Rings } from "./contour.ts";
import { STEPS } from "./grid.ts";
import { readColours } from "./land-cover.ts";
import { readIndexedPng } from "./png.ts";
import { type PolygonRefs, polygonsOf, ringPoints } from "./topology.ts";

/** Numbers that look random and are the same every time. */
function numbers(seed: number): () => number {
  let last = seed;
  return () => {
    last = (last * 1_103_515_245 + 12_345) % 2_147_483_648;
    return last / 2_147_483_648;
  };
}

/** How many lines with an area on the right a place is inside, counted from the pole. */
function depth(edges: Iterable<Edge>, x: number, y: number): number {
  let found = 0;
  for (const edge of edges) {
    for (let i = 1; i < edge.length; i++) {
      const turn = (value: number): number =>
        value - STEPS * Math.floor(value / STEPS + 0.5);
      const from = turn(edge[i - 1]![0] - x);
      const step = turn(edge[i]![0] - edge[i - 1]![0]);
      if (from > 0 === from + step > 0) continue;
      const height = edge[i - 1]![1] - (from / step) * (edge[i]![1] - edge[i - 1]![1]);
      if (height > y) found += step > 0 ? 1 : -1;
    }
  }
  return found;
}

const edgesOf = ({ xs, ys, starts }: Rings): Edge[] =>
  starts
    .slice(1)
    .map((end, i) =>
      Array.from({ length: end - starts[i]! }, (_, n) => [
        xs[starts[i]! + n]!,
        ys[starts[i]! + n]!,
      ]),
    );

function randomRings(seed: number, width: number, rows: number, first: number) {
  const next = numbers(seed);
  const grid = Array.from({ length: rows }, () =>
    Float32Array.from({ length: width }, next),
  );
  const contour = new Contour(width, first);
  for (const row of grid) contour.push(row);
  return { grid, edges: edgesOf(contour.finish()) };
}

describe("lines round what is over one half", () => {
  it("have every such place on their right, and no other", () => {
    const { grid, edges } = randomRings(1, 60, 20, 5);
    const cell = STEPS / 60;
    for (const edge of edges) expect(edge[0]).toEqual(edge.at(-1));
    for (const [y, row] of grid.entries()) {
      for (const [x, share] of row.entries()) {
        const place = [-STEPS / 2 + (x + 0.5) * cell, STEPS / 4 - (y + 5.5) * cell];
        expect(depth(edges, place[0]!, place[1]!)).toBe(share > 0.5 ? 1 : 0);
      }
    }
  });

  it("go on across the date line", () => {
    const contour = new Contour(36, 9);
    const row = new Float32Array(36);
    row[0] = 1;
    row[35] = 1;
    contour.push(row);
    expect(edgesOf(contour.finish())).toHaveLength(1);
  });
});

const square = (west: number, south: number, size: number): Edge => [
  [west, south],
  [west, south + size],
  [west + size, south + size],
  [west + size, south],
  [west, south],
];

describe("forest on land and not in a lake", () => {
  it("is right wherever one looks", () => {
    const [land, lakes, forest] = [2, 3, 4].map(
      (seed) => randomRings(seed, 90 - 7 * seed, 30, 6).edges,
    );
    const { points, arcs } = edgesWhere(
      [land!, lakes!, forest!],
      ([isLand, isLake, isForest]) => isLand! && !isLake! && isForest!,
    );
    const found = arcs.map((arc): Edge => {
      const list = arc.right >= 0 ? arc.points : arc.points.toReversed();
      return list.map((point) => [points.xs[point]!, points.ys[point]!]);
    });
    const next = numbers(5);
    let inside = 0;
    for (let i = 0; i < 2000; i++) {
      const x = Math.floor((next() - 0.5) * STEPS) + 0.37;
      const y = Math.floor((next() / 2 - 0.25) * STEPS) + 0.41;
      const isForest =
        depth(land!, x, y) > 0 && depth(lakes!, x, y) <= 0 && depth(forest!, x, y) > 0;
      if (isForest) inside++;
      expect(depth(found, x, y)).toBe(isForest ? 1 : 0);
    }
    expect(inside).toBeGreaterThan(50);
    // The same polygons as the slower way that countries are made with.
    const sorted = (polygons: PolygonRefs[]): string[] =>
      polygons
        .map((polygon) =>
          polygon
            .map((ring) => Math.min(...ringPoints(arcs, ring)))
            .sort((a, b) => a - b)
            .join(),
        )
        .sort();
    expect(sorted(polygonsWithHoles(points, arcs))).toEqual(
      sorted(polygonsOf(points, arcs, (label) => label).get(0)!),
    );
  });

  it("has the points of the shore along the shore", () => {
    const { points, arcs } = edgesWhere(
      [[square(0, 0, 9000)], [square(3000, 3000, 2000)], [square(1000, 1000, 20_000)]],
      ([isLand, isLake, isForest]) => isLand! && !isLake! && isForest!,
    );
    const polygons = polygonsWithHoles(points, arcs);
    expect(polygons).toHaveLength(1);
    const [outer, lake] = polygons[0]!.map((ring) =>
      ringPoints(arcs, ring).map((point) => [points.xs[point], points.ys[point]]),
    );
    expect(outer).toContainEqual([9000, 9000]);
    expect(outer).toContainEqual([1000, 9000]);
    expect(lake).toHaveLength(5);
    for (const corner of square(3000, 3000, 2000)) expect(lake).toContainEqual(corner);
  });
});

/** A picture with a byte per pixel, every row packed after another of PNG's filters. */
function picture(colours: number[], rows: number[][]): Uint8Array {
  const width = rows[0]!.length;
  const plain: number[] = [];
  for (const [y, row] of rows.entries()) {
    const filter = y % 5;
    plain.push(filter);
    for (const [x, pixel] of row.entries()) {
      const left = row[x - 1] ?? 0;
      const up = rows[y - 1]?.[x] ?? 0;
      const corner = x > 0 ? (rows[y - 1]?.[x - 1] ?? 0) : 0;
      const near = [left, up, corner];
      const guess = left + up - corner;
      const paeth = near.toSorted(
        (a, b) => Math.abs(guess - a) - Math.abs(guess - b),
      )[0]!;
      plain.push((pixel - [0, left, up, (left + up) >> 1, paeth][filter]! + 256) % 256);
    }
  }
  const chunk = (type: string, data: Iterable<number>): number[] => {
    const bytes = [...data];
    const length = [24, 16, 8, 0].map((shift) => (bytes.length >> shift) & 255);
    return [...length, ...new TextEncoder().encode(type), ...bytes, 0, 0, 0, 0];
  };
  return Uint8Array.from([
    ...[137, 80, 78, 71, 13, 10, 26, 10],
    ...chunk("IHDR", [0, 0, 0, width, 0, 0, 0, rows.length, 8, 3, 0, 0, 0]),
    ...chunk(
      "PLTE",
      colours.flatMap((colour) => [colour >> 16, (colour >> 8) & 255, colour & 255]),
    ),
    ...chunk("IDAT", zlibSync(Uint8Array.from(plain))),
    ...chunk("IEND", []),
  ]);
}

describe("the pictures of the land cover", () => {
  it("are read whatever way their rows are packed", () => {
    const next = numbers(6);
    const rows = Array.from({ length: 10 }, () =>
      Array.from({ length: 12 }, () => Math.floor(next() * 3)),
    );
    const read = readIndexedPng(picture([0x218a21, 0x86cae3, 0], rows));
    expect(read).toMatchObject({
      width: 12,
      height: 10,
      colours: [0x218a21, 0x86cae3, 0],
    });
    expect([...read.pixels]).toEqual(rows.flat());
  });

  it("are refused when they are damaged or of another kind", () => {
    const good = picture([1, 2], [[0, 1]]);
    expect(() => readIndexedPng(good.subarray(0, 60))).toThrow(/cut short/);
    expect(() => readIndexedPng(new Uint8Array(50))).toThrow(/Not a PNG/);
    expect(() => readIndexedPng(picture([1], [[0, 1]]))).toThrow(/not in its table/);
    const grey = good.slice();
    grey[25] = 0;
    expect(() => readIndexedPng(grey)).toThrow(/colour table/);
  });

  it("get their classes from NASA's table of colours", () => {
    const classes = readColours(
      `<ColorMapEntry rgb="33,138,33" transparent="false" sourceValue="1" ref="0"/>
       <ColorMapEntry rgb="134,202,227" transparent="false" sourceValue="0,17" ref="16"/>
       <ColorMapEntry rgb="0,0,0" transparent="true" nodata="true" ref="18"/>`,
    );
    expect([...classes]).toEqual([
      [0x218a21, 1],
      [0x86cae3, 0],
      [0, 255],
    ]);
    expect(() => readColours("<html>Not found</html>")).toThrow(/empty/);
    expect(() => readColours(`<ColorMapEntry rgb="1,2,3" ref="0"/>`)).toThrow(/class/);
  });
});
