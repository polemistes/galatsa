// SPDX-License-Identifier: GPL-3.0-or-later

// Finer heights for a view (docs/adr/0088-finer-heights.md): which level of tiles it
// needs, what is said before anything is fetched, what is used when only some of it is
// here, and whom the map then names. The tiles are made up here; the countries and the
// program's own heights are the real ones.

import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapWindow } from "../model.ts";
import { TEST_VIEW } from "../test-world.ts";
import { KeptTiles } from "../tiles/kept.ts";
import { MAPTERHORN } from "../tiles/service.ts";
import { heightTile } from "../tiles/test-tiles.ts";
import { FetchedHeights } from "./fetched-heights.ts";
import { WorldSource } from "./world.ts";

vi.setConfig({ testTimeout: 60_000 });

const world = new WorldSource(async (file) => new Uint8Array(await readFile(file)));
const ASPECT = 0.5625;
const at = (longitude: number, latitude: number, km: number): MapWindow => ({
  ...TEST_VIEW,
  center: [longitude, latitude],
  width: km / 6371,
  offset: [0, 0],
});
const HILLS = heightTile((x, y) => 700 + 300 * Math.sin(x / 9) * Math.cos(y / 11));

afterEach(() => vi.unstubAllGlobals());

/** Fetched heights, from a service that has a tile of hills wherever `has` says so. */
function setting(has: (z: number, x: number, y: number) => boolean = () => true) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (address: string) => {
    const { host, pathname } = new URL(address);
    expect(host).toBe("tiles.mapterhorn.com");
    asked.push(pathname);
    const [z, x, y] = pathname.match(/\d+/g)!.map(Number);
    return has(z!, x!, y!)
      ? new Response(HILLS)
      : new Response("Tile not found", { status: 404 });
  });
  const fetched = new FetchedHeights(world, MAPTERHORN, new KeptTiles(MAPTERHORN, null));
  const fetchAll = (view: MapWindow): Promise<void> =>
    fetched.fetch(
      { view, aspect: ASPECT },
      { signal: new AbortController().signal, progress: () => {} },
    );
  const heights = (view: MapWindow) => fetched.heights({ view, aspect: ASPECT });
  const plan = (view: MapWindow) => fetched.plan({ view, aspect: ASPECT });
  return { asked, fetched, fetchAll, heights, plan };
}
const levels = (asked: readonly string[]): number[] => [
  ...new Set(asked.map((path) => Number(/\d+/.exec(path)![0]))),
];

describe("what finer heights would be", () => {
  it.each([
    ["10 km", 10],
    ["40 km", 40],
    ["400 km", 400],
    ["1 500 km", 1500],
  ])("for a map of %s is said before anybody is asked", async (_, km) => {
    const { asked, plan, fetchAll } = setting();
    const view = at(8, 46.5, km);
    const offer = await plan(view);
    if (offer.kind !== "offer") throw new Error(offer.kind);
    expect(asked).toEqual([]);
    // As many cells as the picture has use for, or as there are, in a few dozen tiles.
    const cells = ((km / 6371) * (180 / Math.PI)) / offer.cell;
    expect(cells).toBeGreaterThan(km === 10 ? 700 : 1700);
    expect(cells).toBeLessThan(3500);
    expect(offer.missing).toBeGreaterThan(3);
    expect(offer.missing).toBeLessThan(45);
    expect(offer.bytes).toBe(offer.missing * 120_000);
    await fetchAll(view);
    expect(asked).toHaveLength(offer.missing);
    expect(await plan(view)).toEqual({ ...offer, missing: 0, bytes: 0 });
  });

  it("is nothing for a map of a continent, and at a pole", async () => {
    const { asked, plan } = setting();
    expect(await plan(at(15, 50, 4600))).toEqual({ kind: "wide", kilometres: 2000 });
    expect(await plan(at(0, -90, 300))).toEqual({ kind: "none" });
    expect(asked).toEqual([]);
  });

  it("is never too many tiles, also where they are narrow", async () => {
    const { plan } = setting();
    const north = await plan(at(-40, 83.5, 1000));
    expect(north).toMatchObject({ kind: "offer" });
    expect((north as { missing: number }).missing).toBeLessThanOrEqual(200);
  });
});

describe("the heights of a view", () => {
  const VALLEY = at(9.7, 61.55, 40);

  it("are from the tiles when all of them are here", async () => {
    const { asked, heights, fetchAll } = setting();
    expect(await heights(VALLEY)).toBeNull();
    expect(asked).toEqual([]);
    await fetchAll(VALLEY);
    expect(levels(asked)).toEqual([11]);
    const field = (await heights(VALLEY))!;
    expect(field.cell * 111_195).toBeCloseTo(18.2, 1);
    const some = Array.from({ length: 200 }, (_, i) => field.at(9.7 + i / 1000, 61.55));
    expect(Math.min(...some)).toBeLessThan(500);
    expect(Math.max(...some)).toBeGreaterThan(900);
  });

  it("are from those that are here for another view, where that is all of it", async () => {
    const { asked, heights, fetchAll } = setting();
    await fetchAll(VALLEY);
    const before = asked.length;
    // Moved a little and closer in: a finer level would do, but is not here.
    const inside = at(9.72, 61.56, 15);
    expect((await heights(inside))!.cell * 111_195).toBeCloseTo(18.2, 1);
    // Half of it is outside: not sharp on one side and blurred on the other.
    expect(await heights(at(10.4, 61.55, 40))).toBeNull();
    expect(await heights(at(9.7, 61.55, 90))).toBeNull();
    expect(asked).toHaveLength(before);
  });

  it("are the program's own where the service has no tile", async () => {
    // Nothing west of a line through Sognefjorden.
    const { heights, fetchAll } = setting((z, x) => x / 2 ** z > 0.5194);
    const view = at(7, 61.2, 400);
    await fetchAll(view);
    const field = (await heights(view))!;
    const own = await world.heights({ box: [4, 59, 10, 63], width: view.width });
    expect(field.at(5.9, 61.5)).toBeCloseTo(own.at(5.9, 61.5), 6);
    expect(field.at(8.3, 61.6)).not.toBeCloseTo(own.at(8.3, 61.6), 0);
  });

  it("are the program's own where the service has nothing at all", async () => {
    const { heights, fetchAll } = setting(() => false);
    const view = at(-3, 62, 300);
    await fetchAll(view);
    const field = (await heights(view))!;
    for (let x = -6; x < 0; x += 0.37) expect(field.at(x, 62)).toBeGreaterThanOrEqual(0);
    const own = await world.heights({ box: [-8, 60, 2, 64], width: view.width });
    expect(field.at(-6.9, 62.1)).toBeCloseTo(own.at(-6.9, 62.1), 6);
  });

  it("are gone when all that is kept has been removed", async () => {
    const { heights, fetchAll, fetched } = setting();
    await fetchAll(VALLEY);
    await fetched.forget();
    expect(await heights(VALLEY)).toBeNull();
  });
});

describe("who is named on a map", () => {
  const PAGE = "Mapterhorn, mapterhorn.com/attribution";
  const named = async (view: MapWindow): Promise<string[]> => {
    const { heights, fetchAll } = setting();
    await fetchAll(view);
    const { sources } = (await heights(view))!;
    return sources!
      .filter(({ required }) => required)
      .map(({ credit }) => (credit.startsWith("Produced") ? "Copernicus" : credit));
  };

  it.each([
    ["a valley in Norway", at(9.7, 61.55, 40), ["© Kartverket", PAGE]],
    ["Svalbard", at(16, 78.5, 200), ["© Norwegian Polar Institute", PAGE]],
    // The other side of the border is given to everybody without terms.
    ["the border of Norway and Sweden", at(12.2, 62, 150), ["© Kartverket", PAGE]],
    ["Sweden", at(15, 62.5, 100), []],
    ["the Caucasus", at(44.5, 42.7, 100), ["Copernicus", PAGE]],
    ["the sea", at(-30, 45, 100), []],
    [
      "where Switzerland, Germany and Austria meet",
      at(9.6, 47.5, 100),
      ["© BEV", "© GeoBasis-DE", "© swisstopo", "Copernicus", PAGE],
    ],
    // So many that the page has to do.
    ["the middle of Europe", at(14, 48.5, 1200), ["Copernicus", PAGE]],
    // The date line is no edge.
    ["Fiji", at(179.9, -17.5, 300), ["Copernicus", PAGE]],
  ])("of %s", async (_, view, names) => {
    expect(await named(view)).toEqual(names);
  });
});
