// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { breather } from "../breather.ts";
import { WORLD_VIEW, type MapView } from "../model.ts";
import { FIJI_VIEW, TEST_VIEW } from "../test-world.ts";
import { projectionOf } from "./project.ts";
import { heightsUnder, pixelOf } from "./terrain.ts";

const ASPECT = 0.5625;
const RASTER = { width: 1280, height: 720 };

describe("the heights under a picture", () => {
  it.each([
    ["1 000 km", TEST_VIEW],
    ["over the date line", FIJI_VIEW],
    ["over the pole", { ...TEST_VIEW, center: [30, 88], width: 0.4 }],
    ["far north", { ...TEST_VIEW, center: [15, 74], width: 0.9 }],
    ["the world", WORLD_VIEW],
    ["the globe", { ...WORLD_VIEW, projection: "globe", center: [20, 30], width: 4 }],
    ["turned", { ...TEST_VIEW, turn: 33 }],
  ] as [string, MapView][])("are those where each pixel is: %s", async (_name, view) => {
    // Hills some eight hundred pixels long, the same east and west of the date line.
    const [cell, long] = [pixelOf(view, RASTER), (view.width * 180) / Math.PI / 1.5];
    const turns = Math.max(1, Math.round(360 / long));
    const at = (longitude: number, latitude: number): number =>
      1000 * Math.sin((turns * longitude * Math.PI) / 180) * Math.cos(latitude / 30) +
      500 * Math.sin((turns * latitude * Math.PI) / 180);
    const heights = await heightsUnder(
      view,
      ASPECT,
      RASTER,
      { cell, coarser: false, at },
      breather(),
    );
    const project = projectionOf(view, ASPECT, 0);
    let seen = 0;
    for (let y = 0; y < RASTER.height; y += 12)
      for (let x = 0; x < RASTER.width; x += 12) {
        const point: [number, number] = [
          (x + 0.5) / RASTER.width,
          ((y + 0.5) / RASTER.height) * ASPECT,
        ];
        const got = heights[(y + 1) * (RASTER.width + 2) + x + 1]!;
        const place = project.invert!(point);
        if (place === null || !place.every(Number.isFinite)) {
          expect(got).toBe(0);
          continue;
        }
        // Off the globe some projections give a place at its edge.
        const back = project(place)!;
        if (Math.hypot(back[0] - point[0], back[1] - point[1]) > 1e-9) continue;
        // About a pole and at the edge of the globe a pixel is many wide: its mean is
        // not its middle.
        const step = 1 / RASTER.width;
        const wide = [
          [step, 0],
          [0, step],
          [-step, 0],
          [0, -step],
        ].some(([dx, dy]) => {
          const beside = project.invert!([point[0] + dx!, point[1] + dy!]);
          const [lon, lat] = beside ?? [NaN, NaN];
          const across = ((lon - place[0] + 540) % 360) - 180;
          const far = Math.hypot(
            across * Math.cos((place[1] * Math.PI) / 180),
            lat - place[1],
          );
          return !(far < 2 * cell);
        });
        if (wide || Math.abs(place[1]) > 85) continue;
        seen++;
        const off = Math.abs(got - at(place[0], place[1]));
        // The hills rise by eight metres from pixel to pixel: less than a pixel off.
        expect(off, `${x}, ${y} at ${place.join()}`).toBeLessThan(8);
      }
    expect(seen).toBeGreaterThan(1500);
  });
});
