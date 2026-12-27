# 0087 Drawing fine maps: roads by class, the source and the scale

- Status: proposed
- Date: 2026-12-27
- Code: `packages/extensions/map`: in the viewing part the looks of roads (`theme.ts`: `ROAD_CLASSES`, `NEAR_LAYERS`), the order of roads and water, lists that stay the same and batches (`draw.ts`), the credit and the scale (`notes.ts`), names clear of them (`place-names.ts`, `names-on-map.ts`), and `DataSource`, `corner` and `sources` (`model.ts`); in the making of maps the scale of a view (`make/project.ts`: `kilometresAcross`), areas cut without edges that run back over themselves (`make/pieces.ts`: `halfOf`), the main roads of a country (`make/world.ts`), rivers in lakes (`make/lines.ts`: `Lakes`); in the editing part two rows and what is said under them (`layer-list.ts`, `map-panel.ts`, `MapPanel.svelte`); in `packages/extension-api` (interface 2.13): `DrawContext.keptPath` (`draw.ts`); in `packages/renderer`: `KeptPath` (`path.ts`), `CanvasState.browser` (`canvas.ts`), `CanvasDrawContext.keptPath` (`draw-context.ts`); `cut=` on the measurement page (`apps/web/src/map-measure.ts`).
- Tests: `draw.test.ts`, `notes.test.ts`, `theme.test.ts`, `make/pieces.test.ts`, `make/lines.test.ts` and `make/make.test.ts` in the map package; `packages/renderer/src/kept-path.test.ts`; "of the notes on the map" in `apps/web/src/maps-in-editor.test.ts`; "the scale and the source" in `tests/e2e/map-style.spec.ts`; `oslo-notes` in `map-visual.spec.ts`; and the notes on the maps in the scenes of `export-svg.spec.ts` (SVG and PNG), `export-pdf.spec.ts` and `export-html.spec.ts` (the player).

## Context

[0077](0077-finer-map-data.md) found that OpenStreetMap's data makes good maps from 10 to 150 km wide, and that most of the difference between a good one and a poor one is in the drawing. The users have since said yes to its terms. This makes the program draw such maps, and draw them fast enough; fetching the data comes later. The layers `scale` and `credit` have been in the maps' data since [0073](0073-the-map-element.md) without being drawn, and OpenStreetMap must be named on every map made of it.

The maps looked at and measured here are those of 0077, made of the same tiles by a new prototype that is not kept in the program; "What the data must be" says what it does.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### Roads by class

A road's `class` in a map's data says how it is drawn, and its `rank` from which scale it is shown, as before. There are five classes, in the program's own words and not those of a source:

| `class`          | Width | OpenMapTiles calls it          | Natural Earth calls it                                                     |
| ---------------- | ----- | ------------------------------ | -------------------------------------------------------------------------- |
| `motorway`       | 3.4   | `motorway`, `trunk`            | –                                                                          |
| `major-road`     | 2.7   | `primary`                      | "Major Highway", "Beltway"                                                 |
| `secondary-road` | 2.1   | `secondary`                    | "Secondary Highway", "Bypass"; and a "Road" that is on maps of a continent |
| `road`           | 1.6   | `tertiary`                     | "Road"                                                                     |
| `street`         | 0.95  | `minor`, `busway`, `service` … | "Track" (`track` in the data, drawn as a street)                           |

A class a later version may add is drawn as `road`. The widths are in line units on a map 40 km wide; on a map of a town roads are up to 1.6 times as wide, on one of a country down to 0.55 times (`roadScale`). Each colour set has three colours for each class (`RoadLook`):

- **On a map of a small area** (from scale 10 of `zoomOf`, about 290 km wide, and nearer) a road has a colour and an edge, a thin line along both sides. All edges are drawn first and then all that is between them, the smallest roads first, so roads are open to each other where they meet.
- **Streets have no edge and are drawn once.** A town has thousands of them. Their colour is one that is seen both on built-up land and on open land.
- **On a map of a larger area** each road is one thin line in a colour of its own: there is no room for edges.

**What the user can set** is as before and for all classes together: `on`, `rank`, `width` (all of them that much wider), and `color` and `dash`. With a colour or dashes of the user's own every road is one line, without an edge, and the classes are told apart by their width.

**Natural Earth's "Road" means different things.** In the Caucasus every highway is one. Those it shows on maps of a continent (rank 5 or less) are now `secondary-road` in the data a map gets.

Held to by `theme.test.ts`, with the colour blindness simulated as in [0078](0078-layers-colours-and-disputed-areas.md): every class can be told from open land, forest and built-up land (at least 5.5 apart where it has an edge or is a street, 7 as a thin line; CIE76), and each is at least 1.2 times as wide as the one below, so that nothing rests on colour alone.

### Small areas have roads in every colour set

`political` and `plain` leave roads, built-up land or rivers out of a map of a country, where they are in the way. A map of a town without them is a blank. So **on a map of a small area every set shows these three** (`NEAR_LAYERS`), until the user turns them off. Forest and relief are as the set has them.

### Water

- **Rivers lie under all water,** also those that are not marked as running through a lake: where a river is an area too, the line in its middle was seen on it. A `stream` is three quarters as wide as a river. In Natural Earth 0.2 to 0.6 % of the rivers' length lies in a lake without being marked (measured in four regions). What is drawn on a map goes along its rivers ([0085](0085-following-lines-on-a-map.md)), so these stretches are now hidden there as well: not pointed at, but passed through.
- **The sea can be areas** over the land: a new layer of the cut, `ocean`, for data that does not have the land by its coast. It has the sea's colour (`sea/fill`) and is no lake: it cannot be picked, nor named as one.

### The faint lines between tiles

0077 did not find out why faint lines showed at the edges of tiles. They are edges that lie on each other: **where a shape with a clearing is cut along a line, the simple way to cut (Sutherland and Hodgman) leaves an edge that runs along the line past the clearing and back.** It encloses nothing, but a browser smooths it to some 10 of 255 steps of colour (measured in Chromium). The forest of Natural Earth had them too, where `piecesOf` cuts it.

`halfOf` cuts all rings of an area together and closes them along the line only where the area is. No such line is left (counted in the pictures of two maps at two sizes, Chromium and Firefox).

### The source

The credit is one text in a corner, "© OpenStreetMap, openstreetmap.org/copyright © OpenMapTiles".

- **Who is named:** the sources of the map's data (`sources` in the cut's header), and where the relief or the height colours are shown, those of the heights. A relief is a picture and cannot say where it comes from, so `relief` and `heights` have a list `sources` beside their asset.
- **When:** a source that asks to be named wherever the map is shown has `required: true`. **The credit is on by itself when one of them does**, and off for Natural Earth, which is in the public domain. `credit/on` is what the user has said, before that.
- **What:** those that ask for it. If the user turns the credit on where nobody asks for it, all are named. A credit is a name, and is not translated.
- **It can be turned off,** since there are other places for it: OpenStreetMap's [guideline](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) allows a page of credits for some uses. The panel then says that the source asks to be named, and gives the words.
- **It is in every picture of the map:** on the canvas, in the player, PNG, SVG (as text), PDF and the HTML file. All of them draw the map with the same code.

### The scale

A line with a tick at both ends and a round number over it: 1, 2 or 5 times a power of ten, kilometres, or metres under one.

**No map has the same scale all over,** so there is one only where it is right to within 5 % in every place and direction on the map. The maker of cuts works it out from the projection itself (`kilometresAcross`: 49 places, 16 directions) and puts it in the header as `kilometres`: how wide the whole map would be at its largest and its smallest scale. The player, which cannot project, needs no more. The line is drawn for the scale in the middle of the two.

| Map                                                       | Scale                                 |
| --------------------------------------------------------- | ------------------------------------- |
| `equal-area`, the program's own choice, up to a continent | Yes; 2 % off at the corners of Europe |
| The same, wider than some 7 000 km                        | No                                    |
| `mercator` of a town or a region                          | Yes                                   |
| `mercator` of Norway                                      | No: twice as large in the north       |
| The world, the globe                                      | No                                    |

Where it is on and cannot be drawn, the panel says why. A map made before this has no `kilometres`, and gets a scale when its area is changed.

### Where they stand

Both are at the bottom right, the scale over the credit. **The bottom left is left free:** the source of a map file is written there, as a text of the user's own ([0086](0086-importing-map-files.md)), in the left half, and the credit takes no more than 45 % of the map's width. So the two do not meet, whichever comes first. Otherwise the map does not know what the user has put on it (places and arrows are elements over it), and cannot keep clear of it by itself. **The user can move each to another corner** (`corner`: `se`, `sw`, `ne`, `nw`, in advanced mode). Two in one corner stand over each other.

**No name is under them.** They are treated as names the user has moved ([0080](0080-names-on-a-map.md)): what is in the way finds another place or is left out, and the rest stay.

**They can be read on a small map.** On a slide with several maps each is a small part of the picture. The notes are then drawn larger beside the map, so that they are no smaller than 14 pixels of a picture 1 080 high, but at the most three times their own size and no larger than there is room for. When the camera flies in they keep their size on the map as names do, and may be out of the picture: the guideline says that a credit "does not have to remain in view during panning or zooming". Under five device pixels they are left out, as in a thumbnail.

### Drawing faster

What costs time was measured call by call:

- **Handing over the points.** Each frame gave the browser every point of every line again, 70 000 of them for Europe. Most of a path is the same from frame to frame.
- **Lines wider than a pixel**, in Firefox without a graphics card: a line of 1.05 pixels takes eight times as long as one of 1.0, which is why streets are 0.95 wide.

**`DrawContext.keptPath(owner, version, build)`** (interface 2.13) gives a path that is kept for as long as `owner` is. The renderer has it as the browser's own (`Path2D`), in the element's coordinates, and the canvas puts it in its place. The last three versions of each are kept, since a thumbnail and the canvas draw the same map at two sizes. An SVG, a gradient or pattern, and a view so deep that the coordinates are too large get the points one by one as before.

The map uses it for all that a quarter or more is seen of (of its rectangle); of the rest it draws what is seen, as before. With 60 % as the limit a flight in over Europe took longer (51 ms against 44 for 95 % of the frames in Firefox). A path is the same until the camera is so much nearer that more points belong in it, twice for each doubling. The lists of what is drawn are therefore the same objects as long as they are the same things (`once`, `only` in `draw.ts`), also while a colour is dragged.

**Small areas are filled in batches of the same size,** the largest first, so a map seen from far off has few paths and does not go through thousands of specks.

## Measured

2026-12-27, no window and no graphics card, 1 280 by 720, `atlas` without relief for the fine maps. **The machine was never quiet** (a load of 7 to 30 on 16 processors), so the times are too high, and are compared with a map that was measured in a quiet moment: Europe without relief, forest and names, 5.5 ms in Chromium and 16.5 in Firefox, and 6.4 and 18.4 for 95 % of the frames ([0073](0073-the-map-element.md)). The targets of [0004](0004-rendering-engine.md) are 16.7 and 33 for 95 %.

**Milliseconds in `render()`,** all of the map in view, median / 95 %, the best of two rounds:

| Map                                                          | Chromium    | Firefox |
| ------------------------------------------------------------ | ----------- | ------- |
| The known map beside them (quiet: 5.5 / 6.4 and 16.5 / 18.4) | 5.3 / 7.3   | 31 / 40 |
| Trondheim, 10 km                                             | 2.0 / 2.9   | 42 / 50 |
| Trondheim, 40 km                                             | 1.1 / 1.6   | 27 / 32 |
| Trondheim, 150 km                                            | 1.4 / 2.2   | 39 / 55 |
| Gudbrandsdalen, 40 km                                        | 1.4 / 2.5   | 18 / 23 |
| Gudbrandsdalen, 150 km                                       | 1.2 / 2.0   | 22 / 33 |
| Timbuktu, 40 km                                              | 1.1 / 1.6   | 5 / 7   |
| The Golan, 150 km                                            | 3.1 / 4.7   | 37 / 54 |
| Europe as a new map has it, before this                      | 15.4 / 18.4 | 67 / 88 |
| … and now                                                    | 9.4 / 12.8  | 51 / 65 |

**Chromium keeps its target** for all of them, on the busy machine too. (It draws in another process, which `render()` does not wait for.) **In Firefox the numbers say nothing by themselves:** the known map took twice its quiet time.

**So the processor time of a frame was measured as well,** which other work on the machine changes less: milliseconds of the busiest process, the least of three rounds, with a load of 10 to 20. The last column is what it would be in a quiet moment if the known map's 16.5 holds for its 27.5; an estimate.

| Firefox, all of the map in view | Processor time | Quiet, estimated |
| ------------------------------- | -------------- | ---------------- |
| The known map                   | 27.5           | 16.5             |
| Trondheim, 10 km                | 25.7           | 15               |
| Trondheim, 40 km                | 24.5           | 15               |
| Trondheim, 150 km               | 32.0           | 19               |
| Gudbrandsdalen, 40 km           | 18.2           | 11               |
| Gudbrandsdalen, 150 km          | 19.7           | 12               |
| Timbuktu, 40 km                 | 6.3            | 4                |
| The Golan, 150 km               | 36.7           | 22               |
| Europe, before                  | 53.0           | 32               |
| Europe, now                     | 38.0           | 23               |
| 1 000 km, before / now          | 13.3 / 13.8    | 8 / 8            |

By this estimate all of the fine maps would keep 33 ms for 95 % of the frames, where 0077 measured 29 to 66 ms in the median for five of them.

**The estimate was too low.** Measured later the same day, when the machine had little else to do (a load of 5 to 10, much of it the browser's own), with land by country as in [0090](0090-fine-borders.md), median / 95 %:

| All of the map in view     | Chromium  | Firefox |
| -------------------------- | --------- | ------- |
| Europe as a new map has it | 5.5 / 7.4 | 46 / 55 |
| Trondheim, 40 km           | –         | 23 / 34 |
| Trondheim, 150 km          | 2.5 / 3.8 | 33 / 40 |
| The Golan, 150 km          | 3.0 / 4.9 | 34 / 40 |

So **Firefox without a graphics card does not keep the target when all of a heavy map is seen**; it does from four times nearer (Europe 38, the others 15 to 20 for 95 %). How it is with a graphics card is not measured. All of Europe takes 28 % less time than before in both browsers.

**A flight in, from 1 to 30 times,** the least time of each frame over four flights, in Firefox, median / 95 %, with a load of 9 to 18:

| Map                                | Time    |
| ---------------------------------- | ------- |
| Europe as a new map has it, before | 26 / 53 |
| … and now                          | 24 / 44 |
| Trondheim, 150 km                  | 11 / 27 |
| Trondheim, 10 km                   | 10 / 38 |

The slow frames are those just after the camera has begun to move, where all of the map is nearly in view and its streets are more than a pixel wide.

## What the data must be

For whatever fetches fine data (0077, part 5): [0089](0089-details-for-a-map.md) does. The formats are those of 0073; new are the layer `ocean`, the classes of roads, `required` and `kilometres`.

| Layer                                               | `class`                                                         | `rank`                                                                                                    | How it is made                                                                          |
| --------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `land`                                              |                                                                 |                                                                                                           | One rectangle over all of the map, a little over its edge, until there are fine borders |
| `ocean`                                             |                                                                 |                                                                                                           | The sea as areas                                                                        |
| `lakes`                                             |                                                                 |                                                                                                           | All other water, rivers that are areas too                                              |
| `rivers`                                            | none, `stream`, `intermittent-river`                            | 6 for rivers, 13 for streams                                                                              | Middle lines, also through water                                                        |
| `forest`, `urban`, `ice`                            |                                                                 |                                                                                                           | See below                                                                               |
| `roads`                                             | The five above; a slip road the class below its road's; `track` | motorway 5, trunk 6, primary 8, secondary 9, tertiary 10.5, minor and busway 12.5, service and track 14.5 | Lines, joined                                                                           |
| `places`, `rail`, `ferries`, `borders`, `provinces` | As in 0073                                                      | Towns from 5 (city), 9 (town), 11 (village) to 15                                                         |                                                                                         |

- **Project point by point** (`projectionOf(view, aspect, Infinity)` on each point) **and cut in the plane** (`halfOf`), not with d3-geo's own cutting, which 0077 found wrong under 10 km. The cut goes on a sixty-fourth of the width outside the map.
- **Cut every tile's areas a little inside the edge the tile was cut at** (a 128th of the tile outside its own square, where OpenMapTiles goes further), with `halfOf`: the tiles have edges that run back over themselves too, along their own cut.
- **Large areas in pieces of a sixth of the map,** four pixels over each other. Not all rings of one area need to be in one item.
- **Draw the woods anew.** The share of forest in squares of 2.5 pixels, evened out over the squares beside (1-2-1 both ways), and lines round where it is one half, without woods and clearings of less than nine squares: `Coverage`, `ringsOf` and `areasOf` do it for the height colours already. It joins the woods across tiles, takes away the lines between two woods that touch (the only faint lines left otherwise), and halves the data (Trondheim at 150 km: 1 170 kB to 570). At the size of the map nothing is missed.
- **Leave out what is small:** areas and holes under 2.5 pixels across; pieces under five pixels long of streets, tracks and streams. **Never of larger roads,** which come in many short pieces: each left out is a gap.
- **Join lines whose ends meet,** those that run most nearly straight on, over the edges of tiles too. Compare places by distance (a thousandth of a tile), not by rounding them. **Never join a line back the way it came,** more than a right angle: the two sides of a motorway that end at the same place would be one line with a spike, and spikes are the first that go when points are left out (`weigh`), so the road got gaps.
- **The tiles' zoom** is one less than `zoomOf` of the view, rounded down, and no more than 14.
- **`sources`** with `required: true` and the words each asks for. OpenFreeMap's [own page](https://openfreemap.org/) requires OpenMapTiles and OpenStreetMap to be named, and itself not. OpenStreetMap's guideline asks that the text also says where the licence is, by a link or, "for a printed map and similar media (that is ebooks, PDFs and so on)", with "the URL to openstreetmap.org/copyright … printed out". A map here can end as any of these, and its credit is no link, so the address belongs in the text: `© OpenStreetMap, openstreetmap.org/copyright` and `© OpenMapTiles.org`, as OpenMapTiles' licence has it where there is no link.
- **`kilometres`** from `kilometresAcross(view, aspect)`.
- **Following lines** ([0085](0085-following-lines-on-a-map.md)) reads the world's data, not the map's. On a fine map it would go along the coarse coast and rivers beside those that are drawn, so it reads the map's own lines there (0089).
- **The relief must come from fine heights, or be off.** On a map of 10 km a cell of the present heights is a fifth of the map, and the relief a white haze over half of it.

The twelve maps made so are 24 to 570 kB and take 0.05 to 1.2 s to make in Node.

## User behaviour (Claude's choices)

1. Roads are drawn by how large they are, with an edge on maps of small areas. In a colour or with dashes of the user's own they have none.
2. On a map less than about 290 km wide roads, built-up land and rivers are shown in every colour set. When the map is given a larger area, they are again as the set has them.
3. A map names its source by itself when the source asks for it. It can be turned off, and the panel then says what to write elsewhere.
4. Turned on where nobody asks for it, the credit names all sources.
5. The scale is off in a new map. It is left out where the map has no one scale, and the panel says so.
6. On and off are in quick mode, colour and corner in advanced.
7. Names give way to the two notes. A town whose symbol a note covers is not shown.
8. The notes are written larger on a map that is a small part of the slide.
9. The scale is in kilometres and metres, without a space or comma in the thousands ("1000 km").

## Known limitations

- The notes do not know what the user has placed on the map, which lies over them. The corners are the way out of it.
- The credit is not a link, not even in the HTML file.
- Where a map is seen in less than its own size (an overview of many slides) the credit can be too small to be read.
- A `political` map of a town has one colour of land: the data has no countries yet.
- Names give way to the notes in their usual size, not when they are drawn larger beside a small map.
- Streets are white in `atlas` and `political`, and faint on open land without houses.
- A tunnel is drawn as any road.
- On a screen wider than 1 280 pixels streets are more than a pixel wide, and Firefox without a graphics card takes the longer time for them.

## Alternatives considered

- **The classes of OpenStreetMap in the data** (`trunk`, `tertiary`): every other source would have to be put into its words, and Natural Earth's would not fit.
- **Edges for streets as well:** looks a little better on open land, and takes twice the time for what is most of the time already.
- **A colour for each class for the user to set:** fifteen fields. One colour for all, and the colour sets, are what was asked for.
- **The scale worked out by the player** from the projection's formula: one formula for each projection in the part that is kept small, and none for one added later.
- **The credit on whenever the licence is not known to be free:** the program would guess from a text. Whoever fetches the data knows what it asks for.
- **A note as an element of its own on the map,** which the user could drag: it could be deleted, copied away or left behind when the map is, and the duty with it.
- **Putting pieces that reach over each other in paths of their own,** so that no line shows between them: tried, and no different once the edges that ran back over themselves were gone.
- **Drawing the map to a picture and moving that while the camera flies:** blurred between the steps, and memory for each map.
