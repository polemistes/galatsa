// SPDX-License-Identifier: GPL-3.0-or-later

// An area on a map that cuts the world open through it
// (docs/adr/0084-areas-on-a-map.md): in pieces that together are the area, on every
// projection, wherever the map has its middle; and whole where it is not cut.

import { describe, expect, it } from "vitest";
import type { MapWindow } from "./model.ts";
import { planeOf, type Geo, type MapPlane, type PinnedPoint } from "./pin.ts";

const BOX = { x: 10, y: -20, w: 1000, h: 500 };
const VIEW: MapWindow = {
  projection: "world",
  center: [0, 0],
  turn: 0,
  parallels: null,
  width: 5.6,
  offset: [0, 0],
};
const planeAt = (view: Partial<MapWindow>): MapPlane =>
  planeOf({ view: { ...VIEW, ...view }, box: BOX })!;

const ring = (...places: Geo[]): PinnedPoint[] => places.map((at) => ({ at }));
/** Places along a parallel or a meridian, a degree apart. */
const along = ([x0, y0]: Geo, [x1, y1]: Geo): Geo[] => {
  const count = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  return Array.from({ length: count }, (_, i): Geo => {
    const x = x0 + ((x1 - x0) * i) / count;
    return [x > 180 ? x - 360 : x < -180 ? x + 360 : x, y0 + ((y1 - y0) * i) / count];
  });
};
/** From 160 degrees east to 170 west, 60 to 70 north. */
const OVER = ring(
  ...along([160, 60], [160, 70]),
  ...along([160, 70], [190, 70]),
  ...along([190, 70], [190, 60]),
  ...along([190, 60], [160, 60]),
);
/** All south of 70 degrees south. */
const POLE = ring(...along([-180, -70], [180, -70]).reverse());

interface XY {
  readonly x: number;
  readonly y: number;
}
/** How many times rings go round a point, those the other way taken away. */
const turnsRound = (rings: readonly (readonly XY[])[], { x, y }: XY): number =>
  rings.reduce((sum, points) => {
    let turns = 0;
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]!;
      const side = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      if (a.y <= y && b.y > y && side > 0) turns++;
      if (a.y > y && b.y <= y && side < 0) turns--;
    });
    return sum + turns;
  }, 0);

/** Every place of a net over the globe is inside the drawn rings where it is in the area, and only there. */
function check(
  plane: MapPlane,
  points: readonly PinnedPoint[],
  isInside: (place: Geo) => boolean,
): void {
  const rings = plane.toRings(points);
  const turns = new Set<number>();
  for (let x = -177.5; x < 180; x += 5)
    for (let y = -87.5; y < 90; y += 5) {
      const at = plane.toMap([x, y]);
      if (at === null) continue;
      const count = turnsRound(rings, at);
      expect(count !== 0, `${x}, ${y}`).toBe(isInside([x, y]));
      if (count !== 0) turns.add(count);
    }
  // All the same way round: a hole in it is one there too.
  expect(turns.size).toBeLessThan(2);
}
const isOver = ([x, y]: Geo): boolean => (x > 160 || x < -170) && y > 60 && y < 70;
const isPole = ([, y]: Geo): boolean => y < -70;

const PROJECTIONS: Partial<MapWindow>[] = [
  {},
  { center: [170, 0] },
  { center: [-175, 0], projection: "mercator" },
  { projection: "mercator" },
  { projection: "conformal", center: [0, 50], parallels: [40, 60], width: 2 },
  { projection: "equal-area", center: [15, 55], width: 0.8 },
  { projection: "equal-area", center: [100, 65], width: 1.5 },
  { projection: "equal-area", center: [0, -90], width: 1.5 },
  // What is behind this one lies in the area round the pole.
  { projection: "equal-area", center: [20, 85], width: 1 },
  { center: [5, 0], turn: 30, offset: [0.4, 0.2] },
];

describe("an area on a map", () => {
  it.each(PROJECTIONS)("is where it is on Earth, cut or not: %o", (view) => {
    const plane = planeAt(view);
    check(plane, OVER, isOver);
    check(plane, POLE, isPole);
    // Whichever way round it was drawn.
    check(plane, [...OVER].reverse(), isOver);
    check(plane, [...POLE].reverse(), isPole);
  });

  it("has its own points where nothing is cut, and few more where it is", () => {
    const whole = planeAt({ center: [170, 0] }).toRings(OVER);
    expect(whole).toHaveLength(1);
    expect(whole[0]).toHaveLength(OVER.length);
    const plane = planeAt({});
    const cut = plane.toRings(OVER);
    expect(cut).toHaveLength(2);
    const count = cut.reduce((sum, { length }) => sum + length, 0);
    expect(count - OVER.length).toBeLessThan(20);
    // One at each edge of the world, and nothing across the map between them.
    const spans = cut.map((piece) => {
      const xs = piece.map(({ x }) => x);
      return Math.max(...xs) - Math.min(...xs);
    });
    expect(Math.max(...spans)).toBeLessThan(BOX.w / 5);
  });

  it("follows the edge of the world where it is cut there", () => {
    const plane = planeAt({});
    const [bottom] = plane.toRings(POLE);
    // To the bottom of the map of the world, all the way along.
    const low = plane.toMap([0, -90])!.y;
    expect(Math.max(...bottom!.map(({ y }) => y))).toBeCloseTo(low, 0);
    for (const y of [-75, -80, -85]) {
      const edge = plane.toMap([179.999999, y])!;
      const near = Math.min(
        ...bottom!.map((point, i) => {
          const next = bottom![(i + 1) % bottom!.length]!;
          const [dx, dy] = [next.x - point.x, next.y - point.y];
          const long = dx * dx + dy * dy;
          const t =
            long === 0 ? 0 : ((edge.x - point.x) * dx + (edge.y - point.y) * dy) / long;
          const at = Math.max(0, Math.min(1, t));
          return Math.hypot(edge.x - point.x - at * dx, edge.y - point.y - at * dy);
        }),
      );
      expect(near).toBeLessThan(0.2);
    }
  });

  it("has its curves also where it is cut", () => {
    const curved: PinnedPoint[] = [
      { at: [170, 0], out: [175, 12] },
      { at: [-170, 0], in: [-175, 12] },
      { at: [180, -10] },
    ];
    const rings = planeAt({}).toRings(curved);
    expect(rings).toHaveLength(2);
    const top = planeAt({}).toMap([179, 8])!;
    expect(turnsRound(rings, top)).not.toBe(0);
    // Whole, the handles are kept.
    expect(planeAt({ center: [180, 0] }).toRings(curved)[0]![0]!.out).toBeDefined();
  });

  it("goes on along the edge of the globe with what is behind it", () => {
    const plane = planeAt({ projection: "globe", center: [120, 40], width: 2.2 });
    const rings = plane.toRings(OVER);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(OVER.length);
    for (let x = 102; x < 180; x += 5)
      for (const y of [55, 65, 75]) {
        const at = plane.toMap([x, y]);
        if (at !== null)
          expect(turnsRound(rings, at) !== 0, `${x}, ${y}`).toBe(isOver([x, y]));
      }
  });

  it("is something that can be drawn, whatever places a file has", () => {
    let state = 7;
    const next = (): number => (state = (state * 48271) % 2147483647) / 2147483647;
    const some = [-180, 180, 0, 90, -90, 179.9999999, 1e-9];
    const any = (most: number): number =>
      next() < 0.4
        ? Math.max(-most, Math.min(most, some[Math.floor(next() * some.length)]!))
        : (2 * next() - 1) * most;
    for (let i = 0; i < 400; i++) {
      const places = Array.from({ length: 1 + Math.floor(9 * next()) }, (): Geo => [
        any(180),
        any(90),
      ]);
      const plane = planeAt({
        ...PROJECTIONS[i % PROJECTIONS.length],
        ...(i % 11 === 0 ? { projection: "globe" as const } : {}),
      });
      for (const run of plane.toRings(ring(...places, ...places.slice(0, i % 3))))
        for (const { x, y } of run)
          expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    }
  });

  it("is left as it is when it is no area", () => {
    const line = ring([0, 0], [10, 10]);
    expect(planeAt({}).toRings(line)).toHaveLength(1);
  });
});
