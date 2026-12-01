# 0027 The web edition: installable, and working without a network

- Status: proposed
- Date: 2026-12-01
- Code: `apps/web/offline/plugin.ts` (the Vite plugin: manifests, icons, `sw.js`) and `precache.ts` (which files are kept, and their version); `apps/web/src/service-worker.ts` (the worker), `apps/web/src/offline.ts` (registration, the notice of a new version, closing for an update, `takeReopen`, `linkManifest`) and `main.ts`; the icons in `apps/web/icons`, drawn by `tests/e2e/render-icons.ts`; the messages `web:app.*` and `web:update.*`; `EditorDocument.saveFile`, `DocumentState.file` and `DocumentOptions.file` in `packages/editor/src/document.ts`, the file handed on in `EditorApp.openFile`, and the save buttons in `Toolbar.svelte`, `OpenDialog.svelte` and `DocumentBar.svelte`; `tests/e2e/offline.spec.ts`

## Context

The users' fixed frame: the program works fully without a network and without an account. The web edition on GitHub Pages ([0016](0016-toolbar-and-properties.md), "The page from a folder") needed the network every time it started. F1-17 asks for an installable web app that starts and opens and saves a presentation with the network off after the first visit, with storage in the browser ([0006](0006-storage.md)) and files on disk where the browser allows it.

Storage in the browser, opening a file and saving as a file (with the File System Access API where there is one, by download and a file chooser elsewhere) were already there ([0006](0006-storage.md) section 6, [0016](0016-toolbar-and-properties.md)). What was missing was a way to start without a network, a manifest, an icon, a safe way to take a new version into use, and saving to the same file again: every save asked where.

## Decision

### A service worker of our own, no library

`apps/web/src/service-worker.ts` is about 150 lines; it imports nothing. A library (Workbox, vite-plugin-pwa) would bring far more than these few rules, and its own update logic, which we need to control (below). So no new dependency.

The build turns the file into `sw.js` at the root of the site: a Vite plugin (`offline/plugin.ts`) strips the types with Vite's own `transformWithOxc`, removes the `export` keywords (they are there for the unit tests) and adds a call with the list of files and the version. The worker is a classic script, not a module: every browser with service workers runs those, while module service workers came later (from memory, not checked per browser). Registered as `./sw.js` from the page, its scope is the page's folder: `/galatsa/` on GitHub Pages, `/` locally. Paths are relative throughout, as the build is (`base: "./"`).

**What it keeps (`precache.ts`)**: every chunk the page's entry reaches through its imports and dynamic imports, and every asset of the build, which is: the page, the bundle and its stylesheet, the checkpoint worker, the fonts in WOFF2 (all their subsets: a user may write Greek or Cyrillic offline), the fonts' licences, the manifests and the icons. About 2.6 MB. Left out: the sample scene (`?scene=bench`, a test aid, and what only it imports), the fonts in WOFF (every browser the program supports reads WOFF2, which the stylesheets list first) and source maps. `shapes.html` is a page of the development server only; it was never in the build. `@galatsa/bench` is reached only through the sample scene.

**The version** is a hash of the kept files' names and contents. Any change to a kept file changes `sw.js`, which is how the browser finds a new version.

**What it does:**

- _install_: fetches every listed file past the HTTP cache (`cache: "reload"`; GitHub Pages lets browsers keep files for ten minutes, and an old page would name files the new version does not have) into the cache `galatsa-v-<version>`. If one file fails, the install fails, and the version in use is untouched; the browser tries again later.
- It **waits**. A new version never takes over a running page by itself (below).
- _activate_: removes older version caches, except the one in use until now, which it noted in `galatsa-meta`: a page in another window may still run the old code and load a file late. Not "the cache made before this one": a version that was installed and never took over would otherwise push out the one in use. Then it takes control of open pages without a worker (`clients.claim()`), so that on the first visit the fonts loaded later come from the cache too.
- _fetch_: a page load within the scope (the folder, or `index.html`, with any query) gets the cached page; a file of the site found in this version's cache, or the one kept from before, comes from there; anything else of the site goes to the network as without a worker, and nothing new is stored. Other sites and other methods than GET are not touched. The program makes no requests to other sites at all; the end-to-end test checks it.

The worker is registered only in the built page, not by the development server, and only where the browser has service workers; without them the program works as before and needs the network to start.

### A new version is taken into use only when the user says so

When the browser finds a new `sw.js` (at a page load, and the page asks every hour while it is online), the new version installs and waits. The page shows a notice in its bottom right corner: "A new version of Galatsa is ready", with what happens, and two buttons, "Later" and "Update now". On the first visit there is no notice.

"Update now" (`offline.ts`):

1. closes the open presentation with the editor's own close (`EditorDocument.close()`): it stores the last changes, and if it cannot (the store failed, or the store is in memory only and the work is not in a file) it shows the editor's offer to save as a file first. If the user keeps the presentation open, nothing changes, and the notice says the program was not updated because the work is not stored.
2. notes the presentation's stored slot in `sessionStorage`;
3. asks the waiting version to take over (`skipWaiting` through a message) and waits for it, at most five seconds;
4. reloads. At start, `openDefault` takes the noted slot (`takeReopen`) and opens it again, so the user is back in the same presentation, with no recovery dialog, because it was closed properly.

"Later" hides the notice. The new version is then used the next time the program starts after every window with it has been closed (the browser's rule for a waiting worker), which the notice says.

If another window updated, this page goes on with the old code, served by the new worker, with the old version's cache still there for its late files, and shows the same notice; its "Update now" does the same, without step 3.

### The manifest, in both languages

The build makes one manifest per interface language, `manifest.nb.webmanifest` and `manifest.en.webmanifest`, with the name, short name and description from the web app's message files (`web:app.*`), `lang`, `start_url` and `scope` `./`, `display: standalone`, and the colours. The page links the English one in its HTML (the plugin injects the tag) and switches to the one of its language when it starts and when the language changes (`linkManifest`). As far as we know (from memory, not checked), browsers do not yet read translations inside one manifest; one file per language works everywhere. Changing the link when the language changes is not expected to rename an installed program: the browser keeps the name it installed with (also from memory).

The manifest has no `id`: the id is then the start address, `/galatsa/`, the same in both languages. An `id` of `./` would resolve against the origin's root, which GitHub Pages shares between all sites of a user.

The development server serves the manifests and the icons too, from the same code.

### The icon

Made for Galatsa, no one else's mark: two slides on a dark blue ground, the one far off highlighted in yellow, and a dotted path between them. `icons/galatsa.svg` (with rounded corners, `purpose: any`) and `icons/galatsa-maskable.svg` (the whole square is ground and the drawing keeps within the middle 80 %, `purpose: maskable`) are the sources; the PNGs (192 and 512, maskable 512, and 180 for Apple's home screen) are drawn from them with headless Chromium by `tests/e2e/render-icons.ts`, run by hand after a change. The page links the SVG as its favicon and the 180 PNG as `apple-touch-icon`.

### Saving to the same file

Where the browser can write a file in place (the File System Access API: Chromium, Edge), a presentation opened from a file, or saved to one, is saved to that file again without asking (`EditorDocument.saveFile`). The toolbar's save button then says "Save to “name.galatsa”", and a second button, "Save as a new file…", asks where. The offer to save before closing and the question before opening another presentation save to the same file too, and say so. Elsewhere (Firefox, Safari) nothing changes: every save is a new download, which never counts as saved to a file.

The file handle is kept only while the presentation is open. After a reload, the first save asks again (the handle could be stored in IndexedDB, but the browser would ask for permission again anyway).

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when the users have tried them:

- **A new version waits for the user** ("Update now" or "Later"). Default: it never switches by itself while the program is open; it is used after "Update now", or at the next start after every window is closed.
- "Update now" stores the work, reopens the same presentation, and refuses (with a message) if the work cannot be stored and the user keeps it open.
- The notice of a new version stands at the bottom right, until "Later" or "Update now".
- The page looks for a new version at each start and every hour while it is open and online.
- The fonts for every script are kept for use without a network (2.6 MB in all), not only Latin.
- Saving goes to the same file without asking once there is one; "Save as a new file…" is a separate button that appears then.
- The icon: two slides and a path, dark blue and yellow.
- The installed program's name is "Galatsa" in both languages.

## Known limitations

- A new version found while the network is off cannot install; it installs the next time the browser checks with a network.
- An install that fails (a file missing during a deploy) leaves the old version in use; the browser tries again at the next check.
- The installed program's name and description follow the language the page had when it was installed.
- Ctrl+S (Cmd+S) still belongs to the browser ("save the page"); a key for saving is for the shortcuts package (F1-16b).
- Installing to open `.galatsa` files with a double click (the manifest's `file_handlers`) is not done.
- Safari is not tested; service workers and the manifest are standard there, but the File System Access API is not, so it saves by download.
- `?scene=bench` needs the network (the sample scene is not kept).

## Tests

- `apps/web/offline/precache.test.ts`: what the entry reaches is kept, a left-out module and what only it imports are not, shared chunks are; WOFF and maps are left out; the version is stable and changes with any file.
- `apps/web/src/service-worker.test.ts` (the worker against caches and a network in memory): install keeps every file past the HTTP cache, and fails whole when one is missing; the page (with a query) and its files come from the cache without a network; other requests go to the network and nothing new is kept; other sites and POST are left alone; the previous version's cache is kept and older ones removed, also when an installed version never took over; the worker waits for the page's message and then takes control.
- `apps/web/offline/plugin.test.ts`: `sw.js` is a classic script that registers its four handlers; a manifest per language with the text of its message file, and no `id`; every icon exists in the size the manifest says.
- `packages/editor/src/document.test.ts`: the first save asks, the next goes to the same file; "save as" still asks; a document opened from a file saves to it; a download is never where the next save goes.
- `tests/e2e/offline.spec.ts`, on the production build served from `/galatsa/` by a server of the test's own (port `E2E_OFFLINE_PORT`, default 5197), Chromium and Firefox: after one visit, with the browser offline and the server stopped, the page starts, a presentation is opened from a file, changed, saved (Chromium: to the same file, without the picker) and opened again with both changes; no request reaches the server after it stopped, and none ever goes to another site. Chromium only: the manifest has no errors and Chromium reports no reason the page cannot be installed (`Page.getInstallabilityErrors`), both manifests and their icons are served, and the page links the manifest of its language. Chromium and Firefox: a new version is announced, does not take over by itself, and takes over on "Update now", with the presentation open again and its work, no recovery dialog, and the previous version's cache kept.
- Playwright's Firefox runs service workers (checked 2026-12-01 with Playwright 1.65 and its Firefox): the offline tests pass there.

## Alternatives considered

- **vite-plugin-pwa / Workbox**: more than we need, and an update model of its own to configure around; the worker here is short and tested.
- **Switching to a new version by itself** (`skipWaiting` at install, or at the next quiet moment): the page's code and the worker's files would no longer match, and a reload under the user could cost work in progress (text being edited, an unsaved file in a browser without storage).
- **One manifest, in English**: the users want every text in both languages from the start.
- **Keeping every old cache until no page uses it**: a service worker cannot tell which version a page runs; keeping the one in use before covers the case that matters (another window still open on the old version).
