# 0086 Importing map files

- Status: proposed
- Date: 2026-12-27
- Code: in `packages/extensions/map/src/files`: the pieces of a JSON file (`json.ts`), GeoJSON and TopoJSON (`things.ts`), GPX and KML (`xml.ts`), Shapefiles (`shapefile.ts`), which of them a file is, also in a zip file (`read.ts`); what the file says about names, years and its source (`facts.ts`); rings on the globe (`globe.ts`); neighbours made simpler together, and their colours (`borders.ts`); areas that are others put together (`wholes.ts`); all of it for a choice (`file.ts`), in a worker (`worker.ts`, `client.ts`); the importer, the command and the tool (`importer.ts`), what the user chooses (`choice.ts`, `FilePanel.svelte`), and the command that puts it on the map (`insert.ts`). In `packages/extensions/shape`: `areaOf` with a look that is given, and `lineOf` (`areas.ts`). In `packages/extension-api` (interface 2.12): `ImportContext.at` and `insertElements`. In `packages/core`: `pasteFragment` at an index.
- Tests: `read.test.ts`, `globe.test.ts`, `borders.test.ts` and `file.test.ts` in that folder; `apps/web/src/files-in-editor.test.ts`; "insertElements" in `packages/extension-api/src/fragment.test.ts`; `tests/e2e/map-files.spec.ts`.

## Context

The users want historical borders on their maps. [0071](0071-map-data-and-the-map-element.md) found open collections of them, and proposed that the user brings the file rather than the program: the terms of the collections differ, one of them is unclear, and none is without errors. Now that countries can be shapes of the user's own ([0084](0084-areas-on-a-map.md)), a file's areas can be that too: coloured, moved, and shown one at a time.

Everything below is Claude's choice, unless it says otherwise.

## Where historical borders are found

Checked at the source 2026-12-27. **None of them comes with the program**; the user downloads a file and is the one who keeps to its terms.

| Collection                                                                 | What it is                                                                                                                                       | Terms                                                                                                                                                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) | One zip file with some 14 000 records of more than 1 600 states, 3400 BCE to 2024, each with the years it is for                                 | [CC BY 4.0](https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/main/LICENSE.md): the source, a link to the licence, and that changes were made if they were |
| [historical-basemaps](https://github.com/aourednik/historical-basemaps)    | A file for each of 59 dates (`world_1914.geojson`), and one of places; "work in progress", to be compared with other sources before academic use | The repository has the GPL 3.0. Whether that is meant for the data is [asked there](https://github.com/aourednik/historical-basemaps/issues/74), without an answer yet               |
| [OpenHistoricalMap](https://www.openhistoricalmap.org/copyright)           | Uneven; no ready file of borders                                                                                                                 | CC0 except what is marked; coastlines and water CC BY-SA 2.0                                                                                                                         |
| [CShapes 2.0](https://icr.ethz.ch/data/cshapes/)                           | States 1886 to 2019                                                                                                                              | CC BY-NC-SA 4.0: not for commercial use, and shared on the same terms                                                                                                                |

## Decision

### What the user meets

A file is dropped on a map, pasted, or picked with "Insert from a file…". It is read, with progress and a Cancel button as other imports ([0054](0054-import-svg-and-pdf.md)). Then a panel over the canvas asks what of it is to come, and nothing is written before the user says "Insert". Everything has an answer filled in, so for most files that button is all there is to do:

- **The year**, where the things of the file are for different years. It has the keyboard from the start.
- **Which map**, where there is one; a click on a map chooses it too. The one it is, is selected on the canvas.
- **Which field is the name**, with examples from the file.
- **The source**, written at the bottom left of the map (its own source and scale are at the right, [0087](0087-drawing-fine-maps.md)) as a text that is loosened from it. It is filled in where the file says whom it is from. Beside the field it says that the user is responsible for the terms.
- **Only what the map shows**, with both numbers; **the names in the areas**; **today's borders and names of countries hidden**.
- **Which of them**, as a list with a tick for each.

Areas become shapes as in [0084](0084-areas-on-a-map.md), lines become free shapes, and points become places ([0082](0082-places-and-pins.md)), all fastened to the globe where the file has them, in one undo step. What did not come is told at the end, in the report of imports.

There is nothing new in the document: these are shapes, places and texts as others.

### Formats

What a file is, is told by how it begins and not by its name.

| Format                                                                                                                                                                       | What is read                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GeoJSON ([RFC 7946](https://www.rfc-editor.org/rfc/rfc7946))                                                                                                                 | All of its shapes; one feature, a list of them, or a line for each ([RFC 8142](https://www.rfc-editor.org/rfc/rfc8142)). The older `crs`                          |
| [TopoJSON](https://github.com/topojson/topojson-specification)                                                                                                               | The largest of its objects; the others mostly have the same in them                                                                                               |
| [GPX](https://www.topografix.com/GPX/1/1/)                                                                                                                                   | Points, tracks and routes                                                                                                                                         |
| [KML](https://developers.google.com/kml/documentation/kmlreference)                                                                                                          | Points, lines, polygons and tracks, with the data that is given for them and the time they are for; not its styles, its pictures, nor what it links to            |
| [Shapefile](https://www.esri.com/content/dam/esrisites/sitecore-archive/Files/Pdfs/library/whitepapers/pdfs/shapefile.pdf) in a zip file, or the `.shp` alone, without names | Points, lines and polygons, the table beside them, and whether they are in degrees                                                                                |
| A zip file (`.kmz` is one) with any of these                                                                                                                                 | The first of the likeliest kind; which one, is told where there are more. Read by the format's own reader for archives of others, with its limits on hostile ones |

The readers are our own, so nothing new is depended on: what is needed of each format is little, and all of it has to be total (below).

**A large file.** Where each feature begins and ends is found in the bytes, and the browser's own `JSON.parse` reads them one at a time; the places are kept as lists of numbers. So Cliopatria unpacked (177 MB) is never in memory as one text or one tree. A feature that is damaged does not take the others with it, and a file that was cut short on its way gives what there is of it, which is told.

**A worker for each file**, apart from the one that makes maps: it is ended when the user is done. That stops whatever it is doing, and gives its memory back.

### Foreign content

- The readers are total. Anything can stand where a place should be, and is then left out: `file.test.ts` and `read.test.ts` have files with every value at every place, cut at every length, with bytes changed at random, nested a million deep, with a million points made to take the simplifying as long as it can, and texts that would make a careless reader go back again and again.
- Nothing a file refers to is fetched. Texts from it are shown as text; tags are taken out of a source before it is offered.
- At most 64 levels. An arc of a topology cannot be used so many times that the file fills the memory.

### Which way round

The standard says that an outline goes against the clock, and that readers should not refuse those that do otherwise. d3-geo has it the other way. So the way of the file is not looked at: the largest ring of a polygon is its outline, wherever in the list it stands, and is put with the area on its right; the others are holes, against it.

A side of a polygon is straight on a flat sheet with longitude along one edge and latitude along the other (RFC 7946, section 3.1.1), not the shortest way on the globe. The border along the 49th parallel is two places in many files. Sides longer than a degree get places along that line.

**The date line and the poles.** A file cuts what crosses the date line in two, and has Antarctica with a side along the bottom of the sheet. On a map with its middle in the Pacific that would be a line through Siberia. Sides along the date line that a thing has both ways are taken out, whichever places are on them, and what is within 200 metres of a pole is at it. Files that go on past 180 degrees, jump from one side to the other, or were sewn together for d3-geo are read as what they mean. What covers more than half of the globe is left out, and told: a ring there is round the smaller of the two areas it parts ([0084](0084-areas-on-a-map.md)).

**Other coordinate systems.** A file that says it is in one that is not degrees, by its `crs` or its `.prj`, is not read, and the message says which it is and what to do. So is one whose numbers are no degrees. Single things that are off the Earth are left out.

### No gaps between neighbours

A shape can have at most 9 500 points ([0084](0084-areas-on-a-map.md)), and all that come together get at most 100 000, since each is drawn in every frame. The historical collections have some 35 000 for the whole world of a year, and are not touched.

Made simpler one by one, two neighbours let go of different points. So the outlines are first parted where three areas meet, as in TopoJSON, and what matters least is let go of once in each such arc, for both. Measured with Natural Earth's countries in 1:10m (543 000 points, made 97 000), on a map of Europe 1 920 pixels wide:

|            | Border points more than half a pixel from the neighbour's border |
| ---------- | ---------------------------------------------------------------- |
| The file   | 4                                                                |
| One by one | 1 430                                                            |
| Together   | 6                                                                |

The outlines themselves are at most 1.2 pixels from the file's there (Canada, which is not in Europe), and 0.2 on a map of the world. The user is told when it is more than half a pixel on the map as it is.

The arcs also say which areas are neighbours, and no two of those get the same of the six colours of [0084](0084-areas-on-a-map.md), as far as six are enough.

### Areas that are others put together

Cliopatria has the British Empire both as one and as its parts, and in 1914 five such wholes. On a map they would lie over each other. They are found by where they are, not by what a file calls them: an area is a whole when others that lie in it are together as large. They do not come unless the user ticks a box that says how many there are. Of two that are the same, the one with its name in parentheses is the whole, else the first.

### What it looks like

One colour with a third of it seen, and no hatching: many areas side by side are told apart by their colours, and hatching each is twice as slow to draw. The name is written in the middle, over at most three lines, as large as there is room for, and not at all where it would be too small to read; it can be written later, as in any area. The largest areas lie under the others.

### Two thousand

One import makes at most 2 000 elements, what the canvas has been measured with ([0004](0004-rendering-engine.md)). Where there are more, the panel says so, and "Insert" waits until the user has chosen a year, only what the map shows, or, with a tick, only the largest. Nothing is cut without the user's word.

They are written in one go (`insertElements`). One by one, as commands make elements, 1 920 areas took 18 seconds, since the canvas, the undo history and the saving were told of each.

### Interface 2.12

- `ImportContext.at`: where the file was dropped, or the menu opened.
- `insertElements(ctx, elements, { parent, index })`: many elements in one container, written at once.

## Measured

On one laptop that others used at the same time (a load of 19 to 34 on 16 processors), 2026-12-27, the development build in Chromium, no window.

| What                                                                              | Time         |
| --------------------------------------------------------------------------------- | ------------ |
| From the file until the panel asks: `world_1914.geojson` (1.4 MB)                 | 0.4 to 1.2 s |
| The same: Cliopatria, 177 MB unpacked                                             | 4.4 s        |
| The same: Cliopatria as it is downloaded, a zip file of 47 MB                     | 6.7 to 9.0 s |
| Another year or map in the panel                                                  | under 0.1 s  |
| The command: 46 areas of 1914 on a map of Europe                                  | 0.13 s       |
| The command: the 1 920 areas of `world_1492.geojson`                              | 2.9 s        |
| A frame while the canvas is moved: the map alone / with the 46 areas (median)     | 73 / 86 ms   |
| The same: a map of the world / with 242 countries of 96 000 points (a load of 40) | 148 / 224 ms |

The page goes on while the file is read and the shapes are made; it stands still for the command.

## User behaviour (Claude's choices)

1. A file dropped on a map goes on that map; one that is picked, on the map that is selected, or else the one in the middle of what is seen. Beside every map, or without one, it gets a new map that shows all that is chosen, where it was dropped, named after the file.
2. If the map shows nothing of what is in the file, there will be a new one, and the panel says why. The user can choose the map all the same.
3. "Only what the map shows" is ticked where that is less than four fifths of the file. An area that is partly on the map comes whole.
4. The year is the last one in the file until the user writes another. Years before Christ are written with a minus sign, and shown as "500 BCE".
5. Today's borders and names of countries are hidden where the file has years, or one in its name (`world_1914`). It is a change of the map's layers, in the same undo step.
6. The names come from a field called "name" or the like, in the program's language where most things have it; else from the one that is most like names.
7. What was put in is selected, as after other imports, so that it can be shown one at a time at once. The source is not.
8. Another tool, or Escape, gives the file up. Several files are asked about one after another.
9. The places of a file are dots with a name, and lines are red and as wide as a main road.
10. Wholes are left out (above).

## Known limitations

- A file in another coordinate system than degrees (UTM, say) has to be saved again in degrees, by the program it came from or another.
- Degrees on another datum than WGS 84 are read as they are when a Shapefile has them: up to some hundred metres off in old data.
- One layer of a TopoJSON file, and one file of a zip file, at a time.
- No styles: the colours of a KML file, or `fill` and `stroke` in GeoJSON.
- GeoPackage, FlatGeobuf, GML and the like are not read.
- The year is for all of the import. Two years are two imports, on one map or on two.
- A town of the file and the same town on the map are both there.
- A name stands in the middle of its whole area, which can be outside what the map shows, as the Russian Empire's is on a map of Europe. Names do not make way for each other, nor for the map's own.
- A line that crosses the edge of the world on the map it is put on is parted there; on a map with its edge elsewhere it is drawn back over the world, as other lines are ([0082](0082-places-and-pins.md)).
- Areas whose borders do not quite meet in the file have the same gaps on the map, and may get the same colour.
- In files where many areas lie over each other, some are taken for wholes that are not (26 of 1 946 in `world_1492.geojson`). The tick brings them.
- The historical collections are coarser than the map: a border along a river does not follow it.
- For 2 000 areas the page stands still for some seconds.

## Alternatives considered

- **An extension of its own for the import:** it would need the map's pins, projections, places and looks, which are the map extension's own.
- **Inserting at once, with choices afterwards:** Cliopatria would be 14 000 areas over each other.
- **A dialog in the middle:** the user could not see the map the choices are about, nor click it.
- **Everything through `JSON.parse`:** simpler, but a text of 177 MB and its tree take many times the memory, and one wrong comma gives nothing.
- **topojson-server and topojson-simplify:** what is needed of them is little, and they weigh points by the area they span, which lets go of long inlets ([0084](0084-areas-on-a-map.md)).
- **The field `Components` in Cliopatria** for wholes: it would work for one collection only.
- **Colours by a field** (`SUBJECTO` in historical-basemaps, the state that rules): a good next step; the user can select and colour them now.
- **Downloading the collections from the program:** requests to others, and their terms would be ours.
