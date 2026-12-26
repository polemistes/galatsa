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
//   after the site's folder and the version (other sites on the same origin,
//   as GitHub Pages has, keep theirs). If one fails, the install fails, its
//   cache is removed, and the browser tries again later; the version in use is
//   untouched.
// - It waits: a new version never takes over a running page by itself. The
//   page asks for it ("skip-waiting") when the user chose to update and the
//   work is stored (src/offline.ts).
// - activate: removes the caches of older versions, except the one that was
//   in use until now, which pages still running the old code may need for a
//   file they load late. Then it takes control of open pages that have none.
// - fetch: a page load within the site gets the cached page; a file of the
//   site found in this version's cache, or else in the one kept from the
//   version before, is answered from there; anything else goes to the
//   network as it would without a worker. Nothing from other sites is
//   touched, and nothing is stored that is not on one of the lists.
// - The finer map data (`whenUsed`) is not fetched at the first visit, but kept
//   once a map has needed it (docs/adr/0074), in a cache of its own that lasts
//   through updates: a file's name changes when its content does. Those that a
//   new version no longer has are removed.

/** The files to keep, relative to the worker's folder, and the version they make up. */
export interface Precache {
  readonly version: string;
  readonly files: readonly string[];
  /** Files kept when they are first used. */
  readonly whenUsed: readonly string[];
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

/** Every cache of this program starts with this, then the site's folder. */
export const CACHE_PREFIX = "galatsa:";
/** The entries in the site's note (`metaCacheName`): the version in use, and the one before. */
const ACTIVE_ENTRY = "active-version";
const PREVIOUS_ENTRY = "previous-version";

/** What the page sends to let a waiting version take over. */
export const SKIP_WAITING = "galatsa:skip-waiting";

/** The start of the cache names of one site (its scope URL). */
function sitePrefix(scopeUrl: string): string {
  return `${CACHE_PREFIX}${scopeUrl}:`;
}

/** The cache name of a version of the site at `scopeUrl`. */
export function cacheName(scopeUrl: string, version: string): string {
  return `${sitePrefix(scopeUrl)}v-${version}`;
}

/** The cache in which the site at `scopeUrl` notes which versions are in use. */
export function metaCacheName(scopeUrl: string): string {
  return `${sitePrefix(scopeUrl)}meta`;
}

/** The cache of the files the site at `scopeUrl` keeps when they are used. */
export function usedCacheName(scopeUrl: string): string {
  return `${sitePrefix(scopeUrl)}used`;
}

/**
 * Which old caches to remove: every version cache of this site but the
 * current and the one in use before it. Other sites' caches are left alone.
 */
export function cachesToRemove(
  names: readonly string[],
  scopeUrl: string,
  current: string,
  previous: string | null,
): string[] {
  const versions = `${sitePrefix(scopeUrl)}v-`;
  return names.filter(
    (name) => name.startsWith(versions) && name !== current && name !== previous,
  );
}

export function installServiceWorker(scope: WorkerScope, precache: Precache): void {
  const current = cacheName(scope.scopeUrl, precache.version);
  const meta = metaCacheName(scope.scopeUrl);
  const urls = precache.files.map((file) => new URL(file, scope.scopeUrl).href);
  const pageUrl = new URL("index.html", scope.scopeUrl).href;
  const noteKey = (entry: string) => new URL(`__galatsa/${entry}`, scope.scopeUrl).href;
  const scopePath = new URL(scope.scopeUrl).pathname;
  const used = usedCacheName(scope.scopeUrl);
  const whenUsed = new Set(
    precache.whenUsed.map((file) => new URL(file, scope.scopeUrl).href),
  );

  /** A file that is kept when it is used: from the cache, else fetched and put there. */
  const fromUsed = async (key: string, event: WorkerFetchEvent): Promise<Response> => {
    const cache = await scope.caches.open(used).catch(() => null);
    const kept = await cache?.match(key).catch(() => undefined);
    if (kept !== undefined) return kept;
    const response = await scope.fetch(event.request);
    // Where there is no room for it, it is only fetched again next time.
    if (response.status === 200 && cache !== null) {
      const copy = response.clone();
      event.waitUntil(cache.put(key, copy).catch(() => {}));
    }
    return response;
  };

  /** The cache of the version in use before this one, once read from the note. */
  let previous: Promise<string | null> | null = null;
  const readPrevious = (): Promise<string | null> => {
    previous ??= (async () => {
      const noted = await (await scope.caches.open(meta)).match(noteKey(PREVIOUS_ENTRY));
      return noted ? await noted.text() : null;
    })().catch(() => null);
    return previous;
  };

  scope.on("install", (event) => {
    event.waitUntil(
      (async () => {
        const cache = await scope.caches.open(current);
        try {
          // Past the HTTP cache: a page from before the update would name
          // files this version does not have.
          await cache.addAll(urls.map((url) => new Request(url, { cache: "reload" })));
        } catch (error) {
          // No half-filled cache is left behind.
          await scope.caches.delete(current);
          throw error;
        }
      })(),
    );
  });

  scope.on("activate", (event) => {
    event.waitUntil(
      (async () => {
        const note = await scope.caches.open(meta);
        const noted = await note.match(noteKey(ACTIVE_ENTRY));
        const before = noted ? await noted.text() : null;
        // Activated again (the browser restarted it): the note stands.
        const kept =
          before === current
            ? await (async () => {
                const p = await note.match(noteKey(PREVIOUS_ENTRY));
                return p ? await p.text() : null;
              })()
            : before;
        const names = await scope.caches.keys();
        await Promise.all(
          cachesToRemove(names, scope.scopeUrl, current, kept).map((name) =>
            scope.caches.delete(name),
          ),
        );
        await note.put(noteKey(ACTIVE_ENTRY), new Response(current));
        if (kept === null) await note.delete(noteKey(PREVIOUS_ENTRY));
        else await note.put(noteKey(PREVIOUS_ENTRY), new Response(kept));
        previous = Promise.resolve(kept);
        if (await scope.caches.has(used)) {
          const files = await scope.caches.open(used);
          const gone = (await files.keys()).filter(({ url }) => !whenUsed.has(url));
          await Promise.all(gone.map((request) => files.delete(request)));
        }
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
    if (whenUsed.has(key)) {
      event.respondWith(fromUsed(key, event));
      return;
    }
    event.respondWith(
      (async () => {
        const own = await (await scope.caches.open(current)).match(key);
        if (own !== undefined) return own;
        // A page still running the version before may load a file late.
        const before = isPage ? null : await readPrevious();
        const kept =
          before !== null && (await scope.caches.has(before))
            ? await (await scope.caches.open(before)).match(key)
            : undefined;
        return kept ?? scope.fetch(request);
      })(),
    );
  });
}
