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

- **How coarse it is.** A view of 1 000 km (the size of the map the port asks for: parts of several countries) has 27 500 points and looks like an atlas. A view of 40 km on the border at Svinesund has 260 points in all layers together: a fjord drawn with about 25 straight lines. Natural Earth serves views from about 200 km and up (judgement).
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

Made into areas: classes 1–5 (forest) alone cover 15.5 % of the land and leave out much of what people call forest; with class 8 (woody savanna, trees over 30–60 % of the ground) 23.4 %. At a grid of 4 km the whole world is 298 kB; at 1 km the Caucasus view is 52 kB and looks right beside the relief. **Forest is thus a vector layer like the others**, with its colour, drawn sharp at every zoom. The towns of the same source are worse than Natural Earth's own layer and are not used.

[ESA WorldCover](https://registry.opendata.aws/esa-worldcover-vito/) (10 m, 2021) is finer and also open without an account, but CC BY 4.0: every map would have to carry a credit. It is the candidate if finer forest is wanted later.

### Topography

[ETOPO 2022](https://essd.copernicus.org/articles/17/1835/2025/) (NOAA) gives heights at 15, 30 and 60 arc-seconds under CC0-1.0, "except navigation" (source). Measured:

- Heights resampled in the map's own projection and shaded there take 0.3 s for a picture of 1 920 × 1 080. At 60 arc-seconds (1.85 km) a view of 1 000 km is good and one of 400 km is visibly blocky; at 15 arc-seconds one of 400 km is sharp.
- Stored in steps of 10 m, delta-coded and deflated, land alone: 28 MB at 60 arc-seconds, 8.3 MB at 120.
- Natural Earth's ready-made relief (16 200 × 8 100) is 4.2 MB as WebP, but its light and its grain are those of another projection, and it has no heights to colour. Not used.

### Disputed areas

Natural Earth's standard file shows who controls an area, and **puts Crimea in Russia**. It also has files for the view of single countries. Compared at 19 places in 17 of them (measured): 15 put Crimea in Ukraine; the file for Russia does not, and the one named `iso` has holes there, in Kashmir and on the Golan. They are uneven in other ways too: the British one puts Kosovo in Serbia. The layer of disputed areas has 99 areas with who holds and who claims them, among them many no one would mark on a map (a rock claimed by four states listed as Scotland, military bases, leases).

So neither the standard file nor a list of thirty governments' views is a good answer (judgement). See "Disputed areas" in part 3.

### Finer data, later

For views of a few tens of kilometres, none of the sources above is enough. What could serve, none of it in the first edition:

| Source                                                                        | Gives                              | Terms                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [OpenStreetMap](https://www.openstreetmap.org/copyright)                      | Everything, finely                 | ODbL: credit on the map, and what is built on the data only under the same licence. A map's piece of the data inside a presentation is such data, so each presentation would carry the duty (judgement) |
| [geoBoundaries](https://www.geoboundaries.org/)                               | Borders and provinces              | A licence per file, some ODbL (not opened; from a search)                                                                                                                                               |
| [LSIB](https://catalog.data.gov/dataset/large-scale-international-boundaries) | Land borders, finely, updated 2025 | CC0; lines only, and "U.S. Government policy on international boundary alignment"                                                                                                                       |
| ESA WorldCover                                                                | Forest, towns                      | CC BY 4.0                                                                                                                                                                                               |

The GNU project's list of licences calls CC BY 4.0 compatible with the GPL and the ODbL not ([source](https://www.gnu.org/licenses/license-list.en.html)); that is about code and data as one work, while map data beside a program is not part of it (judgement). Until then, users can bring their own: importing GeoJSON is proposed as a package of its own.

### Historical borders exist in open data

The plan said from memory that they do not. They do:

| Collection                                                                 | Covers                                                                | Terms                                                                                                                               |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) | About 14 000 records of 1 600 states, 3400 BCE to 2024, GeoJSON       | [CC BY 4.0](https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/main/LICENSE.md)                            |
| [historical-basemaps](https://github.com/aourednik/historical-basemaps)    | The world at about 50 dates, GeoJSON, 1–4 MB each; "work in progress" | GPL-3.0; whether that is meant for the data is [an open question there](https://github.com/aourednik/historical-basemaps/issues/74) |
| [OpenHistoricalMap](https://www.openhistoricalmap.org/copyright)           | Uneven                                                                | CC0 except what is marked; coastlines and water CC BY-SA 2.0                                                                        |
| [CShapes 2.0](https://icr.ethz.ch/data/cshapes/)                           | States 1886–2019                                                      | CC BY-NC-SA 4.0: not for a free program                                                                                             |

Importing a GeoJSON file as areas on the map opens all of them to the users at little cost, and leaves the choice of source, and its credit, to them. Proposed after the port, not part of it.

### The choice

**The first edition's maps are made of Natural Earth 1:10m, 1:50m and 1:110m, names from Wikidata, forest from MODIS and heights from ETOPO 2022.** All are free of conditions, so nothing follows a presentation the users share. The plan's proposal of Natural Earth alone would have left out forest and usable topography, which the users asked for by name.
