// SPDX-License-Identifier: GPL-3.0-or-later

// Tiles from a service (docs/adr/0088-finer-heights.md): some at a time, kept as they
// come, and all or nothing for whoever asks. The service is made up here.

import { describe, expect, it, vi } from "vitest";
import {
  TilesMissing,
  fetchTiles,
  newestEdition,
  type FetchTilesOptions,
  type TileStore,
} from "./fetch.ts";
import type { Tile } from "./grid.ts";
import type { TileService } from "./service.ts";

const SERVICE: TileService = {
  id: "test",
  name: "Test",
  host: "tiles.invalid",
  address: ({ z, x, y }) => `https://tiles.invalid/${z}/${x}/${y}`,
  privacy: "https://tiles.invalid/",
  finest: 5,
  atOnce: 4,
  mostTiles: 50,
  mostBytes: 10_000,
  mostTileBytes: 1_000,
  hasAll: false,
  saysWho: false,
};
const TILES: readonly Tile[] = Array.from({ length: 12 }, (_, x) => ({ z: 5, x, y: 3 }));
const FILE = new Uint8Array([1, 2, 3]);

type Answer = (x: number, attempt: number) => Response | Promise<Response>;

/** A service that answers as it is told to, and what became of it. */
function setting(answer: Answer) {
  const kept = new Map<number, Uint8Array | null>();
  const store: TileStore = {
    has: async ({ x }) => kept.has(x),
    get: async ({ x }) => kept.get(x),
    put: async ({ x }, file) => void kept.set(x, file),
  };
  const asked: number[] = [];
  const waits: number[] = [];
  const steps: string[] = [];
  const now = { running: 0, most: 0 };
  const options = {
    store,
    accept: (file) => file[0] === 1,
    progress: (done, all) => void steps.push(`${done}/${all}`),
    async wait(ms, signal) {
      waits.push(ms);
      await new Promise((resolve) => setTimeout(resolve));
      signal.throwIfAborted();
    },
    fetch: vi.fn(async (address: string, init: RequestInit) => {
      const x = Number(/\/(\d+)\/3$/.exec(address)![1]);
      asked.push(x);
      now.most = Math.max(now.most, ++now.running);
      try {
        await new Promise((resolve) => setTimeout(resolve));
        init.signal?.throwIfAborted();
        return await answer(x, asked.filter((one) => one === x).length);
      } finally {
        now.running--;
      }
    }) as unknown as typeof fetch,
  } satisfies FetchTilesOptions;
  const run = (signal?: AbortSignal) =>
    fetchTiles(SERVICE, TILES, {
      ...options,
      ...(signal === undefined ? {} : { signal }),
    });
  return { kept, asked, waits, steps, now, options, run };
}

const good = (): Response => new Response(FILE);
const status = (code: number, headers: Record<string, string> = {}): Response =>
  new Response(code === 204 ? null : "no", { status: code, headers });
const whyOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "came",
    (error: unknown) => (error instanceof TilesMissing ? error.why : String(error)),
  );

describe("tiles are fetched", () => {
  it("four at a time, each once, and kept", async () => {
    const { run, asked, kept, now, steps } = setting(good);
    expect(await run()).toEqual({ fetched: 12, bytes: 36 });
    expect([...asked].sort((a, b) => a - b)).toEqual(TILES.map(({ x }) => x));
    expect(now.most).toBe(4);
    expect(kept.size).toBe(12);
    expect(kept.get(7)).toEqual(FILE);
    expect(steps[0]).toBe("0/12");
    expect(steps.at(-1)).toBe("12/12");
  });

  it("without telling who asks, and from nowhere else than the service", async () => {
    const { run, options } = setting(good);
    await run();
    for (const [address, init] of vi.mocked(options.fetch).mock.calls) {
      expect(address).toMatch(/^https:\/\/tiles\.invalid\/5\/\d+\/3$/);
      expect(init).toEqual({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: expect.any(AbortSignal) as AbortSignal,
      });
    }
  });

  it("only where they are not here already", async () => {
    const { run, asked, kept, steps } = setting(good);
    for (const { x } of TILES.slice(2)) kept.set(x, x === 5 ? null : FILE);
    await run();
    expect([...asked].sort()).toEqual([0, 1]);
    expect(steps.at(-1)).toBe("2/2");
    asked.length = 0;
    await run();
    expect(asked).toEqual([]);
  });

  it("and one the service does not have is an answer, which is kept too", async () => {
    const { run, kept } = setting((x) =>
      x === 3 ? status(404) : x === 4 ? status(204) : good(),
    );
    expect(await whyOf(run())).toBe("came");
    expect(kept.get(3)).toBeNull();
    expect(kept.get(4)).toBeNull();
  });

  it("again after a wait where the service is busy, as long as it asks for", async () => {
    const { run, waits, asked } = setting((x, attempt) =>
      x === 2 && attempt === 1
        ? status(429, { "Retry-After": "7" })
        : x === 9 && attempt < 3
          ? status(503)
          : good(),
    );
    expect(await whyOf(run())).toBe("came");
    expect(waits.sort((a, b) => a - b)).toEqual([1000, 3000, 7000]);
    expect(asked.filter((x) => x === 9)).toHaveLength(3);
  });

  it("again where the network fails for a moment", async () => {
    const { run } = setting((x, attempt) => {
      if (x === 6 && attempt === 1) throw new TypeError("Failed to fetch");
      return good();
    });
    expect(await whyOf(run())).toBe("came");
  });
});

describe("when not all tiles come", () => {
  const down = (): never => {
    throw new TypeError("Failed to fetch");
  };

  it.each<[string, Answer, string]>([
    ["the network is gone", down, "offline"],
    ["the service is busy for long", () => status(500), "busy"],
    ["it asks for a long wait", () => status(429, { "Retry-After": "600" }), "busy"],
    ["it says no", () => status(403), "refused"],
    ["a file cannot be read", () => new Response("<html>"), "damaged"],
    ["a file is too large", () => new Response(new Uint8Array(1_001)), "damaged"],
    [
      "a file says that it is too large",
      () => new Response(FILE, { headers: { "Content-Length": "5000" } }),
      "damaged",
    ],
  ])("since %s, it says why, stops, and keeps what came", async (_, wrong, why) => {
    const { run, kept, asked, now } = setting((x) => (x === 5 ? wrong(x, 1) : good()));
    expect(await whyOf(run())).toBe(why);
    expect(now.running).toBe(0);
    expect(kept.has(5)).toBe(false);
    expect(kept.size).toBeGreaterThan(3);
    // Nobody goes on by themselves afterwards.
    const before = asked.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toHaveLength(before);
  });

  it("one that says no is not asked again", async () => {
    const { run, asked } = setting(() => status(403));
    expect(await whyOf(run())).toBe("refused");
    expect(asked.length).toBeLessThanOrEqual(4);
  });

  it("the next try goes on from there", async () => {
    let isUp = false;
    const { run, asked } = setting((x) => (x >= 8 && !isUp ? down() : good()));
    expect(await whyOf(run())).toBe("offline");
    isUp = true;
    asked.length = 0;
    expect(await whyOf(run())).toBe("came");
    expect([...asked].sort((a, b) => a - b)).toEqual([8, 9, 10, 11]);
  });

  it("since the user cancelled, nothing more is asked for", async () => {
    const stop = new AbortController();
    const { run, asked, kept, now } = setting((x) => {
      if (x === 4) stop.abort();
      return good();
    });
    await expect(run(stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(now.running).toBe(0);
    expect(asked.length).toBeLessThan(10);
    expect(kept.size).toBeGreaterThan(0);
    asked.length = 0;
    await expect(run(stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(asked).toEqual([]);
  });

  it("since the user cancelled while it waited for a busy service", async () => {
    const stop = new AbortController();
    const { options } = setting(() => status(503));
    const running = fetchTiles(SERVICE, TILES, {
      ...options,
      signal: stop.signal,
      // As long as it takes: the user does not wait for it.
      wait: (_, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("Stopped")));
          stop.abort();
        }),
    });
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
  });

  it("there is an end to how much is fetched", async () => {
    const { options, asked } = setting(() => {
      const file = new Uint8Array(900);
      file[0] = 1;
      return new Response(file);
    });
    expect(await whyOf(fetchTiles(SERVICE, TILES, options))).toBe("too-much");
    asked.length = 0;
    const many = Array.from({ length: 51 }, (_, x) => ({ z: 5, x: x + 100, y: 3 }));
    expect(await whyOf(fetchTiles(SERVICE, many, options))).toBe("too-much");
    expect(asked).toEqual([]);
  });
});

describe("a service that has every tile, in editions", () => {
  const EDITED: TileService = {
    ...SERVICE,
    address: ({ z, x, y }, edition) => `https://tiles.invalid/${edition}/${z}/${x}/${y}`,
    editions: {
      address: "https://tiles.invalid/latest",
      newest: (answer) => (answer as { is?: string } | null)?.is ?? null,
      of: () => null,
    },
    hasAll: true,
    saysWho: true,
  };

  it("is asked which is the newest, once, and told which site asks", async () => {
    const calls: [string, RequestInit][] = [];
    const answer = async (address: string, init: RequestInit): Promise<Response> => {
      calls.push([address, init]);
      return address.endsWith("latest") ? Response.json({ is: "b" }) : good();
    };
    const options = { fetch: answer as unknown as typeof fetch };
    expect(await newestEdition(EDITED, options)).toBe("b");
    const { options: all, kept } = setting(good);
    await fetchTiles(EDITED, TILES.slice(0, 2), { ...all, ...options, edition: "b" });
    expect(calls.map(([address]) => address)).toEqual([
      "https://tiles.invalid/latest",
      "https://tiles.invalid/b/5/0/3",
      "https://tiles.invalid/b/5/1/3",
    ]);
    for (const [, { referrerPolicy, credentials }] of calls)
      expect([referrerPolicy, credentials]).toEqual(["strict-origin", "omit"]);
    expect(kept.size).toBe(2);
    // One without editions is not asked.
    expect(await newestEdition(SERVICE, options)).toBe("");
    expect(calls).toHaveLength(3);
  });

  it("says why where that cannot be found out, and tries again where that may help", async () => {
    const why = (response: () => Response, waits: number[] = []): Promise<unknown> =>
      whyOf(
        newestEdition(EDITED, {
          fetch: (async () => response()) as unknown as typeof fetch,
          wait: async (ms) => void waits.push(ms),
        }),
      );
    expect(await why(() => new Response("<html>"))).toBe("damaged");
    expect(await why(() => Response.json(null))).toBe("damaged");
    expect(await why(() => status(404))).toBe("missing");
    expect(await why(() => status(403))).toBe("refused");
    const waits: number[] = [];
    expect(await why(() => status(503), waits)).toBe("busy");
    expect(waits).toEqual([1000, 3000, 8000]);
  });

  it("has something wrong where a tile is not there, but not where one is empty", async () => {
    const run = (code: number) => {
      const { options, kept } = setting((x) => (x === 3 ? status(code) : good()));
      const fetching = fetchTiles(EDITED, TILES, {
        ...options,
        fetch: ((address: string, init: RequestInit) =>
          options.fetch(address, init)) as unknown as typeof fetch,
        edition: "b",
        accept: () => true,
      });
      return { why: whyOf(fetching), kept };
    };
    expect(await run(404).why).toBe("missing");
    const { why, kept } = run(204);
    expect(await why).toBe("came");
    expect(kept.get(3)).toEqual(new Uint8Array(0));
  });
});
