# 0075 Forest and heights in the map data

- Status: proposed
- Date: 2026-12-26
- Code: `packages/map-data`. The forest: `scripts/lib/land-cover.ts` (the source), `png.ts`, `contour.ts` (lines round the forest), `clip.ts` (cut along the shores), `forest.ts`. The heights: `scripts/lib/tiff.ts`, `raster.ts`, `heights.ts`, and the reader `src/heights.ts`. Addresses in `src/files.ts` and `src/height-files.ts` (written by the script).
- Tests: `scripts/lib/forest.test.ts`, `scripts/lib/heights.test.ts`, and "the forest" and "the heights" in `src/data.test.ts`.

## Context

[0071](0071-map-data-and-the-map-element.md) decides that the forest on the maps comes from NASA's land cover and the heights from NOAA's ETOPO 2022, and measured that it can be done. [0072](0072-the-map-data-package.md) describes the package and the form of its files. This adds the two to it, for the package that draws relief, height colours and forest. Nothing here is written in the users' presentations but the names of the sources.

Measured and looked at on 2026-12-26 unless it says otherwise.

## Decision

### What there is

| Files                       | What                                                    | How fine                         | Size                                             |
| --------------------------- | ------------------------------------------------------- | -------------------------------- | ------------------------------------------------ |
| `forest-10m.gmd`            | 47 760 areas, 2.08 million points                       | Cells of 1 km, for land at 1:10m | 7.2 MB                                           |
| `forest-50m.gmd`            | 4 046 areas, 159 000 points                             | Cells of 4 km, for land at 1:50m | 0.63 MB                                          |
| `heights-60s/N40E010.gmd` … | 452 rectangles of 10° × 10°, by their south-west corner | Cells of 1.85 km                 | 53 MB in all; 82 kB is usual, 430 kB the largest |
| `heights-240s.gmd`          | The whole globe                                         | Cells of 7.4 km                  | 4.4 MB                                           |

Sizes are told since they decide how the web edition divides its downloads; they have not decided the quality.

### Forest

**The terms.** The archive that holds the data, NASA's LP DAAC, is at the USGS, whose page on use says: "There are no restrictions on the use of data received from the U.S. Geological Survey's Earth Resources Observation and Science (EROS) Center or NASA's Land Processes Distributed Active Archive Center (LP DAAC), unless expressly identified prior to or at the time of receipt" ([USGS](https://www.usgs.gov/centers/eros/science/usgs-eros-archive-data-use-and-citation)). None is identified: [NASA's own record](https://cmr.earthdata.nasa.gov/search/collections.umm_json?short_name=MCD12Q1&version=061) of the data set has "AccessConstraints: None", and so has the [picture service](https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/WMTSCapabilities.xml) it is fetched from. NASA's [policy](https://science.nasa.gov/wp-content/uploads/2023/08/smd-information-policy-spd-41a.pdf) (SPD-41a) is that such data "should be released with a Creative Commons Zero license" when nothing else hinders it. All four pages were opened. Both ask to be named, which "About Galatsa" can do from `MAP_DATA_SOURCES`.

**The year is 2020,** not 2022 as in 0071: NASA's record asks for "caution while using the V6.1/MCD12Q1 land cover layers for 2021 and beyond", since the places the classification learns from were no longer kept up. Another year is a change of the address in `sources/sources.json` and `--refresh-cover`.

**How it is made.** The pictures of the finest level (half a kilometre) that have land are fetched four at a time, with a name that says nothing of who asks. A pixel is a colour; NASA's table says which class it is, and a colour that is not there stops the build. Forest is classes 1–5 and 8, as in 0071. The share of forest is counted in cells of 1 and of 4 km, evened out over the cells round each (1-4-6-4-1), and lines are drawn where it is one half, between the middles of the cells. Woods and clearings of less than four cells go, and so do points that matter least, as for the coarser land in 0072.

**Water does not count,** neither as forest nor as something else: the wood by a lake reaches two cells out over it. Then the forest is cut along the coast and the lakes of the same level, and has the very points they have, so that no strip is left between forest and shore and no forest is in the water.

`clip.ts` does the cutting. It divides the lines where they meet with the same code as the land, but does not ask what is on each side: it counts how many times a place is inside each layer, one more for every line crossed that has the layer on its right. That is right whatever the rounding does, needs one look towards the pole for each group of lines that hang together, and takes a minute and a half for 2.8 million points. The overlay of 0072 looks through all areas for each such group, and there are a hundred thousand here.

**One area is one item,** without an id, with a rank after its size (the zoom at which it is about two and a half pixels across). The forest is not divided into rectangles. Then lines would show between them when it is drawn, since a map fills many small areas in batches (0071, part 6). The price is that the first map in the web edition fetches all of the 7.2 MB, once. (Since [0081](0081-map-data-in-the-editions.md) the finer level is in 42 files by region, with each area whole in one of them, so that no line shows and a map fetches its own part.) The largest area has 91 000 points round it and 11 000 holes. For that, `geometry(item, box)` now leaves out holes outside the box, and points outside it that make no difference inside: reading and projecting the forest of a map of 1 000 km then takes 50 ms and not 233 in Siberia, and 9 ms in the Caucasus (Node). That holds for land and lakes too.

### Heights

**The terms:** "NOAA waives any potential copyright and related rights in these data worldwide through the Creative Commons Zero 1.0 Universal Public Domain Dedication" ([NOAA](https://www.ncei.noaa.gov/access/metadata/landing-page/bin/iso?id=gov.noaa.ngdc.mgg.dem:etopo_2022)); "not to be used for navigation".

**Steps of one metre,** not of ten as 0071 measured. In pictures of the Netherlands and northern Germany, with the heights exaggerated as much as such flat land needs, ten metres turn the plain into terraces and lose the dunes; one metre looks like the source. In mountains there is nothing to see between them. It costs 53 MB instead of 26.

**Only the land.** The sea is zero. The source has more that has to be put right:

- **The bottom of lakes:** the Great Lakes of North America, Lake Baikal and the Caspian Sea have their bottom in the source, all other large lakes their surface. Shaded, a shore would be a cliff. `sources/water-levels.json` gives those eight waters their level, each with a source.
- **The bottom of the sea where our coast has land,** in fjords and bays that Natural Earth lacks: what is deeper than 10 m and hangs together with the sea is sea.
- **Land below the sea keeps its height:** the Netherlands, the Dead Sea (−427 m), the lowland north of the Caspian Sea.

**The rectangles** have one cell more on each side, the same as the edge of their neighbours, so a height can be had from one file without the ones beside it, and shading has no lines where they meet. A rectangle with only sea has no file.

**The form** is that of the other files (`GMD1`), with one block of whole numbers: each is the difference from what the three cells before it lead one to expect (the median predictor of JPEG-LS), which was 5 % smaller than the plain one of 0071.

**The reader:**

- `heightFiles(box, level)` in `files.ts`: the addresses for a rectangle, also across the date line. Levels `"60s"` and `"240s"`.
- `openHeights(bytes)`: a `HeightTile`, or a problem; never an error.
- `new Heights(tiles).at(longitude, latitude)`: metres, between the four cells round the place; zero at sea. Two million places, a picture of 1 920 by 1 080, take 0.06 s, and 0.4 s with d3-geo finding where on the globe each of them is (Node).

### Building

`node scripts/build-data.ts forest heights` builds these two, from what they need and nothing else: the 4 355 pictures (77 MB) or NOAA's file (466 MB), and the land, lakes and seas already in `data/`. Without a name the script builds the rest, as before. `--check` compares, also for one part. The forest takes five to six minutes and 4 GB of memory, the heights one.

The forest is cut along the land and the lakes in `data/`, so it is to be built again when the coast or a lake changes; a test finds forest in the water at any of 6.5 million places.

No new dependency: the two readers of source files are of our own, for the one kind of PNG and of TIFF that the sources are, and stop at anything else.

## User behaviour (Claude's choices)

1. Forest is where trees cover more than 30 % of the ground on most of the land round a place. Open birch woods in the north, savanna and orchards are not forest.
2. Woods under 4 km² are not on any map, and under 60 km² not on maps wider than 6 400 km.
3. Lakes and the Caspian Sea have the height of their surface; the depth of water is not in the data.

## Known limitations

- The source has a straight edge at 60° north in southern Norway, where two of its pictures meet: more is forest south of it than north of it. The years 2016, 2018, 2020 and 2023 all have it.
- The open mountain birch of Finnmark and Finnish Lapland, with trees on 10 to 30 % of the ground, is not forest here.
- Forest is that of 2020 and the coast that of Natural Earth, which can be a kilometre apart: a wooded headland that Natural Earth lacks is not there.
- For maps under 400 km wide these heights are too coarse. The user can have finer ones fetched for one map ([0088](0088-finer-heights.md)); they are not in this package.
- A peak is the mean of a cell of 1.85 km: Mount Everest is 8 157 m, Galdhøpiggen 2 179 m. Heights are for shading and colours, not for writing on the map.
- The source has stripes across some slopes, from the satellites, which show when the heights are much exaggerated.

## Alternatives considered

- **NASA's own files instead of the pictures:** they are only given to those who have logged in.
- **[ESA WorldCover](https://registry.opendata.aws/esa-worldcover-vito/)** (10 m): finer, but every map would have to carry a credit (0071).
- **Forest in rectangles, joined again by the reader:** a map of one region would fetch a few hundred kilobytes and not 7 MB once. Possible later without a change for the users, since presentations have their own piece of the data.
- **Cutting the forest at the shore only when it is drawn:** every map would pay for it, and pictures in SVG and PDF would need the same trick.
- **Heights with the depths of the sea:** 81 MB in steps of ten metres (0071), for maps nobody has asked for yet.
- **[geotiff](https://www.npmjs.com/package/geotiff) and [pngjs](https://www.npmjs.com/package/pngjs):** two dependencies for 200 lines.
