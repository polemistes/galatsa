# 0088 Finer heights for one map, fetched when the user asks

- Status: proposed
- Date: 2026-12-27
- Code: `packages/extensions/map/src/tiles`: `service.ts` (who is asked, and their address), `grid.ts` (which tiles a view needs), `fetch.ts` (fetching, whatever is in the tiles), `kept.ts` (keeping them), `webp.ts` (the reader of lossless WebP), `heights.ts` (heights from tiles), `credits.ts` (whom a map names); `make/fetched-heights.ts` in the worker, reached through `make/worker.ts` and `make/client.ts`; `areasAt` in `make/world.ts`; in the editing part `finer.ts` (the commands) and `FinerData.svelte` (the panel), which are also for the details of [0089](0089-details-for-a-map.md), and `terrainAsset` in `derive.ts`; in the viewing part `heightsFrom`, `fetch` and `cell` (`model.ts`), `cellsOf` (`topography.ts`). `packages/map-data`: `src/height-makers.ts` and the notice in `src/editions.ts`. `packages/editor`: `FetchedData` (`kept-data.ts`), `ui/FetchedDataSetting.svelte`. `apps/web/src/about.ts`. `connect-src` in `apps/desktop/src-tauri/tauri.conf.json`.
- Tests: beside each file in `tiles`; `make/fetched-heights.test.ts`; `apps/web/src/fine-heights-in-editor.test.ts`; "those who have measured heights" in `packages/map-data/src/data.test.ts`; `scripts/lib/desktop-policy.test.ts`; `tests/e2e/map-heights.spec.ts`. No test asks the service for anything: they make tiles of their own (`tiles/test-tiles.ts`).

## Context

The heights that come with the program have cells of 1.85 km ([0075](0075-forest-and-heights.md)), so on a map under 400 km wide the mountains are blurred ([0079](0079-map-topography.md)), and at 40 km they are a white haze. [0077](0077-finer-map-data.md) found [Mapterhorn](https://mapterhorn.com/), with heights 30 m apart or finer for the whole globe, and the users have said yes to fetching from it. That the program works fully without a network is theirs too; that it asks nobody for anything by itself follows from it.

Everything below is Claude's choice, unless it says otherwise.

## What the service says

Its own pages, opened again on 2026-12-27:

- **[Questions and answers](https://mapterhorn.com/faq/):** free for any use, the tile address too; "offline storage and caching is in accordance with the source data licenses to the best of our knowledge"; "Currently it does not have rate-limiting"; whoever wants a great deal is asked to use its archives instead. A map here is 10 to 40 tiles.
- **Naming:** it adds no licence of its own, and need not be named, though it would like to be. "Many sources require attribution. You can link to https://mapterhorn.com/attribution for a full list of used sources."
- **[Privacy](https://mapterhorn.com/privacy-policy/):** for up to 30 days it keeps the address on the network, the path (which says where on the globe), the browser and system, and the page that asked.
- **[Tiles](https://mapterhorn.com/data-access/):** 512 pixels, lossless WebP, a height in the three colours of each pixel. Pages of other sites may read them (`access-control-allow-origin: *`, measured). At sea there is none (404).
- **[How they are made](https://github.com/mapterhorn/mapterhorn/blob/main/pipelines/README.md):** levels 0 to 12 are everywhere; finer ones only where a country has finer data. Every level is made from the finest there is on the spot, so **the mapping agencies' data is in the coarse levels too**. Heights are rounded to 1 m, at level 12 to half a metre.

## Decision

### One press, one map

The map's panel has "Get finer heights …"; on a map of a small area the button gets its details too ([0089](0089-details-for-a-map.md)). It opens a few lines in the panel: how much is fetched and from which address, what the service gets to see with a link to its own page about that, and that the heights become part of the map. "Get" fetches them. **Nothing is asked for before that press**, and nothing afterwards but the tiles.

The size is an estimate, 120 kB a tile (30 for flat land, 75 to 160 for mountains, measured): to know it, the program would have to ask.

Fetching is work of the editor's imports: its card shows how far it has come and has "Cancel". When every tile is here and can be read, one command writes where the heights are from, and that is the one undo step. The relief and the height bands are then made anew like for any other change ([0074](0074-inserting-a-map.md), 0079). Until then nothing in the document changes, so a press that is cancelled or fails leaves nothing behind.

### In the document

`heightsFrom: {service, id}` on the map. `relief` and `heights` made for it have its `id` as `fetch`, and `cell`, how long a cell of the heights is. Without `cell` the fetched heights were wanted and not to be had. The relief is a picture and the bands are lines, both in the file, so **whoever gets the presentation needs neither the service nor a network**, and nothing is made anew when it is opened.

`cell` also tells the drawing how large the relief's pixels are (when the shore must be drawn sharp), and the panel whether the mountains are blurred. Both took the program's own heights for granted.

### Which tiles

The coarsest level with a cell for every pixel and a half of the relief, which is 2 560 by 1 440 at the most: 1 700 to 3 400 cells across. With two pixels to a cell, the rule for the program's own heights, a valley was visibly softer. No finer level than 12 is used, since the finer ones are not everywhere; it has cells of 19 m at the equator and 9 in Norway, enough for maps down to 15 to 30 km, and is a little soft at 10.

| Map                   | Tiles | Size   | Cell  |
| --------------------- | ----- | ------ | ----- |
| Sognefjorden, 400 km  | 24    | 3.4 MB | 147 m |
| Gudbrandsdalen, 40 km | 15    | 1.1 MB | 18 m  |
| By Amsterdam, 40 km   | 15    | 0.4 MB | 23 m  |

The tiles are found by looking up places over the whole view, so a turned map, the date line and high latitudes need nothing special. Where the service has no tile, and past 85° north and south, the program's own heights are used.

From about 2 000 km and up the program's own heights fill the picture nearly as well, and the panel says so instead of offering more.

### Another view

**Nothing is fetched because a map was moved.** The new relief is made of the tiles that are kept: of the level the view asks for, or else the nearest there is, if that covers all of it. Otherwise the map gets the program's own heights, and a message and the panel say that finer ones have not been fetched for all it shows now, with the button beside. Sharp on one side and blurred on the other would look like a fault. An undo has the fine relief back at once.

### Fetching

`fetchTiles` knows nothing of what is in the tiles: it is given a service, tiles, a place to keep them, and a function that says whether a file can be read. Details fetched for a map ([0077](0077-finer-map-data.md), part 5) can use it with another `TileService`, which has the address, how many at once, and the most of tiles and bytes in one press.

- Four at a time. Neither the page nor any cookies are sent (`no-referrer`, `credentials: "omit"`; a service can ask to be told which site it is, as that of 0089 does); the browser itself says which site or app the request is from (`Origin`). A redirect to somewhere else is an error.
- "Not there" is an answer, and is kept too.
- When the service is busy (429, 5xx) everybody waits, 1, 3 and 8 seconds or as long as it asks for, up to 20; when the network fails, one and two seconds. Then the user is told which of the two it was. "No" (403 and the like) is taken for no, at once.
- At most 2 MB a tile and 50 MB a press, counted as they come.
- What came before it went wrong is kept, so the next try goes on from there.

### Reading what comes

The tiles are somebody else's files, and one step of red is 256 metres. **A browser gives a picture's numbers only through a canvas, and not always the right ones.** Measured with a tile of heights, and with a picture that is partly transparent:

|                                                       | The tile                 | Transparent parts |
| ----------------------------------------------------- | ------------------------ | ----------------- |
| Chromium 158, Firefox 159, WebKit 27.2                | Right                    | Wrong             |
| Firefox that hides who it is (`resistFingerprinting`) | **Every pixel is wrong** | Wrong             |

Browsers that add noise to canvases on purpose are what careful people use, and a noise of one step would fill the map with towers. So the program reads the files itself (`webp.ts`, some 400 lines, for the lossless half of WebP): the same numbers in every browser, in a worker without a canvas, and in Node for the tests. It was held against Google's own library on 44 of the service's tiles and on made-up pictures that use every part of the format. It never throws, knows the size before it makes room for it, and does no work that is not paid for in bytes or pixels. A tile takes 20 ms. Heights that no place on the globe has mean that a file is damaged.

### Keeping what was fetched

In a cache of the browser's own (`galatsa:fetched:mapterhorn`), in the web edition and the desktop app, so that a map can be moved a little, copied or made again without asking anybody. The service worker neither touches nor fills it. **The settings show how much there is, with "Remove"**, which changes no map. Without such a cache, or without room, the tiles are in memory until the page is closed, which is enough for the map they were fetched for.

### Who is named

The source is written on the map by itself, by the credit of [0087](0087-drawing-fine-maps.md), for as long as the heights are shown. `height-makers.ts` says who has measured which country and on what terms, read from the licences Mapterhorn gives with each source. The worker looks up which countries are on the land in view, and the map names those:

- **Norway:** "© Kartverket", as [its terms](https://www.kartverket.no/en/api-and-data/terms-of-use) ask wherever an extract is used. Svalbard has the Norwegian Polar Institute.
- **Where no country has given anything** the heights are from Copernicus, whose licence has a [sentence of its own](https://github.com/mapterhorn/mapterhorn/blob/main/source-catalog/glo30/LICENSE.pdf) for what is made of them. It is long, and is there word for word.
- **Sweden, Luxembourg, Israel and most of the United States** ask for nothing, so on a map of only these nobody is named unless the user turns the credit on.
- **The page with all sources and their licences** (`mapterhorn.com/attribution`) is added to all others. It holds what the licences ask for beyond the name, and Creative Commons, the British, the French and Mapterhorn itself say that an address is enough. With more than four agencies on a map it stands for all of them, as in Mapterhorn's own [example](https://mapterhorn.com/examples/attribute-visible-sources/).

"About Galatsa" and `licenses/map-data.txt` have Mapterhorn, the Copernicus notice with the sentence on liability that it asks for, and the file has all the agencies.

### What may leave the program

The desktop app's `connect-src` has one address more, `https://tiles.mapterhorn.com`, and another since 0089. A test holds these to be the only ones, and the same as in `service.ts`. The player in an exported HTML file still has `connect-src 'none'`.

## User behaviour (Claude's choices)

1. The button is there for every single map, also where there is nothing to gain; the panel then says why: the map shows too much of the globe, it shows no heights, or it is by a pole.
2. The size is said as "about", in whole megabytes.
3. Finer heights are asked for one map at a time. Another map of the same place says that they are here already, and uses them when the user presses.
4. A map that is given another view is never fetched for by itself. The user is told once for each view, but not where the map shows so much that finer heights would not be seen.
5. "Use the heights that come with Galatsa" takes the map back, with the source gone from it, as one undo step.
6. The credit can be turned off as any other, and the panel then says what to write elsewhere (0087).
7. What was fetched is kept until the user removes it.
8. When something goes wrong the map is as it was, and the message says which: no network, too busy, refused, unreadable.

## Known limitations

- Without details (0089) the coast, the rivers and the roads are still the program's own, which are coarse on a map of 40 km: the light and shade end at that coast, not at the real shore, and a road can run beside its valley.
- German states, Austrian states, Italian regions and the four parts of the United Kingdom are named together on the map, and one by one only on the page.
- `height-makers.ts` is as of its date. When Mapterhorn gets a new source, the map names the page but not the source until the table is changed. Its terms and list should be read once a year, with those of [0077](0077-finer-map-data.md).
- Outside the countries with data of their own the heights are of what the satellites saw: trees and houses too.
- "Update the map data" ([0081](0081-map-data-in-the-editions.md)) makes the relief anew too. On a machine that does not have the tiles the map then gets the program's own heights; the user is told, and an undo has the fine ones back.
- Tiles kept for long can be older than their neighbours that are fetched later. "Remove" in the settings starts over.
- In `mercator` far north the relief is softer than it could be, as the program's own is: both take a pixel to be as long there as at the equator.
- The height colours are lines at 1 600 by 900 places also with finer heights.

## Alternatives considered

- **Files of our own**, some hundreds of megabytes on the project's pages: coarser, more to keep up, and downloads for a region where one map needs a megabyte.
- **Mapterhorn's own index of which source is where** (`coverage-index.pmtiles`): exact and always as new as the tiles, by region. It is at another address, `download.mapterhorn.com`, which the program would have to be let through to as well. It is the way to go if the table is found to be too coarse.
- **The browser's own reader of pictures** ([ImageDecoder](https://developer.mozilla.org/en-US/docs/Web/API/ImageDecoder) without a canvas): it is gone in the Firefox that needs it.
- **Fetching again by itself when a map with fetched heights is moved:** the user has said yes to one area, and each move would tell the service of another.
- **Fetching a wider area than the map shows,** to have something to move in: more is asked for than was said. The tiles go a little outside the view anyway.
- **Asking for the sizes first:** as many requests as tiles, before the user has said yes.
- **`heightsFrom` left out, and kept tiles used for every map they cover:** a map would change with what is on the machine, and get a credit nobody asked for.
