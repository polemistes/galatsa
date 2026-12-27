// SPDX-License-Identifier: GPL-3.0-or-later

// All of the map data on the machine (docs/adr/0081): fetched when the user asks,
// each file once, taken up again where it stopped, and taken away.

import { describe, expect, it, vi } from "vitest";
import { KeptMaps } from "./kept-maps.ts";
import { MemoryCaches, Network } from "./memory-caches.ts";
import { mapsCacheName } from "./service-worker.ts";

const SCOPE = "https://example.test/galatsa/";
const LIST = `${SCOPE}fine-maps.json`;
const FILES = Array.from({ length: 20 }, (_, i) => `maps/land-10m-${i}.0a1b.gmd`);
const ADDRESSES = FILES.map((file) => `${SCOPE}${file}`).sort();
const ALL = FILES.length * 1000;

function setUp(options: { readonly wish?: boolean } = {}) {
  const network = new Network();
  network.files.set(LIST, JSON.stringify(FILES.map((file) => ({ file, bytes: 1000 }))));
  for (const address of ADDRESSES) network.files.set(address, "data");
  const user = { wish: options.wish ?? false, persisted: 0 };
  const caches = new MemoryCaches(network.fetch);
  const maps = new KeptMaps({
    scopeUrl: SCOPE,
    caches: caches as unknown as CacheStorage,
    fetch: (request) => network.fetch(request),
    wish: { get: () => user.wish, set: (value) => (user.wish = value) },
    persist: async () => user.persisted++,
  });
  const cache = () => caches.open(mapsCacheName(SCOPE));
  const here = async (): Promise<string[]> =>
    (await (await cache()).keys()).map(({ url }) => url).sort();
  const done = (): Promise<void> =>
    vi.waitFor(() => expect(maps.state).toMatchObject({ isFetching: false }));
  const asked = (): string[] => network.requests.map(({ url }) => url);
  return { network, user, maps, cache, here, done, asked };
}

describe("all of the map data on the machine", () => {
  it("is not fetched before the user asks, and what is here is told", async () => {
    const { maps, cache, here, done, asked } = setUp();
    await (await cache()).put(ADDRESSES[0]!, new Response("data"));
    maps.goOn();
    maps.look();
    await done();
    expect(maps.state).toEqual({
      all: ALL,
      here: 1000,
      isFetching: false,
      problem: null,
    });
    expect(asked()).toEqual([LIST]);
    expect(await here()).toEqual([ADDRESSES[0]]);
  });

  it("comes when the user asks, but for what is here, a few files at a time", async () => {
    const { network, user, maps, cache, here, done, asked } = setUp();
    await (await cache()).put(ADDRESSES[0]!, new Response("data"));
    const { fetch } = network;
    let now = 0;
    let most = 0;
    network.fetch = async (request) => {
      most = Math.max(most, ++now);
      await new Promise((resolve) => setTimeout(resolve));
      now--;
      return fetch(request);
    };
    const told: number[] = [];
    maps.subscribe(() => told.push(maps.state!.here));
    maps.keepAll();
    await done();
    expect(maps.state).toMatchObject({ here: ALL, problem: null });
    expect(await here()).toEqual(ADDRESSES);
    expect(user).toEqual({ wish: true, persisted: 1 });
    expect(told.length).toBeGreaterThan(5);
    expect(told).toEqual([...told].sort((a, b) => a - b));
    expect(most).toBeLessThanOrEqual(6);
    expect(asked()).not.toContain(ADDRESSES[0]);
    // So that the service worker leaves the keeping to the page.
    const files = network.requests.filter(({ url }) => url !== LIST);
    expect(files.every(({ cache }) => cache === "no-store")).toBe(true);
  });

  it("says that the network went, and goes on from there when it is back", async () => {
    const { network, maps, here, done, asked } = setUp();
    const { fetch } = network;
    let left = 8;
    network.fetch = async (request) => {
      if (request.url !== LIST && left-- <= 0) network.online = false;
      return fetch(request);
    };
    maps.keepAll();
    await done();
    expect(maps.state).toMatchObject({ problem: "network" });
    const before = await here();
    expect(before.length).toBeGreaterThan(0);
    expect(before.length).toBeLessThan(FILES.length);
    network.fetch = fetch;
    network.online = true;
    network.requests.length = 0;
    maps.goOn();
    await vi.waitFor(() => expect(maps.state).toMatchObject({ here: ALL }));
    await done();
    expect(maps.state).toMatchObject({ problem: null });
    for (const address of before) expect(asked()).not.toContain(address);
  });

  it("says that there is no room", async () => {
    const { maps, cache, done } = setUp();
    const real = await cache();
    let left = 5;
    vi.spyOn(MemoryCaches.prototype, "open").mockResolvedValue({
      ...real,
      put: async (request, response) => {
        if (left-- <= 0) throw new DOMException("Full", "QuotaExceededError");
        await real.put(request, response);
      },
    } as Cache);
    maps.keepAll();
    await done();
    vi.restoreAllMocks();
    expect(maps.state).toMatchObject({ here: 5000, problem: "room" });
  });

  it("is fetched again at the start where the browser threw it away, or a version has more", async () => {
    const { maps, here, done } = setUp({ wish: true });
    maps.goOn();
    await vi.waitFor(async () => expect(await here()).toEqual(ADDRESSES));
    await done();
  });

  it("stops when the user says so, and what has come stays", async () => {
    const { network, user, maps, here, done } = setUp();
    const { fetch } = network;
    network.fetch = async (request) => {
      if (request.url === ADDRESSES.at(-1)) maps.stop();
      return fetch(request);
    };
    maps.keepAll();
    await done();
    // What was on its way when it stopped is not kept.
    expect((await here()).length).toBeLessThan(FILES.length);
    expect(maps.state).toMatchObject({ isFetching: false, problem: null });
    expect(user.wish).toBe(false);
  });

  it("is taken away, and nothing but it", async () => {
    const { user, maps, cache, here, done } = setUp();
    const coarse = `${SCOPE}maps/land-50m.0a1b.gmd`;
    await (await cache()).put(coarse, new Response("data"));
    maps.keepAll();
    await done();
    maps.remove();
    await vi.waitFor(() => expect(maps.state).toMatchObject({ here: 0 }));
    expect(await here()).toEqual([coarse]);
    expect(user.wish).toBe(false);
  });
});
