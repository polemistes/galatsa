# 0079 Topography on maps: shaded relief, colours of heights, forest

- Status: proposed
- Date: 2026-12-26
- Code: `packages/extensions/map`: in the viewing part the drawing (`topography.ts`, its steps in `draw.ts`), `RELIEF_MEDIA_TYPE` and `HEIGHT_BANDS` (`model.ts`), and how strong the relief is in each colour set (`theme.ts`); in the making of maps the heights laid out as the map shows them (`make/terrain.ts`), the relief (`make/relief.ts`, `make/coverage.ts`, `make/png.ts`), the bands (`make/bands.ts`, `make/contour.ts`), the forest in pieces (`make/pieces.ts`), and the heights, the land and the forest from the map data (`make/world.ts`, `make/source.ts`), asked for through `make/worker.ts` and `make/client.ts`; in the editing part the two assets (`derive.ts`), what goes when a layer is turned off and when mountains look blurred (`terrain.ts`), and the rows of the list of layers (`layer-list.ts`, `MapPanel.svelte`); in `packages/format`: `pictureType` (`media-folder.ts`), used by `packages/editor/src/assets.ts` and `packages/extensions/export-html/src/html.ts`; in `apps/web`: which map data is kept from the first visit (`offline/precache.ts`).
- Tests: `make/relief.test.ts` (known tops, the sea, the date line), `make/coverage.test.ts`, `make/contour.test.ts`, `make/pieces.test.ts`, `make/png.test.ts`, `topography.test.ts` and `map.test.ts` in the map package; "the terrain of a map" and the random commands in `apps/web/src/maps-in-editor.test.ts`; `packages/format/src/maps.test.ts` and `media-folder.test.ts`; `html.test.ts` of the HTML export; `tests/e2e/map-terrain.spec.ts`, the pictures in `map-visual.spec.ts`, a map with terrain in the scenes of the exports, a map made without a network in `offline.spec.ts`, and `map` in the app's own check.

## Context

The users asked for topography, and for forest with a colour of its own. [0071](0071-map-data-and-the-map-element.md) decided that relief is a picture made for each map and that the bands of height are areas; [0075](0075-forest-and-heights.md) made the data; [0074](0074-inserting-a-map.md) made the way an element gets assets that the program makes; [0078](0078-layers-colours-and-disputed-areas.md) made the colour sets and the list of layers. This draws the three. After it, a map of a border region with towns, a disputed area and its mountains can be made in the program.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### Three layers

| Layer     | What it is                                                                                    | Where it lies                                             |
| --------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `heights` | The land above 200, 500, 1000, 1500, 2000, 3000 and 4000 m, in the colour set's eight colours | In place of the land's own colour, under everything else  |
| `forest`  | A layer of the map's own piece of the data like towns and ice, of the same level as the land  | Over the bands of height                                  |
| `relief`  | A picture of light and shade                                                                  | Over ice and towns, under disputed areas, water and roads |

A new map in `atlas` and `dark` has relief and forest, and no height colours; the other two sets have none of them on. All three are rows in the list of layers.

`relief` and `heights` are two more entries of `ElementTypeEditing.derived`: made in the worker after a command that asks for them, written outside undo, taken from memory after an undo, shown and not written in a map that was opened without them. They are wanted only while their layer is on, so **the heights of the land are not fetched for a map that does not show them**. They wait until the map's own lines are made.

**What is turned off is taken out.** A command that leaves a map with a layer off sets its key to null in the same undo step (`dropHiddenTerrain`, an `AfterCommand`, so it holds whatever turned it off, a colour set too). The file saved next is without it (the users' requirement that files are not needlessly large). How strong a layer is, is a property of the drawing and makes nothing new.

### The relief

**Heights in the map's own projection.** For each pixel of the picture, d3-geo tells which place on the globe it is, and the height there is the mean over as much of the land as the pixel covers, or as a cell of the data covers where that is more. A picture coarser than the data would otherwise pick one height here and another there; one finer than the data would show the corners of its cells.

**Two pixels to each cell of the data**, 0.93 km, and 2 560 by 1 440 at the most. Three and four pixels to a cell were looked at and showed nothing more. A map of 1 000 km thus gets 1 079 pixels across, and one of 2 400 km or more the most there is. The heights are the fine ones (1.85 km) for maps up to one radius of the globe wide, as the lines are, and the coarse for wider ones.

**Light** from the upper left, 45 degrees up, on slopes measured over the eight neighbours (Horn). Flat land is nothing at all, slopes in the shade are black and those in the light white, more opaque the steeper they are. Black and white with transparency can be laid over any colours, with any strength, in a picture, a PDF, an SVG file and a web page, without a way of blending that one of them lacks.

**Mountain ranges stand out more than the ridges in them:** heights evened out over a 240th of the map's width to each side are added, one and a half times, before the slopes are measured. Without it a map of the world is grain, and the Caucasus a crowd of ridges.

**How much the heights are exaggerated** follows from the land itself. With _s_ the slope that a tenth of the map's land is steeper than:

> times = 1 / _s_ ^ 0.7, with _s_ no less than 0.003

If all of the difference were evened out (1 / _s_), the Netherlands would look like the Alps; with none the Netherlands would be blank and the world too, since slopes get gentler the more land a pixel holds. The rule therefore follows the width of the map without asking for it. On the areas it was found and looked at with:

| Area                    | Slope _s_ | Times |
| ----------------------- | --------- | ----- |
| The Alps, 400 km        | 0.47      | 1.7   |
| The Caucasus, 1 000 km  | 0.26      | 2.6   |
| The Himalayas, 1 500 km | 0.22      | 2.9   |
| The Andes, 3 000 km     | 0.12      | 4.4   |
| Norway, 2 000 km        | 0.067     | 6.6   |
| Europe, 4 600 km        | 0.050     | 8.1   |
| The Netherlands, 500 km | 0.025     | 13    |
| The world               | 0.018     | 16    |

**Nothing at sea.** Height zero does not mean sea, and the heights know another coast than the map does, so each pixel is weighed by how much of it is land, worked out exactly from the outlines of the countries (`Coverage`). Lakes lie over the relief.

**The file is a PNG of one byte a pixel,** written here (`writePng`) and not by a canvas: the same bytes in every browser, so the map is one file to all who have it, and no canvas in the worker. It also ends the question of which browsers can write WebP with transparency (WebKit cannot, [0012](0012-images-and-assets.md)). The reduced versions of it are made by the asset store as for any picture (0012), and the renderer draws the one that fits.

**Its media type is `application/vnd.galatsa.map-relief+png`,** not `image/png`: it is the program's own data and stays in the file when media are kept beside it ([0069](0069-media-beside-the-file.md)), as the map's other data does. `pictureType` in `packages/format` tells decoders that it is a PNG. In the HTML file it goes with the images, in the quality the user chose for those.

### The bands of height

A cut of their own ([0073](0073-the-map-element.md)) with one layer, `heights`: each area is all that is at least as high as its `class`, with hills and hollows under twelve steps of the grid left out. The bands so lie on each other. They get other colours without being made again.

- **At full strength** they are drawn over each other from the lowest, so that no pale line shows where two meet; the lowest takes the place of the land's colour.
- **Weaker,** the land shows through, so none may lie on another: each is drawn without what is above it, as one path that goes round the next band the other way.
- **A country the user gave a colour keeps it:** it is drawn over the bands. The relief lies on both.

### The shore

Both have nothing at sea to the pixel. When the camera is so close that a pixel of theirs is one and a half of the screen's, the soft edge would show, and they are cut along the map's own coast instead. Cutting along all of the coast of a continent takes longer than drawing the picture; close up there is little coast in view.

### While something new is made

The relief of the view before stays where it is on the globe until the new one is there, when the projection is the same (a side of the frame was moved). Its window is remembered for the session, since `relief` has only the id of its view. In another projection, and for a view nobody has seen here, it is left out. The bands know their own window.

### The forest

It was the slowest thing on a map: all of Europe took three times as long to draw with it. Two things were behind that:

- **One area can have two thousand clearings.** The maker of cuts now cuts an area with more than 50 rings in two, and each half again (`piecesOf`), with the pieces a little over each other so that no line shows between them. Where the forest's colour lets something through they are filled as one.
- **Chromium goes through all of a path each time a ring in it is closed.** The rings end where they began, so they are not closed. This helps the land as well.

Far off it is also drawn with fewer points than other areas, and woods under four pixels are left out; at the size of the screen it cannot be told from all of it.

### Without a network

The web edition keeps the coarse heights of the whole globe and the 1:50m forest from the first visit, 8.5 MB of map data in all where it was 3.5. The rest is kept from the first time a map needs it, a rectangle of heights at a time. Where the fine heights are not to be had, the coarse are used and a message says so, unless the map has just said the same of its lines.

### Small areas

On a map under 400 km wide the mountains look blurred (0071). The panel for choosing the area says so, and the layer's row in the list of layers.

## Measured

On one laptop that others used at the same time, 2026-12-26, no window and no graphics card.

MEASURED

## User behaviour (Claude's choices)

1. A new map has mountains in light and shade, and forest, from the start, in the colour sets `atlas` and `dark`.
2. The map is there first; the mountains come a moment later, one to a few seconds the first time.
3. The light is from the upper left of the picture, also on a map that is turned.
4. Flat land is shown with more relief than it has, and less than mountains.
5. The relief is weaker in the sets with thin or light borders (`political`, `plain`, `dark`), so that borders can be followed over mountains.
6. Height colours take the place of the land's colour, a colour for each country too, but not of the colour the user gave a single country.
7. Forest is drawn over the colours of heights.
8. How strong the relief is can be set in quick mode, the height colours only in advanced mode.
9. No choice of where the light comes from: nothing on the maps looked at asked for it.

## Known limitations

- Under 400 km the mountains are blurred until finer heights can be fetched.
- After two users' changes are merged, a map can have a relief although one of them turned the layer off (the other changed the area meanwhile). It is not shown, and goes with the next change of the map.
- A change of the map's area leaves it without relief until the new one is made.
- The coarse heights used without a network stay until the map's area is changed.
- The forest has a straight edge near 60° north in southern Norway, from its source ([0075](0075-forest-and-heights.md)). On a map of Norway or of all of southern Norway it reads as the edge of the mountain plateau; close up it can be seen. Nothing simple would hide it without moving forest that is right.
- The map's data does not name the source of the relief, only that of the bands: what writes the sources on a map is to add NOAA's where the relief is on.
- The border along the crest of the Himalayas is hard to follow in `dark` with height colours.
- A relief of an area that is nearly all sea measures its slopes on little land, and islands of one shape can look a little different on another map.

## Alternatives considered

- **How much to exaggerate by the width of the map alone:** the Netherlands and the Alps at the same width need five and more times different numbers.
- **Bands that lie beside each other:** the renderer smooths both edges where two meet, and the land shines through as a pale line round each band. At less than full strength there is a trace of it, which nobody can see.
- **Always cutting along the coast when drawing, and no weighing in the picture:** 4 ms more in Chromium for all of Europe, and twice that for both layers.
- **The forest of the next level on wide maps:** it is cut along another coast than the land's.
- **WebP, or PNG from a canvas:** see "The relief".
- **`image/png` as the media type:** the relief would lie in the folder beside the file, and a map without the folder would have only a reduced version.
