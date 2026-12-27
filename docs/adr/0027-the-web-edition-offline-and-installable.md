# 0027 The web edition: installable, and working without a network

- Status: proposed
- Date: 2026-12-01
- Code: `apps/web/offline/plugin.ts` (the Vite plugin: manifests, icons, `sw.js`) and `precache.ts` (which files are kept, and their version); `apps/web/src/service-worker.ts` (the worker), `apps/web/src/offline.ts` (registration, the notice of a new version, closing for an update, the note of presentations to open again: `reopenNoted`, `offerNoted`; `linkManifest`), `corner-notice.ts` and `main.ts`; the icons in `apps/web/icons`, drawn by `tests/e2e/render-icons.ts`; the messages `web:app.*`, `web:update.*` and `web:reopen.*`; `EditorDocument.saveFile`, `resolveConflict`, `DocumentState.file` and `fileConflict`, `DocumentOptions.file` and `fileStamp` in `packages/editor/src/document.ts`, the file handed on in `EditorApp.openFile` (`openedDamaged`), `EditorApp.openStored`, and the save buttons and dialogs in `Toolbar.svelte`, `OpenDialog.svelte` and `DocumentBar.svelte`; `FileTarget.stat`, `requestWrite` and `sameStamp` in `packages/storage/src/files.ts`; `tests/e2e/offline.spec.ts`

## Context

The users' fixed frame: the program works fully without a network and without an account. The web edition on GitHub Pages ([0016](0016-toolbar-and-properties.md), "The page from a folder") needed the network every time it started. F1-17 asks for an installable web app that starts and opens and saves a presentation with the network off after the first visit, with storage in the browser ([0006](0006-storage.md)) and files on disk where the browser allows it.

Storage in the browser, opening a file and saving as a file (with the File System Access API where there is one, by download and a file chooser elsewhere) were already there ([0006](0006-storage.md) section 6, [0016](0016-toolbar-and-properties.md)). What was missing was a way to start without a network, a manifest, an icon, a safe way to take a new version into use, and saving to the same file again: every save asked where.

## Decision

### A service worker of our own, no library

`apps/web/src/service-worker.ts` is about 150 lines; it imports nothing. A library (Workbox, vite-plugin-pwa) would bring far more than these few rules, and its own update logic, which we need to control (below). So no new dependency.

The build turns the file into `sw.js` at the root of the site: a Vite plugin (`offline/plugin.ts`) strips the types with Vite's own `transformWithOxc`, removes the `export` keywords (they are there for the unit tests) and adds a call with the list of files and the version. The worker is a classic script, not a module: every browser with service workers runs those, while module service workers came later (from memory, not checked per browser). Registered as `./sw.js` from the page, its scope is the page's folder: `/galatsa/` on GitHub Pages, `/` locally. Paths are relative throughout, as the build is (`base: "./"`).

**What it keeps (`precache.ts`)**: every chunk the page's entry reaches through its imports and dynamic imports, and every asset of the build, which is: the page, the bundle and its stylesheet, the checkpoint worker, the fonts in WOFF2 (all their subsets: a user may write Greek or Cyrillic offline), the fonts' licences, the manifests and the icons. About 2.6 MB. Left out: the sample scene (`?scene=bench`, a test aid, and what only it imports), the fonts in WOFF (every browser the program supports reads WOFF2, which the stylesheets list first) and source maps. `shapes.html` is a page of the development server only; it was never in the build. `@galatsa/bench` is reached only through the sample scene.

Since [0074](0074-inserting-a-map.md) also the coarser map data with its names, some 8.5 MB with the coarse heights of the whole globe ([0079](0079-map-topography.md)), so that a map can be made without a network. The finer map data is kept from the first time a map needs it, in a cache of its own (`galatsa:<scope URL>:used`) that lasts through updates; what a new version no longer has is removed when it takes over.

Since [0081](0081-map-data-in-the-editions.md) all of the map data is in that cache, the coarser part too, so that a new version fetches only what has changed; the files are in `maps/`, named after their content; what the version before had stays as long as that version does; and the user can ask for all of it in the settings.

**The version** is a hash of the kept files' names and contents. Any change to a kept file changes `sw.js`, which is how the browser finds a new version.

**What it does:**

- _install_: fetches every listed file past the HTTP cache (`cache: "reload"`; GitHub Pages lets browsers keep files for ten minutes, and an old page would name files the new version does not have) into the cache `galatsa:<scope URL>:v-<version>`. The scope URL is in every cache name, so that other sites on the same origin (GitHub Pages serves all of a user's sites from one) keep their caches, and ours are never theirs. If one file fails, the install fails, its cache is removed (no half-filled cache stays), and the version in use is untouched; the browser tries again later.
- It **waits**. A new version never takes over a running page by itself (below).
- _activate_: removes older version caches, except the one in use until now, which it noted in `galatsa:<scope URL>:meta`: a page in another window may still run the old code and load a file late. Not "the cache made before this one": a version that was installed and never took over would otherwise push out the one in use. Then it takes control of open pages without a worker (`clients.claim()`), so that on the first visit the fonts loaded later come from the cache too.
- _fetch_: a page load within the scope (the folder, or `index.html`, with any query) gets the cached page; a file of the site found in this version's cache, or else in the cache of the version in use before (only that one: not older ones, and never another site's), comes from there; anything else of the site goes to the network as without a worker, and nothing new is stored. Other sites and other methods than GET are not touched. The program makes no requests to other sites at all; the end-to-end test checks it.

The worker is registered only in the built page, not by the development server, and only where the browser has service workers; without them the program works as before and needs the network to start.

### A new version is taken into use only when the user says so

When the browser finds a new `sw.js` (at a page load, and the page asks every hour while it is online), the new version installs and waits. The page shows a notice at the top right corner of the canvas, under the toolbar (where it covers neither the zoom controls nor the switch between mouse and trackpad at the bottom right): "A new version of Galatsa is ready", with what happens, and two buttons, "Later" and "Update now". On the first visit there is no notice.

"Update now" (`offline.ts`):

1. notes the presentation's stored slot in `localStorage` (`galatsa.reopen`, a list). The note outlives the tab: if the tab is closed, or the browser stops, between here and step 4, the next start still has it.
2. closes the open presentation with the editor's own close (`EditorDocument.close()`): it stores the last changes, and if it cannot (the store failed, or the store is in memory only and the work is not in a file) it shows the editor's offer to save as a file first; the notice steps aside meanwhile. If the user keeps the presentation open, the note is taken back, nothing changes, and the notice says that Galatsa was not updated, that the presentation could not be stored and is still open, that nothing is lost, and to save it as a file and try again. With a store in memory only, nothing is noted (a reload keeps nothing of it).
3. asks the waiting version to take over (`skipWaiting` through a message) and waits for it, at most five seconds;
4. reloads.

If the program had not started (or does not answer within three seconds), there is nothing open to lose, and the update goes on.

**At start** (`reopenNoted`, in `openDefault`): the first noted presentation opens, and leaves the note only once it is open, so the user is back in it with no recovery dialog, because it was closed properly. This holds for any start, a new tab too. If it cannot be opened, the page says so ("The presentation that was open before the update could not be opened again", with the storage layer's reason), rather than showing an empty presentation without a word. If the start offers recovered work first (a tab that stopped), the noted presentation waits: once a presentation is open, a notice offers it ("“Title” was open when Galatsa was updated", "Open it" or "Later", which offers it again at the next start; `offerNoted`, `EditorApp.openStored`). A noted presentation that the user opens another way (restoring it) leaves the note; one deleted since is dropped.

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

**Someone else saved to the file.** The program remembers the file's last-modified time and size (`FileTarget.stat`) from when it read the file (before opening it) and from its own last save. Before a save that does not ask where, it looks again; if they differ, another window or program has written the file, and the save stops and asks: "The file has changed elsewhere", with "Save as a new file…", "Overwrite the file" and "Don't save now". Nothing is written before the user answers. Where the target cannot tell (no `stat`), it saves as before.

**Permission first.** A file opened through the picker may give read permission only. The save asks for write permission (`FileTarget.requestWrite`) as its very first step, while the user's click is fresh, before it gathers and packs the document; browsers may refuse to ask later. If permission is refused, nothing is written and the notice says the file could not be saved.

**A damaged file is not a save target.** A file that opened with a notice that something in it was damaged or recovered (`document-recovered`, `content-quarantined`, `assets-damaged`, `assets-missing`) does not become the file a save writes without asking: the first save asks where, so one click never writes what could be read of it over the original.

**A way out.** When the presentation has a file, the offer to save before closing also has "Save as a new file…", for when saving to that file fails (moved, refused).

The file handle is kept only while the presentation is open. After a reload, the first save asks again (the handle could be stored in IndexedDB, but the browser would ask for permission again anyway).

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when the users have tried them:

- **A new version waits for the user** ("Update now" or "Later"). Default: it never switches by itself while the program is open; it is used after "Update now", or at the next start after every window is closed.
- "Update now" stores the work, reopens the same presentation, and refuses (with a message) if the work cannot be stored and the user keeps it open.
- A presentation closed for an update is noted until it is open again; the next start opens it, in any tab. If the start went to recovered work first, it is offered afterwards ("Open it" / "Later"; default: offered again at every start until opened).
- The notices of the web page (a new version, a presentation to open again) stand at the top right of the canvas, under the toolbar.
- A save to the same file asks first when the file changed elsewhere; the default button order is "Save as a new file…", "Overwrite the file", "Don't save now".
- A file that opened damaged is never saved to without asking.
- The page looks for a new version at each start and every hour while it is open and online.
- The fonts for every script are kept for use without a network (2.6 MB in all), not only Latin.
- Saving goes to the same file without asking once there is one; "Save as a new file…" is a separate button that appears then.
- The icon: two slides and a path, dark blue and yellow.
- The installed program's name is "Galatsa" in both languages.

## Known limitations

- A new version found while the network is off cannot install; it installs the next time the browser checks with a network.
- An install that fails (a file missing during a deploy) leaves the old version in use; the browser tries again at the next check.
- The installed program's name and description follow the language the page had when it was installed.
- The check for a file changed elsewhere compares the last-modified time and size; a write in between our check and our write (milliseconds) is not caught, and a program that keeps both the same is not noticed.
- After "Update now" with several windows, each window that updates notes its own presentation; the next start opens the first and offers the rest one at a time.
- The note of a presentation to open again is in `localStorage`; where that is blocked, the update still happens, but the presentation is then only in the store, which the program cannot list yet.
- Ctrl+S (Cmd+S) still belongs to the browser ("save the page"); a key for saving is for the shortcuts package (F1-16b).
- Installing to open `.galatsa` files with a double click (the manifest's `file_handlers`) is not done.
- Safari is not tested; service workers and the manifest are standard there, but the File System Access API is not, so it saves by download.
- `?scene=bench` needs the network (the sample scene is not kept).

## Tests

- `apps/web/offline/precache.test.ts`: what the entry reaches is kept, a left-out module and what only it imports are not, shared chunks are; WOFF and maps are left out; the version is stable and changes with any file.
- `apps/web/src/service-worker.test.ts` (the worker against caches and a network in memory): install keeps every file past the HTTP cache, and fails whole when one is missing, leaving no cache; the page (with a query) and its files come from the cache without a network; other requests go to the network and nothing new is kept; other sites and POST are left alone; the previous version's cache is kept and older ones removed, also when an installed version never took over; a missing file is looked for only in the previous version's cache, never in another site's, and another site's caches are left alone; the worker waits for the page's message and then takes control.
- `apps/web/offline/plugin.test.ts`: `sw.js` is a classic script that registers its four handlers; a manifest per language with the text of its message file, and no `id`; every icon exists in the size the manifest says.
- `packages/editor/src/document.test.ts`: the first save asks, the next goes to the same file; "save as" still asks; a document opened from a file saves to it; a download is never where the next save goes; a file written elsewhere since makes the save ask, and "Don't save now" writes nothing, "Overwrite the file" writes, "Save as a new file…" saves elsewhere; permission is asked before anything else, and a refusal writes nothing; from the offer before closing, overwriting a changed file closes, and "Save as a new file…" closes when the file cannot be written; a file that opened damaged is not a save target (`openedDamaged`).
- `tests/e2e/offline.spec.ts`, on the production build served from `/galatsa/` by a server of the test's own (port `E2E_OFFLINE_PORT`, default 5197), Chromium and Firefox: the server sends `no-store` in this test, so nothing can come from the browser's HTTP cache. After one visit (the worker `sw.js` must be active: without it the test fails, tried by removing it from the build), with the browser offline and the server still running and counting, the page starts in the worker's hands, a presentation is opened from a file, changed and saved (Chromium: to the same file, without the picker), and nothing the page asked for reaches the server (Firefox's offline switch lets through the browser's own check of `sw.js`; Chromium also reports that every response came from the worker). Then, with the server stopped too, the page starts again and the file opens with both changes. No request ever goes to another site. Chromium only: the manifest has no errors and Chromium reports no reason the page cannot be installed (`Page.getInstallabilityErrors`), both manifests and their icons are served, and the page links the manifest of its language. Chromium and Firefox: a new version is announced, does not take over by itself, and takes over on "Update now", with the presentation open again and its work, no recovery dialog, the note gone, and the previous version's cache kept; the notice covers neither the zoom controls nor the navigation switch. Chromium and Firefox: a presentation noted before an update (closed, and the tab gone before the reload) opens in a new tab; with recovered work at start, recovery comes first and the noted one is offered and opened after; a noted presentation that cannot be opened is said. Chromium: two pages with the same file; the second's save, after the first saved, asks; "Don't save now" leaves the file as it was, "Overwrite the file" writes it, and the next save asks nothing.
- Playwright's Firefox runs service workers (checked 2026-12-01 with Playwright 1.65 and its Firefox): the offline tests pass there.

## Alternatives considered

- **vite-plugin-pwa / Workbox**: more than we need, and an update model of its own to configure around; the worker here is short and tested.
- **Switching to a new version by itself** (`skipWaiting` at install, or at the next quiet moment): the page's code and the worker's files would no longer match, and a reload under the user could cost work in progress (text being edited, an unsaved file in a browser without storage).
- **One manifest, in English**: the users want every text in both languages from the start.
- **Keeping every old cache until no page uses it**: a service worker cannot tell which version a page runs; keeping the one in use before covers the case that matters (another window still open on the old version).
