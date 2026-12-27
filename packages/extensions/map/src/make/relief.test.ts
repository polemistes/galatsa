// SPDX-License-Identifier: GPL-3.0-or-later

// Relief and height bands (docs/adr/0079-map-topography.md): of a small world
// with one mountain, and of the real heights, where known tops have to be.

import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { readCut, GRID, type CutItem, type MapCut } from "../cut.ts";
import { WORLD_VIEW, type MapView } from "../model.ts";
import { FIJI_VIEW, PEAK, TEST_VIEW, testHeights } from "../test-world.ts";
import { makeBands } from "./bands.ts";
import { readPng } from "./test-png.ts";
import { projectionOf } from "./project.ts";
import { RELIEF_COLOURS, makeRelief } from "./relief.ts";
import type { HeightSource, Position } from "./source.ts";
import { WorldSource } from "./world.ts";

// Reading the world takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const ASPECT = 0.5625;
const HILLS = testHeights(1 / 30);

/** A relief, with the light on a place: -1 is black, 0 nothing, 1 white. */
async function relief(view: MapView, source: HeightSource, aspect = ASPECT) {
  const made = await makeRelief({ view, aspect }, source);
  const { width, height, pixels } = readPng(made.bytes);
  expect([width, height]).toEqual([made.width, made.height]);
  const lightOf = (pixel: number): number =>
    ((RELIEF_COLOURS[4 * pixel]! === 0 ? -1 : 1) * RELIEF_COLOURS[4 * pixel + 3]!) / 255;
  const project = projectionOf(view, aspect, 0);
  /** The mean light about a place, `away` pixels right and down of it, over `reach` to each side. */
  const light = (place: Position, away: [number, number] = [0, 0], reach = 0): number => {
    const [x, y] = project(place)!;
    let [sum, count] = [0, 0];
    for (let j = -reach; j <= reach; j++)
      for (let i = -reach; i <= reach; i++) {
        const [px, py] = [
          Math.floor(x * width) + away[0] + i,
          Math.floor(y * width) + away[1] + j,
        ];
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        sum += lightOf(pixels[py * width + px]!);
        count++;
      }
    return sum / count;
  };
  return { width, height, pixels, light, bytes: made.bytes };
}

describe("the relief", () => {
  it("lights the slopes to the upper left, shades those to the lower right, and leaves flat land and the sea alone", async () => {
    const { width, height, light, pixels } = await relief(TEST_VIEW, HILLS);
    // Two pixels to each height: 1 000 km is nine degrees.
    expect(width).toBe(540);
    expect(height).toBe(304);
    const part = Math.round(width / 25);
    expect(light(PEAK, [-part, -part], 3)).toBeGreaterThan(0.2);
    expect(light(PEAK, [part, part], 3)).toBeLessThan(-0.2);
    // Between the two, along the light, there is neither.
    expect(Math.abs(light(PEAK, [part, -part], 3))).toBeLessThan(0.2);
    expect(light([46.8, 42], [0, 0], 2)).toBeCloseTo(0, 2);
    expect(pixels[0]).toBe(128);
    // The heights have a cliff in the sea south of the land, the map has not.
    const south = await relief({ ...TEST_VIEW, center: [44, 40] }, HILLS);
    expect(south.light([46, 39], [0, 0], 4)).toBe(0);
    expect(south.light([49.5, 39], [0, 0], 4)).toBe(0);
  });

  it("is the same bytes each time", async () => {
    const [one, two] = [await relief(TEST_VIEW, HILLS), await relief(TEST_VIEW, HILLS)];
    expect(one.bytes).toEqual(two.bytes);
  });

  it("has no line along the date line", async () => {
    const { light } = await relief(FIJI_VIEW, HILLS);
    // Beside it and on it, down the side of the hill that is on it.
    for (const latitude of [-17, -17.2, -18, -18.2]) {
      const at = [179.93, 180, -179.93].map((x) => light([x, latitude]));
      expect(Math.abs(at[1]! - (at[0]! + at[2]!) / 2), String(latitude)).toBeLessThan(
        0.15,
      );
    }
  });

  it("shows more of flat land than there is, but less than of mountains", async () => {
    const steepness = async (times: number): Promise<number> => {
      const low: HeightSource = {
        ...HILLS,
        heights: async (area) => {
          const field = await HILLS.heights(area);
          return { ...field, at: (x, y) => field.at(x, y) * times };
        },
      };
      const { light } = await relief(TEST_VIEW, low);
      return -light(PEAK, [20, 20], 3);
    };
    const [mountain, hill] = [await steepness(1), await steepness(0.05)];
    expect(hill).toBeLessThan(mountain);
    // A twentieth of the height is far more than a twentieth of the shade.
    expect(hill).toBeGreaterThan(mountain / 5);
  });

  it("is given up when nobody waits for it", async () => {
    const stop = new AbortController();
    const made = makeRelief({ view: TEST_VIEW, aspect: ASPECT }, HILLS, stop.signal);
    stop.abort();
    await expect(made).rejects.toThrow();
  });

  it("is no wider or higher than browsers can read, for a map that is a strip", async () => {
    for (const [aspect, wide, width, height] of [
      [500, 0.3, 16, 8192],
      [1 / 500, 3, 8192, 16],
    ] as const) {
      const strip = { ...TEST_VIEW, width: wide };
      const made = await makeRelief({ view: strip, aspect }, testHeights(1 / 60));
      expect(made).toMatchObject({ width, height });
    }
  });

  it("is made of the whole world, over the poles and past its edge", async () => {
    const { width, pixels } = await relief(WORLD_VIEW, testHeights(1 / 4));
    expect(pixels).toHaveLength(width * Math.round(width * ASPECT));
  });
});

const source = new WorldSource(async (file) => new Uint8Array(await readFile(file)));
const near = (longitude: number, latitude: number, kilometres: number): MapView => ({
  ...TEST_VIEW,
  center: [longitude, latitude],
  width: kilometres / 6371,
});

describe("the relief of the real world", () => {
  it.each([
    // Tops that stand alone, so that there is no other on the side in the shade.
    ["Elbrus", [42.44, 43.35], near(44, 42, 1000)],
    ["Ararat", [44.3, 39.7], near(44, 41, 1000)],
    ["Etna", [15, 37.75], near(14, 38, 700)],
    ["Kilimanjaro", [37.355, -3.075], near(37, -3, 900)],
  ] as [string, Position, MapView][])(
    "has %s where the map says it is",
    async (_name, top, view) => {
      const { light } = await relief(view, source);
      const lit = light(top, [-6, -6], 2);
      const shaded = light(top, [6, 6], 2);
      expect(lit).toBeGreaterThan(0.05);
      expect(shaded).toBeLessThan(-0.1);
    },
  );

  it("has nothing on the sea, and nothing to speak of on a lake", async () => {
    const { light } = await relief(near(44, 42, 1000), source);
    // The Black Sea and the Caspian, and Lake Sevan.
    expect(light([39.5, 42.5], [0, 0], 8)).toBe(0);
    expect(light([49.5, 42.8], [0, 0], 8)).toBe(0);
    expect(Math.abs(light([45.35, 40.3], [0, 0], 1))).toBeLessThan(0.1);
  });

  it("is made of the coarse heights where the fine ones are not to be had", async () => {
    const { MissingFile } = await import("./world.ts");
    const offline = new WorldSource(async (file) => {
      if (/\/[NS]\d\d[EW]|-10m/.test(file.href)) throw new MissingFile(file.href);
      return new Uint8Array(await readFile(file));
    });
    const area = { box: [40, 40, 46, 44] as const, width: 0.1 };
    const field = await offline.heights(area);
    expect(field).toMatchObject({ coarser: "offline", cell: 1 / 15 });
    const fine = await source.heights(area);
    expect(fine).toMatchObject({ coarser: false, cell: 1 / 60 });
    expect(Math.abs(field.at(44, 40.9) - fine.at(44, 40.9))).toBeLessThan(300);
    // The land too, from the next level.
    expect((await offline.land(area)).length).toBeGreaterThan(0);
  });
});

describe("height bands", () => {
  const read = async (view: MapView, from: HeightSource): Promise<MapCut> => {
    const cut = await readCut((await makeBands({ view, aspect: ASPECT }, from)).bytes);
    expect(cut).not.toBeNull();
    return cut!;
  };
  const areaOf = ({ arcs }: MapCut, items: readonly CutItem[]): number =>
    items.reduce(
      (sum, { parts }) => sum + parts.reduce((part, p) => part + arcs.turn(p.arcs), 0),
      0,
    ) / 2;

  it("are the land above each height, each inside the one below, for the view", async () => {
    const cut = await read(TEST_VIEW, HILLS);
    expect([...cut.layers.keys()]).toEqual(["heights"]);
    expect(cut.aspect).toBe(ASPECT);
    expect(cut.projection).toMatchObject({ center: TEST_VIEW.center });
    expect(cut.sources.map(({ name }) => name)).toEqual(["Hills"]);
    const items = cut.layers.get("heights")!;
    const of = (height: number) => items.filter((item) => item.class === String(height));
    // The mountain is a cone 3 000 m high: how wide it is at each height is known.
    const radius = (1.4 * Math.PI) / 180 / TEST_VIEW.width;
    for (const height of [500, 1000, 1500, 2000]) {
      const area = areaOf(cut, of(height)) / GRID ** 2;
      const round = Math.PI * (radius * (1 - height / 3000)) ** 2;
      // Bland's south is 600 m high as well.
      if (height >= 1000) expect(area / round, String(height)).toBeCloseTo(1, 1);
      else expect(area).toBeGreaterThan(round);
    }
    expect(of(4000)).toEqual([]);
    // Nothing is outside the land, where the heights have a cliff.
    const [x, y] = projectionOf(TEST_VIEW, ASPECT, 0)([46, 39.6])!;
    for (const { box } of items) expect(box![3] / GRID).toBeLessThan(y);
    expect(x).toBeGreaterThan(0);
  });

  it("have the heights of the real world", async () => {
    const cut = await read(near(5.3, 52.2, 500), source);
    // No land above 1 000 m on a map of the Netherlands.
    const classes = new Set(cut.layers.get("heights")!.map((item) => item.class));
    expect([...classes].sort()).toEqual(["200", "500"]);
  });
});
