// SPDX-License-Identifier: GPL-3.0-or-later

// Fetches the tiles a map needs from a service, some at a time, and keeps them
// (docs/adr/0088-finer-heights.md). What is in them is not known here: whoever asks says
// whether a file is what it should be.
//
// It is all or nothing for the map: the promise is kept when every tile is here. What
// came before something went wrong, or before the user cancelled, stays where tiles are
// kept, so the next try goes on from there.

import type { Tile } from "./grid.ts";
import type { TileService } from "./service.ts";

/** Where tiles are kept (kept.ts). */
export interface TileStore {
  /** Whether a tile is here, or it is known that the service has none. */
  has(tile: Tile): Promise<boolean>;
  /** A tile's file; null where the service has none, undefined where it is not here. */
  get(tile: Tile): Promise<Uint8Array | null | undefined>;
  put(tile: Tile, file: Uint8Array | null): Promise<void>;
}

/**
 * Why tiles did not come: no network, or the service does not answer; it has too much to
 * do; it says no; it does not have what it should have; what it gave is not what it should
 * be; there was more of it than there can be.
 */
export type FetchProblem =
  "offline" | "busy" | "refused" | "missing" | "damaged" | "too-much";

export class TilesMissing extends Error {
  readonly why: FetchProblem;

  constructor(why: FetchProblem, message: string) {
    super(message);
    this.why = why;
  }
}

export interface FetchTilesOptions {
  readonly store: TileStore;
  /** Whether a tile's file can be read: one that cannot is not kept. */
  accept(file: Uint8Array, tile: Tile): boolean | Promise<boolean>;
  /** Of a service with editions: which of them. */
  readonly edition?: string;
  readonly signal?: AbortSignal;
  /** How many of the tiles that were not here have come. */
  progress?(done: number, all: number): void;
  /** For tests: another network, and other waits. */
  readonly fetch?: typeof fetch;
  wait?(ms: number, signal: AbortSignal): Promise<void>;
}

/** What a service says of a tile it does not have: that is an answer. */
const NONE = [204, 404, 410];
/** What it says when it cannot answer now, and may a little later. */
const LATER = [408, 425, 429, 500, 502, 503, 504];
/** How long to wait before each new try, in milliseconds: where the service is busy, and where the network fails. */
const WAITS = { busy: [1000, 3000, 8000], offline: [1000, 2000] } as const;
/** The longest wait a service may ask for; for more, the user is told to try again. */
const LONGEST_WAIT = 20_000;
/** A service that gives nothing for this long does not answer. */
const SILENCE = 30_000;

const stopped = (): DOMException => new DOMException("Stopped", "AbortError");

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(stopped());
      return;
    }
    const stop = (): void => {
      clearTimeout(timer);
      reject(stopped());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** The tiles that are not kept here. */
export async function missingTiles(
  store: TileStore,
  tiles: readonly Tile[],
): Promise<Tile[]> {
  const kept = await Promise.all(tiles.map((tile) => store.has(tile)));
  return tiles.filter((_, i) => !kept[i]);
}

/** How a service is asked: a few tries for each file, and all of it stopped together. */
class Asker {
  readonly #service: TileService;
  readonly #fetch: typeof fetch;
  readonly #wait: NonNullable<FetchTilesOptions["wait"]>;
  /** Stops the others when one goes wrong. */
  readonly #all = new AbortController();
  /** When the service has asked for a pause, nobody asks before this. */
  #pause: Promise<void> | null = null;

  constructor(service: TileService, options: Pick<FetchTilesOptions, "fetch" | "wait">) {
    this.#service = service;
    this.#fetch = options.fetch ?? ((...asked) => fetch(...asked));
    this.#wait = options.wait ?? waitFor;
  }

  stop(): void {
    this.#all.abort();
  }

  /** Asks once. A number is how long to wait before the next try, null as long as is usual. */
  async #ask(
    address: string,
  ): Promise<{ readonly file: Uint8Array | null } | { readonly again: number | null }> {
    const { signal } = this.#all;
    const one = new AbortController();
    const give = (): void => one.abort();
    signal.addEventListener("abort", give, { once: true });
    let silence = setTimeout(give, SILENCE);
    const heard = (): void => {
      clearTimeout(silence);
      silence = setTimeout(give, SILENCE);
    };
    try {
      const response = await this.#fetch(address, {
        // Never from which page, and of the site or the app only where the service asks.
        credentials: "omit",
        referrerPolicy: this.#service.saysWho ? "strict-origin" : "no-referrer",
        redirect: "error",
        signal: one.signal,
      });
      heard();
      const { status } = response;
      if (status === 200) {
        const file = await readBody(response, this.#service.mostTileBytes, heard);
        if (file === null) throw new TilesMissing("damaged", "A file is too large");
        return { file };
      }
      void response.body?.cancel().catch(() => {});
      // There is a tile, with nothing in it.
      if (status === 204 && this.#service.hasAll) return { file: new Uint8Array(0) };
      if (NONE.includes(status)) return { file: null };
      if (LATER.includes(status)) return { again: askedWait(response) };
      throw new TilesMissing("refused", `The service answered ${status}`);
    } finally {
      clearTimeout(silence);
      signal.removeEventListener("abort", give);
    }
  }

  /** A file; null where the service has none. */
  async file(address: string): Promise<Uint8Array | null> {
    const { signal } = this.#all;
    for (let attempt = 0; ; attempt++) {
      while (this.#pause !== null) await this.#pause;
      if (signal.aborted) throw stopped();
      let why: keyof typeof WAITS = "busy";
      let again: number | null = null;
      try {
        const answer = await this.#ask(address);
        if ("file" in answer) return answer.file;
        again = answer.again;
      } catch (error) {
        if (error instanceof TilesMissing || signal.aborted) throw error;
        // No network, or none to there; or it said nothing for so long that that is an answer.
        why = "offline";
        if (error instanceof DOMException) attempt = Infinity;
      }
      const usual = WAITS[why][attempt];
      if (usual === undefined || (again ?? 0) > LONGEST_WAIT)
        throw new TilesMissing(why, `${address} did not come`);
      const resting = this.#wait(Math.max(usual, again ?? 0), signal);
      if (why === "busy" && this.#pause === null) {
        // One that is busy is not asked by the others either.
        const done = (): void => {
          this.#pause = null;
        };
        this.#pause = resting.then(done, done);
      }
      await resting;
    }
  }
}

/** Does some work that `signal` stops, and that leaves nothing under way when it is over. */
async function together<T>(
  asker: Asker,
  signal: AbortSignal | undefined,
  work: readonly (() => Promise<T>)[],
): Promise<T[]> {
  if (signal?.aborted) throw stopped();
  const stop = (): void => asker.stop();
  signal?.addEventListener("abort", stop, { once: true });
  const working = work.map((one) => one());
  try {
    return await Promise.all(working);
  } catch (error) {
    asker.stop();
    await Promise.allSettled(working);
    if (signal?.aborted) throw stopped();
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/**
 * Which edition of its tiles a service has now; "" for one that has none. Rejects as
 * `fetchTiles` does.
 */
export async function newestEdition(
  service: TileService,
  options: Pick<FetchTilesOptions, "fetch" | "wait" | "signal"> = {},
): Promise<string> {
  const { editions } = service;
  if (editions === undefined) return "";
  const asker = new Asker(service, options);
  const [file] = await together(asker, options.signal, [
    () => asker.file(editions.address),
  ]);
  if (file == null) throw new TilesMissing("missing", `Nothing at ${editions.address}`);
  let edition: string | null = null;
  try {
    edition = editions.newest(JSON.parse(new TextDecoder().decode(file)));
  } catch {
    // No JSON.
  }
  if (edition === null)
    throw new TilesMissing("damaged", `${editions.address} does not say which edition`);
  return edition;
}

/**
 * Fetches those of some tiles that are not kept, and keeps them. Rejects with
 * TilesMissing when one of them cannot be had, and with an AbortError when `signal` says
 * stop. How many were fetched, and how large they were.
 */
export async function fetchTiles(
  service: TileService,
  tiles: readonly Tile[],
  options: FetchTilesOptions,
): Promise<{ readonly fetched: number; readonly bytes: number }> {
  const { store, accept, edition = "", signal } = options;
  signal?.throwIfAborted();
  const missing = await missingTiles(store, tiles);
  if (missing.length > service.mostTiles)
    throw new TilesMissing("too-much", `${missing.length} tiles`);
  const asker = new Asker(service, options);
  const count = { done: 0, bytes: 0 };

  const get = async (tile: Tile): Promise<void> => {
    const address = service.address(tile, edition);
    const file = await asker.file(address);
    if (file === null && service.hasAll)
      throw new TilesMissing("missing", `${address} is not there`);
    count.bytes += file?.length ?? 0;
    if (count.bytes > service.mostBytes)
      throw new TilesMissing("too-much", `${count.bytes} bytes`);
    if (file !== null && !(await accept(file, tile)))
      throw new TilesMissing("damaged", `${address} cannot be read`);
    await store.put(tile, file);
  };

  options.progress?.(0, missing.length);
  const left = [...missing];
  const work = async (): Promise<void> => {
    for (let tile = left.shift(); tile !== undefined; tile = left.shift()) {
      await get(tile);
      count.done++;
      options.progress?.(count.done, missing.length);
    }
  };
  await together(asker, signal, Array<typeof work>(service.atOnce).fill(work));
  return { fetched: missing.length, bytes: count.bytes };
}

/** How long a service asks one to wait, in milliseconds; null where it does not say. */
function askedWait(response: Response): number | null {
  // Not every service lets a page see this.
  const asked = response.headers.get("Retry-After");
  if (asked === null) return null;
  const seconds = /^\d+$/.test(asked.trim())
    ? Number(asked)
    : (Date.parse(asked) - Date.now()) / 1000;
  return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : null;
}

/** All of an answer, `most` bytes at the most; null for more. */
async function readBody(
  response: Response,
  most: number,
  heard: () => void,
): Promise<Uint8Array | null> {
  if (Number(response.headers.get("Content-Length") ?? 0) > most) {
    void response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    heard();
    if (done) break;
    size += value.length;
    if (size > most) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const file = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}
