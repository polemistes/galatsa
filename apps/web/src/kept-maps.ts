// SPDX-License-Identifier: GPL-3.0-or-later

// All of the fine map data on this machine, when the user asks for it in the
// settings (docs/adr/0081-map-data-in-the-editions.md), so that a map of any
// place can be made without a network. Else each file of it is kept the first
// time a map needs it, by the service worker (service-worker.ts), in the same
// cache.
//
// The page fetches it and not the worker, which the browser may stop when
// nobody is asking it for anything. That the user wants all of it is remembered:
// what a new version adds, and what the browser has thrown away to make room, is
// fetched at the next start.

import {
  booleanSetting,
  type KeptData,
  type KeptDataState,
  type UserSettings,
} from "@galatsa/editor";
import { mapsCacheName } from "./service-worker.ts";

/** A file of the fine map data, as the build lists them (offline/plugin.ts). */
interface MapFile {
  readonly file: string;
  readonly bytes: number;
}

/** The list of the fine map data, beside the page (`MAP_LIST` in offline/plugin.ts). */
const MAP_LIST = "fine-maps.json";
/** How many files are fetched at a time: browsers ask a server for six at once. */
const AT_ONCE = 6;

export interface KeptMapsHost {
  /** The folder of the page, ending in "/". */
  readonly scopeUrl: string;
  readonly caches: Pick<CacheStorage, "open">;
  fetch(request: Request): Promise<Response>;
  /** Whether the user wants all of it here. */
  readonly wish: { get(): boolean; set(isWanted: boolean): void };
  /** Asks the browser not to throw away what is stored when it needs room. */
  persist(): Promise<unknown>;
}

/** The user wants all of the map data on the machine. */
const KEEP_ALL_SETTING = booleanSetting("web.maps.keepAll", false);

/** The map data of this page, where the page has a service worker and so works without a network. */
export function keptMaps(settings: UserSettings): KeptMaps | null {
  if (import.meta.env.DEV || !("serviceWorker" in navigator) || !("caches" in window))
    return null;
  return new KeptMaps({
    scopeUrl: new URL("./", location.href).href,
    caches: window.caches,
    fetch: (request) => fetch(request),
    wish: {
      get: () => settings.get(KEEP_ALL_SETTING),
      set: (isWanted) => settings.set(KEEP_ALL_SETTING, isWanted),
    },
    persist: () => navigator.storage?.persist?.() ?? Promise.resolve(false),
  });
}

/** Fetches what is missing of what the user wants here, once the program runs, and when the network is back. */
export function startKeepingMaps(maps: KeptMaps, app: Promise<unknown>): void {
  void app.then(
    () => maps.goOn(),
    () => {},
  );
  window.addEventListener("online", () => maps.goOn());
}

export class KeptMaps implements KeptData {
  readonly #host: KeptMapsHost;
  readonly #listeners = new Set<() => void>();
  #files: readonly MapFile[] | null = null;
  /** The addresses of those that are here. */
  #here = new Set<string>();
  #state: KeptDataState | null = null;
  #fetching: AbortController | null = null;

  constructor(host: KeptMapsHost) {
    this.#host = host;
  }

  get state(): KeptDataState | null {
    return this.#state;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  look(): void {
    void this.#look();
  }

  keepAll(): void {
    this.#host.wish.set(true);
    void this.#host.persist().catch(() => {});
    void this.#fetchAll();
  }

  /** At the start, and when the network is back: what is missing of what the user wants here. */
  goOn(): void {
    if (this.#host.wish.get()) void this.#fetchAll();
  }

  stop(): void {
    this.#host.wish.set(false);
    this.#stopFetching();
    this.#tell(null);
  }

  remove(): void {
    this.#host.wish.set(false);
    this.#stopFetching();
    void this.#remove();
  }

  #address({ file }: MapFile): string {
    return new URL(file, this.#host.scopeUrl).href;
  }

  #open(): Promise<Cache> {
    return this.#host.caches.open(mapsCacheName(this.#host.scopeUrl));
  }

  #stopFetching(): void {
    this.#fetching?.abort();
    this.#fetching = null;
  }

  #tell(problem: KeptDataState["problem"]): void {
    const files = this.#files;
    if (files === null) return;
    const sum = (some: readonly MapFile[]): number =>
      some.reduce((all, { bytes }) => all + bytes, 0);
    this.#state = {
      all: sum(files),
      here: sum(files.filter((file) => this.#here.has(this.#address(file)))),
      isFetching: this.#fetching !== null,
      problem,
    };
    for (const listener of [...this.#listeners]) listener();
  }

  /** Finds out what there is and what is here. False where that cannot be done. */
  async #look(): Promise<boolean> {
    try {
      if (this.#files === null) {
        const list = new URL(MAP_LIST, this.#host.scopeUrl);
        const response = await this.#host.fetch(new Request(list));
        if (!response.ok) return false;
        this.#files = (await response.json()) as MapFile[];
      }
      const kept = await (await this.#open()).keys();
      this.#here = new Set(kept.map(({ url }) => url));
    } catch {
      return false;
    }
    this.#tell(this.#state?.problem ?? null);
    return true;
  }

  async #fetchAll(): Promise<void> {
    if (this.#fetching !== null) return;
    const fetching = new AbortController();
    const { signal } = fetching;
    this.#fetching = fetching;
    const isKnown = await this.#look();
    if (signal.aborted) return;
    let problem: KeptDataState["problem"] = isKnown ? null : "network";
    const missing = (this.#files ?? []).filter(
      (file) => !this.#here.has(this.#address(file)),
    );
    const fetchSome = async (): Promise<void> => {
      for (let file = missing.shift(); file !== undefined; file = missing.shift()) {
        const failed = await this.#keep(file, signal);
        if (signal.aborted) return;
        if (failed !== null) {
          problem ??= failed;
          return;
        }
        this.#tell(null);
      }
    };
    if (isKnown) await Promise.all(Array.from({ length: AT_ONCE }, fetchSome));
    if (this.#fetching !== fetching) return;
    this.#fetching = null;
    this.#tell(problem);
  }

  /** Fetches a file and keeps it; why it could not. */
  async #keep(
    file: MapFile,
    signal: AbortSignal,
  ): Promise<Exclude<KeptDataState["problem"], undefined>> {
    const address = this.#address(file);
    let response: Response;
    try {
      // "no-store": the worker lets it by, since it is kept here, where it is
      // seen whether there was room for it.
      response = await this.#host.fetch(
        new Request(address, { cache: "no-store", signal }),
      );
      if (response.status !== 200) return "network";
      // All of it first: what fails after this is that there is no room.
      response = new Response(await response.arrayBuffer(), {
        headers: response.headers,
      });
    } catch {
      return "network";
    }
    try {
      await (await this.#open()).put(address, response);
    } catch {
      return "room";
    }
    this.#here.add(address);
    return null;
  }

  async #remove(): Promise<void> {
    if (!(await this.#look())) return;
    const cache = await this.#open();
    await Promise.all(
      (this.#files ?? []).map((file) => cache.delete(this.#address(file))),
    );
    await this.#look();
    this.#tell(null);
  }
}
