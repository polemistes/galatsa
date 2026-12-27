// SPDX-License-Identifier: GPL-3.0-or-later

// Making outlines of relations (docs/adr/0090-fine-borders.md), of a world drawn here.

import { describe, expect, it } from "vitest";
import type { OsmLines, OsmPoint } from "./osm.ts";
import { joinRings, nested, outlinesLayer, type OutlinesFile } from "./outlines.ts";
import { STEPS } from "./grid.ts";
import { polygonSize } from "./test-sizes.ts";

/** The edge of a rectangle in degrees, as lines that end where others begin. */
const edge = (west: number, south: number, east: number, north: number): OsmPoint[][] => [
  [
    [west, south],
    [west, north],
    [east, north],
  ],
  // This one runs the other way, as they do.
  [
    [west, south],
    [east, south],
    [east, north],
  ],
];

const make = (areas: OutlinesFile["areas"], osm: OsmLines) => {
  const layer = outlinesLayer({ queries: [], areas }, osm, []);
  return Object.fromEntries(
    layer.items.map((item) => [item.id!, polygonSize(layer, item) / 100]),
  );
};

describe("outlines", () => {
  it("are joined of lines that run either way, and fail where one is missing", () => {
    const [ring] = joinRings(edge(0, 0, 1, 1));
    expect(ring).toHaveLength(5);
    expect(ring![0]).toEqual(ring![4]);
    expect(() => joinRings(edge(0, 0, 1, 1).slice(1))).toThrow(/ends at/);
  });

  it("know a hole from an island in it", () => {
    const square = (from: number, to: number): (readonly [number, number])[] => [
      [from, from],
      [from, to],
      [to, to],
      [to, from],
      [from, from],
    ];
    const found = nested([square(4, 6), square(0, 10), square(2, 8), square(20, 21)]);
    expect(found.map((polygon) => polygon.map(([corner]) => corner![0]))).toEqual([
      [4],
      [0, 2],
      [20],
    ]);
  });

  it("are inside what they are said to be, the first of two that would have the same", () => {
    const osm = { 1: edge(0, 0, 10, 10), 2: edge(5, 0, 15, 10), 3: edge(8, 2, 20, 4) };
    const sizes = make(
      [
        { id: "d:first", inside: [1], within: [2] },
        { id: "d:second", inside: [1, 3] },
      ],
      osm,
    );
    expect(sizes["d:first"]).toBeCloseTo(0.5, 2);
    // The rest of the one, and what the other has outside that.
    expect(sizes["d:second"]).toBeCloseTo(0.5 + 0.2, 2);
  });

  it("are the pieces that lines divide them in, with our own lines where those have a gap", () => {
    const osm = {
      1: edge(0, 0, 10, 10),
      2: [
        [
          [4, -1],
          [4, 5],
        ],
      ] satisfies OsmPoint[][],
    };
    const own: OsmPoint[][] = [
      [
        [4, 5],
        [4, 11],
      ],
    ];
    const west = { id: "d:west", inside: [1], lines: [2], at: [[1, 1]] } as const;
    const rest = { id: "d:rest", inside: [1] };
    expect(make([{ ...west, own }, rest], osm)).toMatchObject({
      "d:west": expect.closeTo(0.4, 2),
      "d:rest": expect.closeTo(0.6, 2),
    });
    // With the gap it is one piece, and nothing is left.
    expect(() => make([west, rest], osm)).toThrow(/d:rest/);
  });

  it("share their borders to the point", () => {
    const osm = { 1: edge(0, 0, 10, 10), 2: edge(10, 0, 20, 10) };
    const layer = outlinesLayer(
      {
        queries: [],
        areas: [
          { id: "d:a", inside: [1] },
          { id: "d:b", inside: [2] },
        ],
      },
      osm,
      [
        {
          id: "d:c",
          boxes: [
            [170, -90, 180, -60],
            [-180, -90, -170, -60],
          ],
        },
      ],
    );
    // The one between them, and what is round each; and that across the date line, once.
    expect(layer.arcs).toHaveLength(4);
    const across = layer.items.find(({ id }) => id === "d:c")!;
    expect(across.polygons).toHaveLength(1);
    expect(across.box![2]).toBe(Math.round((20 / 360) * STEPS));
  });
});
