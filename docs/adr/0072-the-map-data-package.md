# 0072 The map data package

- Status: proposed
- Date: 2026-12-26
- Code: `packages/map-data`. The reader in `src/`: files and their form (`unpack.ts`, `format.ts`), layers (`layer.ts`), names and search (`names.ts`), sets of borders (`standings.ts`), addresses (`files.ts`), terms (`sources.ts`). The script that builds the files: `scripts/build-data.ts`, with what is ours to change in `sources/`. The files: `data/`.
- Tests: `src/data.test.ts` (what the files in the repository must be: closed and the right way round, shared borders, the date line, every member of the UN one country, ids, names, sources); `scripts/lib/write.test.ts` (read as written, damaged bytes never throw, sets of borders); `overlay.test.ts` (dividing the land, coarser lines); `sources.test.ts` (the check of downloads, the list of ids, names, rivers).

## Context

[0071](0071-map-data-and-the-map-element.md) decides that maps are made of Natural Earth and names from Wikidata, that each map carries its own piece of the data, and which ids and layers a map's settings name. This package makes the data and reads it. Only the part of the editor that makes maps uses it; the player never does, and nothing in the program imports it yet.

What is hard to change later is small: **the ids**, the ids of the sets of borders, and the name of the data set, since they are saved in presentations. The form of the files is not: they are read only by the version of the program they come with.

## Decision

### What there is

| Layer                | Items                                                                                 | 1:10m | 1:50m | 1:110m |
| -------------------- | ------------------------------------------------------------------------------------- | ----- | ----- | ------ |
| `land`               | 234 countries, 52 disputed areas, coasts, borders with `between`; the sets of borders | 1 650 | 559   | 94     |
| `provinces`          | 4 584 provinces, and the lines between them                                           | 3 032 | 1 136 | –      |
| `lakes`, `ice`       | Lakes, salt lakes, reservoirs; glaciers and ice shelves                               | 1 548 | 232   | 21     |
| `rivers`             | Rivers, seasonal ones, canals, and lines through lakes (`lake-centerline`)            | 1 775 | 142   | 7      |
| `roads`, `ferries`   | Four classes of road; ferry routes by themselves                                      | 2 019 | 313   | –      |
| `rail`, `urban`      | Railways; built-up land                                                               | 4 317 | 201   | –      |
| `places`             | 7 342 towns with population, capitals by kind, and the area they lie in               | 98    | 18    | 5      |
| `seas`, `regions`    | Areas that only say where a name goes                                                 | 491   | 394   | 69     |
| `names`, `languages` | Names in Norwegian and English; in 25 other languages                                 | 1 120 | 1 168 | –      |

Sizes in kB, 21 MB in all. `names-50m` has the names of everything in the two coarser levels, `names-10m` those of the rest. What only the finest level needs has `-10m` in its file name, so that the web edition can keep the others for use without a network. Forest and heights come later as more files of the same kind.

### The coarser levels are made from the finest

Not from Natural Earth's own files for 1:50m and 1:110m, as 0071 assumed. Those have no disputed areas at 1:110m, and there Crimea is in Russia; at 1:50m 24 of ours are missing. Then a choice the user makes for an area would be lost when the map changes level. Made from the finest level, all three have the same areas, the same ids and the same rivers, and the map does not jump when the level changes while a view is chosen. Compared as pictures of the world and of Europe, they are as good to look at, with more of the Norwegian fjords.

Points go after Visvalingam (`thin.ts`): the one that spans the smallest triangle with its neighbours first. A point stays if another point lies in its triangle or if the line would fall on one that is there, so no line crosses another, no area is lost, and neighbours still share every point.

### Dividing the land

Every piece of land belongs to exactly one area, a country (`c:`) or a disputed area (`d:`), and to at most one province, which lies whole in one area. Natural Earth has countries, disputed areas and provinces as separate layers that lie over each other. `overlay.ts` lays them over each other in whole numbers on a grid of 10 000 000 steps round the globe (4 m), divides them where they cross, and gives every face its area and province. From that follow the shared borders, `between`, and the coast; none of Natural Earth's own border lines are drawn, only their kind is used (`border`, `ceasefire`, `unsettled`). Splinters between layers that do not meet exactly go to the neighbour with the longest side: 32 of 0.05 km² or more, the largest 11 km² of sea.

The grid is a cylinder, so 180° west and east are the same place, and the cuts that the source has in Russia, Fiji and Antarctica disappear by themselves. Rings have the area on their right, which is what d3-geo wants, whatever the source had. Straight lines along a parallel (the 49th) have points enough that they stay there when a globe is drawn.

TopoJSON's tools were considered: they share borders and make lines coarser, but do not lay layers over each other, keep lines from crossing, or know the date line.

### Ids

| Kind                         | Id                                                                                                                                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Countries                    | `c:` and the ISO 3166-1 code of three letters. Our own word in small letters for what has none (`c:akrotiri-dhekelia`), which can never be the same as a code                                                     |
| Disputed areas               | `d:` and our own word (`d:crimea`)                                                                                                                                                                                |
| Provinces                    | `s:` and Natural Earth's lasting number (`ne_id`), or our own word where we have joined several (`s:no-trondelag`)                                                                                                |
| Places, lakes, seas, regions | `p:`, `l:`, `m:`, `g:` and `ne_id`                                                                                                                                                                                |
| Rivers                       | `r:` and the lowest number among the lines that are one river: `rivernum` in Natural Earth's main file, `ne_id` in the ones for Europe, North America and Australia. A few whose number is shared have their name |
| Sets of borders              | `un`, later `eu`, and a country's id for a single state                                                                                                                                                           |

Not Wikidata's ids, which would survive a change of source: 2 % of the places, 6 % of the provinces and more than half of the lakes have none, some share one, and a dozen have a wrong one, which could then never be corrected. The Wikidata id is on the list beside ours, to find the same thing in another source by.

`sources/ids.tsv` lists all 20 154 that have been given out, with what they mean. The build stops if one is gone, is used for something else, or is new without being asked for (`--accept-ids`); a test holds the files against the list. An id whose thing is gone is marked retired and never used again.

**Dividing an area later.** Sets of borders can disagree about land that is one area today. Then:

1. A piece cut out of a country gets a new `d:` id, and the UN's set places it `of:` that country. The country keeps its id. Maps look as before until another set or placing is chosen.
2. When a `d:` area is divided, all the pieces get new ids. The old one is retired and written in `replaced` with the new ones, and what a user chose for the old one holds for each of them. The old id never comes to mean a part of what it was.

That is how the Kurils are two areas from the start (`d:iturup` and `d:southern-kurils`): the UN's map does not have them alike, though Natural Earth has them as one.

### Whose borders

The users decided (2026-12-26) that a map follows the borders recognized by the UN unless another set is chosen, that the user can change it for each area, and that there shall be more sets. Only the UN's is filled in now. **The UN has no list of recognized borders**, and says so of its own maps: they "do not imply the expression of any opinion whatsoever … concerning the delimitation of its frontiers or boundaries" ([Clear Map](https://geoservices.un.org/arcgis/rest/services/ClearMap_WebTopo/MapServer), read 2026-12-26). "Recognized by the UN" therefore means here, in this order:

1. what a resolution of the General Assembly or the Security Council says (Crimea is in Ukraine, [68/262](https://docs.un.org/en/A/RES/68/262); Mayotte in the Comoros, [49/18](https://docs.un.org/en/A/RES/49/18));
2. where none does, how the UN counts it in its statistics ([M49](https://unstats.un.org/unsd/methodology/m49/)) or draws it on its own map. The map has a status for each area, and "undetermined" is one of them (Abyei, Aksai Chin, Arunachal Pradesh, Jammu and Kashmir, three groups of islands and more);
3. where neither does, the state that holds it. That is one area, the Liancourt Rocks.

An area is `marked` only where the UN itself leaves it open, or where the line on its map goes right through it. 19 are. Where the UN's map has a dashed line, the border is `unsettled`.

With these placings applied, each of the 193 members and the two observer states is one country, and nothing else is, but for territories and what is marked. A test holds that.

`sources/areas.json` has for each area who holds it, who claims it, and for each set its placing, with a note, sources and the day they were read. **A new set is only additions there:** an entry in `recognitions`, and a placing for each area that it does not have as the UN has it. An area without one is placed as the UN has it. A set is complete or not there. The layer of land carries all of it but the notes (`standings()`), so a map can take along how every set places its areas; `disagreements()` gives the areas in a rectangle that the sets do not agree on.

Where the UN puts an area was looked up point by point in its map service, which gives the name and the status of a place. None of its geometry is used, since the terms do not allow it to be passed on: "Under no circumstances may the Data be used for commercial purposes", and access is "revocable and non-transferable" ([terms](https://developers.google.com/earth-engine/datasets/papers/BNDA_terms_of_use.pdf), read 2026-12-26).

**What is on the list:** the 99 areas of Natural Earth were gone through. In are those over about 1 000 km² where a state now presses its claim or there is a government of its own, the small islands known for their dispute, and what the UN has otherwise than Natural Earth. Leases, buffer zones, and settled and dormant cases are out; `leftOut` in the same file says why for each. Nagorno-Karabakh is out: Azerbaijan has held it since 2023. Donetsk, Luhansk, Zaporizhzhia and Kherson are in as whole regions, since that is what Russia claims, not with Natural Earth's front line of early 2022.

### Names

Bokmål is Wikidata's `nb`, else `mul` (the same in all languages), `no` and `nn`; Nynorsk is `nn`, else `mul`, and the reader then falls back to Bokmål and English. English is Wikidata's too, since Natural Earth's names of regions and seas are partly in the local language and in capitals. What stands after a name to tell places apart ("Sinop, Tyrkia") is cut off, and an item for the district round a town is not used for the town.

`sources/names.json` has 133 names of our own: the great rivers, which have no Wikidata id in Natural Earth, and seas, lakes, regions and towns that Wikidata lacks. Each has the page it is taken from, nearly all in Store norske leksikon. Twelve things point to something else in Wikidata and get only their plain name. The answers from Wikidata are kept in `sources/wikidata.tsv` with the date, since they change every day; `--refresh-names` asks again, at the ten requests a minute that Wikidata allows a program that does not say who runs it.

`sources/fixes.json` corrects the source: Norway has the 15 counties of 2024, and capitals that have moved are moved. In a country the UN does not count as one, the capital has its own class (`capital-alt`), and so has Jerusalem ([S/RES/478](<https://docs.un.org/en/S/RES/478(1980)>)).

### The files and the reader

`GMD1`, then raw deflate of a JSON header and blocks of whole numbers of varying length (`format.ts`). The browser's `DecompressionStream` unpacks them. Opening a layer reads and checks the list of items (under 70 ms at 1:10m in Node, with unpacking); an arc is read when it is asked for. So one file per layer is enough, without tiles.

- `openLayer(bytes)` gives the items with class, rank, box, `between`, the area they are `in`, population and `tint` (a number that no two neighbours share, also when a disputed area is given to one of them).
- `layer.inside(box)`, `layer.find(id)`, `layer.geometry(item, box?)` (GeoJSON for d3-geo, with only the pieces that meet the box), `layer.polygons(item)` and `layer.arc(ref)` for the shared arcs.
- `openNames(bytes)`, `nameIn(entry, language)`, and `searchNames(files, written)`, which finds "sorvest" and "Kiev" and gives a box to show: for a country its main part, so that France is in Europe. Palestine, Western Sahara and Taiwan have a name and a box, but no item of their own in the layer of land: their land is disputed areas, which `shownAs()` leads back to them.
- Every reader gives `{ok: false, problem}` for bytes that are not right, and never throws.

`files.ts` has a `new URL(…, import.meta.url)` per file, which Vite turns into an address of its own; importing it is what brings the files into a build. Tried with a small page: every file comes out by itself, and the script is 10 kB.

### Building again

`node scripts/build-data.ts` fetches the 21 source files (236 MB, not in the repository), each checked against its size and SHA-256 every time, and gives the same bytes every time; `--check` compares with what is in `data/`. Done with an empty folder, over the network, on 2026-12-26.

New dependencies, none of them in the program: [fflate](https://www.npmjs.com/package/fflate) 0.8.3 (MIT, already used by the file format) packs, since another version of Node's own zlib could give other bytes; [d3-geo](https://www.npmjs.com/package/d3-geo) 3.1.2 (ISC, 2026-11-03) and its types (MIT, 2026-07-31) let a test ask the library that will draw the areas whether they are the right way round.

## User behaviour

Decided by the users (fixed): the UN's borders are the default, each area can be changed, and there are more sets to choose from.

Claude's choices, to be changed when the users have seen the list:

1. The order of the UN's sources above. It puts Mayotte in the Comoros, Chagos in Mauritius, Kosovo in Serbia and Taiwan in China on a new map, and follows the UN's map for a few areas that another state holds (the Halaib Triangle, the Ilemi Triangle, Tiran and Sanafir, valleys in Bhutan, the ice field in Patagonia).
2. Which areas are on the list, and that small and dormant disputes are not.
3. The four regions of Ukraine that Russia claims are whole areas; the front is not shown.
4. The buffer zone on Cyprus is drawn with the Republic of Cyprus.
5. Jerusalem, Taipei, Pristina and Hargeisa do not have the class of a capital.
6. A search for a country shows its main part.
7. Norwegian spellings where Store norske leksikon has them, else the name as it is written there or in English.

## Known limitations

- The land is that of 2022. The front in Ukraine, the area Somaliland has lost since 2023, Israel's positions beyond the Golan line, and small exchanges of land since then are not in it.
- Provinces are partly older still: Norway is corrected, others (Morocco, Latvia, Greenland) are not. In some countries Natural Earth has districts, in others regions.
- Land that Natural Earth has in no country (2 795 islets, most under 2 km²) is left out.
- Some disputes are not in Natural Earth at all, such as Kafia Kingi between Sudan and South Sudan, and some of its areas are smaller than what is claimed (Ilemi, Kalapani).
- French Guiana, Svalbard and other parts far away have their country's id, and a name only as provinces.
- 1 145 of the 7 342 places and most small lakes and rivers have no Norwegian name and are shown with the English one.
- Rivers of the same name that do not touch in the data are several rivers, each with its id.

## Alternatives considered

- **Natural Earth's own coarser files, with the disputed areas cut into them:** two more overlays with borders that do not fit, for the sake of lines that are a little smoother.
- **Provinces that refer to the arcs of the land:** a third smaller, but the one file could not be read without the other.
- **One file per region:** the whole world opens in milliseconds, and a map near a corner would need four.
- **A placing for every area in every set:** a set would then have to be made again for each new area, and an error of omission would look like a decision. An area a set says nothing of is placed as the UN has it, and a set is not offered before it has been gone through.
