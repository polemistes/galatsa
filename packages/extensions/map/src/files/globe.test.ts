// SPDX-License-Identifier: GPL-3.0-or-later

// Areas of a file as rings on the globe (docs/adr/0086-importing-map-files.md),
// whichever way round the file has them, over the date line and round the poles; with
// d3-geo, which the maps are drawn with, as the judge of what is inside.

import { geoArea, geoContains } from "d3-geo";
import { describe, expect, it } from "vitest";
import type { Position } from "../make/source.ts";
import { areaOnGlobe, isLineOnEarth, linesOnGlobe } from "./globe.ts";

type Ring = readonly (readonly [number, number])[];
const lines = (...rings: Ring[]): Float64Array[] =>
  rings.map((ring) => Float64Array.from(ring.flat()));
const back = (ring: Ring): Ring => [...ring].reverse();
/** A rectangle, against the clock as the standard has an outline. */
const box = (west: number, south: number, east: number, north: number): Ring => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];

/** As d3-geo has it: the outline with the area on its right, closed. */
const polygon = (rings: readonly Position[][]) => ({
  type: "Polygon" as const,
  coordinates: rings.map((ring) => [...ring, ring[0]!].map(([x, y]) => [x, y])),
});
const contains = (rings: readonly Position[][], at: [number, number]): boolean =>
  geoContains(polygon(rings), at);
const rings = (...polygons: Float64Array[][]): Position[][] =>
  areaOnGlobe(polygons)!.rings;

describe("an area on the globe", () => {
  it("is the same whichever way round the file has its rings", () => {
    const [outline, hole] = [box(10, 50, 20, 60), box(12, 52, 14, 54)];
    const all = [
      [outline, hole],
      [outline, back(hole)],
      [back(outline), hole],
      [back(outline), back(hole)],
    ].map((way) => rings(lines(...way)));
    for (const one of all) {
      expect(geoArea(polygon(one))).toBeLessThan(0.1);
      expect(contains(one, [15, 55])).toBe(true);
      expect(contains(one, [13, 53])).toBe(false);
      expect(contains(one, [100, 0])).toBe(false);
      expect(one.map((ring) => ring.length)).toEqual(all[0]!.map((ring) => ring.length));
    }
  });

  it("has straight sides on the sheet of the file, not on the globe", () => {
    // The border between the United States and Canada follows a parallel.
    const [ring] = rings(lines(box(-123, 40, -95, 49)));
    const north = ring!.filter(([, y]) => y === 49);
    expect(north).toHaveLength(29);
    expect(contains([ring!], [-109, 48.9])).toBe(true);
    expect(contains([ring!], [-109, 49.1])).toBe(false);
  });

  it("is one where the file cuts it at the date line", () => {
    // As Russia: two parts with a side each along the line, not the same places on both.
    const west: Ring = [[170, 60], [180, 60], [180, 65], [180, 70], [170, 70], [170, 60]]; // prettier-ignore
    const east = box(-180, 60, -170, 70);
    for (const parts of [
      [lines(west), lines(east)],
      [lines(back(west)), lines(east)],
      [lines(west), lines(back(east))],
    ]) {
      const one = rings(...parts);
      expect(one).toHaveLength(1);
      expect(one[0]!.filter(([x]) => Math.abs(x) === 180)).toHaveLength(2);
      expect(contains(one, [180, 65])).toBe(true);
      expect(contains(one, [-179, 65])).toBe(true);
      expect(contains(one, [0, 65])).toBe(false);
    }
  });

  it("is one where the file goes on over the date line without cutting it", () => {
    for (const ring of [box(170, 60, 190, 70), box(-190, 60, -170, 70)]) {
      const one = rings(lines(ring));
      expect(contains(one, [180, 65])).toBe(true);
      expect(contains(one, [0, 65])).toBe(false);
      expect(one[0]!.every(([x]) => Math.abs(x) <= 180)).toBe(true);
    }
    // As in files that were put together again there: the place at the line is there twice.
    const sewn: Ring = [
      [178, 60],
      [180, 60],
      [-180, 60],
      [-178, 60],
      [-178, 70],
      [-180, 70],
      [180, 70],
      [178, 70],
      [178, 60],
    ];
    expect(contains(rings(lines(sewn)), [180, 65])).toBe(true);
    expect(contains(rings(lines(sewn)), [0, 65])).toBe(false);
    const jumping: Ring = [[170, 60], [-170, 60], [-170, 70], [170, 70], [170, 60]]; // prettier-ignore
    expect(contains(rings(lines(jumping)), [180, 65])).toBe(true);
    expect(contains(rings(lines(jumping)), [0, 65])).toBe(false);
  });

  it("goes round a pole, however the file closes it", () => {
    const coast: Ring = [[-180, -75], [-90, -70], [0, -72], [90, -65], [180, -75]]; // prettier-ignore
    const closings: Ring[] = [
      // Along the edge of the sheet, as most files have Antarctica.
      [...coast, [180, -90], [-180, -90], [-180, -75]],
      // With the edge in pieces, and with places at the pole.
      [...coast, [180, -80], [180, -90], [0, -90], [-180, -90], [-180, -85], [-180, -75]],
      // A hundred metres short of the pole.
      [...coast, [180, -89.999], [90, -89.999], [-90, -89.999], [-180, -89.999]],
      // Or not at all.
      [...coast, [-180, -75]],
      coast.slice(0, -1),
    ];
    for (const ring of closings.flatMap((one) => [one, back(one)])) {
      const one = rings(lines(ring));
      expect(one).toHaveLength(1);
      expect(contains(one, [30, -89])).toBe(true);
      expect(contains(one, [180, -80])).toBe(true);
      expect(contains(one, [0, -60])).toBe(false);
      expect(contains(one, [0, 89])).toBe(false);
      // Nothing is left of the way along the edge of the sheet.
      expect(one[0]!.some(([, y]) => y < -76)).toBe(false);
    }
    // As files for d3-geo have it: a ring at the pole, and then the coast.
    const bottom: Ring = [[-180, -89.999], [90, -89.999], [-90, -89.999], [-180, -89.999]]; // prettier-ignore
    const sewn = rings(lines(bottom, coast));
    expect([contains(sewn, [30, -88]), contains(sewn, [0, -60])]).toEqual([true, false]);
    const arctic = rings(lines(box(-180, 66.5, 180, 90)));
    expect(contains(arctic, [10, 80])).toBe(true);
    expect(contains(arctic, [10, 60])).toBe(false);
  });

  it("is a band round the globe", () => {
    const { rings: tropics, size } = areaOnGlobe([lines(box(-180, -20, 180, 20))])!;
    expect(size).toBeCloseTo(4 * Math.PI * Math.sin((20 * Math.PI) / 180), 2);
    expect(tropics).toHaveLength(1);
    expect(contains(tropics, [100, 0])).toBe(true);
    expect(contains(tropics, [100, 30])).toBe(false);
  });

  it("is the sea between a parallel and the coast round a pole", () => {
    const coast: Ring = [[180, -75], [90, -65], [0, -72], [-90, -70], [-180, -75]]; // prettier-ignore
    const sea = rings(lines([...coast, [-180, -60], [180, -60], [180, -75]]));
    expect(contains(sea, [0, -65])).toBe(true);
    expect(contains(sea, [0, -80])).toBe(false);
    expect(contains(sea, [0, -50])).toBe(false);
  });

  it("is nothing where it covers most of the globe, or nothing of it", () => {
    for (const none of [
      box(-180, -90, 180, 90),
      box(-180, -60, 180, 80),
      box(10, 50, 10, 50),
      [[1, 1], [1, 1], [1, 1]] as Ring, // prettier-ignore
    ])
      expect(areaOnGlobe([lines(none)])).toBeNull();
    // The others of a thing are there all the same.
    expect(rings(lines(box(-180, -90, 180, 90)), lines(box(0, 0, 5, 5)))).toHaveLength(1);
  });

  it("has a size, by which the small ones are put over the large", () => {
    const size = (...way: Ring[]): number => areaOnGlobe([lines(...way)])!.size;
    expect(size(box(0, 0, 10, 10))).toBeCloseTo(
      ((10 * Math.PI) / 180) * Math.sin((10 * Math.PI) / 180),
      4,
    );
    expect(size(box(0, 0, 10, 10), box(2, 2, 8, 8))).toBeLessThan(size(box(0, 0, 10, 9)));
    expect(size(box(-180, 66.5, 180, 90))).toBeCloseTo(0.521, 2);
  });
});

describe("a line on the globe", () => {
  it("has places near each other, and none that is there twice", () => {
    const [line] = linesOnGlobe(lines([[0, 60], [0, 60], [3, 60], [3, 60]])); // prettier-ignore
    expect(line).toEqual([[0, 60], [1, 60], [2, 60], [3, 60]]); // prettier-ignore
    expect(linesOnGlobe(lines([[5, 5], [5, 5]]))).toEqual([]); // prettier-ignore
  });

  it("goes over the date line the short way", () => {
    const [line] = linesOnGlobe(lines([[179, 0], [-179, 0]])); // prettier-ignore
    expect(line!.map(([x]) => Math.abs(x))).toEqual([179, 180, 179]);
  });

  it("is on Earth", () => {
    expect(isLineOnEarth(lines([[190, 90]])[0]!)).toBe(true);
    // Metres, as in many national coordinate systems.
    expect(isLineOnEarth(lines([[598_000, 6_643_000]])[0]!)).toBe(false);
  });
});
