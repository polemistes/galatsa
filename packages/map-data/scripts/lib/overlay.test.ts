// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { boxOf, joinBoxes } from "./boxes.ts";
import { mainBox } from "./finding.ts";
import { Points, POLE, STEPS } from "./grid.ts";
import {
  areaOfLabel,
  divideLand,
  type Land,
  type LandParts,
  provinceOfLabel,
} from "./land.ts";
import type { Feature } from "./natural-earth.ts";
import { NONE, overlay, type SourceArea } from "./overlay.ts";
import { keepStraight } from "./shapes.ts";
import { thin } from "./thin.ts";
import { type Arc, arcsOf, joinArcs, polygonsOf, ringPoints } from "./topology.ts";

const HALF = STEPS / 2;
/** A rectangle, the wrong way round when asked. */
const box = (
  west: number,
  south: number,
  east: number,
  north: number,
  turned = false,
): SourceArea => {
  const ring: [number, number][] = [
    [west, south],
    [west, north],
    [east, north],
    [east, south],
    [west, south],
  ];
  return { polygons: [[turned ? ring.toReversed() : ring]] };
};

/** The arcs between the areas of the first layer, or of a number per face. */
function divided(
  layers: SourceArea[][],
  label: (labels: readonly number[]) => number = ([first]) => first!,
): { points: Points; arcs: Arc[] } {
  const faces = overlay(layers);
  const side = (half: number): number => label(faces.loops[faces.loopOf[half]!]!.labels);
  const segments = [...faces.from.keys()];
  const arcs = arcsOf(
    faces.points,
    faces.from,
    faces.to,
    Int32Array.from(segments, (s) => side(2 * s)),
    Int32Array.from(segments, (s) => side(2 * s + 1)),
  );
  return { points: faces.points, arcs };
}

const boxesOf = (points: Points, arcs: Arc[]): Map<number, readonly number[]> =>
  new Map(
    [...polygonsOf(points, arcs, (label) => label)].map(([label, polygons]) => [
      label,
      joinBoxes(polygons.map(([outer]) => boxOf(points, ringPoints(arcs, outer!)))),
    ]),
  );

describe("the overlay", () => {
  it("has neighbours share their border, whichever way round the source has them", () => {
    const { points, arcs } = divided([
      [box(0, 0, 1000, 1000), box(1000, 0, 2000, 1000, true)],
    ]);
    const between = arcs.filter(({ left, right }) => left !== NONE && right !== NONE);
    expect(between).toHaveLength(1);
    expect(between[0]!.points.map((p) => points.xs[p])).toEqual([1000, 1000]);
    expect(boxesOf(points, arcs).get(1)).toEqual([1000, 0, 1000, 1000]);
  });

  it("puts a border that is a few metres off on its neighbour's", () => {
    const { arcs } = divided([[box(0, 0, 1000, 1000), box(1001, 1, 2000, 1000)]]);
    expect(
      arcs.filter(({ left, right }) => left !== NONE && right !== NONE),
    ).toHaveLength(1);
  });

  it("cuts an area out of the one it lies over, also when no line of theirs meets", () => {
    const layers = [[box(0, 0, 9000, 9000)], [box(3000, 3000, 6000, 6000)]];
    const { points, arcs } = divided(layers, ([land, disputed]) =>
      disputed !== NONE ? 1 : land!,
    );
    const polygons = polygonsOf(points, arcs, (label) => label);
    // The outer one has a hole, and the inner one lies in it.
    expect(polygons.get(0)![0]).toHaveLength(2);
    expect(boxesOf(points, arcs).get(1)).toEqual([3000, 3000, 3000, 3000]);
  });

  it("divides lines where they cross", () => {
    const layers = [[box(0, 0, 9000, 9000)], [box(4000, -3000, 6000, 12_000)]];
    const { points, arcs } = divided(layers, ([land, other]) =>
      land === NONE ? NONE : other === NONE ? 0 : 1,
    );
    expect(boxesOf(points, arcs).get(1)).toEqual([4000, 0, 2000, 9000]);
    expect(polygonsOf(points, arcs, (label) => label).get(0)).toHaveLength(2);
  });

  it("knows no date line", () => {
    const east: SourceArea = box(HALF - 1000, 0, HALF, 1000);
    const west: SourceArea = box(-HALF, 0, -HALF + 1000, 1000);
    const country = { polygons: [...east.polygons, ...west.polygons] };
    const { points, arcs } = divided([[country]]);
    expect(polygonsOf(points, arcs, (label) => label).get(0)).toHaveLength(1);
    expect(boxesOf(points, arcs).get(0)).toEqual([HALF - 1000, 0, 2000, 1000]);
  });

  it("knows a country round the pole", () => {
    const ring: [number, number][] = [];
    for (let x = -HALF; x <= HALF; x += HALF / 4) ring.push([x, -POLE + 5000]);
    ring.push([HALF, -POLE], [-HALF, -POLE], [-HALF, -POLE + 5000]);
    const { points, arcs } = divided([[{ polygons: [[ring]] }]]);
    const [[outer]] = polygonsOf(points, arcs, (label) => label).get(0)! as [number[][]];
    const line = ringPoints(arcs, outer!);
    // Eastward, with the pole on its right, and nothing along the cut.
    expect(points.dx(line[0]!, line[1]!)).toBeGreaterThan(0);
    expect(line.every((point) => points.ys[point] === -POLE + 5000)).toBe(true);
    expect(boxOf(points, line)).toEqual([-HALF, -POLE, STEPS, 5000]);
  });
});

describe("an area cut out of a country by lines of our own", () => {
  /** A rectangle of Natural Earth's, in degrees. */
  const feature = (
    properties: Record<string, string>,
    [west, south, east, north]: readonly [number, number, number, number],
  ): Feature => ({
    properties,
    type: "Polygon",
    coordinates: [
      [
        [west, south],
        [west, north],
        [east, north],
        [east, south],
        [west, south],
      ],
    ],
  });
  // Two countries side by side, and one province over the whole of the first.
  const land = (cut: LandParts["cut"], partOf: (area: string) => string = (id) => id) =>
    divideLand({
      countries: [
        feature({ adm0_a3: "AAA", iso_a3_eh: "AAA" }, [0, 0, 10, 10]),
        feature({ adm0_a3: "BBB", iso_a3_eh: "BBB" }, [10, 0, 20, 10]),
      ],
      disputedAreas: [],
      provinces: [feature({ adm1_code: "P", adm0_a3: "AAA" }, [0, 0, 10, 10])],
      boundaryLines: [],
      borderKind: () => undefined,
      parts: new Map([["d:x", { ...(cut ? { cut } : {}) }]]),
      provinceId: () => "s:p",
      partOf,
    });
  const boxesIn = ({ points, arcs, areas }: Land): Record<string, number[]> =>
    Object.fromEntries(
      [...polygonsOf(points, arcs, areaOfLabel)].map(([area, polygons]) => [
        areas[area]!,
        joinBoxes(polygons.map(([outer]) => boxOf(points, ringPoints(arcs, outer!)))).map(
          (steps) => Math.round((steps * 360) / STEPS),
        ),
      ]),
    );

  it("takes only that country's land: no sea, and nothing of a neighbour's", () => {
    const boxes = boxesIn(land({ country: "c:AAA", boxes: [[5, -20, 15, 30]] }));
    expect(boxes).toEqual({
      "c:AAA": [0, 0, 5, 10],
      "c:BBB": [10, 0, 10, 10],
      "d:x": [5, 0, 5, 10],
    });
    const outline: [number, number][] = [
      [-5, 5],
      [30, 5],
      [30, 30],
      [-5, 30],
    ];
    const other = boxesIn(land({ country: "c:BBB", outline }));
    expect(other["d:x"]).toEqual([10, 5, 10, 5]);
    expect(other["c:AAA"]).toEqual([0, 0, 10, 10]);
  });

  it("leaves a province whole when it is all in one country by default", () => {
    const cut = { country: "c:AAA", boxes: [[8, 0, 10, 10]] as const };
    const provinces = (divided: Land): number => {
      const { points, arcs } = divided;
      const [[outer]] = polygonsOf(points, arcs, provinceOfLabel).get(0)! as [number[][]];
      return Math.round((boxOf(points, ringPoints(arcs, outer!))[2] * 360) / STEPS);
    };
    expect(provinces(land(cut, () => "c:AAA"))).toBe(10);
    expect(provinces(land(cut))).toBe(8);
  });

  it("stops when there is no land inside its lines", () => {
    expect(() => land({ country: "c:AAA", boxes: [[40, 0, 50, 10]] })).toThrow("d:x");
  });
});

describe("coarser lines", () => {
  const zigzag = (points: Points, y: number, height: number): number[] =>
    Array.from({ length: 41 }, (_, i) => points.add(i * 1000, y + (i % 2) * height));

  it("lose the points that matter least, never their ends", () => {
    const points = new Points(0);
    const line = zigzag(points, 0, 20);
    expect(thin(points, [line], 100)[0]).toEqual([line[0], line.at(-1)]);
    expect(thin(points, [line], 0.01)[0]).toEqual(line);
  });

  it("never pass a point of another line, or turn over an island", () => {
    const points = new Points(0);
    const coast = zigzag(points, 0, 2000);
    // A town's worth of land in one of the bays the coast would cut off.
    const island = [
      [7000, 1500],
      [7000, 1600],
      [7100, 1600],
      [7100, 1500],
      [7000, 1500],
    ].map(([x, y]) => points.add(x!, y!));
    const [coarse, kept] = thin(points, [coast, island], 1e6);
    expect(coarse!.length).toBeGreaterThan(2);
    expect(kept!.length).toBeGreaterThanOrEqual(4);
  });

  it("are joined where a border that is left out ended", () => {
    const { points, arcs } = divided([
      [box(0, 0, 1000, 1000), box(1000, 0, 2000, 1000), box(2000, 0, 3000, 1000)],
    ]);
    // The first two are provinces of one country.
    const country = (label: number): number =>
      label === NONE ? NONE : Math.max(label, 1);
    const joined = joinArcs(points, arcs, country);
    const coast = joined.filter(({ left, right }) => left === NONE || right === NONE);
    expect(joined).toHaveLength(3);
    expect(coast).toHaveLength(2);
    expect(
      boxesOf(
        points,
        arcs.map((arc) => arc),
      ).size,
    ).toBe(3);
    const polygons = polygonsOf(points, joined, country);
    expect(polygons.get(1)![0]![0]).toHaveLength(2);
  });

  it("get points along a parallel, where the way on the globe bends", () => {
    const points = new Points(0);
    const ends = [points.add(0, STEPS / 8), points.add(STEPS / 12, STEPS / 8)];
    const line = keepStraight(points, ends, 1);
    expect(line.length).toBeGreaterThan(8);
    expect(line.every((point) => points.ys[point] === STEPS / 8)).toBe(true);
    // Along the equator and a meridian the shortest way is the straight one.
    const straight = [points.add(0, 0), points.add(STEPS / 12, 0)];
    expect(keepStraight(points, straight, 1)).toEqual(straight);
  });
});

describe("the box to show", () => {
  it("is that of the main part, with the islands near it", () => {
    const mainland = [0, 0, 400_000, 200_000] as const;
    const near = [410_000, 0, 10_000, 10_000] as const;
    const nearThat = [450_000, 0, 10_000, 10_000] as const;
    const far = [2_000_000, 0, 10_000, 10_000] as const;
    expect(mainBox([mainland, far, nearThat, near])).toEqual([0, 0, 460_000, 200_000]);
  });
});
