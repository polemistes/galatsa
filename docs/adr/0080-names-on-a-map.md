# 0080 Names on a map

- Status: proposed
- Date: 2026-12-27
- Code: `packages/extensions/map`, the viewing part: how wide letters are and where a name is broken over lines (`letters.ts`, `letter-widths.data.ts`), the land as squares (`ground.ts`), finding room (`place-names.ts`), which names a map has and how large (`names-on-map.ts`), drawing them (`draw-names.ts`); in the editing part the names as parts that are picked (`name-parts.ts`), the commands (`name-commands.ts`), the part of the panel (`NamesSection.svelte`, `names-panel.ts`, rows in `layer-list.ts`), names in another language (`derive.ts`); the table of letter widths is made by `scripts/letter-widths.ts`; in `packages/extension-api` (interface 2.7): `TextDrawOptions` for `DrawContext.drawText` (`draw.ts`), `ElementTypeView.texts` with `DrawnText` (`element-type.ts`), `PartPicking.move` with `PartMoving` (`element-editing.ts`); in `packages/renderer`: a text drawn in another size than it was laid out in, with a line round its letters (`draw-context.ts`, `svg-canvas.ts`), and that line as a picture (`outlines.ts`); in `packages/extensions/select`: parts that are dragged and moved with the arrow keys (`parts.ts`, `tool.ts`); in `packages/player`: the fonts of texts that are in assets (`standalone/fonts-used.ts`).
- Tests: `letters.test.ts` and `names.test.ts` in the map package (on the real map data); "the names on a map" in `apps/web/src/maps-in-editor.test.ts`; `scripts/lib/letter-widths.test.ts`; `text-options.test.ts` and `outlines.test.ts` in the renderer; `tests/e2e/map-names.spec.ts`, the pictures of `map-visual.spec.ts`, and names in the exports of `export-html.spec.ts` and `export-svg.spec.ts`.

## Context

A map had shapes and colours ([0078](0078-layers-colours-and-disputed-areas.md)) and not a word on it. The users asked for countries, seas, towns and mountains with their Norwegian names, and for a map to keep the language it was made in, with a choice for each map; where there is no Norwegian name, the English one is written. Every map already carries its names in Bokmål, Nynorsk and English ([0073](0073-the-map-element.md)).

A map must look the same in every browser and in every export, and like an atlas. It is not a list of search results: what does not fit is left out, and what is there does not jump about.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### The same everywhere: nothing is measured

Which names there is room for follows from how wide they are, and browsers do not agree on that to the last pixel. So widths come from **a table of the letters of the program's own fonts**, made when the program is made from the font files themselves (Latin with all its accents, Greek and Cyrillic; 15 kB for the four faces used). A test fails when the fonts change and the table does not. A letter that is in none of the fonts is taken to be as wide as such letters are.

Room is found in **line units**, pixels on a map of 1 920 by 1 080. A map of any size, near or far, has the same names at the same places; the camera changes nothing. Each line of a name is laid out by itself, wider than it can be, and held at its start, its middle or its end, as a chart's texts ([0050](0050-charts.md)), so no place depends on what a browser measures.

A name is as large on the map whatever the camera does, as every text on the canvas is. Names too small to read on the screen (under five pixels) are not drawn, nor the towns they are the names of.

### Finding room

What is to have a name comes in order: countries, the largest first; seas; capitals and towns, the most important first; small islands and states; then the layers that are off in most maps. Each gets the best place that is free, or none. **Layers that are off by default come last, so turning one on never moves what was there.**

- **A country** has its name on the largest piece of all that is shown as it: the land is made into squares of six line units, a disputed area counted where the borders the map follows have it. The place that has most of the name on the country itself, near its middle, is the best; water beside it is better than a neighbour. The name is broken over up to three lines, and written smaller where it then fits better. A state too small for that has its name beside it, as a town has. A map of a small area (under some 290 km) that is all in one country does not have its name, which would lie across a town and say nothing ([0090](0090-fine-borders.md)).
- **A disputed area** that is shown as part of a country has no name. One that stands alone has the name the list of disputed areas gives it, as a country; a hatched one has it in lighter letters. Two areas that are one country when they stand alone have its name once.
- **A sea** has its name on water only, no further from its middle than its own room; the wider the sea, the larger.
- **A town** is no nearer another than 70 line units, but for the capitals, so that towns are spread over the land as in an atlas and not in heaps where many live; a map with more towns has them nearer each other. It has its name at one of eight places beside its symbol, best to the right. All on land or all on water is better than over the coast, and its own country better than the next. A town whose name has no place is not shown at all.
- **Mountains and landscapes** go across what is there. One that all of the map lies in is left out, and one with the name of a country or a town that is there already. Continents are named only where countries are not.
- **Rivers and lakes** have theirs beside them, level: the renderer writes no text along a line.

**Hidden is hidden, and nothing comes in its place.** Were the room given to the next, hiding one name would bring another.

**What the user has moved or rewritten keeps its place**, whatever else is turned on, and only what is in the way of it finds another place or is left out. The rest do not move. `names/<id>/move` is therefore counted from where the name is at home, to the right of the town, about the middle of anything else, and not from where the program last put it. It is in the size of the name, so a map with larger letters looks the same. So do the map's source and its scale, where they are shown ([0087](0087-drawing-fine-maps.md)).

### Languages

**Room is kept for the name in Bokmål, Nynorsk and English at once**, the widest of the three. A change between them moves nothing, and shows the same towns; and it makes no new data, since every map has all three. The cost is a town or two less than one language alone would have room for.

Another language is fetched: the editor makes the map's data again with the names in that language too ([0074](0074-inserting-a-map.md)), and the map is seen as it was meanwhile, with English names. `cut.language` says which language that is, so that a map that came without it is seen to lack it. Nothing waits for it, and nothing else of the map changes. Where the finest map data is not to be had, the lines are not made coarser for the sake of the names: the program says why ([0081](0081-map-data-in-the-editions.md)) and tries again. A map that was made of the coarse data already gets the names from it too. A name longer than there is room for gets another place, or smaller letters, down to seven tenths; a town that is still too long is written in English, **so the towns are the same in every language**.

Offered are the fifteen other languages of the map data whose letters are in the program's fonts and are read from left to right. Arabic, Bengali, Chinese, Hebrew, Hindi, Japanese, Korean, Persian and Urdu are in the data and not offered: they would be drawn in whatever font each machine has, or none.

### How they look

Countries in bold, towns, provinces and hatched areas in plain letters, mountains and landscapes in italics, all of Noto Sans; whatever is water in the italics of Noto Serif, in the water's colour. Names are in five sizes, 14 to 37 line units, so that it can be seen what is large and what is not. Capitals have a ring with a dot, other towns a dot that is larger the more important they are. The colours are the colour sets' ([0078](0078-layers-colours-and-disputed-areas.md)), which can be read on every surface of theirs; the test now also has names of towns over the sea, and lakes' names on land.

**A thin line round the letters parts them from what is under them** (roads, borders, hatching, and the forest and relief of the topography). It has the colour the name stands on: the sea's, the ice's, the country's own. On an even ground it is not seen, and on open sea it is not drawn. Where the user has given a country a colour the letters cannot be read on (less than 4.5 to 1), the line has the colour set's own land, or white, and the name can be read all the same.

The renderer draws it (`TextDrawOptions.outline`) with the canvas's `strokeText` under the letters, the same way in the player, PNG and PDF; in an SVG it is a text with a stroke under the one with the letters, marked as not to be read out. It is the dearest part of the names: while the camera zooms, a browser makes the line round each letter anew in every frame, ten times as slowly as the letter itself. So on screen **the line is a picture** (`outlines.ts`), made up to twice as large as it is drawn, and used while the size goes down to half. The letters over it are always drawn as letters. The size a picture is made at follows from the size on screen alone, so the same view is always the same; each name has its own steps, or all of them would come to the next one in the same frame. Letters over 64 device pixels have the line itself, and so has every export.

Names come in few sizes, and one with a line is not stretched to the width of its layout where it is within a hundredth of it: a letter is then made once for all the names it is in.

`TextDrawOptions.scale` draws a layout in another size than it was made in: the 150 names of a map are laid out once, and not again while a corner of the map is dragged.

### The fonts of an exported page

`fontsUsed` finds the fonts a page needs by drawing every element without its assets, and so saw no names. A type can now say **every text it draws that is in an asset** (`ElementTypeView.texts`); it is asked again when what it asked for has been read. A map gives all its names, also those too small to be seen at the size it has.

### Names as parts

A name is a part of the map as a country is (`PartPicking`): `name/c:NOR` beside `c:NOR`. A click on the map that is selected takes the name before the land under it; the tool that colours countries does not see the names. New in the interface is that a part can be moved (`PartPicking.move`): a drag of one that is picked, and the arrow keys, move the names; a drag of anything else moves the map as before. Delete hides names, and takes the colours from areas.

"Make it a place of its own" for a town is in [0082](0082-places-and-pins.md): `names/<id>/hide` takes the town's symbol away with its name, so that the place can stand there instead.

### The panel

A part of its own over the layers, folded out: the language; countries, seas, towns and mountains on and off; how many towns; the size of all names at once; and a list of the names on the map, for the keyboard. In advanced mode provinces, lakes and rivers, the other languages, and a colour and a size for each layer. A name that is picked is written in another way in a field over them.

## Measured

On one laptop that others used at the same time, 2026-12-27, no window and no graphics card, 1 280 by 720 (`apps/web/map.html`).

Milliseconds a frame took, the median and what 95 % of the frames were within, for the map of Europe in `atlas` with relief and forest, drawn with and without names in turn, the best of five to eight rounds. The machine was never quiet (a load of 5 to 13), and alone it does better; the difference between the rows is what the names cost.

|                      | whole map | in, 1 to 30 times |
| -------------------- | --------- | ----------------- |
| Chromium, with names | 9.3 / 9.9 | 4.8 / 9.2         |
| Chromium, without    | 6.3 / 7.2 | 2.5 / 6.4         |
| Firefox, with names  | 37 / 40   | 18 / 40           |
| Firefox, without     | 32 / 35   | 12 / 32           |

The goal is 95 % within 16.7 ms in Chromium and 33 in Firefox. **Europe in Firefox does not keep it on this machine as busy as it was, and hardly without names**; the same map in `political`, which has no relief, does (28 and 30 with names). The names cost 3 ms in Chromium and 5 to 8 in Firefox, most of it the letters, which have a new size in each frame while the camera zooms. With the lines round them drawn anew in each frame they cost 28 ms in the part of the flight where the most names are seen (1 to 2 times), and 8 to 10 with pictures of the lines. The first frame at a zoom the camera jumps to takes 15 to 35 ms more, once.

Finding room for the names of Europe takes about 45 ms the first time and 8 to 15 when something is changed (Node), and is done once for each map, not in a frame.

## User behaviour (Claude's choices)

1. Mountains and landscapes are on in `atlas` and off in the other sets; only the largest are named.
2. Provinces, lakes and rivers are not named until they are turned on.
3. A click on a name takes the name, not the country. To pick the country, click beside it, or use "Colour countries".
4. A name must be picked before it can be dragged; else the drag moves the map.
5. Hiding a town's name takes its symbol away too, and no other name comes in its place.
6. A name the user moves pushes others away; a town whose symbol it covers is not shown meanwhile.
7. A name written in other words stays so in every language, until it is put back.
8. "How many towns" goes from an eighth to eight times what the scale has room for, and what does not fit is left out also then.
9. Capitals are shown a little before other towns of the same importance, with a symbol of their own.
10. A map a presentation already had gets its names when it is opened. Nothing is written for it.
11. Where a set of borders has a claim in Antarctica as part of a country, the country's name is written there.

## Known limitations

- Rivers' names are level, not along the river. Names are not set wide, nor bent over a large country.
- Nine languages of the map data are not offered (above).
- Names are written in the program's own fonts only, not in one the user has added; a town made a place of its own will have any font.
- The names are not in a PDF's hidden text, which has only the text boxes ([0038](0038-pdf-export.md)).
- Where the data has no Norwegian name, the English one stands among the Norwegian ("Stavropol Upland").
- Two states that are islets a few pixels wide side by side may leave one of them without a name.
- A long name over a small country covers a part of its neighbours.
- While a map's area is moved about in, it has no names; they come when it stands still, first those of the coarser data.

## Alternatives considered

- **The place of each name stored in the map's data:** everything that changes a name's room (a layer, a size, a border) would have to write all of them, and two users would write over each other.
- **More names as the camera flies in,** as on a web map: the audience would see what the presenter did not choose.
- **Names that get smaller beside the map as the camera flies in,** as lines do ([0073](0073-the-map-element.md)): a name that was moved, and what the user has placed beside it, would come apart.
- **The best places for all names together** instead of one after another: a small change would move many.
- **The outline as eight copies of the letters around them:** no change of the renderer, but nine texts in an SVG for each name.
- **Drawing with map data and a scale without end to find the fonts:** hundreds of thousands of points for a few words.
