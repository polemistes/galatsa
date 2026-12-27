# 0089 Details for one map, fetched when the user asks

- Status: proposed
- Date: 2026-12-27
- Code: `packages/extensions/map/src/tiles`: `service.ts` (`OPENFREEMAP` and its editions), `fetch.ts` (`newestEdition`), `kept.ts` (`edition`, `editions`), `mvt.ts` (the reader of vector tiles), `level.ts` (`detailLevel`); in the worker `make/details.ts` (the cut from tiles), `make/plane.ts` (lines and areas on the flat map), `make/fetched-details.ts` (what a view needs, fetches and has), `landUnder` in `make/relief.ts`, `disputedIn` and `seasIn` in `make/world.ts`, `netOnMap` in `make/lines.ts`; in the editing part `finer.ts` (the commands) and `FinerData.svelte` (the box in the panel), for the heights of [0088](0088-finer-heights.md) too, `cutRequest` and `terrainOf` in `derive.ts`, `lines-of-details.ts`; in the viewing part `detailsFrom` and `level` (`model.ts`), the sea in `ground.ts`. `packages/map-data`: `src/details.ts` (who is named). `apps/web/src/about.ts`. `connect-src` in `tauri.conf.json` and `user_agent` in `lib.rs` of the desktop app.
- Tests: beside each file in `tiles` and `make`; `lines-of-details.test.ts`; `apps/web/src/details-in-editor.test.ts`; `scripts/lib/desktop-policy.test.ts`; `tests/e2e/map-details.spec.ts`. No test asks the service for anything, and nothing of OpenStreetMap's is in the repository: the tests make tiles of a small country of their own (`tiles/test-vector.ts`).

## Context

The map data that comes with the program is good down to about 200 km ([0071](0071-map-data-and-the-map-element.md)). [0077](0077-finer-map-data.md) recommends OpenStreetMap's data for maps of a town or a valley, fetched as vector tiles from OpenFreeMap when the user asks, and [0087](0087-drawing-fine-maps.md) draws such maps and says what their data must be. The users have said yes to both. This fetches the data and makes the maps. That the program works fully without a network is theirs too.

Everything below is Claude's choice, unless it says otherwise.

## What the terms say

Opened again on 2026-12-27:

- **[OpenFreeMap's terms](https://openfreemap.org/tos/)** (last changed 2026-12-19) allow an app to let its users download areas for use offline, in downloads that each user starts, of at most 3 000 tiles and 50 MB, four requests at a time. **New since 0077 was written: with "a unique User-Agent identifying your app"; web apps need none, since "browsers send a Referer automatically, which is enough".** So:
  - The web edition sends the site's address as `Referer`, without the page (`strict-origin`), to this service. The heights' service gets none, as before.
  - The desktop app calls itself `Galatsa/<version> (Linux; web view …)`. Before, its web view said that it was Safari or Edge.
- **[OpenFreeMap's front page](https://openfreemap.org/)** requires OpenMapTiles and OpenStreetMap to be named, and itself not.
- **[Its privacy page](https://openfreemap.org/privacy/):** no addresses of users in the usual logs; one can be in the log of a request that failed, with what was asked for. Deleted after seven days, thirty after an attack.
- **[OpenStreetMap's guideline](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines):** the credit is to be readable on or beside the map, and to say where the licence is; the ODbL is to go with the data where the data itself is given on.
- **[OpenMapTiles' licence](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md):** "credit "OpenMapTiles.org" or reference "OpenMapTiles" with a link". The credit on a map is no link, so it says `© OpenMapTiles.org`.

Nothing in them is against this. They are to be read again once a year and before each release.

## Decision

### One button, one press

The map's panel has one button for what can be fetched for it, never two beside each other:

- **On a map less than about 290 km wide** (`isSmallArea`, where 0087 begins to draw roads with an edge): "Get details for this map …". It opens a box with two lines, both ticked: the details, and finer heights (0088), each with about how much is fetched and from which address. Below it says what the services get to see, with links to their own pages, that the map needs no network afterwards, and what OpenStreetMap's licence asks for. "Get" fetches what is ticked, and **the two together are one undo step.** A valley with roads and without mountains, or mountains with a road beside its valley, is what either gives alone.
- **On a larger map** it is "Get finer heights …" as before, and the box says that smaller maps can have more.

A map that shows no heights is offered the details only. What was fetched before is used without asking anybody, and the box says so.

`fetch-finer` does the fetching, as work of the editor's imports with progress and "Cancel", and `use-finer` is the undo step. They take the place of the two commands of 0088. When something goes wrong nothing is changed, and the message says with which service and why. EasyPrivacy, a list many ad blockers use, blocks this very service (its [source code](https://github.com/hyperknot/openfreemap/blob/main/linux_host/linux_host_lib/nginx_config_gen.py) says so), and to a page that looks like no network at all. The message mentions it. The service has another address that is not on the list; it is not used, since the blocker is the user's choice.

### In the document

`detailsFrom: {service, id}` on the map, as `heightsFrom`. The cut made for it has its `id` as `fetch`, and as `level` the level of the tiles it is made of. Without `level` the details were wanted and not to be had, and it is of the program's own data. The cut is like any other, so the player needs nothing new and **whoever gets the presentation needs neither the service nor a network.**

- **It has the names in every language the program offers,** 18 of them. Another language would need the tiles, which the next user does not have.
- **Relief and height bands end at the map's own shore,** and are made for both ids (`terrainOf`).

### Editions

The tiles have a new address every week. The right one is in the service's [TileJSON](https://tiles.openfreemap.org/planet), which is asked for once when the user presses "Get". Only the edition is taken from it: the rest of the address is in the code, so it cannot lead anywhere else.

**All of a map is of one edition:** two weeks side by side would have roads that end at the edge between them. What is kept is kept by edition, and used where one edition has all of a view. When something is missing, all of it is fetched of the newest. Old addresses keep working at the service, which gives the newest for them, so nothing here depends on how long an edition lives. The panel says of which day the map's data is.

### Another view

As with the heights, nothing is fetched because a map was moved. The cut is made of the tiles that are kept: of the level the view asks for, one finer, or up to three coarser. A map that zooms in on what was fetched has fewer roads than it could, which is far more than the program's own data; the user is told and can get the rest. Where the tiles do not hold all of the view, the map is of the program's own data, with a message and the button. A map wider than 290 km needs none, and nothing is said. While a view is chosen the map is seen with its details.

**An undo has the details back,** also for somebody who was given the presentation and does not have the tiles: what the document came with is kept while it is open ([0081](0081-map-data-in-the-editions.md)).

### From tiles to a map

`make/details.ts` does what 0087 lists. Beside that:

- **The reader is the program's own** (`mvt.ts`, some 300 lines) and never throws. Each number is read within the piece it is in, no loop is longer than there are bytes for, and a feature or layer that makes no sense is left out. A place more than sixteen tiles away is no place. Packed files are unpacked up to 10 MB.
- **A tile that the service does not have is an error,** since it has all of them: a hole would look like empty land.
- **Shores are kept as lines too** (`shores` in the cut), without the edges the tiles were cut at. They are not drawn, and are there to be followed. Their points are the areas' own, so they take little room.
- **Where a sixth of the map has no place large enough to be shown,** the largest village or hamlet there is shown all the same. Gudbrandsdalen at 150 km has eleven names and not two.
- **Seas and fjords** have the names of the program's own data where the tiles have none, at the place with the most room. Rivers and lakes have the tiles' names; they are off until the user turns them on, as on other maps.
- **Many lines that end in one place** (more than twelve) are not joined, so that no tile can make endless work.

### Following lines

What is drawn on such a map follows the map's own coast, shores, rivers, borders and roads ([0085](0085-following-lines-on-a-map.md)), and not the world's, which lie up to kilometres beside them. Streets and tracks are left out: a point would go to one wherever it was put. The search in 0085 works in degrees of the globe. Rather than being placed on the globe again, each map is a small part of a globe of its own to it, twenty degrees along the longer side, so a point on a line is where the line is drawn. The lines end at the edge of the map.

### Countries, areas and borders

The tiles have borders as lines and no countries. So on a map with details:

- **There is nothing to colour or to make an area of.** The button "Colour" and the list of countries are not there, and the box says why. Areas drawn by hand, areas of map files, places and arrows work as ever. An area made of a country before the details came is as coarse as it was.
- **The borders are OpenStreetMap's,** and the user cannot choose whose to follow. When one of the 66 disputed areas ([0072](0072-the-map-data-package.md)) is in view, or within four kilometres of it, the map says so when the details come, and in the panel for as long as it is so.

What the tiles have (looked at in a dozen places):

| Tag                | What is there                                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `admin_level`      | 2 for countries; 3 and 4 are drawn as provinces                                                                                   |
| `adm0_l`, `adm0_r` | The country on each side as three letters (`NOR`, `XKK` for Kosovo). **Never on a disputed line**, and missing on many at the sea |
| `disputed`         | 1 or 0. Set along the Golan, Crimea, Kashmir, Abyei, Abkhazia, the wall in Western Sahara. **Not set** for Kosovo or Cyprus       |
| `claimed_by`       | On some of them: `IL`, `UA`, `EG`, `SY;IL;JO`, `Republic of Abkhazia`. Neither one form nor complete                              |
| `disputed_name`    | A name without its spaces, in the languages of the place                                                                          |

**So fine borders cannot be made of the tiles alone.** The line west of the Golan is missing altogether. What can be built on: `adm0_l` and `adm0_r` say what is on each side of an undisputed border, for a colour for each country and for `between` in the cut; and `disputed` tells which lines to replace by outlines of the 66 areas from elsewhere (0077). `disputed` in the cut has the ids and names of those in view, and `make/plane.ts` can cut and join their lines.

### Who is named

`© OpenStreetMap, openstreetmap.org/copyright © OpenMapTiles.org` is on the map by itself, and after it those of the heights (0087). "About Galatsa" and `licenses/map-data.txt` name both and OpenFreeMap, and the file says what the ODbL means for whoever gets a presentation: the map's data stays under it and may be taken out and used on the same terms; the rest of the presentation is not touched. The licence is with the data itself as well (`sources` in the cut).

### What may leave the program

The desktop app's `connect-src` has `https://tiles.openfreemap.org` too, and the test of 0088 holds the two addresses to be the only ones. The player in an exported HTML file still has `connect-src 'none'`.

**If the service stops,** maps that are made are not touched. Another with OpenMapTiles' layers takes its place by changing `OPENFREEMAP` in `service.ts` and `connect-src`.

## Seen and measured

Looked at in the program, with heights: Trondheim at 10, 40 and 150 km, Gudbrandsdalen at 40 and 150, Timbuktu at 40, Cuzco at 60 and the Golan at 150.

| Map                    | Tiles | Cut    | Making it (Node, busy machine) |
| ---------------------- | ----- | ------ | ------------------------------ |
| Trondheim, 10 km       | 15    | 310 kB | 0.9 s                          |
| Trondheim, 40 km       | 18    | 230 kB | 0.5 s                          |
| Trondheim, 150 km      | 15    | 600 kB | 0.6 to 1.2 s                   |
| Gudbrandsdalen, 150 km | 20    | 370 kB | 0.7 s                          |
| Timbuktu, 40 km        | 8     | 30 kB  | 0.1 s                          |

From "Get" to the finished map with its heights took 3 to 5 seconds with the tiles at hand. All but asking and drawing is done in the worker: the longest the page stood still was 100 to 230 ms, once for each map, when it was drawn for the first time.

## User behaviour (Claude's choices)

1. One button for both kinds of finer data. Details and heights are ticked, and either can be left out.
2. Nothing is fetched before "Get". The size is said as "about", in whole megabytes, from what such tiles weigh.
3. All or nothing: if one of the two cannot be had, the map is as it was. The user can leave that one out and try again, and what came is not fetched again.
4. Details and heights can be taken off one by one, each as one undo step.
5. A map that is moved is never fetched for by itself. The user is told once for each view.
6. Disputed areas are mentioned once when the details come, and always in the panel.
7. "Change area" says that a small map can have details, once the area is chosen.
8. What was fetched is kept until the user removes it, with a line in the settings for each service.

## Known limitations

- No colour for each country, and no choice of borders, until there are fine borders.
- Names the user has moved, hidden or rewritten are kept by the data's ids, which are others in OpenStreetMap: they are as new on a map that gets details, and back when the details are taken off.
- A place name in OpenStreetMap is what people there write. In Norwegian most places abroad have no name of their own.
- Newer data than what is kept is only fetched after "Remove" in the settings, or when a view needs more.
- If the relief is turned on where the tiles are not kept, by somebody who was given the map, its light and shade end at the program's own coarser coast.
- What is drawn with the help of the map's lines is made of OpenStreetMap's data, and has its terms.
- The names keep clear of the credit in its usual size. While editing, on a map that is a small part of the window, it is drawn larger and can touch one, most of all with the long credit of Copernicus.
- The sea names of the program's data can be a little off: Trondheimsfjorden is written outside its mouth on a map of 150 km, with details and without.
- What a service has got wrong is on the map: tags are used as they are.

## Alternatives considered

- **Two buttons,** for details and for heights: two boxes with nearly the same words, and most maps want both.
- **Details without asking about heights,** with the relief off: the best part of a map of a valley would be missing, and the user would not know why.
- **Tiles kept by place only,** whatever week they are from: fewer requests, and roads that end in the middle of the map.
- **A library for vector tiles** (`@mapbox/vector-tile`, `pbf`): made for tiles from a known source, and throws or loops on others.
- **The world's lines for following, moved to the nearest of the map's:** near is not the same line.
- **Off the lines altogether on such maps:** drawing along a coast or a river is what a map of a small area is used for.
- **The disputed areas' coarse borders drawn over the fine ones:** two lines, kilometres apart.
