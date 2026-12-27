# 0071 Map data and the map element

- Status: proposed
- Date: 2026-12-26
- Code: none yet. This note decides what the map track builds; each package then writes its own note.

## Context

The users asked for a good map editor inside Galatsa: free views that do not follow borders, places, roads, battles, disputed areas, topography, and sea, forest and towns each with a colour of its own. This note settles what is expensive to change later: which data the maps are made of, where a map's data is once the presentation is made, the data layout of the map and of what is placed on it, and how it is drawn.

The users' own frames that matter here: no AI functions; the program is for everyone who makes presentations; no rules for the program's size; before the first release nothing older has to be read. That it works without a network and an account is an approved proposal. Everything else below is Claude's choice unless it says otherwise.

Each claim is marked where it is not plain: **source** (a page opened on 2026-12-26, linked), **measured** (by this package, see "How it was measured"), or **judgement**.

## 1. The data

### Natural Earth: what each level gives

[0002](0002-kontroll-av-forutsetninger.md), part 5, says what the layers are and that they are in the public domain. Measured on version 5.1.2 ([the repository](https://github.com/nvkelso/natural-earth-vector), its newest tag, 2022-05-13; the last commit on `master` is of 2022-06-02, so **the borders are those of spring 2022**):

| Level  | Countries, points | All layers used here, as delta-coded integers, deflated       |
| ------ | ----------------- | ------------------------------------------------------------- |
| 1:110m | 10 654            | 41 kB                                                         |
| 1:50m  | 99 613            | 733 kB                                                        |
| 1:10m  | 548 471           | 14.2 MB (8.5 MB without railways, provinces and region names) |

So the finest level is small enough to come with the program, and a separate download is not needed for it.

- **How coarse it is.** A view of 1 000 km (the size of the map the port asks for: parts of several countries) has 27 500 points and looks like an atlas. A view of 40 km on the border at Svinesund has 260 points in all layers together: a border drawn with about 20 straight lines. Natural Earth serves views from about 200 km and up (judgement).
- **Roads cover the whole world**, which 0002 could not confirm: 25 505 lines in Asia, 9 849 in Europe, 9 237 in North America, 6 761 in Africa, 4 204 in South America, 856 in Oceania. Ferry routes are among them (`type`) and must be a choice of their own.
- **Names** are in 26 languages, for cities, countries, provinces, lakes, seas and regions. **Norwegian is not one of them** (Swedish is). 98 % of the 7 342 places and all countries have a Wikidata id; rivers have neither languages nor ids.
- **Traps found:** one glacier polygon has its ring the wrong way round, and becomes the whole globe in d3-geo (turn every polygon whose spherical area is over 2π); land borders come in 8 000 short pieces that must be joined, or they vanish when small things are left out; the disputed areas and the disputed lines are not from the same moment (around Nagorno-Karabakh).

### Norwegian names: Wikidata

Labels of all 13 353 ids were fetched through Wikidata's interface, without an account. Structured data in Wikidata is CC0 (source: [Wikidata:Licensing](https://www.wikidata.org/wiki/Wikidata:Licensing)). Coverage of Bokmål, counting the label language `mul` (a name that is the same in every language, which must be read too: Oslo has only that):

| Layer                                         | With a Norwegian name                            |
| --------------------------------------------- | ------------------------------------------------ |
| Places shown at zoom 5 or before (`min_zoom`) | 563 of 570                                       |
| Places shown at zoom 6 or before              | 2 335 of 2 502                                   |
| All places                                    | 83 %                                             |
| Countries                                     | 99 %                                             |
| Provinces                                     | 90 %                                             |
| Disputed areas                                | 76 %                                             |
| Regions / seas                                | 66 % / 57 %                                      |
| Lakes                                         | 18 % (45 % have no name in Natural Earth at all) |

Nynorsk is there for about half as many places. What has no Norwegian name falls back to Natural Earth's own name; the gaps among seas and large lakes are few enough to fill by hand in a file of our own.

### Forest

Natural Earth has none (0002). NASA's MODIS land cover (500 m, yearly, 17 classes) can be fetched without an account as coloured tiles from [GIBS](https://nasa-gibs.github.io/gibs-api-docs/) (measured: 852 tiles fetched). Data of the archive that publishes it is "public domain (CC0" with "no restrictions on reuse, sale, or redistribution" (source: [answer by the archive's staff](https://forum.earthdata.nasa.gov/viewtopic.php?t=5421)); NASA asks to be acknowledged ([GIBS](https://nasa-gibs.github.io/gibs-api-docs/)).

Made into areas: classes 1–5 (forest) alone cover 15.5 % of the land and leave out much of what people call forest; with class 8 ("Woody Savannas: tree cover 30-60%", [class table](https://developers.google.com/earth-engine/datasets/catalog/MODIS_061_MCD12Q1)) 23.4 %. At a grid of 4 km the whole world is 298 kB; at 1 km the Caucasus view is 52 kB and looks right beside the relief. **Forest is thus a vector layer like the others**, with its colour, drawn sharp at every zoom. The towns of the same source are worse than Natural Earth's own layer and are not used.

[ESA WorldCover](https://registry.opendata.aws/esa-worldcover-vito/) (10 m, 2021) is finer and also open without an account, but CC BY 4.0: every map would have to carry a credit. It is the candidate if finer forest is wanted later.

### Topography

[ETOPO 2022](https://essd.copernicus.org/articles/17/1835/2025/) (NOAA) gives heights at 15, 30 and 60 arc-seconds under CC0-1.0, "except navigation" (source). Measured:

- Heights resampled in the map's own projection and shaded there take 0.3 s for a picture of 1 920 × 1 080. At 60 arc-seconds (1.85 km) a view of 1 000 km is good and one of 400 km is visibly blocky; at 15 arc-seconds one of 400 km is sharp.
- Stored in steps of 10 m, delta-coded and deflated, land alone: 28 MB at 60 arc-seconds, 8.3 MB at 120.
- Natural Earth's ready-made relief (16 200 × 8 100) is 4.2 MB as WebP, but its light and its grain are those of another projection, and it has no heights to colour. Not used.

### Disputed areas

Natural Earth's standard file shows who controls an area, and **puts Crimea in Russia**. It also has files for the view of single countries. Compared at 19 places in 17 of them (measured): 15 put Crimea in Ukraine; the file for Russia does not, and the one named `iso` has holes there, in Kashmir and on the Golan. They are uneven in other ways too: the British one puts Kosovo in Serbia. The layer of disputed areas has 99 areas with who holds and who claims them, among them many no one would mark on a map (a rock claimed by four states listed as Scotland, military bases, leases).

So neither the standard file nor its files of single governments' views are a good answer (judgement). See "Disputed areas" in part 3.

### Finer data, later

For views of a few tens of kilometres, none of the sources above is enough. What could serve, none of it in the first edition:

| Source                                                                        | Gives                              | Terms                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [OpenStreetMap](https://www.openstreetmap.org/copyright)                      | Everything, finely                 | ODbL: credit on the map, and what is built on the data only under the same licence. A map's piece of the data inside a presentation is such data, so each map would carry the duty (judgement; not the presentation, [0077](0077-finer-map-data.md)) |
| [geoBoundaries](https://www.geoboundaries.org/api.html)                       | Borders and provinces              | "licenses compatible with CC-BY 4.0 or ODbL", set per file                                                                                                                                                                                           |
| [LSIB](https://catalog.data.gov/dataset/large-scale-international-boundaries) | Land borders, finely, updated 2025 | CC0; lines only, and "U.S. Government policy on international boundary alignment"                                                                                                                                                                    |
| ESA WorldCover                                                                | Forest, towns                      | CC BY 4.0                                                                                                                                                                                                                                            |

The GNU project's list of licences calls CC BY 4.0 compatible with the GPL and the ODbL not ([source](https://www.gnu.org/licenses/license-list.en.html)); that is about code and data as one work, while map data beside a program is not part of it (judgement). Until then, users can bring their own ([0086](0086-importing-map-files.md)).

### Historical borders exist in open data

The plan said from memory that they do not. They do:

| Collection                                                                 | Covers                                                                | Terms                                                                                                                               |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) | About 14 000 records of 1 600 states, 3400 BCE to 2024, GeoJSON       | [CC BY 4.0](https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/main/LICENSE.md)                            |
| [historical-basemaps](https://github.com/aourednik/historical-basemaps)    | The world at about 50 dates, GeoJSON, 1–4 MB each; "work in progress" | GPL-3.0; whether that is meant for the data is [an open question there](https://github.com/aourednik/historical-basemaps/issues/74) |
| [OpenHistoricalMap](https://www.openhistoricalmap.org/copyright)           | Uneven                                                                | CC0 except what is marked; coastlines and water CC BY-SA 2.0                                                                        |
| [CShapes 2.0](https://icr.ethz.ch/data/cshapes/)                           | States 1886–2019                                                      | CC BY-NC-SA 4.0: not for a free program                                                                                             |

Importing a GeoJSON file as areas on the map opens all of them to the users at little cost, and leaves the choice of source, and its credit, to them. Done in [0086](0086-importing-map-files.md).

### The choice

**The first edition's maps are made of Natural Earth 1:10m, 1:50m and 1:110m, names from Wikidata, forest from MODIS and heights from ETOPO 2022.** All are free of conditions, so nothing follows a presentation the users share. Which year of the forest and which steps of the heights the package holds is in [0075](0075-forest-and-heights.md); the numbers above are the measurements made before it. The two coarser levels are made from the finest one ([0072](0072-the-map-data-package.md)), not taken from Natural Earth's own files for them, which lack most of the disputed areas. The plan's proposal of Natural Earth alone would have left out forest and usable topography, which the users asked for by name.

## 2. Where a map's data is

**The map element carries its own piece of the data, as an asset** (a _cut_): the layers inside its view, already projected, in a compact file of its own. A presentation then opens anywhere without a network, the exported HTML file and the player need no map data and no projections, and the map looks the same to everyone.

| Question                                        | Answer                                                                                                                                                                                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The view changes                                | The editor makes a new cut from its own data. The old one is no longer referred to, so it is not in the next file saved ([0001](0001-document-model-and-file-format.md), section 8.3)                                                     |
| The receiver has less data than the maker       | The map is shown as it is, and its colours, layers and names can be changed: every layer is in the cut, also those turned off. Changing the view makes a cut from what the receiver has; where that is coarser, the program says so first |
| A later version of Galatsa has newer data       | Maps keep their cut. "Update the map data" (advanced) makes a new one, as an undo step                                                                                                                                                    |
| Something deleted must not follow a shared file | What the users add is elements of their own, deleted as such. The cut holds only public data; a base name the user hides is still in it (section "Known limitations")                                                                     |

**Size** (measured, deflated, all layers and everything of 1:10m): 106 kB for 1 000 km, 2.3 MB for all of Europe (0.74 MB without towns, roads and provinces). With height bands and forest the 1 000 km map is about 270 kB, and its relief picture 0.5 to 1.2 MB. That is the size of an ordinary photograph.

### The cut's file

Media type `application/vnd.galatsa.map-cut`. Bytes 0–3 are `GMC1`; the rest is raw deflate of: the header's length (32 bits, little endian), the header (JSON), and the arcs.

- **Header:** `{v: 1, data, sources, projection, aspect, kilometres, languages, recognitions, layers}`. `data` names the data set (`"ne5.1.2-1"`); `sources` lists each source's name, licence and credit, and `required` where it asks to be named on the map; `kilometres` is how wide the map would be at its largest and its smallest scale ([0087](0087-drawing-fine-maps.md)); `projection` is the view's projection, centre, turn, width and offset as the cut was made; `aspect` is height divided by width; `layers` maps a layer's name to a list of items `{id, kind: "area" | "line" | "point", arcs | at, rank, names, between, …}`. A border says which two areas it lies `between`: when a disputed area is made part of the neighbour, the line between them is not drawn. An area that is not simply a state also has `placements`, how every set of borders has it (`{"un": "of:c:UKR", …}`), and `country`, what it is when it stands alone; `recognitions` lists the sets with their names. So the receiver can change the set without any map data, and a map does not change when a later edition of the data does. Kinds a reader does not know are passed over.
- **Arcs** are shared between the areas and lines that meet in them, as in TopoJSON, so that neighbours never gape. Coordinates are whole numbers, 2²⁰ to the width of the map, delta-coded; after them one byte per point says how much the point matters (the logarithm of the area it spans, after Visvalingam). A drawer leaves out the points that matter less than a pixel at the zoom it draws at; two areas that share an arc then leave out the same ones.
- **The reader is total.** A cut may be of any size; the reader refuses one with indices out of range, and one that was made to fill the memory: it unpacks to far more times its size than a map can ([0073](0073-the-map-element.md)). The map then says that its data is missing.

The browser's own `CompressionStream` and `DecompressionStream` do the packing ([`DecompressionStream`](https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream/DecompressionStream): "Baseline: Widely available", since May 2023), so the player needs no library.

### Why not the others

- **Pointing at shared data** that comes with the program: the HTML file has none, a newer version would silently change old maps, and a missing fine data set would leave a hole in someone's talk.
- **Both** (a cut, and a reference to shared data): two truths about one picture.
- **Longitudes and latitudes in the cut,** projected when drawn: the player would need the projections, and every frame or every opening would pay for them. What is laid on the map keeps its longitude and latitude (part 5).

## 3. What is shown

### Disputed areas

Changed 2026-12-26, after the users answered the question this note put to them. **The users decided:** a new map follows the borders recognized by the United Nations; the user can change it for each area; and there shall be more sets of borders to choose from, after who recognizes them (the UN, the EU, the USA, Norway and others).

- **Every disputed or breakaway area, and every claim in Antarctica, is an area of its own in the data**, whoever holds it, so that it can be shown in any of the ways below. [0072](0072-the-map-data-package.md) says which there are and what "recognized by the UN" means when the UN has no list of borders.
- **A set of borders places each of them:** as part of a country, as an area of its own, or _marked_ (hatched, with a dashed border) where those the set is of leave it open. The set is a choice in the map, `recognition`. The first is the UN's; there are also those of the EU, the United States, Norway and every state that holds or claims one of the areas. Where no source was found for how a party has an area, its set has no placing for it: it is shown as the UN has it, and the panel can say that nothing was found.
- **The user decides for one area** (click it, or a list in the panel): _disputed_, _an area of its own_, or _part of_ one of the countries that hold or claim it. That goes before the set.
- Both are choices in the map, so everyone who sees it sees the same.
- **The list is ours,** made in the data package, each entry with sources for how the UN has it, who holds it and who claims it.
- The choice of set is shown only where it makes a difference: when the view has an area that the sets do not agree on.
- Natural Earth's own files for single governments are not used: they are uneven (part 1), and have no sources.

### Projections

d3-geo (ISC, as its package says; 3.1.2, 2026-11-03) does the projecting, in the editor only, loaded with the first map. It cuts at the antimeridian, clips and resamples curves ([d3-geo](https://d3js.org/d3-geo)), which is the part that is easy to get wrong in code of our own.

| Name in the data | Projection                                        | Chosen by itself for                |
| ---------------- | ------------------------------------------------- | ----------------------------------- |
| `equal-area`     | Lambert azimuthal equal-area, centred on the view | Everything up to about a hemisphere |
| `world`          | Equal Earth                                       | Views wider than that               |
| `conformal`      | Lambert conformal conic                           | –                                   |
| `mercator`       | Mercator                                          | –                                   |
| `globe`          | Orthographic, the globe seen from space           | –                                   |

**Two are enough for the automatic choice**, because the first is centred on what is shown: shapes are true near the middle, north is up there, areas are right, and the date line and the poles are places like any other (Fiji, the Bering Strait, Antarctica). It is also the projection of the EU's own statistical maps ([EPSG:3035](https://epsg.io/3035)). The others are in advanced mode.

### Names

- **The language belongs to the map**, not to the program: Bokmål, Nynorsk or English; the other languages of Natural Earth in advanced mode. A new map takes the user's language. The cut carries the three first and the one chosen. (A "local name" is not offered: neither source has it reliably.)
- **Placed the same in every browser** ([0032](0032-same-text-everywhere.md)): each line of a name is anchored at its start, middle or end, as a chart's ([0050](0050-charts.md)), and which names give way is decided from a table of the letters' widths in the font, made when the program is built, never from a width the browser measures. Biggest first; a name tries eight places round its point, and is left out if none is free. How it was built is in [0080](0080-names-on-a-map.md).
- **Which names are shown follows from the map, not from the zoom.** Flying into a map makes its lines finer, never more crowded: the audience must see what the presenter chose.

## 4. The map element

Type `galatsa.map/map`, layout version 1. A missing key means its default; a value of the wrong form reads as the default and is reported; unknown keys, layers and properties are kept.

| Key           | Value                                                                                                                                                                                                                                                                                                                                                                                        | Default                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `view`        | `{id, projection, auto, center: [lon, lat], turn, parallels, width, offset: [x, y]}`, one value. `id` is random and new at every change; `auto`: the program chooses projection and centre; `turn` in degrees; `parallels` for `conformal`; `width` is the box's width and `offset` the way from the projection's centre to the box's, both in units of the globe's radius in the projection | The world                    |
| `cut`         | `{asset, for, aspect}`: the cut's asset id, the `view.id` it was made for, and the shape of the box then, height by width (added in [0074](0074-inserting-a-map.md)); `language`, where its names are in one beside Bokmål, Nynorsk and English ([0080](0080-names-on-a-map.md))                                                                                                             | null: no data yet            |
| `relief`      | `{asset, for, aspect}`: shaded relief as a picture that covers the box, black and white with transparency (a PNG file of the type `application/vnd.galatsa.map-relief+png`, [0079](0079-map-topography.md))                                                                                                                                                                                  | null                         |
| `heights`     | `{asset, for, aspect}`: height bands, a cut with one layer                                                                                                                                                                                                                                                                                                                                   | null                         |
| `theme`       | Name of a colour set. The colours of a set never change once released; a new look gets a new name                                                                                                                                                                                                                                                                                            | `"atlas"`                    |
| `layers`      | Shared map of flat keys `"<layer>/<property>"`, one value each (below)                                                                                                                                                                                                                                                                                                                       | The theme's                  |
| `areas`       | Shared map: area id → `{fill}`; a colour, a gradient or a pattern                                                                                                                                                                                                                                                                                                                            | The theme's                  |
| `recognition` | Which set of borders the map follows: `"un"`, `"eu"`, or a country's id for that country's view; `"marked"`: none, every disputed area is marked ([0078](0078-layers-colours-and-disputed-areas.md)). One the reader does not know reads as `"un"`                                                                                                                                           | `"un"`                       |
| `disputed`    | Shared map: area id → `"marked"`, `"own"` or `"of:<country id>"`, the user's own choice for that area; goes before the set                                                                                                                                                                                                                                                                   | As the set has it            |
| `heightsFrom` | `{service, id}`: finer heights were fetched for the relief and the height bands, from whom and a random id ([0088](0088-finer-heights.md))                                                                                                                                                                                                                                                   | The program's own heights    |
| `detailsFrom` | `{service, id}`: details of the small area shown were fetched for the cut, the same way ([0089](0089-details-for-a-map.md))                                                                                                                                                                                                                                                                  | The program's own data       |
| `names`       | Shared map of flat keys `"<id>/hide"` (true; of a town its symbol too), `"<id>/move"` (`[dx, dy]` in units of the name's size, from its home: to the right of a town, about the middle of anything else, [0080](0080-names-on-a-map.md)), `"<id>/text"` (the user's own spelling)                                                                                                            | Shown, placed by the program |
| `language`    | `"nb"`, `"nn"`, `"en"` or another language code of Natural Earth's                                                                                                                                                                                                                                                                                                                           | `"en"`                       |

**Layers and their properties:**

| Layer                                                                                               | Properties                                                                                          |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `sea`, `land`                                                                                       | `fill`; `land/by`: `"one"` or `"country"` (each country its colour from the theme)                  |
| `forest`, `urban`, `ice`, `lakes`                                                                   | `on`, `fill`                                                                                        |
| `rivers`, `roads`, `ferries`, `rail`, `provinces`, `borders`, `coast`                               | `on`, `color`, `width`, `dash`; `rivers`, `roads` and `rail` also `rank` (how minor ones are shown) |
| `disputed`                                                                                          | `color`, `dash`                                                                                     |
| `relief`, `heights`                                                                                 | `on`, `strength` (0 to 1)                                                                           |
| `places`                                                                                            | `on`, `rank`, `capitals`, `size`                                                                    |
| `countryNames`, `provinceNames`, `seaNames`, `regionNames`, `riverNames`, `lakeNames`, `placeNames` | `on`, `size`, `color`                                                                               |
| `grid`                                                                                              | `on`, `color`                                                                                       |
| `scale`, `credit` ([0087](0087-drawing-fine-maps.md))                                               | `on`, `color`, `corner`                                                                             |

**Ids** are given by the data package and never reused or changed when the data is renewed: `c:` countries, `d:` disputed areas, `s:` provinces, `p:` places, `l:` lakes, `r:` rivers, `m:` seas, `g:` regions, and the ids of the sets of borders ([0072](0072-the-map-data-package.md) says how they are made). Colours may follow the palette ([0059](0059-palette-colours-and-patterns.md)).

**Two users at once.** Colours, layers, single areas and names merge entry by entry. The view is one value: the last writer's whole view holds, never half of each. The cut, the relief and the height bands say which view they are for: a reader draws the cut by the projection written in it, so a map is never torn, and leaves out relief and heights that are not for the same view as the cut.

### Derived assets are written after the command, outside undo

Commands are synchronous; making a cut takes 0.1 s for 1 000 km and 1.2 s for Europe (measured), the relief 0.3 s. So `cut`, `relief` and `heights` are written as the stored line breaking is when fonts arrive late ([0023](0023-text-styles.md), [0032](0032-same-text-everywhere.md)): by the editor, on the machine where the user's command or undo changed the view, once they are made, and not as an undo step. They follow from the view, so undo of a view brings the view back and the cut is made again, or taken from the session's memory. Opening, showing and receiving others' changes never writes. An export waits for a cut being made, with progress. A save waits a few seconds at most and then saves the map with the cut it has, since nothing may stand in the way of saving; the new cut comes with the next save.

## 5. What is laid on the map

**A map is a frame with the map element as its background.** The frame exists already ([0014](0014-stacking-and-frames.md)), and so do backgrounds that the pointer passes over ([0021](0021-colours-and-the-canvas-background.md)). What the user puts on the map is ordinary elements in that frame. From this follows, without new code and already tested:

- moving, copying, deleting, locking and stacking the map takes what is on it along, also when two users do different things at once (0001, sections 5.3 and 5.5);
- every place, arrow and area can be shown one at a time ([0024](0024-one-at-a-time-overview-and-zoom.md)), linked, animated, found in the search and exported;
- the frame clips at the map's edge, gives the map an outline or an ellipse for a shape, and can be a slide.

Only a change of the view has to move what lies on the map. So each element on a map has a **pin**: an `ext` slot `galatsa.map.pin`, one JSON value:

| Form                                                         | For                                                                                                               |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `{at: [lon, lat]}`                                           | An element as a whole; the point is its box's centre. It keeps its size and turn                                  |
| `{top: [lon, lat]}`                                          | The same for a text or a table, which grows downwards: the middle of its upper edge                               |
| `{ends: [[lon, lat], [lon, lat]]}`                           | A line or an arrow                                                                                                |
| `{runs: [[[lon, lat, inLon, inLat, outLon, outLat], …], …]}` | A free shape or a stroke, one entry per point ([0053](0053-free-shapes.md)); `[lon, lat]` for one without handles |
| `{off: true}`                                                | The user has loosened it from the map (a title, a legend)                                                         |
| `{away: true}`                                               | It was put beside the Earth, and stays there until it is moved                                                    |

The pin is the truth about where on Earth something is; the element's place is worked out from it and stored, as a fastened line's is ([0063](0063-lines-fastened-to-elements.md)). The map is found from the frame: the backmost map in the nearest frame around the element that has one, so a pin needs no reference and a copy needs no remapping. How it was built, and why the `view` that stood in the pins here is gone, is in [0082](0082-places-and-pins.md).

After each command, in the same undo step (`AfterCommand`):

1. If the frame's size is no longer the map's, the map takes it, and the view widens or narrows with it: **a side handle shows more or less of the world**, and what is on the map stays put. The corner handles already scale a frame with everything in it, so **a corner makes the whole map larger**.
2. If the view changed, everything pinned is moved to its longitude and latitude, and free shapes and lines are drawn anew point by point.
3. If an element in the frame was added, moved or reshaped, its pin is written from its place. Taken out of the frame, it loses the pin.
4. What stands elsewhere than its pin says, and was not moved by the command, was left behind by a merge of two users' work: it is put where its pin says.

**A point that cannot be shown** in the new view (the far side of the globe) is put just outside the frame, which clips it; its pin is unchanged, so it comes back with the view.

**A place** (`galatsa.map/place`, layout version 1) is a new element type: a symbol with a name. Its box is the symbol, so the pin's point is always the box's centre; the name is drawn beside it.

| Key                | Value                                                                                                                                                    | Default                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `symbol`           | Name of a built-in symbol; one not known is drawn as a dot                                                                                               | `"dot"`                 |
| `image`            | Asset id of a symbol of the user's own, or null                                                                                                          | null                    |
| `color`, `outline` | Colours, or null                                                                                                                                         | The theme's dark, white |
| `text`             | Shared rich text, the name                                                                                                                               | Empty                   |
| `side`             | Where the name stands: `"e"`, `"ne"`, `"n"`, … or `"none"`                                                                                               | `"e"`                   |
| `move`             | `[dx, dy]` from there, in units of the text's size                                                                                                       | `[0, 0]`                |
| `style`, `scale`   | Text style and scale, as a text box's                                                                                                                    | Body text, 1            |
| `textColor`        | The name's colour, or null                                                                                                                               | The style's             |
| `hold`             | null, or the symbol's height as a part of the height of the picture shown: the symbol then never grows past that on the screen, however far one zooms in | null                    |

`hold` is measured against the height of the view, not in pixels, so that a 4K export looks as the screen does; and the element's box is the largest it gets, so culling need not know the zoom ([0083](0083-symbols.md)).

**Areas and lines** are ordinary shapes with pins; there is no element type for them. An area made from the data ("an area of Georgia") is a free shape with the points of the editor's own data, so that it is whole also where the view cuts the country off. Two shape kinds are added later, each with `nodes` of one open run: `sweep`, a curved arrow for movements (`head`, `taper`), and `front`, a line with teeth on one side (`tooth`, `toothSize`, `toothGap`, `toothSide`).

### Why not the others

- **Features inside the map element** (the provisional layout of 0001, section 3.4): selection, text, stacking, one at a time, links and undo for things inside an element would all have to be built again.
- **Siblings on the canvas, moved by the map** as fastened lines are: copying the map would leave its places behind, and moving it while another user adds a place would leave that one in the sea.
- **A group:** its bounds are its members', it does not clip, and a click takes all of it.
- **The map as the frame's own fill** (data on the frame): one record less, but every place that draws, reads, exports and shows properties of elements would need a second path for frames.

## 6. Drawing

The renderer maps every point of every path in JavaScript each frame (`packages/renderer/src/path.ts`). Measured with the real renderer and a prototype element, 1 280 × 720, headless, without a graphics card, `render()` median / 95th percentile in ms; the targets of [0004](0004-rendering-engine.md) are 16.7 (Chromium) and 33 (Firefox):

| Map                                                     | Chromium 158 | Firefox 159 |
| ------------------------------------------------------- | ------------ | ----------- |
| Europe, every point and layer drawn                     | 56 / 63      | 126 / 134   |
| Europe: land, ice, water, borders, disputed areas       | 5.4 / 6.9    | 12 / 14     |
| … and towns and roads                                   | 12.5 / 17.4  | 20 / 26     |
| … and provinces                                         | 12.2 / 14.2  | 35 / 41     |
| 1 000 km, every layer                                   | 2.4 / 3.1    | 12 / 16     |
| 1 000 km at 1 920 × 1 080, with height bands and forest | 4.8 / 5.5    | 23 / 25     |

So **the targets hold without a new cache in the renderer** for the map the port asks for with everything on, and for a continent with what a new map shows (towns and roads over all of Europe are at the limit in Chromium), if the element:

- leaves out points that matter less than a pixel, with the thinned arcs kept per doubling of the zoom;
- skips what is outside the view, and rings smaller than two pixels;
- **fills small areas in batches of about 50 per path**: Chromium took 25 ms for Europe's 4 000 towns in one path and 2 ms in batches, and about 300 ms for every point of Europe;
- turns provinces and minor roads on only where the map's scale has room for them (Natural Earth's `min_zoom`): all of them over the whole of Europe is past the target in Firefox.

**Hits:** the pointer passes over the map as over any background. The tools that ask what is there (colour a country, follow a border, take a town) test bounding boxes first and then the polygon at full detail, one area at a time; not measured.

While the view is being chosen, the editor projects the 1:110m data every frame (4–5 ms) and the 1:50m when the map rests (47–63 ms; both in Node).

**The interface grows by** (all additive):

- `DrawContext.view`: the visible rectangle in the element's own units, not cut to its box. For culling; `hold` has `ElementBox.viewHeight` ([0083](0083-symbols.md)).
- `DrawContext.decoded(asset, decoder)`: an asset's bytes, decoded once and kept within the renderer's budget, or "loading" or "missing". Pictures, PDF, SVG and thumbnails wait for it as they wait for images.
- `AfterCommand` gets the elements whose data or `ext` changed, beside those that moved.
- Derived assets: work an extension does after a command, outside undo (part 4).
- The properties of a frame's background map are shown with the frame's, since the map itself is passed over by the pointer.

**The HTML export carries only images, fonts and media today** ([0035](0035-html-export.md)); the page's data gets a list of other assets, and the player reads them.

## 7. Packing

| Edition                        | Comes with it                                                                                           | More                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| App (Windows, macOS, portable) | Everything in part 1, heights at 60 arc-seconds                                                         | Heights at 15 arc-seconds, fetched when the user asks                                                              |
| Linux packages                 | 1:110m and 1:50m in the main package; the rest in `galatsa-map-data`, which the main package recommends | The same                                                                                                           |
| Web edition                    | 1:110m and 1:50m, kept for use without a network from the first visit (about 1 MB)                      | The rest is fetched from the program's own site when a map needs it, and kept; "Keep all map data on this machine" |

The vector data is one file per layer and level, not tiles: with a filter on the bounding box a cut is fast enough (part 4). Heights are in tiles.

Since [0088](0088-finer-heights.md) finer heights are fetched for one map at a time from a service, when the user asks, and there are no files of our own with them. What was found for such files: GitHub Pages holds [at most 1 GB per site](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), with a soft limit of 100 GB of traffic a month. Putting data packages out is publishing, which needs the user's yes.

## What others do

| Tool                                                                                                                               | Easy there                                                                                                                                                                                                             | For us                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Datawrapper's locator maps](https://www.datawrapper.de/academy/how-to-create-a-locator-map)                                       | Three steps: markers, design, notes. "Markers stay fixed to their map positions" when the view changes; [highlighted regions](https://www.datawrapper.de/blog/locatormap-highlight-regions) lie under rivers and names | The same behaviour of pins; areas made from the data go under the names |
| [MapChart](https://www.mapchart.net/about.html)                                                                                    | A colour, then a click on each country. The map is CC BY-SA and carries the site's name                                                                                                                                | Click and colour; no conditions on the result                           |
| [ArcGIS StoryMaps' express maps](https://fwp-gis.mt.gov/arcgis/help/en/storymaps/author-and-share/add-maps.htm)                    | Points, lines, areas, arrows and text with leader lines in one toolbar. "Can't be exported" or used outside its story                                                                                                  | The same few tools; the map is the users' own                           |
| [Map charts in Excel](https://support.microsoft.com/en-us/office/create-a-map-chart-in-excel-f2cfed55-d622-42cd-8ec9-ec8a358b593b) | A table becomes a map. "Requires an online connection (to connect to the Bing Map service)"                                                                                                                            | Never need a service                                                    |

## User behaviour (Claude's choices)

1. (Decided by the users, 2026-12-26.) A map follows the borders recognized by the UN unless another set is chosen, and can be changed area by area. Areas whose standing the UN leave open are hatched.
2. Side handles show more of the world, corner handles make the map larger.
3. What is put on a map is fastened to it; "Loosen from the map" for titles and legends.
4. The program chooses projection; the user need not know the word.
5. Zooming in shows finer lines, never more names.
6. A map keeps the data it was made with until the user updates it.
7. The names' language is the map's.

## Known limitations

- Natural Earth's borders are from 2022, and its towns from 2002–2003 (0002).
- Views under about 200 km are angular, until the user has details fetched for them ([0089](0089-details-for-a-map.md)).
- A base name that is hidden, and layers that are off, are still in the cut in a shared file. They are public data; what the users write themselves is not in the cut.
- After two users' changes are merged, something on the map can stand where the old view had it, until the next command that touches the map (as for fastened lines, 0063).
- While a new cut is made after a side handle is let go, the new part of the map is empty for a moment.
- Not measured: WebKit; hits; forest at 1 km for the whole world; heights at 15 arc-seconds for all land (sixteen times as many points as at 60).

## How it was measured

Throwaway code, not in the repository. On one laptop (Linux, Node 26, Chromium 158, Firefox 159, headless), 2026-12-26, so that it can be done again:

- **Data:** the GeoJSON files of `natural-earth-vector` at tag `v5.1.2`. Sizes: coordinates rounded to 10⁷ (1:10m), 10⁶ (1:50m) and 10⁵ (1:110m) steps round the globe, made into shared arcs with topojson-server 3.0.1, delta-coded in zigzag varints, raw deflate at level 9.
- **Cuts:** each layer through d3-geo 3.1.2 (conic conformal, `clipExtent` at the box, `precision` 0.0004 of the width), rounded to 2²⁰ of the width, topojson-server, then `presimplify` of topojson-simplify 3.0.3 for the points' weights. Views: Europe 4 600 km about 15° E 54° N, the Caucasus 1 000 km about 44° E 41.8° N, Svinesund 40 km about 11.3° E 59.05° N. Times are of the second run, features outside the view's bounding box left out first.
- **Drawing:** an element type in the bench's way over the real `CanvasRenderer`, 150 frames per movement (whole map, zoom 1 to 30 times, pans at 4 and 16 times), the first five left out.
- **Names:** `wbgetentities` with `languages=nb|nn|no|mul|en`, 50 ids at a time.
- **Forest:** GIBS layer `MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual`, 2022, tile matrix `500m`, level 5 for the world and 7 for the Caucasus; averaged two by two, smoothed twice (1-2-1), contoured at one half with d3-contour 4.0.3.
- **Relief:** `ETOPO_2022_v1_60s_N90W180_surface.tif` and the 15-second tile `N45E030`, bilinear, Horn's slope, light from the north-west at 45°, heights times 3 or 4.
- **Viewpoints:** point in polygon for 19 places in the standard file and 17 of the country files.
