// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type { Tile } from "./grid.ts";
import { KeptTiles } from "./kept.ts";
import { MAPTERHORN, OPENFREEMAP } from "./service.ts";

const TILE: Tile = { z: 9, x: 267, y: 142 };
const SEA: Tile = { z: 9, x: 200, y: 200 };
const FILE = new Uint8Array([5, 6, 7]);

/** The browser's caches, as far as they are used here. */
function caches(isFull = false) {
  const all = new Map<string, Map<string, Response>>();
  return {
    all,
    has: async (name: string) => all.has(name),
    delete: async (name: string) => all.delete(name),
    async open(name: string) {
      if (!all.has(name)) all.set(name, new Map());
      const files = all.get(name)!;
      return {
        match: async (key: string | Request) =>
          files.get(typeof key === "string" ? key : key.url)?.clone(),
        async put(key: string, response: Response) {
          if (isFull) throw new DOMException("Full", "QuotaExceededError");
          files.set(key, response);
        },
        delete: async (key: string) => files.delete(key),
        keys: async () => [...files.keys()].map((url) => new Request(url)),
      } as unknown as Cache;
    },
  };
}

describe("tiles that are kept", () => {
  it("are there the next time, also those the service has none of", async () => {
    const browser = caches();
    const kept = new KeptTiles(MAPTERHORN, browser);
    expect(await kept.get(TILE)).toBeUndefined();
    await kept.put(TILE, FILE);
    await kept.put(SEA, null);
    expect([...browser.all.keys()]).toEqual(["galatsa:fetched:mapterhorn"]);
    // Another worker, on another day.
    const later = new KeptTiles(MAPTERHORN, browser);
    expect(await later.get(TILE)).toEqual(FILE);
    expect(await later.get(SEA)).toBeNull();
    expect(await later.size()).toBe(3);
  });

  it("are gone when they are removed", async () => {
    const browser = caches();
    const kept = new KeptTiles(MAPTERHORN, browser);
    await kept.put(TILE, FILE);
    await kept.put(SEA, null);
    await kept.drop(SEA);
    expect(await kept.get(SEA)).toBeUndefined();
    expect(await kept.get(TILE)).toEqual(FILE);
    await kept.clear();
    // Asking how much there is makes no cache.
    expect(await kept.size()).toBe(0);
    expect(browser.all.size).toBe(0);
    expect(await kept.get(TILE)).toBeUndefined();
  });

  it.each([
    ["there are no caches", null],
    ["there is no room", caches(true)],
    [
      "the browser refuses",
      {
        has: () => Promise.reject(new Error("No")),
        open: () => Promise.reject(new Error("No")),
        delete: () => Promise.reject(new Error("No")),
      },
    ],
  ] as const)("are kept in memory where %s", async (_, browser) => {
    const kept = new KeptTiles(MAPTERHORN, browser);
    await kept.put(TILE, FILE);
    expect(await kept.get(TILE)).toEqual(FILE);
    expect(await kept.size()).toBe(0);
    await kept.clear();
    expect(await kept.get(TILE)).toBeUndefined();
  });

  it("do not fill the memory", async () => {
    const kept = new KeptTiles(MAPTERHORN, null);
    const large = new Uint8Array(20_000_000);
    for (let x = 0; x < 5; x++) await kept.put({ z: 9, x, y: 1 }, large);
    expect(await kept.get({ z: 9, x: 0, y: 1 })).toBeUndefined();
    expect(await kept.get({ z: 9, x: 4, y: 1 })).toBe(large);
  });

  it("are told apart by their edition, and the editions by what there is of them", async () => {
    const browser = caches();
    const kept = new KeptTiles(OPENFREEMAP, browser);
    expect(await kept.editions()).toEqual([]);
    await kept.edition("20261220_a").put(TILE, FILE);
    await kept.edition("20261227_b").put(SEA, null);
    const later = new KeptTiles(OPENFREEMAP, browser);
    // The newest first.
    expect(await later.editions()).toEqual(["20261227_b", "20261220_a"]);
    expect(await later.edition("20261220_a").has(TILE)).toBe(true);
    expect(await later.edition("20261227_b").has(TILE)).toBe(false);
    expect(await later.edition("20261227_b").has(SEA)).toBe(true);
    expect(await later.edition("20261227_b").get(SEA)).toBeNull();
    expect(await later.size()).toBe(3);
    // A service without editions has one.
    expect(await new KeptTiles(MAPTERHORN, browser).editions()).toEqual([""]);
  });
});
