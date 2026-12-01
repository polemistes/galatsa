// SPDX-License-Identifier: GPL-3.0-or-later

// The web edition's service worker (docs/adr/0027): keeps the program's own
// files (the page, the bundle, its stylesheet, the fonts, the checkpoint
// worker, the icons and the manifests) in the browser's cache, so that the
// program starts and works without a network after the first visit.
//
// It is not bundled by Vite with the page: the build (offline/plugin.ts)
// strips its types, removes the `export` keywords and adds a call of
// `installServiceWorker` with the list of files and the version, as sw.js at
// the root of the site. So this file imports nothing, and every name the
// worker uses is passed in (which also lets the unit tests drive it).
//
// What it does:
// - install: fetches every listed file past the HTTP cache into a cache named
//   after the version. If one fails, the install fails and the browser tries
//   again later; the version in use is untouched.
// - It waits: a new version never takes over a running page by itself. The
//   page asks for it ("skip-waiting") when the user chose to update and the
//   work is stored (src/offline.ts).
// - activate: removes the caches of older versions, except the one that was
//   in use until now, which pages still running the old code may need for a
//   file they load late. Then it takes control of open pages that have none.
// - fetch: a page load within the site gets the cached page; a file of the
//   site found in this version's cache (or the one kept from before) is
//   answered from there; anything else goes to the network as it would
//   without a worker. Nothing from other sites is touched, and nothing is
//   stored that is not on the list.

/** The files to keep, relative to the worker's folder, and the version they make up. */
export interface Precache {
  readonly version: string;
  readonly files: readonly string[];
}

/** The parts of an event the worker uses. */
export interface WaitableEvent {
  waitUntil(work: Promise<unknown>): void;
}

export interface WorkerFetchEvent extends WaitableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

export interface WorkerMessageEvent {
  readonly data: unknown;
}

/** The parts of the service worker's global scope the worker uses. */
export interface WorkerScope {
  /** The scope URL of the registration (the site's folder, ending in "/"). */
  readonly scopeUrl: string;
  readonly caches: CacheStorage;
  fetch(request: Request): Promise<Response>;
  skipWaiting(): Promise<void>;
  claimClients(): Promise<void>;
  on(type: "install" | "activate", listener: (event: WaitableEvent) => void): void;
  on(type: "fetch", listener: (event: WorkerFetchEvent) => void): void;
  on(type: "message", listener: (event: WorkerMessageEvent) => void): void;
}

/** Every cache of this program starts with this. */
export const CACHE_PREFIX = "galatsa-";
/** The cache that notes which version is in use. */
export const META_CACHE = "galatsa-meta";
/** The entry in META_CACHE that holds the version in use. */
const ACTIVE_ENTRY = "active-version";

/** What the page sends to let a waiting version take over. */
export const SKIP_WAITING = "galatsa:skip-waiting";

/** The cache name of a version. */
export function cacheName(version: string): string {
  return `${CACHE_PREFIX}v-${version}`;
}

/** Which old caches to remove: every version cache but the current and the one in use before it. */
export function cachesToRemove(
  names: readonly string[],
  current: string,
  previous: string | null,
): string[] {
  return names.filter(
    (name) =>
      name.startsWith(`${CACHE_PREFIX}v-`) &&
      name !== current &&
      (previous === null || name !== previous),
  );
}

export function installServiceWorker(scope: WorkerScope, precache: Precache): void {
  const current = cacheName(precache.version);
  const urls = precache.files.map((file) => new URL(file, scope.scopeUrl).href);
  const pageUrl = new URL("index.html", scope.scopeUrl).href;
  const metaKey = new URL(`__galatsa/${ACTIVE_ENTRY}`, scope.scopeUrl).href;
  const scopePath = new URL(scope.scopeUrl).pathname;

  scope.on("install", (event) => {
    event.waitUntil(
      (async () => {
        const cache = await scope.caches.open(current);
        // Past the HTTP cache: a page from before the update would name files
        // this version does not have.
        await cache.addAll(urls.map((url) => new Request(url, { cache: "reload" })));
      })(),
    );
  });

  scope.on("activate", (event) => {
    event.waitUntil(
      (async () => {
        const meta = await scope.caches.open(META_CACHE);
        const noted = await meta.match(metaKey);
        const before = noted ? await noted.text() : null;
        const previous = before !== null && before !== current ? before : null;
        const names = await scope.caches.keys();
        await Promise.all(
          cachesToRemove(names, current, previous).map((name) =>
            scope.caches.delete(name),
          ),
        );
        await meta.put(metaKey, new Response(current));
        await scope.claimClients();
      })(),
    );
  });

  scope.on("message", (event) => {
    const data = event.data as { type?: unknown } | null;
    if (data !== null && typeof data === "object" && data.type === SKIP_WAITING)
      void scope.skipWaiting();
  });

  scope.on("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    if (!url.href.startsWith(scope.scopeUrl)) return;
    const isPage =
      request.mode === "navigate" &&
      (url.pathname === scopePath || url.pathname === `${scopePath}index.html`);
    const key = isPage ? pageUrl : `${url.origin}${url.pathname}${url.search}`;
    event.respondWith(
      (async () => {
        const own = await scope.caches.open(current);
        const hit = (await own.match(key)) ?? (await scope.caches.match(key));
        return hit ?? scope.fetch(request);
      })(),
    );
  });
}
