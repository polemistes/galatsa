# 0073 The map element: the cut's file, drawing and export

- Status: proposed
- Date: 2026-12-26
- Code: `packages/extensions/map`: the viewing part (`model.ts`: the data and its reader; `cut.ts`: the cut's file and its reader; `breather.ts`: long work that gives way; `theme.ts`: the colour sets; `draw.ts`; `view.ts`) and the editing part (`commands.ts`, `index.ts`; `make/`: the maker of cuts, with `source.ts`, the interface to the world's data, `world.ts`, that data from `@galatsa/map-data`, `project.ts`, the projections, `arcs.ts`, `thin.ts`, `middle.ts`, `write.ts`, and `worker.ts` with `client.ts`, which asks it); in `packages/extension-api` (interface 2.4): `DrawContext.view` and `DrawContext.decoded` (`draw.ts`), `ElementTypeEditing.assetLabel` (`element-editing.ts`); in `packages/renderer`: `decoded.ts`, `RendererOptions.assetBytes` (it was `fontFiles`); in `packages/format`: `isProgramData` (`media-folder.ts`), used by `goesBeside` in `packages/storage/src/session.ts` and by `dataAssetsOf` in `packages/extensions/export-html/src/html.ts`; in `packages/player`: the map among the standalone player's element types and `PlayerDataJson.files` (it was `fontFiles`); in `packages/editor`: the name of a map's data in the list of files (`assets-panel.ts`); the measurement page `apps/web/map.html`.
- Tests: `model.test.ts`, `cut.test.ts`, `draw.test.ts`, `map.test.ts` and `make/*.test.ts` in the package; `packages/format/src/maps.test.ts` (saved and opened the same); `packages/renderer/src/decoded.test.ts`; `packages/storage/src/beside.test.ts` (the data stays in the file); `packages/extensions/export-html/src/html.test.ts`; `scripts/lib/viewer-bundle.test.ts`; `tests/e2e/map.spec.ts`, and a map in the scenes of `export-svg.spec.ts` (PNG and SVG), `export-html.spec.ts` (opened from disk) and `export-pdf.spec.ts`.

## Context

[0071](0071-map-data-and-the-map-element.md) decided what maps are made of, that a map carries its own piece of the data (a _cut_), and the layout of its data. This package builds the element: the cut's file with its reader and its maker, the drawing, and maps in the player and in every export. There is no tool for the user yet: a command that no part of the interface shows puts a map in.

What the users have decided since 0071 was written: a map follows the borders the United Nations recognize unless the user says otherwise, and can follow other sets (the EU's, the USA's, Norway's and other countries'); the choice is offered only where the sets disagree. So the cut has every set's placement of the areas in it, and a receiver can change set without the map data. They also wanted the choice of keeping media in a folder beside the file ([0069](0069-media-beside-the-file.md)); the file must then not be without its maps.

Everything else below is Claude's choice, unless it says otherwise.

## Decision

### The map's data

As the tables of 0071 have it, read by `readMap`. What they left open:

- **`rank`** (rivers, roads, rail, places) is not a zoom but a step from what the map's scale has room for: 0 is the colour set's own choice, 1 shows what a map at twice the scale would, −1 what one at half the scale would. It then means the same after the view is changed.
- **`dash`** is `solid`, `dash` or `dot`, as in shapes ([0059](0059-palette-colours-and-patterns.md)).
- **`turn`** is clockwise, about the projection's centre. **`offset`** is to the right and down, measured after the turn.
- **`recognition`** is `"un"`, `"eu"` or a country's id. A set the cut does not know, and one that says nothing of an area, is as `"un"`; an area without a placement is a country like others.
- **The four shared maps are made with the map.** Made only when the first colour is chosen, two users who choose at the same time would each make one, and one user's choices would be lost.

### The cut's file

Media type `application/vnd.galatsa.map-cut`; the bytes are described in `cut.ts`. What 0071 had not settled, or is changed here:

| Part                                                 | What                                                                                                                                                                                                                                                                 | Why                                                                                                                                             |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Arcs                                                 | How many there are, then each arc's number of points and its steps; all numbers of seven bits a byte                                                                                                                                                                 | 0071 gave no way to find the number of arcs                                                                                                     |
| Weights                                              | One byte a point after the arcs: 0 for an area under one square of the grid, else one more than the whole part of its base-2 logarithm; 255 for an arc's ends                                                                                                        | The ends of an arc are never left out, or neighbours would part                                                                                 |
| `arcs` of an area                                    | A plain list of rings, holes the other way round, not grouped in polygons                                                                                                                                                                                            | Filling needs no more, and a cut at the view's edge makes new rings anyway                                                                      |
| `names`                                              | A list in the order of the header's `languages`, `""` where there is none                                                                                                                                                                                            | Shorter than a language's code at each name                                                                                                     |
| `placements`, `country`, `controlledBy`, `claimedBy` | How each set of borders has an area, the country it is when it stands alone, who holds and claims it. As the data has it ([0072](0072-the-map-data-package.md)): a set that is not there is one no source was found for, and the area is then shown as the UN has it | The users' sets of borders; and the choice for one area can be offered from the cut alone                                                       |
| `recognitions` in the header                         | The sets there are, with their names                                                                                                                                                                                                                                 | The same                                                                                                                                        |
| An area without arcs                                 | A country that is not in view, but that an area here can be shown as part of                                                                                                                                                                                         | Its colour and its name are needed. That goes for every country a set places an area in, also one that neither holds nor claims it (Antarctica) |
| `tint`                                               | A small number no two neighbours share                                                                                                                                                                                                                               | A colour for each country, the same on every map                                                                                                |
| `class`, `in`                                        | What sort of thing it is ("capital", "ceasefire"), and what country it lies in                                                                                                                                                                                       | Drawing and names                                                                                                                               |
| `room` on a point                                    | The radius of the largest circle inside the area it stands for                                                                                                                                                                                                       | Seas and landscapes are only where a name goes: the cut has the place and not the shape                                                         |
| Layer `sea`                                          | The outline of the globe, only where the view goes past it                                                                                                                                                                                                           | A map of the world has no corners of sea                                                                                                        |
| Layer `grid`                                         | Meridians and parallels at a distance that suits the view                                                                                                                                                                                                            | The player cannot project them                                                                                                                  |
| Layers `ocean`, `shores`, `disputed`                 | On a map of fetched details: the sea as areas ([0087](0087-drawing-fine-maps.md)); the lines along sea and lakes, to be followed and not drawn; the ids and names of the disputed areas in view ([0089](0089-details-for-a-map.md))                                  | Its data has neither coasts nor countries                                                                                                       |

The cut goes on a sixty-fourth of the map's width outside the view, so that the ends of lines are not seen.

**The reader never throws** and gives null for anything it cannot use (tested with bytes cut short, changed inside and outside the packing, and made up). It gives way to the page every 8 ms, and does so with a message to itself, not a timer: browsers hold back a hidden page's timers, and an export goes on in one.

**There is no limit on the size of a cut** (the users' rule: the program sets no limits on size). What the reader does stop is a file made to fill the memory: raw deflate can unpack to 1 032 times its size, and nothing in the packed bytes tells beforehand. It unpacks 16 kB at a time and gives up when there is more than **a hundred times** the packed size, and more than a megabyte. Measured on 21 real cuts (the world, the globe, continents, 1 000 km, open sea, 5 km, with 3 and with 27 languages): 1.5 to 3.9 times; the header alone, the part that packs best, 8.4. The most that could be had out of the maker is 14, for a strip a hundred to a thousand times as tall as it is wide, all grid lines. The factor does not grow with the size of the map: deflate looks back 32 kB, and each item brings bytes of its own that cannot be packed (which arcs, which points). A made-up cut of 25 million points, 67 MB packed and some 500 times the size of the map of 1 000 km, is read. A small file may repeat itself as it likes. This ties the memory a file can take to its own size; it does not make a large made-up file cheap.

**The maker** (`makeCut`) projects each layer with d3-geo, rounds to the grid, and finds the arcs that lines share by their points (`arcs.ts`), so that it does not matter how the source keeps its lines, nor whether two layers come from different files. It gives way between the shapes, so that the worker hears of it when nobody waits for the cut any more (the user has moved on to another view) and gives it up, instead of finishing it before the next. How much a point matters is worked out as Visvalingam and Whyatt describe. It gets the world's data through an interface of its own (`MapSource`): the tests use a small world drawn by hand. Views up to one radius of the globe wide (6 400 km) are made of the finest data, wider ones of 1:50m. Roads, towns, lakes and rivers are in the cut up to three doublings beyond what the scale has room for, so that `rank` can be raised without a new cut.

### Reading an asset's bytes in the drawing

Interface 2.4 adds two things to `DrawContext`:

- **`decoded(asset, decoder)`** gives what a decoder makes of an asset's bytes, or that it is being read, or that it is missing. It is read once and kept, 256 MB in all by the decoders' own count (some ten maps of a continent), least recently drawn let go of first and never what is on screen. An asset that is missing or cannot be read is tried again after a growing wait, and at once when the host says that its bytes came.
- **`view`** is the visible rectangle in the element's own units. For a picture drawn in tiles it is the whole picture's, so that what is worked out from it is the same in every tile (the thickness of lines here, and later symbols that keep their size).

Pictures, PDF, SVG, thumbnails and the HTML file's player go through the same renderer, which draws again until what it asked for has come. **Nothing can hang:** reading and decoding one asset has half a minute, and then it counts as missing and the picture is made without it, and says so (`lastRegionComplete`).

The renderer's source of bytes, `fontFiles`, is now `assetBytes`: the same reader for the presentation's own fonts and for this.

### Drawing

What is drawn, in which order and colours is worked out once for a map's data and its cut (`mapScene`); each frame then draws what is seen of it.

- **Order:** sea, land, forest, towns, coast, ice, the hatching of disputed areas, rivers, lakes, ferries, roads, railways, provinces, borders, grid (the coast under the ice since [0078](0078-layers-colours-and-disputed-areas.md), rivers under all water and roads by class since [0087](0087-drawing-fine-maps.md)). The bands of height lie on the land and the relief on the ice ([0079](0079-map-topography.md)). The towns and all names are over the rest ([0080](0080-names-on-a-map.md)).
- **Areas of one colour are one path,** so no line shows where two countries of the same colour meet, nor where a country is made of several areas: Ukraine and Crimea, or the ice of Antarctica, which the data divides along the claims there. An area placed as part of a country has that country's colour, also one the user gave it, and no border to it.
- **A border** between two areas shown as one country is not drawn. One beside an area marked as disputed is dashed, in the disputed colour. One the data calls a ceasefire line or unsettled is dashed too, unless an area beside it has been placed: its borders are then borders like others.
- **What is left out:** points that span less than a pixel's area with their neighbours (the thinned arcs are kept, two levels for each doubling of the zoom); rings and lines under two pixels; everything outside the view. An arc outside the view that belongs to a ring in view is drawn as the straight line between its ends. Both lie in the arc's own rectangle, which does not meet the view, so nothing in the view changes side.
- **Islands are filled 50 at a time** when they share no edge with another area and the area has no hole: Chromium's time for one path grows faster than the number of rings in it. The largest come first, and what is mostly seen is a path the renderer keeps from frame to frame ([0087](0087-drawing-fine-maps.md)).
- **Lines thinner than three pixels have no round joins,** which nobody can see on them: Firefox drew the roads of Europe in a third of the time without (6 ms and 2 ms).
- **Dashed lines are drawn whole,** through all their points, so that the dashes stay where they are when the camera moves.

**Lines get thinner as the camera comes close:** by the square root of how much of the map's height is seen. A border that is 2 pixels on the whole map is 8, not 32, at sixteen times. It is measured in the height of the picture, not in pixels, so an export in 4K looks as the screen does. The dashes keep their length on the map.

Lines are measured in `lineUnit`: one pixel on a map of 1920 by 1080, following the square root of the map's area. A corner handle then scales the lines with the map, and a side handle hardly changes them.

**A cut for another view of the same projection** is drawn where that part of the world is in the new view (`placeCut`). While a side handle's new cut is being made, what is there stays put and the new part is sea. A cut of another projection is drawn by its own, as 0071 says.

**Without data** the map is its sea, with "The data of this map is missing" when it cannot be had; what lies on it is drawn as ever.

### The file, the exports and the list of files

- **Media beside the file:** the program's own data (`application/vnd.galatsa.…`) always stays in the file. Image files, videos and fonts have something to show without the folder (a reduced version, a still picture, another font); a map has nothing.
- **The HTML file** carries that data as it is, whatever the quality of the images, in the list of files the page's data has (`files`, with the own fonts). A map whose data cannot be read is counted and said. Assets of other kinds are left out as before.
- **SVG** gets the paths thinned to the size of the picture that is exported, since they are thinned by the scale they are drawn at.
- **"Files in the presentation"** calls it "Map data for <the map's name>": its own name, else that of the nearest frame with one. The element type says so (`ElementTypeEditing.assetLabel`).

### Dependencies

| Package         | Version | Licence | Why                                                                                                                                                                            |
| --------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `d3-geo`        | 3.1.2   | ISC     | The projections, and cutting at the date line, at the edge of the globe and at the window. Assessed in 0071. In the editing part only, loaded in the worker with the first map |
| `@types/d3-geo` | 3.1.1   | MIT     | Its types, for the build only                                                                                                                                                  |

`scripts/lib/viewer-bundle.test.ts` fails when d3-geo, the maker of cuts or `@galatsa/map-data` is in the player.

No other library: 0071 measured with topojson-server and topojson-simplify; finding the lines that are shared and weighing the points are small here (`arcs.ts`, `thin.ts`), work on typed arrays, and take the same time.

## Measured

On one laptop (Linux, no window and no graphics card), 2026-12-26, with `apps/web/map.html` through `tests/e2e/bench-map.spec.ts`, 1 280 by 720; milliseconds in `render()`, median / 95 %. The targets of [0004](0004-rendering-engine.md) are 16.7 for 95 % of the frames in Chromium and 33 in Firefox. Other work runs on that machine, which can triple the times: these are of a quiet moment (8 to 27 % of the processors busy), the third of three rounds.

| Map, and what the camera does           | Chromium  | Firefox     |
| --------------------------------------- | --------- | ----------- |
| Europe as a new map has it: all of it   | 5.5 / 6.4 | 16.5 / 18.4 |
| … in, from 1 to 30 times                | 1.8 / 5.1 | 7.8 / 16.9  |
| … across at 4 times                     | 2.3 / 2.8 | 9.1 / 10.8  |
| … across at 16 times                    | 1.3 / 1.6 | 3.6 / 5.6   |
| 1 000 km with every layer on: all of it | 1.7 / 2.2 | 8.1 / 9.2   |
| … in, from 1 to 30 times                | 0.7 / 1.6 | 3.5 / 6.6   |
| … across at 4 times                     | 0.6 / 0.8 | 4.0 / 4.9   |
| … across at 16 times                    | 0.5 / 0.7 | 2.1 / 3.0   |

All of Europe with every layer on, provinces too, is over the targets (median 19 ms in Chromium and 72 in Firefox, with the machine half busy). The camera run of the benchmark ([0004](0004-rendering-engine.md)) takes as long as before this change: 3.6 ms a frame in Chromium against 3.5, measured in turns with the machine busy.

Making a cut in the worker, and reading it in the page (in pieces of 8 ms):

| Map (Chromium / Firefox) | Size   | Made the first time | Again, with the map data read | Read        |
| ------------------------ | ------ | ------------------- | ----------------------------- | ----------- |
| 1 000 km                 | 139 kB | 0.7 / 0.6 s         | 0.14 / 0.11 s                 | 5 / 7 ms    |
| Europe                   | 3.1 MB | 2.1 / 1.7 s         | 1.5 / 1.3 s                   | 63 / 149 ms |
| World (machine busier)   | 1.9 MB | 1.2 / 2.4 s         | 1.1 / 2.8 s                   | 66 / 153 ms |

Europe is larger than the 2.3 MB 0071 measured with throwaway code; why was not looked into.

**The same picture everywhere:** the seven pictures of the test maps differ in at most 0.002 % of the pixels between Chromium and Firefox (`map-visual.spec.ts`, by the distance the other picture tests use).

## User behaviour (Claude's choices)

1. A map follows the user's zoom with finer lines, never with more of them, and its lines get thinner as the camera comes close.
2. A new map (`atlas`) has land of one colour, water, ice, towns, larger roads, borders and coast. Ferries, railways, provinces and the grid are off.
3. An area marked as disputed is hatched at 45 degrees with a dashed border, over the land's colour, under water and roads (on a small map with fewer lines, [0078](0078-layers-colours-and-disputed-areas.md)).
4. An area shown as part of a country takes that country's colour, also when the user chose it.
5. A map without its data is a sea that says so; everything on it stays.
6. The data of a map is always in the presentation's file, also with media beside it.

## Known limitations

- The commands `galatsa.map/insert` and `galatsa.map/make` are for tests; the user's way is in [0074](0074-inserting-a-map.md).
- A map flown to for the first time is sea until its data is read (some 0.1 s for a continent).
- Lines in the picture of a slide a few hundred pixels wide are thinner than a pixel, and faint.
- Dashed lines are drawn at full detail also far away, so a map with very many of them is slower.
- Europe with every layer on, all provinces included, is drawn too slowly for a flight without jerks, most of all in Firefox (0071 measured the same in Firefox); the map the program makes is not.
- A map more than a thousand times as tall as it is wide has coordinates the reader does not take, and shows only sea.
- The coordinates have 2²⁰ steps across the map. At a zoom of a thousand a step is about two pixels; the data is coarser than that long before.
- WebKit was not run on this machine.
