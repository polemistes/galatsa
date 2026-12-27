# 0090 Fine borders

- Status: proposed
- Date: 2026-12-27
- Code: `packages/map-data`: `sources/outlines.json` (which lines each area lies inside), `scripts/lib/osm.ts` (asks for them), `scripts/lib/outlines.ts`, the lines in `overlay.ts`; the file `data/outlines-10m.gmd` with its licence beside it, `OUTLINES_FILE` in `src/files.ts`. `packages/extensions/map`: in the worker `make/faces.ts` (a plane divided along lines), `make/countries.ts` (whose each piece of land is), `landIn` and `outlinesIn` in `make/world.ts`, the land and borders in `make/details.ts`, `UndrawnAreas` in `make/fetched-details.ts`, `onGlobe` in `make/area.ts`; `bordersShown` in `draw.ts`, `hasCountries` and `wronglyShown` in `disputes.ts`, `ownAreas` in `areas-make.ts`.
- Tests: `outlines.test.ts` in the data and beside the script; `faces.test.ts`, `countries.test.ts`, `fetched-details.test.ts`, `area.test.ts`; `apps/web/src/details-in-editor.test.ts`; `tests/e2e/map-borders.spec.ts`. No test asks a service for anything.

## Context

A map with details from OpenStreetMap ([0089](0089-details-for-a-map.md)) had the borders of its tiles: lines, some with the country on each side, and none that the user could choose. The line the United Nations go by west of the Golan was not there at all. The users have decided that maps follow the UN's borders unless the user says otherwise, set by set and area by area ([0072](0072-the-map-data-package.md)), and that a fine map may not show a disputed area otherwise without saying so.

Everything below is Claude's choice, unless it says otherwise.

## Where the outlines come from

Of the 66 disputed areas 44 have a border on land. The other 22 need no outline: twelve are islands, and the ten claims in Antarctica are meridians, which `areas.json` has as numbers.

**The outlines are OpenStreetMap's own.** It has relations for nearly all of them: governments (Kosovo, Northern Cyprus), regions (Crimea, Kherson), and areas that are drawn because they are disputed ("Aksai Chin", "Tigri Area", "Extent of Nepalese Claims at Kalapani Territory", the wall in Western Sahara).

- **[Overture Maps' `divisions`](https://docs.overturemaps.org/guides/divisions/)**, which [0077](0077-finer-map-data.md) pointed at, is made from the same data, also under the ODbL. Read in part (the release of 2026-12-16): it has the line west of the Golan, but not the south of South Ossetia, the wall in Western Sahara, or the lines of a dozen claims, and [releases are deleted after 60 days](https://docs.overturemaps.org/release-calendar/), so a script could not have the same again.
- **[The Overpass API](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)** gives the relations asked for as they were on a given day, the same every time. Its public servers are for up to 10 000 questions and 1 GB a day; this is two questions and 3 MB, asked when somebody builds the file.
- **[The ODbL](https://opendatacommons.org/licenses/odbl/1-0/)** lets anybody use and give on the data with a credit, and what is made of the data itself on the same licence. So the outlines are in a file by themselves, which says whose it is and on what terms inside it and beside it; the rest of the map data is not made of it. They are used only on maps that name OpenStreetMap already.

**The day is 1 November 2026.** Such lines are fought over. From 20 November the border of Arunachal Pradesh was changed back and forth between two maps, and before mid-October Aksai Chin lacked its north-eastern corner. The wall in Western Sahara had gaps then, and is as it was on 27 December.

`outlines.json` says for each area which relations it is inside, where lines divide it, and gives five short lines of our own where those have a gap or have to go on out to sea. Where two areas would lie over each other the first in the list has it (the Siachen Glacier before Jammu and Kashmir). Points are left out until a line is seldom more than five metres off, a pixel of a map 10 km wide: **280 kB for all of them.** The file is of the fine data ([0081](0081-map-data-in-the-editions.md)). `node scripts/build-data.ts outlines` makes it, `--refresh-outlines` asks again for another day.

**Each was held against Natural Earth's** by looking at the two over each other, and by how much of the one is inside the other; 54 places are tried for the right side of the line. All are the same areas. Where they differ much, OpenStreetMap has more of what is claimed:

| Area                                                        | Otherwise than in Natural Earth                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------- |
| Kalapani                                                    | All that Nepal claims, some 335 km², and not only the innermost tenth |
| Southern Belize                                             | All that Guatemala claims, also the south of the Cayo district        |
| The middle sector of the Himalayas                          | Each of the three valleys to its watersheds; up to 10 km              |
| The Siachen Glacier, the Ilemi Triangle, Southern Patagonia | Other lines between the same places; up to 10 km                      |
| Transnistria                                                | With Bender, without the villages on the left bank that Moldova holds |
| The Golan Heights                                           | Without the narrow strip on Mount Hermon north of the ceasefire line  |

**Three areas have no good outline:** Sabah (the Philippines speaks of "certain parts"; Natural Earth has a straight line), Junagadh (no lines of the former state are to be had) and the north-west of Bhutan (the northern line is in no source found). A border in the wrong place is worse than a message, so they are not drawn. They matter only with the borders of the Philippines, of Pakistan and of Bhutan, or for a user who chooses so.

## Decision

### Land by country

`countries.ts` lays the coast and the borders of the tiles and the outlines over each other in the tiles' own plane, in whole numbers, and divides the map in faces (`faces.ts`). Rings that close say exactly what is water and what is inside an outline. Then each piece of land is:

1. **the disputed area** whose outline it is inside;
2. else what **the borders** round it say (`adm0_l`, `adm0_r`), where they agree and it is a country the program knows to be there;
3. else what **the program's coarse data** has there, where at least 60 % of it is one country, 90 % where a border ends inside it, and some of it is more than three kilometres from where that has a border: held against the tiles, one place in ten on its borders is more than 2.5 km off. An island the coarse data lacks has the country whose waters it is in, or on whose side of the nearest border it is, or that all that is near belongs to;
4. **else nobody's:** it has the colour of land, no name, and cannot be picked. So has the smaller of two pieces that both seem to be the same country with a border between them: the coarse data does not know the enclaves of Baarle.

**A border that is missing** would give a country what is another's. So a piece that is one country, and goes on for more than six kilometres into another in the coarse data with more than a twentieth of its size, is nobody's, whatever the borders round it say.

What does not fit is mended first: ends that miss each other or the shore by a step are joined, larger gaps up to 1.5 % of the map only between two loose ends; a border of the tiles that runs along an outline is that outline, and is left out; slivers go to the piece they lie longest beside. Hong Kong and Macau have borders as provinces have, which are used where one of them is near.

The cut then has `land`, `borders` with `between`, and `recognitions` as any other ([0073](0073-the-map-element.md)), so **everything else works as on other maps**, with no code of its own: the choice of borders, hatching, "Political", picking, names, the list, and all of it without a network for whoever is given the presentation. Another set of borders is one undo step, and nothing is made anew. A border has the coarse data's kind ("unsettled" between Israel and Lebanon), so it is drawn as on a larger map; the tiles' word counts only where there is nobody to ask, since they have all of the Dutch-Belgian border as disputed.

Land ends at the shore now, and the sea is still over it: the tiles' areas of sea lie a little over each other, and rivers run under them.

**If it cannot be done** (more lines or crossings than a map can have, which has fixed limits, since the tiles are somebody else's; or the outlines are not to be had, as on Linux without `galatsa-map-data`), the map is as in 0089: all land alike, OpenStreetMap's borders, and the message about every disputed area in view.

### The message

It is gone, but for that, and for the three areas without an outline: "We do not have exact enough lines for the borders of …", when the details come and in the panel for as long as it is so, and **only while the map is to show such an area otherwise than the UN.**

### A shape of a country

"Make a shape of …" on such a map is of **what the map shows of it**, with the map's own fine border and shore, and says so where the country goes on outside. The world's data would lie kilometres beside the border that is seen, and nobody has the rest in lines as fine.

## Seen and measured

Looked at in the program beside the coarse map of the same place, at 40 and 150 km, in "Political": the Golan (UN, United States, all marked), Kosovo (UN, United States, EU), Cyprus (UN, Türkiye, marked), the Kerch Strait (UN, Russia, marked), Kashmir (UN, India, China), Abkhazia (UN, Russia, marked), the Norwegian-Swedish border and Trondheim. The same areas, colours and lines on both, everywhere. By their data alone twenty more places, among them Jerusalem, Ceuta, Kinmen, Hong Kong, the Øresund, Basel, the Vatican and Antarctica.

It costs this much more than one land for all, for maps 150 km wide of Trondheim, Svinesund and the Golan, on a machine with much else to do:

|                                                                    | Before               | With countries       |
| ------------------------------------------------------------------ | -------------------- | -------------------- |
| Making the map, in the worker, its tiles already fetched           | 0.5 to 1.7 s         | 0.8 to 2.9 s         |
| The size of its data                                               | 263 to 602 kB        | 273 to 605 kB        |
| Drawing all of it in Chromium, the median and what 95 % are within | 2 to 4 ms, 3 to 7 ms | 3 to 5 ms, 5 to 8 ms |
| The same in Firefox                                                | 28 to 54, 33 to 65   | 31 to 46, 36 to 55   |

In Firefox the difference is less than what the rest of the machine's work makes. A whole map of this kind was over its 16.7 ms there before too.

## User behaviour (Claude's choices)

1. A piece of land nobody can tell whose it is has no colour of its own, rather than a guess.
2. The message about an area without good lines comes only when the choice of borders makes it wrong.
3. A shape of a country is of what the map shows.
4. A map of a small area that is all in one country does not have that country's name across it; with a border in view all of them are named. This goes for the coarse maps of small areas too.
5. OpenStreetMap's larger outline is used where it has more of what is claimed than Natural Earth: at Kalapani, 335 km² are hatched on a fine map with the UN's borders, and a tenth of that on a coarse one. The UN's own map has all of it in India, without a dashed line.

## Known limitations

- The outlines are of one day. A front or a wall that moves is moved only when the file is made anew.
- Where OpenStreetMap has moved a disputed border since, the map has the outline, and roads and names are newer than it.
- Enclaves whose borders say nothing in the tiles are nobody's (Baarle, the villages inside Dhekelia, Gibraltar).
- A map of a few kilometres within three of a border, but without it, has no country: the coarse data could be wrong there.
- Whether an island belongs to one country or another is a guess where the tiles have no border at sea and the coarse data lacks it, and only made where nothing else is near.
- A shape of a country cannot be made larger with the map: it ends where the map ended.
- Provinces are lines only, with no areas to pick.

## Alternatives considered

- **Borders of the whole world in the program's own data, as fine as this:** some 250 000 km of them, most of which the tiles have.
- **Only the outlines drawn, over the tiles' borders:** two lines side by side, and no colours.
- **Colours by squares** (each point has the country of the nearest coarse point): borders would be off by kilometres.
- **The tiles' own lines for the disputed areas:** some are missing, and none says what it is the border of.
- **The coarse outline where there is no fine one,** with a message: it would be drawn through towns it does not go through.
