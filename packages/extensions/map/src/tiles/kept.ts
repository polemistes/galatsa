// SPDX-License-Identifier: GPL-3.0-or-later

// The tiles that have been fetched, kept on the machine
// (docs/adr/0088-finer-heights.md): so that a map that is moved a little, made again or
// copied has them without asking anybody, also without a network. In a cache of the
// browser's own, one for each service, which the settings show the size of and empty.
// The web edition's service worker keeps nothing of this and does not touch it.
//
// Where the browser gives no such cache, or no room, they are kept in memory for as long
// as the worker lives: enough to make the map that they were fetched for.

import type { TileStore } from "./fetch.ts";
import type { Tile } from "./grid.ts";
import type { TileService } from "./service.ts";

/** Every cache of fetched tiles starts with this, then the service's id. */
const PREFIX = "galatsa:fetched:";
/** How many bytes there are in a tile, since the cache does not say. */
const SIZE = "Content-Length";
/** The most that is kept in memory, over what one map can have. */
const MOST_BYTES = 64_000_000;

type Caches = Pick<CacheStorage, "open" | "delete" | "has">;

/** The caches of the browser; null where it has none for this page. */
function browserCaches(): Caches | null {
  try {
    return globalThis.caches ?? null;
  } catch {
    // Some browsers throw here in a private window.
    return null;
  }
}

export class KeptTiles implements TileStore {
  readonly #service: TileService;
  readonly #caches: Caches | null;
  /** By their address, the last used last. */
  readonly #memory = new Map<string, Uint8Array | null>();
  #held = 0;

  constructor(service: TileService, caches: Caches | null = browserCaches()) {
    this.#service = service;
    this.#caches = caches;
  }

  get #name(): string {
    return PREFIX + this.#service.id;
  }

  async #cache(): Promise<Cache | undefined> {
    return this.#caches?.open(this.#name).catch(() => undefined);
  }

  #remember(address: string, file: Uint8Array | null): void {
    this.#held += (file?.length ?? 0) - (this.#memory.get(address)?.length ?? 0);
    this.#memory.delete(address);
    this.#memory.set(address, file);
    for (const [oldest, held] of this.#memory) {
      if (this.#held <= MOST_BYTES) break;
      this.#memory.delete(oldest);
      this.#held -= held?.length ?? 0;
    }
  }

  async get(tile: Tile): Promise<Uint8Array | null | undefined> {
    const address = this.#service.address(tile);
    const known = this.#memory.get(address);
    if (known !== undefined) return known;
    const kept = await (await this.#cache())?.match(address).catch(() => undefined);
    if (kept === undefined) return undefined;
    try {
      const bytes = new Uint8Array(await kept.arrayBuffer());
      const file = bytes.length === 0 ? null : bytes;
      this.#remember(address, file);
      return file;
    } catch {
      return undefined;
    }
  }

  async put(tile: Tile, file: Uint8Array | null): Promise<void> {
    const address = this.#service.address(tile);
    this.#remember(address, file);
    const headers = { [SIZE]: String(file?.length ?? 0) };
    const body = file === null ? "" : new Uint8Array(file);
    // Where there is no room for it, it is in memory.
    await (
      await this.#cache()
    )
      ?.put(address, new Response(body, { headers }))
      .catch(() => {});
  }

  /** Lets go of one whose file turned out not to be what it should. */
  async drop(tile: Tile): Promise<void> {
    const address = this.#service.address(tile);
    this.#held -= this.#memory.get(address)?.length ?? 0;
    this.#memory.delete(address);
    await (await this.#cache())?.delete(address).catch(() => false);
  }

  /** How many bytes are kept on the machine. */
  async size(): Promise<number> {
    if (this.#caches === null) return 0;
    try {
      if (!(await this.#caches.has(this.#name))) return 0;
      const cache = await this.#caches.open(this.#name);
      const sizes = await Promise.all(
        (await cache.keys()).map(async (request) => {
          const kept = await cache.match(request);
          return Number(kept?.headers.get(SIZE) ?? 0);
        }),
      );
      return sizes.reduce((all, one) => all + (Number.isFinite(one) ? one : 0), 0);
    } catch {
      return 0;
    }
  }

  /** Lets go of all of them. */
  async clear(): Promise<void> {
    this.#memory.clear();
    this.#held = 0;
    await this.#caches?.delete(this.#name).catch(() => {});
  }
}
