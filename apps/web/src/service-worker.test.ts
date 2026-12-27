// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  cacheName,
  cachesToRemove,
  installServiceWorker,
  mapsCacheName,
  metaCacheName,
  SKIP_WAITING,
  type WaitableEvent,
  type WorkerFetchEvent,
  type WorkerMessageEvent,
  type WorkerScope,
} from "./service-worker.ts";

const SCOPE = "https://example.test/galatsa/";

/** Caches in memory, kept in the order they were made, as CacheStorage keeps them. */
class MemoryCaches {
  readonly stores = new Map<string, Map<string, Response>>();

  readonly fetch: (request: Request) => Promise<Response>;

  constructor(fetch: (request: Request) => Promise<Response>) {
    this.fetch = fetch;
  }

  async open(name: string): Promise<Cache> {
    let store = this.stores.get(name);
    if (store === undefined) {
      store = new Map();
      this.stores.set(name, store);
    }
    const entries = store;
    const fetch = this.fetch;
    const key = (request: RequestInfo | URL) =>
      typeof request === "string"
        ? request
        : request instanceof URL
          ? request.href
          : request.url;
    return {
      async match(request: RequestInfo | URL) {
        return entries.get(key(request))?.clone();
      },
      async put(request: RequestInfo | URL, response: Response) {
        entries.set(key(request), response);
      },
      async delete(request: RequestInfo | URL) {
        return entries.delete(key(request));
      },
      async keys() {
        return [...entries.keys()].map((url) => new Request(url));
      },
      async addAll(requests: Request[]) {
        // All or nothing, as the browser's addAll.
        const responses = await Promise.all(requests.map((r) => fetch(r)));
        if (responses.some((r) => !r.ok)) throw new TypeError("A file was not found");
        requests.forEach((r, i) => entries.set(r.url, responses[i]!));
      },
    } as unknown as Cache;
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }

  async has(name: string): Promise<boolean> {
    return this.stores.has(name);
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    for (const name of this.stores.keys()) {
      const hit = await (await this.open(name)).match(request);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
}

/** A site on the network: its files, and whether it can be reached. */
class Network {
  files = new Map<string, string>();
  online = true;
  readonly requests: Request[] = [];

  fetch = async (request: Request): Promise<Response> => {
    this.requests.push(request);
    if (!this.online) throw new TypeError("Failed to fetch");
    const body = this.files.get(request.url);
    return body === undefined
      ? new Response("not found", { status: 404 })
      : new Response(body, { status: 200 });
  };
}

/** A worker installed with `files`, and its events to drive. */
function worker(
  network: Network,
  caches: MemoryCaches,
  version: string,
  files: string[],
  whenUsed: string[] = [],
  maps: string[] = [],
) {
  const listeners = new Map<string, (event: never) => void>();
  const calls = { skipWaiting: 0, claim: 0 };
  const scope: WorkerScope = {
    scopeUrl: SCOPE,
    caches: caches as unknown as CacheStorage,
    fetch: network.fetch,
    skipWaiting: async () => {
      calls.skipWaiting++;
    },
    claimClients: async () => {
      calls.claim++;
    },
    on: (type: string, listener: (event: never) => void) => listeners.set(type, listener),
  } as WorkerScope;
  installServiceWorker(scope, { version, files, maps, whenUsed });

  const waitable = async (type: "install" | "activate"): Promise<void> => {
    let work: Promise<unknown> = Promise.resolve();
    const event: WaitableEvent = { waitUntil: (p) => (work = p) };
    (listeners.get(type) as (event: WaitableEvent) => void)(event);
    await work;
  };
  return {
    calls,
    install: () => waitable("install"),
    activate: () => waitable("activate"),
    message: (data: unknown) =>
      (listeners.get("message") as (event: WorkerMessageEvent) => void)({ data }),
    /** The response the worker gives, or null if it lets the request go by. */
    fetch: async (url: string, init: RequestInit = {}): Promise<Response | null> => {
      let answer: Promise<Response> | null = null;
      // Node's Request refuses mode "navigate"; the worker only reads it.
      const request = new Request(url, { ...init, mode: "cors" });
      if (init.mode === "navigate")
        Object.defineProperty(request, "mode", { value: "navigate" });
      const event: WorkerFetchEvent = {
        request,
        respondWith: (response) => (answer = response),
        waitUntil: () => {},
      };
      (listeners.get("fetch") as (event: WorkerFetchEvent) => void)(event);
      return answer;
    },
  };
}

function site(version: string): Network {
  const network = new Network();
  for (const file of ["index.html", "assets/index.js", "assets/font.woff2"])
    network.files.set(`${SCOPE}${file}`, `${version}:${file}`);
  return network;
}

const FILES = ["index.html", "assets/index.js", "assets/font.woff2"];
/** The map data in the cache, by the files' names. */
const mapsIn = (caches: MemoryCaches): string[] =>
  [...(caches.stores.get(mapsCacheName(SCOPE))?.keys() ?? [])]
    .map((url) => url.slice(SCOPE.length))
    .sort();

describe("the service worker", () => {
  it("keeps every listed file at install, past the HTTP cache", async () => {
    const network = site("1");
    const caches = new MemoryCaches(network.fetch);
    await worker(network, caches, "1", FILES).install();
    const store = caches.stores.get(cacheName(SCOPE, "1"))!;
    expect([...store.keys()].sort()).toEqual(FILES.map((f) => `${SCOPE}${f}`).sort());
    expect(network.requests.every((r) => r.cache === "reload")).toBe(true);
  });

  it("fails the install, keeping nothing, when a file is missing", async () => {
    const network = site("1");
    network.files.delete(`${SCOPE}assets/font.woff2`);
    const caches = new MemoryCaches(network.fetch);
    await expect(worker(network, caches, "1", FILES).install()).rejects.toThrow();
    expect(await caches.keys()).toEqual([]);
  });

  it("answers the page and its files from the cache without a network", async () => {
    const network = site("1");
    const caches = new MemoryCaches(network.fetch);
    const sw = worker(network, caches, "1", FILES);
    await sw.install();
    await sw.activate();
    network.online = false;
    for (const url of [SCOPE, `${SCOPE}?lang=nb`, `${SCOPE}index.html?scene=bench`]) {
      const page = await sw.fetch(url, { mode: "navigate" });
      expect(await page!.text()).toBe("1:index.html");
    }
    expect(await (await sw.fetch(`${SCOPE}assets/index.js`))!.text()).toBe(
      "1:assets/index.js",
    );
  });

  it("lets other requests go to the network, and leaves other sites and writes alone", async () => {
    const network = site("1");
    network.files.set(`${SCOPE}assets/sample-scene.js`, "scene");
    const caches = new MemoryCaches(network.fetch);
    const sw = worker(network, caches, "1", FILES);
    await sw.install();
    await sw.activate();
    const before = network.requests.length;
    expect(await (await sw.fetch(`${SCOPE}assets/sample-scene.js`))!.text()).toBe(
      "scene",
    );
    expect(network.requests.length).toBe(before + 1);
    // Nothing new is kept.
    expect(caches.stores.get(cacheName(SCOPE, "1"))!.size).toBe(FILES.length);
    expect(await sw.fetch("https://elsewhere.test/x.js")).toBeNull();
    expect(await sw.fetch("https://example.test/other/x.js")).toBeNull();
    expect(await sw.fetch(`${SCOPE}assets/index.js`, { method: "POST" })).toBeNull();
  });

  it("keeps the version in use before, and removes older ones, when a new one takes over", async () => {
    let current = site("1");
    const caches = new MemoryCaches((request) => current.fetch(request));
    for (const version of ["1", "2", "3"]) {
      const network = site(version);
      current = network;
      const sw = worker(network, caches, version, FILES);
      await sw.install();
      await sw.activate();
    }
    expect(await caches.keys()).toEqual([
      mapsCacheName(SCOPE),
      metaCacheName(SCOPE),
      cacheName(SCOPE, "2"),
      cacheName(SCOPE, "3"),
    ]);
    // A page still on version 2 finds a file only version 2 has.
    caches.stores
      .get(cacheName(SCOPE, "2"))!
      .set(`${SCOPE}assets/old.js`, new Response("old"));
    const network = site("3");
    network.online = false;
    const sw = worker(network, caches, "3", FILES);
    expect(await (await sw.fetch(`${SCOPE}assets/old.js`))!.text()).toBe("old");
    // The page itself is the new version's.
    expect(await (await sw.fetch(SCOPE, { mode: "navigate" }))!.text()).toBe(
      "3:index.html",
    );
  });

  it("keeps the version that was in use, not merely the one made before, when an update was skipped", async () => {
    const caches = new MemoryCaches(site("1").fetch);
    const one = worker(site("1"), caches, "1", FILES);
    await one.install();
    await one.activate();
    // Version 2 was installed but never took over; version 3 does.
    await worker(site("2"), caches, "2", FILES).install();
    const three = worker(site("3"), caches, "3", FILES);
    await three.install();
    await three.activate();
    expect(await caches.keys()).toEqual([
      cacheName(SCOPE, "1"),
      mapsCacheName(SCOPE),
      metaCacheName(SCOPE),
      cacheName(SCOPE, "3"),
    ]);
  });

  it("looks for a missing file only in the version before, not in older ones or another site's", async () => {
    let current = site("1");
    const caches = new MemoryCaches((request) => current.fetch(request));
    // Another site on the same origin, with a cache of its own.
    const other = "https://example.test/other/";
    (await caches.open(cacheName(other, "x"))).put(
      `${SCOPE}assets/elsewhere.js`,
      new Response("other site"),
    );
    for (const version of ["1", "2"]) {
      current = site(version);
      const sw = worker(current, caches, version, FILES);
      await sw.install();
      await sw.activate();
    }
    expect(await caches.has(cacheName(other, "x"))).toBe(true);
    // A file only version 1 had, while version 2 runs: found (1 is the previous).
    caches.stores
      .get(cacheName(SCOPE, "1"))!
      .set(`${SCOPE}assets/one.js`, new Response("1"));
    const network = site("2");
    network.online = false;
    const two = worker(network, caches, "2", FILES);
    expect(await (await two.fetch(`${SCOPE}assets/one.js`))!.text()).toBe("1");
    // Not from another site's cache: that goes to the network (here: none).
    await expect(two.fetch(`${SCOPE}assets/elsewhere.js`)).rejects.toThrow(
      "Failed to fetch",
    );
  });

  it("keeps the finer map data once it is used, through updates, until a version has it no more", async () => {
    const [land, roads] = ["assets/land-10m-a.gmd", "assets/roads-10m-b.gmd"];
    let current = site("1");
    const caches = new MemoryCaches((request) => current.fetch(request));
    current.files.set(`${SCOPE}${land}`, "land").set(`${SCOPE}${roads}`, "roads");
    const one = worker(current, caches, "1", FILES, [land, roads]);
    await one.install();
    await one.activate();
    // Not fetched before it is asked for.
    expect(current.requests.map(({ url }) => url)).not.toContain(`${SCOPE}${land}`);
    expect(await (await one.fetch(`${SCOPE}${land}`))!.text()).toBe("land");
    // One that is not there is not kept.
    current.files.delete(`${SCOPE}${roads}`);
    expect((await one.fetch(`${SCOPE}${roads}`))!.status).toBe(404);
    await Promise.resolve();
    current.online = false;
    expect(await (await one.fetch(`${SCOPE}${land}`))!.text()).toBe("land");
    await expect(one.fetch(`${SCOPE}${roads}`)).rejects.toThrow("Failed to fetch");

    current = site("2");
    const two = worker(current, caches, "2", FILES, [land]);
    await two.install();
    await two.activate();
    current.online = false;
    expect(await (await two.fetch(`${SCOPE}${land}`))!.text()).toBe("land");
    current = site("3");
    const three = worker(current, caches, "3", FILES, ["assets/land-10m-c.gmd"]);
    await three.install();
    await three.activate();
    // A window may still run the version before, which has it.
    expect(mapsIn(caches)).toEqual([land]);
    current = site("4");
    const four = worker(current, caches, "4", FILES, ["assets/land-10m-c.gmd"]);
    await four.install();
    await four.activate();
    expect(mapsIn(caches)).toEqual([]);
  });

  it("fetches the coarser map data once, and not again with a new version that has the same", async () => {
    const [land, names] = ["maps/land-50m.a.gmd", "maps/names-50m.b.gmd"];
    const withMaps = (version: string, files: Record<string, string>): Network => {
      const network = site(version);
      for (const [file, body] of Object.entries(files))
        network.files.set(`${SCOPE}${file}`, body);
      return network;
    };
    const asked = (network: Network): string[] =>
      network.requests
        .map(({ url }) => url.slice(SCOPE.length))
        .filter((file) => file.startsWith("maps/"))
        .sort();
    let current = withMaps("1", { [land]: "land", [names]: "names" });
    const caches = new MemoryCaches((request) => current.fetch(request));
    const start = async (version: string, maps: string[]) => {
      const sw = worker(current, caches, version, FILES, [], maps);
      await sw.install();
      await sw.activate();
      return sw;
    };
    await start("1", [land, names]);
    expect(asked(current)).toEqual([land, names]);

    current = withMaps("2", { [land]: "land", [names]: "names" });
    await start("2", [land, names]);
    expect(asked(current)).toEqual([]);
    expect(current.requests.length).toBeGreaterThan(0);

    // Of a version where one has changed, only that one.
    const changed = "maps/names-50m.c.gmd";
    current = withMaps("3", { [land]: "land", [changed]: "new names" });
    const three = await start("3", [land, changed]);
    expect(asked(current)).toEqual([changed]);
    current.online = false;
    expect(await (await three.fetch(`${SCOPE}${land}`))!.text()).toBe("land");
    expect(await (await three.fetch(`${SCOPE}${changed}`))!.text()).toBe("new names");
    expect(await (await three.fetch(`${SCOPE}${names}`))!.text()).toBe("names");
  });

  it("goes on with the map data it has when an install that failed is tried again", async () => {
    const [land, names] = ["maps/land-50m.a.gmd", "maps/names-50m.b.gmd"];
    const network = site("1");
    network.files.set(`${SCOPE}${land}`, "land");
    const caches = new MemoryCaches(network.fetch);
    const sw = worker(network, caches, "1", FILES, [], [land, names]);
    await expect(sw.install()).rejects.toThrow(/names-50m/);
    expect(await caches.has(cacheName(SCOPE, "1"))).toBe(false);
    network.files.set(`${SCOPE}${names}`, "names");
    await sw.install();
    const asked = network.requests.map(({ url }) => url);
    expect(asked.filter((url) => url === `${SCOPE}${land}`)).toHaveLength(1);
    expect(mapsIn(caches)).toEqual([land, names]);
  });

  it("fetches map data the browser has thrown away again, and keeps it", async () => {
    const [coarse, fine] = ["maps/land-50m.a.gmd", "maps/land-10m.b.gmd"];
    const network = site("1");
    network.files.set(`${SCOPE}${coarse}`, "coarse").set(`${SCOPE}${fine}`, "fine");
    const caches = new MemoryCaches(network.fetch);
    const sw = worker(network, caches, "1", FILES, [fine], [coarse]);
    await sw.install();
    await sw.activate();
    await sw.fetch(`${SCOPE}${fine}`);
    expect(mapsIn(caches)).toEqual([fine, coarse]);
    for (const isAllGone of [false, true]) {
      if (isAllGone) await caches.delete(mapsCacheName(SCOPE));
      else for (const store of caches.stores.values()) store.delete(`${SCOPE}${fine}`);
      expect(await (await sw.fetch(`${SCOPE}${fine}`))!.text()).toBe("fine");
      expect(await (await sw.fetch(`${SCOPE}${coarse}`))!.text()).toBe("coarse");
      expect(mapsIn(caches)).toEqual([fine, coarse]);
    }
  });

  it("does not keep a page that is given in place of map data, nor what the page keeps itself", async () => {
    const fine = "maps/land-10m.b.gmd";
    const network = site("1");
    const caches = new MemoryCaches(network.fetch);
    const sw = worker(network, caches, "1", FILES, [fine]);
    await sw.install();
    await sw.activate();
    network.files.set(`${SCOPE}${fine}`, "fine");
    const answer = await sw.fetch(`${SCOPE}${fine}`, { cache: "no-store" });
    expect(await answer!.text()).toBe("fine");
    expect(mapsIn(caches)).toEqual([]);
    const page = (): Promise<Response> =>
      Promise.resolve(
        new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }),
      );
    const wrong = worker({ ...network, fetch: page } as Network, caches, "1", FILES, [
      fine,
    ]);
    expect(await (await wrong.fetch(`${SCOPE}${fine}`))!.text()).toBe("<!doctype html>");
    expect(mapsIn(caches)).toEqual([]);
  });

  it("waits for the page to let it take over, and takes control of open pages when it does", async () => {
    const network = site("1");
    const sw = worker(network, new MemoryCaches(network.fetch), "1", FILES);
    await sw.install();
    expect(sw.calls.skipWaiting).toBe(0);
    sw.message({ type: "something else" });
    sw.message(null);
    expect(sw.calls.skipWaiting).toBe(0);
    sw.message({ type: SKIP_WAITING });
    expect(sw.calls.skipWaiting).toBe(1);
    await sw.activate();
    expect(sw.calls.claim).toBe(1);
  });
});

describe("cachesToRemove", () => {
  it("removes only this site's version caches but the current and the previous", () => {
    const other = "https://example.test/other/";
    const v = (version: string) => cacheName(SCOPE, version);
    expect(
      cachesToRemove(
        [v("a"), v("b"), v("c"), metaCacheName(SCOPE), cacheName(other, "a"), "other"],
        SCOPE,
        v("c"),
        v("b"),
      ),
    ).toEqual([v("a")]);
    expect(cachesToRemove([v("a"), v("b")], SCOPE, v("b"), null)).toEqual([v("a")]);
  });
});
