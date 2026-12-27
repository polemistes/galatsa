# 0077 Finer map data for small areas: a study

- Status: **a study.** The users said yes to its terms on 2026-12-27. The drawing of such maps is built ([0087](0087-drawing-fine-maps.md)); finer heights ([0088](0088-finer-heights.md)) and the rest ([0089](0089-details-for-a-map.md)) are fetched for them when the user asks. They have fine borders since [0090](0090-fine-borders.md).
- Date: 2026-12-26
- Code: a prototype, not kept here, that made maps of a town, a valley, a place with poor data and a disputed border, at 10, 40 and 150 km, with the program's own maker of cuts and renderer.

## The question

Natural Earth serves maps from about 200 km and up ([0071](0071-map-data-and-the-map-element.md)). The users want maps of a town or a valley "if it exists, and it can be done well". Does it, under what terms, how would it be fetched, and does it look good?

Marked as in 0071: **source** (a page opened on 2026-12-26, linked), **measured**, or **judgement**.

## The answer

It exists and it looks good. **Recommended: OpenStreetMap's data, fetched for one view as vector tiles from [OpenFreeMap](https://openfreemap.org/) when the user presses a button, and heights from [Mapterhorn](https://mapterhorn.com/).** The map then carries its own piece of the data, as every map does, and needs no network. The price is a credit on the map, and that the piece of map data inside it stays under OpenStreetMap's licence; the presentation does not.

There is no source of the whole world without share-alike that has roads. For Norway alone there is one as good, with a credit only (Kartverket).

## 1. The data

### Without a duty to share alike

| Source                                                                                                                                         | Gives                                                               | Terms, from its own page                                                                                                                                              | What is missing                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [Kartverket N50, N250](https://www.kartverket.no/api-og-data/vilkar-for-bruk)                                                                  | Norway, everything, 1:50 000; files a day old                       | CC BY 4.0: the name "skal visast i alle samanhengar der produkta eller uttrekk av produkta blir brukt … © Kartverket"                                                 | The rest of the world. Files by municipality (Trondheim 9 MB of GML), all of N250 355 MB |
| [ESA WorldCover](https://esa-worldcover.org/en/data-access)                                                                                    | Forest, water, built-up, fields; 10 m, 2021, the world              | CC BY 4.0, with a credit "if you are using the data as a layer in a published map". "overall accuracy of 76.7%"                                                       | Roads, names, borders. No CORS on its bucket (measured), so not from a web page          |
| [HydroLAKES](https://www.hydrosheds.org/products/hydrolakes), [HydroRIVERS](https://www.hydrosheds.org/products/hydrorivers)                   | Lakes from 10 ha; rivers from a grid of 15 arc-seconds (some 450 m) | CC BY 4.0; a licence of its own (not read in full)                                                                                                                    | Too coarse under 100 km (judgement)                                                      |
| [GSHHG](https://www.soest.hawaii.edu/pwessel/gshhg/)                                                                                           | Coast; last version 2017                                            | LGPL                                                                                                                                                                  | Only the coast, and old                                                                  |
| [Microsoft's buildings](https://github.com/microsoft/GlobalMLBuildingFootprints), [Google's](https://sites.research.google/gr/open-buildings/) | Buildings                                                           | CDLA Permissive 2.0; CC BY 4.0 or ODbL, "you can pick"                                                                                                                | A map of 10 km has no room for buildings                                                 |
| [GRIP4](https://www.globio.info/download-grip-dataset)                                                                                         | Roads                                                               | "CC-0", but "based on many different sources (including OpenStreetMap)"                                                                                               | A claim to be careful with; patchwork, not kept up                                       |
| [LSIB 11.4](https://catalog.data.gov/dataset/large-scale-international-boundaries)                                                             | Land borders, finely                                                | CC0                                                                                                                                                                   | "reflect U.S. Government policy": the Golan is in Israel                                 |
| [Mapterhorn](https://mapterhorn.com/faq/)                                                                                                      | Heights, 30 m everywhere, 1 m in much of Europe                     | "We aim to exclude sources that have non-commercial or share-alike clauses"; storing it offline is allowed "to the best of our knowledge"; many sources want a credit | –                                                                                        |

[Microsoft's roads](https://github.com/microsoft/RoadDetections) are ODbL. [Overture Maps](https://docs.overturemaps.org/attribution/) is not a way round OpenStreetMap: its base, transportation, divisions and buildings are "ODbL". Other countries have maps as good as Norway's under light terms, but each in its own form: a package for each country (judgement).

### OpenStreetMap

Everything, the whole world, edited daily, [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Coverage differs: Timbuktu has its streets, the Niger's channels and the villages; the forest there is nearly missing, and the villages in the desert have no names. It was still by far the better map there, too.

## 2. What the ODbL asks of a user

The full texts read: the licence, and the Foundation's [FAQ](https://osmfoundation.org/wiki/Licence/Licence_and_Legal_FAQ), [attribution guideline](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) and guidelines on [produced works](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline), [what is substantial](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Substantial_-_Guideline) and [layers](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Horizontal_Map_Layers_-_Guideline). This is a reading, not legal advice.

**Clear:**

- **Credit** whenever the map is shown or given to others: "OpenStreetMap", and where its licence is found. On a map that is browsed, in a corner; in a PDF or on paper beside the map or where the credits are, with the address openstreetmap.org/copyright written out.
- **Not in private:** used "privately for yourself or within your school, organisation or company then it is not public use".
- **Pictures, PDF, SVG and paper are "produced works"**: "you can apply whatever terms you like". Who asks can have the data; without changes to it, "you can simply refer users back to openstreetmap.org".
- **What else is in the presentation is not touched**: text, images, places and arrows of one's own on the map (licence, 4.5 a; the guideline on layers).

**Interpretation:** what the cut inside a presentation or an HTML file is. The test is intent: "If the published result of your project is intended for the extraction of the original data, then it is a database and not a Produced Work. Otherwise it is a Produced Work." A map in a talk is meant to be looked at, so it is likely a produced work. But the lines can be got out again, and the Foundation's licensing group has said of such a case: "Seems between a database and a produced work. Similar to SVG files, where you could recreate our data out of them" ([minutes, 2024-06-10](https://osmfoundation.org/wiki/Licensing_Working_Group/Minutes/2024-06-10)).

**So take the strict reading, which costs little:** treat the cut as a derived database that stays under the ODbL inside a presentation that does not. Its duties are a notice of the licence with the data (4.2), which `sources` in the cut's header holds already, and the right of whoever receives it to take the map data out and use it on the same terms, which an open format gives. The program can meet all of it; the user has the credit to leave in place. 0071 says that "each presentation would carry the duty": it is the map's piece, not the presentation.

Two things to keep in mind. A shape made to follow OpenStreetMap's lines is made of them, and has the same terms. And OpenMapTiles, whose layers the tiles have, also asks to be named ([licence](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md)): the credit is "© OpenMapTiles © OpenStreetMap contributors".

## 3. How the data is fetched

| Way                                                                                                       | Allowed                                                                                                                                                                                                                                     | From a web page (CORS)            | Judgement                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **[OpenFreeMap](https://openfreemap.org/tos/)**: tiles by address, no key, new every week                 | "Your app may let users download areas for offline use if each download is at most 3,000 tiles and at most 50 MB, made with at most 4 parallel requests"; since then also that the app says which it is ([0089](0089-details-for-a-map.md)) | Yes (`*`, measured)               | **First choice.** One small firm on donations, "as is"                                                                                       |
| [OpenStreetMap's own tiles](https://operations.osmfoundation.org/policies/vector/)                        | "downloading for offline usage. Bulk downloading is prohibited"                                                                                                                                                                             | –                                 | No                                                                                                                                           |
| [VersaTiles](https://versatiles.org/terms/)                                                               | Free; "please don't … pre-fetch tiles for large areas"                                                                                                                                                                                      | Yes                               | In reserve; other layers                                                                                                                     |
| [Protomaps](https://docs.protomaps.com/basemaps/downloads), one file of 134.5 GB (PMTiles) read in pieces | "hotlinking to these downloads are discouraged"                                                                                                                                                                                             | A copy on Source Cooperative: yes | In reserve: good to put on a server of one's own                                                                                             |
| [Overture](https://docs.overturemaps.org/getting-data/cloud-sources/)                                     | GeoParquet yes; its tiles: "Don't use these tiles in production"                                                                                                                                                                            | Yes                               | Files of about 1 GB each and nothing simplified: too heavy for this                                                                          |
| Files of our own on GitHub Pages                                                                          | "no larger than 1 GB"                                                                                                                                                                                                                       | Yes                               | Up to zoom 8 is 0.54 GB, to 9 is 1.5, to 11 is 7.8 (measured): enough down to about 300 km, so no use. Release files have no CORS (measured) |

Measured on the 12 test maps, two requests at a time: 6 to 24 tiles each, **0.06 to 1.6 MB, about a second**. The cut is made in 0.03 to 0.9 s and is 28 kB to 1.1 MB. Heights from Mapterhorn: 20 tiles, 1.5 MB at 40 km and 2.7 MB at 150 km; CORS too.

The program asks nobody before the user presses the button. The service then sees the user's address on the network and which area it is; the button must say so.

## 4. Does it look good?

Pictures were made of all twelve maps and looked at.

- **With the drawing as it is:** land, water, forest and towns are at once those of an atlas. Every road is a hairline of one colour, so a town is hard to read.
- **With roads by class** (five widths and colours, and an edge), tried in a copy of `draw.ts`: a good map at every size, also Timbuktu. This is most of the difference.
- **A valley needs heights** (drawn over the picture here, as a sketch; names too). Without them Gudbrandsdalen is green spots; with Mapterhorn's it is the best map of all, at 40 and at 150 km. Heights of 450 m, the finest planned so far, are plain squares at 40 km.
- **WorldCover alone** (no roads, no names) looks half finished, and has the gardens of a town as forest. **N50** is as good as OpenStreetMap.

### What must be done about the data

| Found                                                                                                | Do                                                                                                             |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| d3-geo is not exact enough: at 10 km one wood of 0.17 % of the map came out as 61 % of it (measured) | Project fine data point by point and cut it in the plane                                                       |
| One wood with thousands of clearings takes some 100 ms in Chromium                                   | Cut large areas into pieces of 1/6 of the map; leave out those under 2.5 pixels, woods and clearings under 7.5 |
| Faint lines show at the edges of tiles, on the whole map only (not solved in the prototype)          | Cut areas so that no edge runs back over itself; that was the cause ([0087](0087-drawing-fine-maps.md))        |
| Roads end at every crossing and at every tile                                                        | Join those that run straight on                                                                                |
| Tiles one zoom finer than a web map uses give twice the data; only a camera that flies in sees it    | Use the web map's zoom; offer the finer one as a choice                                                        |
| A river's middle line lies on its surface                                                            | Draw rivers under lakes (done)                                                                                 |

### Borders

**The tiles do not have the borders the users chose** (the United Nations', unless the user says otherwise). West of the Golan there is no line at all, only the ceasefire line to the east. LSIB is the same. Natural Earth has the area, but too coarsely. Overture's `divisions` has the missing line, marked as disputed (read from one tile). So the 66 areas of [0072](0072-the-map-data-package.md) need fine outlines of their own, to be drawn as the chosen set of borders says; the tiles have borders as lines only, so a colour for each country needs the same. Built since, of OpenStreetMap's own relations and not of Overture's extract from them ([0090](0090-fine-borders.md)).

### Time to draw

Milliseconds in `render()`, median / 95 %, 1 280 by 720, with roads by class and the measures above except the last two. No graphics card, and other work on the machine: the known map of Europe took 6.4 / 10 in Chromium and 20 / 24 in Firefox beside it (5.5 / 6.4 and 16.5 / 18.4 in [0073](0073-the-map-element.md)). The targets are 16.7 and 33 for 95 %.

| Map                    | Chromium: all of it | in, 1 to 30 times | Firefox: all of it | in, 1 to 30 times | across at 4 times |
| ---------------------- | ------------------- | ----------------- | ------------------ | ----------------- | ----------------- |
| Trondheim, 10 km       | 4.8 / 6.9           | 1.7 / 3.9         | 59 / 70            | 9 / 53            | 12 / 15           |
| Trondheim, 40 km       | 4.7 / 6.1           | 1.8 / 3.9         | 29 / 34            | 14 / 22           | 12 / 22           |
| Trondheim, 150 km      | 13.6 / 18.0         | 2.0 / 12.0        | 66 / 85            | 15 / 64           | 18 / 22           |
| Gudbrandsdalen, 150 km | 9.4 / 12.0          | 2.3 / 9.1         | 40 / 48            | 12 / 35           | 13 / 18           |
| The Golan, 150 km      | 7.8 / 10.2          | 1.5 / 6.4         | 40 / 45            | 4 / 29            | 7 / 16            |

**Chromium holds its target** for all but the heaviest, which is at its edge; it stands some 5 000 roads and 250 000 points. **Firefox does not when the whole map is seen**, by up to two and a half times, and does when the camera is closer. Its time is in the edges of the woods (three quarters of Trondheim at 150 km) and in small streets drawn twice, edge and middle (three quarters of Trondheim at 10 km). With woods thinned to about three pixels Trondheim at 150 km took 35 to 42 instead of 62, but looked torn: the woods must be smoothed when the cut is made, as those of [0075](0075-forest-and-heights.md) are, and small streets drawn once. That this is enough was then expected; [0087](0087-drawing-fine-maps.md) has what it gave.

## 5. What it takes

In order; each about the size of the packages of the map track, the second the largest.

1. **Drawing:** roads by class, rivers under lakes, large areas in pieces, and the credit on the map. Good for Natural Earth's maps as well.
2. **"Fetch details for this map":** the tiles, a reader that never throws, the plane projection, joining and leaving out; size first, progress, cancelling; what happens offline; the address in one place, with another to fall back on. The cut's format needs nothing new but the layer for the sea as areas. Built since ([0089](0089-details-for-a-map.md)).
3. **Heights for small views** from Mapterhorn. Built since ([0088](0088-finer-heights.md)); the way tiles are fetched and kept there can be used for the details too.
4. **Borders:** the fine outlines of the 66 areas, and land by country. Built since ([0090](0090-fine-borders.md)).

**Afterwards:** no server and no data of ours to keep. What can happen is that OpenFreeMap changes its terms or stops. Maps already made are not touched; new ones need another address with the same layers, at worst a server of our own with a file of the world (67 GB at VersaTiles, 134.5 at Protomaps). Someone must look at the terms once a year, and before each release.

## Not known

- Whether a court would call the cut a database. The recommendation does not depend on it.
- How good the maps are elsewhere than in the four places tried.
- HydroRIVERS' licence and the terms of other countries' maps were not read in full.
