// SPDX-License-Identifier: GPL-3.0-or-later

// The details of a small area as they are fetched (docs/adr/0089-details-for-a-map.md):
// what is said before anything is, that all of a map is of one edition, what is used when
// another view is chosen, and what a map has from the program's own data all the same.
// The tiles are made up here; the disputed areas and the seas are the real ones.

import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readCut, type MapCut } from "../cut.ts";
import type { MapWindow } from "../model.ts";
import { TEST_VIEW } from "../test-world.ts";
import type { TilesMissing } from "../tiles/fetch.ts";
import { KeptTiles } from "../tiles/kept.ts";
import { OPENFREEMAP } from "../tiles/service.ts";
import { smallCountry, tileOf } from "../tiles/test-vector.ts";
import { FetchedDetails } from "./fetched-details.ts";
import { makeRelief } from "./relief.ts";
import { WorldSource } from "./world.ts";

vi.setConfig({ testTimeout: 60_000 });

const read = async (file: URL) => new Uint8Array(await readFile(file));
const world = new WorldSource(read);
const ASPECT = 0.5625;
const HERE: [number, number] = [10.4, 63.42];
const at = (center: [number, number], km: number): MapWindow => ({
  ...TEST_VIEW,
  center,
  width: km / 6371,
  offset: [0, 0],
});
const FIRST = "20261220_080001_pt";
const NEXT = "20261227_080001_pt";

afterEach(() => vi.unstubAllGlobals());

/** Fetched details, from a service that has the small country in every tile. */
function setting(center = HERE, own = world) {
  const asked: string[] = [];
  const now = { edition: FIRST, answer: (_: string): Response | null => null };
  const things = smallCountry(center);
  vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
    const { origin, pathname } = new URL(address);
    expect(origin).toBe("https://tiles.openfreemap.org");
    // It asks to know which site it is, and not which page.
    expect([init.referrerPolicy, init.credentials]).toEqual(["strict-origin", "omit"]);
    asked.push(pathname);
    const other = now.answer(pathname);
    if (other !== null) return other;
    if (pathname === "/planet")
      return Response.json({
        tiles: [`${origin}/planet/${now.edition}/{z}/{x}/{y}.pbf`],
      });
    const [, edition, z, x, y] =
      /^\/planet\/(\w+)\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(pathname) ?? [];
    expect(edition).toBe(now.edition);
    return new Response(tileOf({ z: Number(z), x: Number(x), y: Number(y) }, things));
  });
  const kept = new KeptTiles(OPENFREEMAP, null);
  const details = new FetchedDetails(own, OPENFREEMAP, kept);
  const fetchAll = (view: MapWindow, signal = new AbortController().signal) =>
    details.fetch({ view, aspect: ASPECT }, { signal, progress: () => {} });
  const plan = (view: MapWindow) => details.plan({ view, aspect: ASPECT });
  const make = async (view: MapWindow) => {
    const languages = ["nb", "nn", "en"];
    const made = await details.make({ view, aspect: ASPECT, languages });
    return made === null ? null : { ...made, cut: (await readCut(made.bytes))! };
  };
  return { asked, now, details, fetchAll, plan, make };
}
const whyOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "came",
    (error: unknown) => (error as TilesMissing).why ?? String(error),
  );
const layer = (cut: MapCut, name: string) => cut.layers.get(name) ?? [];

describe("what details would be", () => {
  it.each([
    [10, 13],
    [40, 11],
    [150, 9],
  ])("for a map %i km wide is said before anybody is asked", async (km, level) => {
    const { asked, plan, fetchAll } = setting();
    const offer = await plan(at(HERE, km));
    if (offer.kind !== "offer") throw new Error(offer.kind);
    expect(offer.level).toBe(level);
    expect(offer.missing).toBeGreaterThan(8);
    expect(offer.missing).toBeLessThan(30);
    expect(offer.bytes).toBeGreaterThan(100_000);
    expect(offer.bytes).toBeLessThan(3_000_000);
    expect(asked).toEqual([]);
    await fetchAll(at(HERE, km));
    // The edition once, and each tile.
    expect(asked).toHaveLength(1 + offer.missing);
    expect(await plan(at(HERE, km))).toMatchObject({ missing: 0, bytes: 0 });
  });

  it("is nothing for a map of a country, or about a pole", async () => {
    const { plan, make } = setting();
    expect(await plan(at(HERE, 400))).toEqual({ kind: "wide", kilometres: 290 });
    expect(await make(at(HERE, 400))).toBeNull();
    expect(await plan(at([0, 89], 100))).toEqual({ kind: "none" });
  });

  it("is never more than the service allows, whatever the shape of the map", async () => {
    const { details } = setting();
    for (const [center, aspect] of [
      [HERE, 300],
      [[10, 84.5], 1],
      [HERE, 1 / 300],
    ] as const) {
      const found = await details.plan({ view: at([...center], 250), aspect });
      if (found.kind !== "offer") throw new Error(found.kind);
      expect(found.missing).toBeLessThanOrEqual(OPENFREEMAP.mostTiles);
      expect(found.bytes).toBeLessThanOrEqual(OPENFREEMAP.mostBytes / 2);
    }
  });
});

describe("a map of what was fetched", () => {
  it("has it, and says where it is from and of which day", async () => {
    const { fetchAll, make } = setting();
    const view = at(HERE, 40);
    expect(await make(view)).toBeNull();
    await fetchAll(view);
    const { cut, level, undrawn } = (await make(view))!;
    expect([level, cut.data]).toEqual([11, "osm-20261220"]);
    expect(undrawn).toEqual({ areas: [], hasCountries: true });
    // No border in sight: all of it is in one country, and that has its name.
    expect(layer(cut, "land").map(({ id, names }) => [id, names![0]])).toEqual([
      ["c:NOR", "Norge"],
    ]);
    expect(cut.sources.map(({ credit, required }) => [credit, required])).toEqual([
      ["© OpenStreetMap, openstreetmap.org/copyright", true],
      ["© OpenMapTiles.org", true],
    ]);
    expect(layer(cut, "roads").length).toBeGreaterThan(3);
    // A fjord that every map has a name for, which the tiles here do not.
    expect(layer(cut, "seas").map(({ names }) => names![0])).toContain(
      "Trondheimsfjorden",
    );
  });

  it("is of one edition, and what is kept of an older one is still used where it is enough", async () => {
    const { asked, now, fetchAll, make, plan } = setting();
    const view = at(HERE, 40);
    await fetchAll(view);
    const count = asked.length;
    now.edition = NEXT;
    // All of it is here: nobody is asked whether there is a newer.
    await fetchAll(view);
    expect(asked).toHaveLength(count);
    // A little to the side some are missing: then all of them are of the new edition.
    const beside = at([10.9, 63.42], 40);
    expect(await make(beside)).toBeNull();
    const offer = await plan(beside);
    if (offer.kind !== "offer") throw new Error(offer.kind);
    expect(offer.missing).toBeGreaterThan(0);
    await fetchAll(beside);
    expect((await make(beside))!.cut.data).toBe("osm-20261227");
    expect((await make(view))!.cut.data).toBe("osm-20261220");
  });

  it("is made of coarser tiles, or finer, when it shows another area that they hold", async () => {
    const { asked, fetchAll, make, plan } = setting();
    await fetchAll(at(HERE, 150));
    const count = asked.length;
    const closer = (await make(at([10.5, 63.45], 60)))!;
    expect(closer.level).toBe(9);
    expect(await plan(at([10.5, 63.45], 60))).toMatchObject({ level: 11 });
    expect(await make(at(HERE, 4))).toBeNull();
    expect(await make(at([14, 63.42], 150))).toBeNull();
    expect(asked).toHaveLength(count);
  });

  it("has the disputed areas in their fine outlines, and how every set of borders has them", async () => {
    const golan: [number, number] = [35.72, 33];
    const { fetchAll, make } = setting(golan);
    await fetchAll(at(golan, 40));
    const { cut, undrawn } = (await make(at(golan, 40)))!;
    expect(undrawn).toEqual({ areas: [], hasCountries: true });
    const land = layer(cut, "land");
    // Of borders the made-up tiles have none: these are the outline's own.
    expect(land.map(({ id }) => id).sort()).toEqual([
      "c:ISR",
      "c:SYR",
      "d:golan-heights",
    ]);
    const heights = land.find(({ id }) => id === "d:golan-heights")!;
    expect(heights.names).toEqual(["Golanhøydene", "Golanhøgdene", "Golan Heights"]);
    expect(heights.placements).toMatchObject({ un: "of:c:SYR", "c:USA": "of:c:ISR" });
    expect(cut.recognitions).toHaveLength(51);
    expect(layer(cut, "borders").map(({ between }) => between)).toContainEqual([
      "c:ISR",
      "d:golan-heights",
    ]);
  });

  it("says which disputed areas it has no lines for, and has them as the United Nations do", async () => {
    const junagadh: [number, number] = [70.5, 21.5];
    const { fetchAll, make } = setting(junagadh);
    await fetchAll(at(junagadh, 40));
    const { cut, undrawn } = (await make(at(junagadh, 40)))!;
    expect(undrawn.hasCountries).toBe(true);
    expect(undrawn.areas.map(({ id }) => id)).toEqual(["d:junagadh"]);
    const [area] = layer(cut, "disputed");
    expect(area).toMatchObject({ id: "d:junagadh", class: "disputed", box: null });
    expect(area!.placements).toMatchObject({ un: "of:c:IND", "c:PAK": "of:c:PAK" });
    const land = layer(cut, "land").filter(({ box }) => box !== null);
    expect(land.map(({ id }) => id)).toEqual(["c:IND"]);
    // Pakistan is there by its name, for whoever asks who claims it.
    expect(layer(cut, "land").map(({ id }) => id)).toContain("c:PAK");
  });

  it("is without countries where the outlines are not to be had, and says so of all that is disputed", async () => {
    const golan: [number, number] = [35.72, 33];
    const without = new WorldSource((file) =>
      file.href.includes("outlines") ? Promise.reject(new Error("gone")) : read(file),
    );
    const { fetchAll, make } = setting(golan, without);
    await fetchAll(at(golan, 40));
    const { cut, undrawn } = (await make(at(golan, 40)))!;
    expect(undrawn.hasCountries).toBe(false);
    expect(undrawn.areas.map(({ id }) => id)).toEqual(["d:golan-heights"]);
    expect(layer(cut, "land").map(({ id }) => id)).toEqual([undefined]);
  });

  it("has light and shade on its own land", async () => {
    const { details, fetchAll } = setting();
    const view = at(HERE, 40);
    const request = { view, aspect: ASPECT };
    const picture = { width: 160, height: 90 };
    expect(await details.land(request, picture)).toBeNull();
    await fetchAll(view);
    const land = (await details.land(request, picture))!;
    const share = (x: number, y: number): number => land[y * 160 + x]!;
    // The coast of the small country is eight kilometres west of the middle.
    expect([share(5, 45), share(150, 45)]).toEqual([0, 1]);
    let asked = 0;
    const relief = await makeRelief(request, {
      data: "test",
      heightSources: [],
      heights: async () => ({
        cell: 0.01,
        coarser: false,
        at: (longitude) => 3000 * Math.sin(longitude * 60),
      }),
      land: async () => {
        asked++;
        return [];
      },
      landCover: (size) => details.land(request, size),
    });
    expect(asked).toBe(0);
    expect(relief.bytes.length).toBeGreaterThan(500);
  });
});

describe("what goes wrong", () => {
  const gone = (status: number) => (path: string) =>
    path === "/planet" ? null : new Response("", { status });

  it.each([
    ["a tile that is not there", gone(404), "missing"],
    ["a service that says no", gone(403), "refused"],
    [
      "a tile that is something else",
      (path: string) => (path === "/planet" ? null : new Response("<html>")),
      "damaged",
    ],
    ["no word of which edition it is", () => Response.json({ tiles: [] }), "damaged"],
    ["a page in place of that word", () => new Response("<html>"), "damaged"],
    [
      "tiles at another address",
      () => Response.json({ tiles: ["https://evil.example/{z}/{x}/{y}.pbf"] }),
      "damaged",
    ],
    ["nothing where that is to be", () => new Response("", { status: 404 }), "missing"],
  ] as const)("is told of %s, and there is no map", async (_, answer, why) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { now, fetchAll, make } = setting();
    now.answer = answer;
    const view = at(HERE, 40);
    expect(await whyOf(fetchAll(view))).toBe(why);
    expect(await make(view)).toBeNull();
  });

  it("leaves what came for the next try", async () => {
    const { asked, now, fetchAll, make } = setting();
    const view = at(HERE, 40);
    now.answer = (path) =>
      path !== "/planet" && asked.length > 8 ? new Response("", { status: 403 }) : null;
    expect(await whyOf(fetchAll(view))).toBe("refused");
    now.answer = () => null;
    const from = asked.length;
    await fetchAll(view);
    const rest = asked.slice(from);
    expect(rest[0]).toBe("/planet");
    expect(rest.length).toBeLessThan(18);
    expect(new Set(rest).size).toBe(rest.length);
    expect(await make(view)).not.toBeNull();
  });
});
