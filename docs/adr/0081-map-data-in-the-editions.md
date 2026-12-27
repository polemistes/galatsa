# 0081 Map data in the editions

- Status: proposed
- Date: 2026-12-27
- Code: `packages/map-data`: `src/editions.ts` (what is fine, what the files are called in a build, where they come from as a text), `src/layer-parts.ts` (written by the script) and `layerFiles` in `src/files.ts`, `scripts/lib/divide.ts` (large layers in files by region), `scripts/lay-out.ts` (the fine data as a package has it), `edition.json` (the version of the packages), `DATA_SETS` and `isOlderData` in `src/format.ts`. `packages/extensions/map`: `make/world.ts` (`MissingFile`, parts of layers), `coarser.ts`, `update.ts`, `Chooser.coarser`, `coarse` in `model.ts`, `ViewPanel.svelte`, `MapPanel.svelte`. `packages/editor`: `derived.ts` (what a document had is remembered), `kept-data.ts`, `about.ts`, `ui/MapDataSetting.svelte`, `ui/AboutDialog.svelte`, `ui/SettingsDialog.svelte`. `apps/web`: `offline/map-files.ts`, `offline/precache.ts`, `src/service-worker.ts`, `src/kept-maps.ts`, `src/about.ts`. `apps/desktop`: `src-tauri/src/maps.rs`, `packaging/divide-page.ts`, `packaging/arch-map-data`, `packaging/deb/map-data`, `packaging/rpm/galatsa-map-data.spec`. `scripts/version.ts --map-data`, `scripts/release-check.ts`, `.github/workflows/linux-packages.yml`.
- Tests: `packages/map-data/scripts/lib/divide.test.ts`, "a divided layer" and "the packages of fine map data" in `src/data.test.ts`; `make/world.test.ts`; "a map made of other data than there is now" in `apps/web/src/maps-in-editor.test.ts`; `packages/editor/src/derived.test.ts`; `apps/web/src/service-worker.test.ts`, `kept-maps.test.ts`, `offline/map-files.test.ts`, `offline/precache.test.ts`; `maps.rs`; `scripts/lib/linux-packages.test.ts`; three tests in `tests/e2e/offline.spec.ts`; `map` in the app's own check, also with `--coarse-maps`.

## Context

The map data is 86 MB ([0072](0072-the-map-data-package.md), [0075](0075-forest-and-heights.md)). A map in a presentation carries its own piece of it, so the data is only for making and changing maps. Until now all of it was inside the desktop app, and the web edition fetched it a layer of the whole world at a time. The goal here: maps can be made without a network on every machine, of the fine data where it is and the coarse elsewhere, and nobody downloads more than they need.

Everything below is Claude's choice, unless it says otherwise. That on Linux what is not the program itself is a package of its own is the plan's, and that the packages may be made is the users' (S6); they are tried here, not published.

## Decision

### Coarse and fine

| Part   | What                                                                           | Size               | Where                                                                                                      |
| ------ | ------------------------------------------------------------------------------ | ------------------ | ---------------------------------------------------------------------------------------------------------- |
| Coarse | 1:110m and 1:50m with all names, forest, and the heights of the whole globe    | 9.5 MB in 23 files | In the desktop app itself; in the web edition from the first visit                                         |
| Fine   | 1:10m with its names, and the heights in rectangles (`-10m` and `heights-60s`) | 77 MB in 599 files | Beside the desktop app, in the package `galatsa-map-data` on Linux; fetched when needed in the web edition |

Maps up to 6 400 km wide want the fine part, wider ones never do. `isFine` in `editions.ts` is the one place that says which is which. The names in other languages than Norwegian and English follow the same rule, so a map in any of them can be made without a network.

### Files by region

The first map of a country fetched 23 to 28 MB in the web edition, since each layer of 1:10m was one file. Seven of them (forest, provinces, railways, roads, rivers, built-up land, ice) are now divided into 139 files of up to 200 kB or so, each with a rectangle round what is in it. A map fetches those whose rectangle its own meets.

| First map, 16 to 9              | Before  | After   |
| ------------------------------- | ------- | ------- |
| The Caucasus (1 250 km wide)    | 24.2 MB | 6.4 MB  |
| Georgia (680 km)                | 23.2 MB | 5.2 MB  |
| Switzerland (480 km)            | 23.3 MB | 5.9 MB  |
| Norway (3 200 km)               | 26.3 MB | 11.7 MB |
| The Nordic countries (4 100 km) | 28.0 MB | 14.5 MB |
| Japan (5 200 km)                | 27.2 MB | 11.4 MB |
| Europe (8 400 km)               | 0.3 MB  | 0.3 MB  |

Of these, 0.4 to 5.3 MB are heights, and 3.3 the names and the layers that are still whole. The next map near the first fetches next to nothing. Sizes are told since they decide what is worth dividing.

**Nothing is cut.** Each thing, a wood or a province, is whole in one file, so no line can show where two files meet, which is why [0075](0075-forest-and-heights.md) had not divided the forest. A layer is divided in two again and again, by how far east or north things lie or by how large they are, where the least would be fetched for nothing over all maps some 1 500 km wide (`divide.ts`). The great taiga is a file by itself of 0.9 MB. The files together have the very same things as before, compared one by one for all seven layers.

**Not divided:** the land, since a map can need a country on the other side of the globe to say who claims an area on it; and the lakes, which the forest and the heights are built from.

### Names by content

Every file of the map data is called by what it is and twelve digits of its SHA-256, in every edition: `maps/forest-10m-07.098e7ebfd0b6.gmd`. The bundler's own names depend on its version too. So:

- the web edition does not fetch again what it has, whatever version comes;
- a package of map data fits every version of the program that has the same data;
- data the program was not built with is not found, never read as something else.

### The desktop app

The program has the coarse data in itself. For a file it does not have, `maps.rs` looks in `maps` beside the program (Windows, the portable editions, a build that is not installed), `Resources/maps` in `Galatsa.app`, and `../share/galatsa/maps` (`/usr/share/galatsa/maps` for `/usr/bin/galatsa`). It stands in front of Tauri's own assets, so the page asks for map data as in a browser: no command, no other origin, and the content security policy is unchanged. Only names as the build makes them are looked for.

Tauri answers with the page itself for an address it does not know. The reader of the map data sees that it is no map data, and treats that, a file cut short, and a server's 404 the same way: absent.

One program is built for Linux: the packages and the portable edition have the same, and differ in the folder. On Windows and macOS the folder is a resource of the installer and of the bundle, once for both kinds of processor on macOS.

### The Linux packages

`galatsa` recommends `galatsa-map-data` (Debian and Fedora `Recommends`, Arch `optdepends`), which is the same for every kind of machine. **It has a version of its own,** `5.1.2.2` now: Natural Earth's version and our count of changes, in `packages/map-data/edition.json`. With the program's version, every update of the program would bring down 77 MB that had not changed. A test fails when the files change and the version does not.

The Arch package takes the files from the repository with a script that needs Node and no build; the Debian and Fedora ones are made from the same script's folder, and the workflow checks that it has the very files the program was built to ask for.

### The web edition

The service worker has the map data in a cache of its own that lasts through updates (it was there for the fine data; [0027](0027-the-web-edition-offline-and-installable.md)). A new version fetches the coarse files it does not find there, and the rest of the program as before. What neither the version in use nor the one before it has is removed. Whatever the browser has thrown away is fetched again when it is asked for, and kept again. A page that a server gives in place of a file it lacks is not kept.

**"Keep all map data on this machine"** in the settings, with how much there is and how much is here, how far it has come, Cancel, and Remove. The page fetches it, six files at a time, not the worker, which a browser may stop when nobody is asking it for anything. That the user wants all of it is remembered, so what a later version adds, and what the browser has thrown away, is fetched at the next start and when the network is back. The browser is asked to keep the site's storage (`navigator.storage.persist`).

GitHub Pages allows 1 GB for a site and has a soft limit of 100 GB a month ([GitHub](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)). A first visit is 18.5 MB with the coarse map data (before the server packs the scripts), a first map 5 to 15 more, and all of it 77.

### A map of coarse data

Where the fine data is not to be had, a map is made of the coarse, never an error. The user is told

1. **before:** in the panel where the view is chosen, from when it opens (the names of the finest level are read then, and tell whether it is there), and for each view once its data is made;
2. **after:** in a notice, once for a map, as before;

and why, with what can be done: without a network; not installed, with the name of the Linux package; or a page of an older version, whose data the site no longer has.

`cut`, `relief` and `heights` in the document then have `coarse: true` beside `{asset, for, aspect}`. The map's panel says so for as long as it is, and has **"Get finer map data"**.

### "Update the map data"

A map says which data set it was made of. The program knows the names of those there have been (`DATA_SETS`); of an earlier one, the map's panel says that there is newer, and offers to update it, in advanced mode. A set the program does not know is a later version's, and nothing is offered.

**`ne5.1.2-2` is new,** and the same files as `-1`: it is what maps get that has changed, and they have forest, relief and height colours now. So a map made before that is offered them.

Both buttons are one command. It makes the data for the map's view under a new id, and only if the fine data was there does it give the map that view, as one undo step. The editor then has the relief and the height bands made as for any new view (0074). So the map is never given coarser lines than it has. Colours, layers, how disputed areas are shown and names are stored by ids that last, and are not touched, nor is any other map.

**An undo gives back the data the map had,** not the same view made of what there is now. For that, the editor remembers what a document came with, as it did what it had made itself (`derived.ts`). It holds for a changed view as well: before this, undoing back to a view the file was opened with made its data anew.

### Where it comes from

"About Galatsa" is new, opened from the settings: the version, the licence, the four sources of the map data with thanks, and the fonts. It also names where finer heights ([0088](0088-finer-heights.md)) and details of small areas ([0089](0089-details-for-a-map.md)) are fetched from. The same is in `licenses/map-data.txt` in the web edition, the packages and the portable editions, and in Debian's `copyright`.

## User behaviour (Claude's choices)

1. The web edition fetches all of the map data only when the user asks. It then keeps it complete until the user removes it or cancels.
2. "Remove" takes away also the data that was kept because a map had used it.
3. That a map is of coarse data is told in quick mode too; that there is newer data only in advanced mode, as the plan has it.
4. When the fine data is still not to be had, the button changes nothing and says why.
5. A map is never updated by itself, and "Update" is for one map at a time.
6. The desktop app has no setting for map data: it is there, or it is a package to install.
7. "About Galatsa" is in the settings, not in a menu of its own.
8. While data is made or a file is read, the card says "Working…"; it said "Inserting…", which an update is not.
9. The text in the portable editions' README says to leave the folder `maps` beside the program.

## Known limitations

- Not tried on macOS: that the app finds the data in `Galatsa.app/Contents/Resources/maps`, with its signature whole.
- When only the heights are missing (the lines are kept from a map without relief), the user is told after the view is taken, not before.
- Where the lines are to be had and the heights are not, an update can give a map coarser mountains than it had. The user is told, and an undo has the old ones back.
- A window that still runs an older version two updates later may not find its map data; it says to load the page again.
- A damaged file in the browser's cache is taken for absent until it is removed in the settings.
- A program and a package of map data from different editions of the data give coarse maps, with the message that names the package, not that it is another version.
- On Linux a user who installs the package files by hand has to fetch both: no repository has them yet.
- While the page updates, the rest of the program is fetched whole, as before (0027).
- The cost of the first visit is the same for those who never make a map.

## Alternatives considered

- **All of the data in the program on Windows, macOS and in the portable edition,** as until now: another build of the program for the Linux packages, and twice the data in the universal program for macOS.
- **Rectangles of a fixed grid that cut what crosses them:** lines would show where many small areas are filled in batches (0071), or the reader would have to join them again.
- **The large layers together in one file for each region:** fewer requests, but a map of 1 000 km would still meet several, and maps that need one more layer would fetch all.
- **A command in Rust that gives the page the data:** another way to read than in the browser, for the worker as well.
- **The checksum checked when a file is read in the app:** the name in the folder says it, and what is damaged does not unpack.
- **The program's version on the package of map data:** see above.
- **Making maps again of newer data when a presentation is opened:** a map would change under the user, and with other borders perhaps.
- **`coarse` in the map's own piece of data:** the relief is a picture and has nowhere to say it.
