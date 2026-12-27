// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { projectionOf } from "../make/project.ts";
import { WORLD_VIEW, type MapWindow } from "../model.ts";
import { FIJI_VIEW, TEST_VIEW } from "../test-world.ts";
import {
  ShownPlaces,
  TILE_EDGE,
  quickTileDown,
  tileAcross,
  tileDown,
  tileHeight,
  tilesOn,
} from "./grid.ts";

const ASPECT = 0.5625;
const small = (longitude: number, latitude: number, km: number): MapWindow => ({
  ...TEST_VIEW,
  center: [longitude, latitude],
  width: km / 6371,
  offset: [0, 0],
});

/** The tiles that the pixels of a picture of a view are in: each looked up by itself. */
function lookedUp(view: MapWindow, z: number): Set<string> {
  const project = projectionOf(view, ASPECT, 0);
  const found = new Set<string>();
  for (let y = 0; y < 270; y++)
    for (let x = 0; x < 480; x++) {
      const place = project.invert!([(x + 0.5) / 480, ((y + 0.5) / 270) * ASPECT]);
      if (!place?.every(Number.isFinite) || Math.abs(place[1]) > TILE_EDGE) continue;
      const [across, down] = [tileAcross(place[0]) * 2 ** z, tileDown(place[1]) * 2 ** z];
      found.add(`${z}/${Math.floor(across)}/${Math.floor(down)}`);
    }
  return found;
}

describe("the world of tiles", () => {
  it("has places where everybody has them", () => {
    expect([tileAcross(-180), tileAcross(0), tileAcross(179.999)]).toEqual([
      0,
      0.5,
      expect.closeTo(1, 4),
    ]);
    // Past the date line it begins again.
    expect(tileAcross(190)).toBeCloseTo(tileAcross(-170), 12);
    expect(tileDown(0)).toBeCloseTo(0.5, 12);
    expect(tileDown(TILE_EDGE)).toBeCloseTo(0, 12);
    expect(TILE_EDGE).toBeCloseTo(85.0511, 4);
    // Oslo, in the tile that every web map has it in.
    expect(Math.floor(tileAcross(10.75) * 2 ** 10)).toBe(542);
    expect(Math.floor(tileDown(59.91) * 2 ** 10)).toBe(297);
    // 512 pixels of 38 metres at the equator, and half as long at 60 degrees.
    expect((tileHeight(11, 0) * 111_195) / 512).toBeCloseTo(38.2, 1);
    expect(tileHeight(11, 60) / tileHeight(11, 0)).toBeCloseTo(0.5, 9);
  });

  it("is looked up fast to a thousandth of a pixel", () => {
    const quick = quickTileDown(tileDown(68), tileDown(55));
    for (let latitude = 54; latitude < 69; latitude += 0.0317)
      expect(Math.abs(quick(latitude) - tileDown(latitude)) * 512 * 2 ** 7).toBeLessThan(
        0.001,
      );
  });
});

describe("the tiles a view needs", () => {
  it.each([
    ["a valley", small(9.7, 61.5, 40), 11],
    ["a country", small(8, 47, 400), 8],
    ["Fiji, on both sides of the date line", FIJI_VIEW, 7],
    ["a turned map", { ...small(-70, -33, 300), turn: 40 }, 8],
    ["Svalbard", small(16, 78.5, 500), 6],
    ["the north of Greenland, past the edge of the tiles", small(-35, 84, 900), 5],
    ["the world", WORLD_VIEW, 2],
  ] as const)(
    "are all that is seen, and few more: %s",
    (_, view: MapWindow, z: number) => {
      const tiles = tilesOn(new ShownPlaces(view, ASPECT), z);
      const names = tiles.map(({ x, y }) => `${z}/${x}/${y}`);
      const needed = lookedUp(view, z);
      expect([...needed].filter((name) => !names.includes(name))).toEqual([]);
      expect(new Set(names).size).toBe(names.length);
      // Those just outside the picture count too: slopes at its edge need them.
      expect(names.length).toBeLessThanOrEqual(needed.size * 1.6 + 2);
    },
  );

  it("are none at the poles", () => {
    expect(tilesOn(new ShownPlaces(small(0, 90, 400), ASPECT), 6)).toEqual([]);
    expect(tilesOn(new ShownPlaces(small(40, -89, 200), ASPECT), 6)).toEqual([]);
  });
});
