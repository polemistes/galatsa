// SPDX-License-Identifier: GPL-3.0-or-later

// Pins as they are stored (pin.ts), and the way between the globe and a map.

import { describe, expect, it } from "vitest";
import type { MapWindow } from "./model.ts";
import { planeOf, readPin, writePin, type Geo, type Pin } from "./pin.ts";

const VIEW: MapWindow = {
  projection: "equal-area",
  center: [10, 60],
  turn: 0,
  parallels: null,
  width: 0.3,
  offset: [0, 0],
};
const BOX = { x: 7, y: -3, w: 640, h: 360 };
const VIEWS: MapWindow[] = [
  VIEW,
  { ...VIEW, turn: 33, offset: [0.02, -0.01] },
  { ...VIEW, projection: "world", center: [11, 0], width: 5.6 },
  { ...VIEW, projection: "mercator", width: 1 },
  { ...VIEW, projection: "conformal", parallels: [55, 65] },
  { ...VIEW, projection: "globe", width: 2.2 },
  // Over the date line, about the South Pole, and one kilometre wide.
  { ...VIEW, center: [179.9, -17] },
  { ...VIEW, center: [0, -90], width: 1.2 },
  { ...VIEW, center: [10.75, 59.91], width: 1 / 6371 },
];

describe("a pin", () => {
  it("is read as it was written", () => {
    const pins: Pin[] = [
      { form: "whole", at: [10, 60], edge: "middle" },
      { form: "whole", at: [-180, -90], edge: "top" },
      { form: "ends", runs: [[{ at: [1, 2] }, { at: [3, 4] }]] },
      {
        form: "runs",
        runs: [
          [{ at: [1, 2] }, { at: [3, 4], in: [5, 6] }, { at: [3, 4], out: [5, 6] }],
          [{ at: [1, 2], in: [3, 4], out: [5, 6] }],
        ],
      },
      { form: "off" },
      { form: "away" },
    ];
    for (const pin of pins)
      expect(readPin(JSON.parse(JSON.stringify(writePin(pin))))).toEqual(pin);
    expect(writePin(pins[3]!)).toEqual({
      runs: [
        [
          [1, 2],
          [3, 4, 5, 6, null, null],
          [3, 4, null, null, 5, 6],
        ],
        [[1, 2, 3, 4, 5, 6]],
      ],
    });
  });

  it("is none for what is no pin, and leaves alone what a later version wrote", () => {
    for (const value of [null, undefined, 3, "at", [], [1, 2]])
      expect(readPin(value)).toBeNull();
    for (const value of [
      {},
      { at: [200, 0] },
      { at: [1] },
      { at: ["1", 2] },
      { ends: [[1, 2]] },
      { runs: [] },
      { runs: [[]] },
      { runs: [[[1, 2, 3]]] },
      { runs: [[[1, 2, 3, null, null, null]]] },
      { orbit: { height: 400 } },
      { at: [Number.NaN, 1] },
    ])
      expect(readPin(value), JSON.stringify(value)).toEqual({ form: "off" });
  });
});

describe("the plane of a map", () => {
  it.each(VIEWS)("goes both ways: $projection, $width wide", (view) => {
    const plane = planeOf({ view, box: BOX })!;
    let count = 0;
    for (let i = 0; i <= 8; i++)
      for (let j = 0; j <= 8; j++) {
        const point = { x: BOX.x + (i / 8) * BOX.w, y: BOX.y + (j / 8) * BOX.h };
        const geo = plane.toGeo(point);
        if (geo === null) continue;
        count++;
        const back = plane.toMap(geo)!;
        expect(Math.hypot(back.x - point.x, back.y - point.y) / BOX.w).toBeLessThan(1e-7);
      }
    expect(count).toBeGreaterThan(30);
  });

  it("knows no projection of a later version, nor a map without a size", () => {
    expect(planeOf({ view: { ...VIEW, projection: "heart" }, box: BOX })).toBeNull();
    expect(planeOf({ view: VIEW, box: { ...BOX, h: 0 } })).toBeNull();
  });

  it("has nothing beside the Earth", () => {
    const world = planeOf({ view: VIEWS[2]!, box: BOX })!;
    expect(world.toGeo({ x: BOX.x + 2, y: BOX.y + 2 })).toBeNull();
    const globe = planeOf({ view: VIEWS[5]!, box: BOX })!;
    expect(globe.toGeo({ x: BOX.x + 2, y: BOX.y + 180 })).toBeNull();
    expect(globe.toGeo({ x: BOX.x + 320, y: BOX.y + 180 })).toEqual([10, 60]);
  });

  it("does not show the far side of the globe, but the way to it", () => {
    const { center } = VIEWS[5]!;
    const plane = planeOf({ view: VIEWS[5]!, box: BOX })!;
    const radius = BOX.w / 2.2;
    const middle = plane.toMap(center)!;
    const far: Geo[] = [
      [-170, -60],
      [100, -40],
      [-100, 0],
      [-170.5, -59],
    ];
    for (const place of far) {
      expect(plane.toMap(place)).toBeNull();
      const edge = plane.toEdge(place);
      expect(Math.hypot(edge.x - middle.x, edge.y - middle.y)).toBeCloseTo(radius, 6);
    }
    // To the east of it, on its right edge.
    expect(plane.toEdge([100, -20]).x).toBeGreaterThan(middle.x);
    expect(plane.toEdge([-100, -20]).x).toBeLessThan(middle.x);
    expect(plane.toMap([10, -20])).not.toBeNull();
  });
});
