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
  /** A tile's file; null where the service has none, undefined where it is not here. */
  get(tile: Tile): Promise<Uint8Array | null | undefined>;
  put(tile: Tile, file: Uint8Array | null): Promise<void>;
}

/**
 * Why tiles did not come: no network, or the service does not answer; it has too much to
 * do; it says no; what it gave is not what it should be; there was more of it than there
 * can be.
 */
export type FetchProblem = "offline" | "busy" | "refused" | "damaged" | "too-much";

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
  accept(file: Uint8Array, tile: Tile): boolean;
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
  const kept = await Promise.all(tiles.map((tile) => store.get(tile)));
  return tiles.filter((_, i) => kept[i] === undefined);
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
  const { store, accept, signal } = options;
  signal?.throwIfAborted();
  const missing = await missingTiles(store, tiles);
  if (missing.length > service.mostTiles)
    throw new TilesMissing("too-much", `${missing.length} tiles`);
  // Stops the others when one goes wrong.
  const all = new AbortController();
  const stop = (): void => all.abort();
  if (signal?.aborted) throw stopped();
  signal?.addEventListener("abort", stop, { once: true });
  const wait = options.wait ?? waitFor;
  const count = { done: 0, bytes: 0 };
  /** When the service has asked for a pause, nobody asks before this. */
  let pause: Promise<void> | null = null;

  /** Asks for a tile once. A number is how long to wait before the next try, null as long as is usual. */
  const ask = async (
    tile: Tile,
  ): Promise<
    { readonly file: Uint8Array | null } | { readonly again: number | null }
  > => {
    const one = new AbortController();
    const give = (): void => one.abort();
    all.signal.addEventListener("abort", give, { once: true });
    let silence = setTimeout(give, SILENCE);
    const heard = (): void => {
      clearTimeout(silence);
      silence = setTimeout(give, SILENCE);
    };
    try {
      const response = await (options.fetch ?? fetch)(service.address(tile), {
        // Nothing that tells who asks, or from which page.
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: one.signal,
      });
      heard();
      const { status } = response;
      if (status === 200) {
        const file = await readBody(response, service.mostTileBytes, heard);
        if (file === null) throw new TilesMissing("damaged", "A tile is too large");
        return { file };
      }
      void response.body?.cancel().catch(() => {});
      if (NONE.includes(status)) return { file: null };
      if (LATER.includes(status)) return { again: askedWait(response) };
      throw new TilesMissing("refused", `The service answered ${status}`);
    } finally {
      clearTimeout(silence);
      all.signal.removeEventListener("abort", give);
    }
  };

  const get = async (tile: Tile): Promise<void> => {
    for (let attempt = 0; ; attempt++) {
      while (pause !== null) await pause;
      if (all.signal.aborted) throw stopped();
      let why: keyof typeof WAITS = "busy";
      let again: number | null = null;
      try {
        const answer = await ask(tile);
        if ("file" in answer) {
          const { file } = answer;
          count.bytes += file?.length ?? 0;
          if (count.bytes > service.mostBytes)
            throw new TilesMissing("too-much", `${count.bytes} bytes`);
          if (file !== null && !accept(file, tile))
            throw new TilesMissing("damaged", `${service.address(tile)} cannot be read`);
          await store.put(tile, file);
          return;
        }
        again = answer.again;
      } catch (error) {
        if (error instanceof TilesMissing || all.signal.aborted) throw error;
        // No network, or none to there; or it said nothing for so long that that is an answer.
        why = "offline";
        if (error instanceof DOMException) attempt = Infinity;
      }
      const usual = WAITS[why][attempt];
      if (usual === undefined || (again ?? 0) > LONGEST_WAIT)
        throw new TilesMissing(why, `${service.address(tile)} did not come`);
      const resting = wait(Math.max(usual, again ?? 0), all.signal);
      if (why === "busy" && pause === null) {
        // One that is busy is not asked by the others either.
        const done = (): void => {
          pause = null;
        };
        pause = resting.then(done, done);
      }
      await resting;
    }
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
  const working = Array.from({ length: service.atOnce }, work);
  try {
    await Promise.all(working);
  } catch (error) {
    all.abort();
    // None of the others is under way when this is over.
    await Promise.allSettled(working);
    if (signal?.aborted) throw stopped();
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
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
