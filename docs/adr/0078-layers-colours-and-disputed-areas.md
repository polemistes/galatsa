# 0078 Layers, colours and disputed areas of a map

- Status: proposed
- Date: 2026-12-26
- Code: `packages/extensions/map`: the colour sets (`theme.ts`), whose borders are drawn, the hatching and the order of the coast (`draw.ts`), `ALL_MARKED` (`model.ts`); in the editing part the commands (`style.ts`, `last-map.ts`), what the sets of borders disagree on (`disputes.ts`), the area at a point and the line round it (`areas.ts`), the tool (`areas-tool.ts`), the panel (`MapPanel.svelte`, `map-panel.ts`), the table of layers (`layer-list.ts`) and the small maps (`small-map.ts`); in `packages/extension-api` (interface 2.6): `ElementTypeEditing.picking` with `PartPicking` (`element-editing.ts`), `PartSelection.parts` and `.frame`, the `decoded` service and `SceneQuery.shown` (`services.ts`), `pickableIn`, `partOf`, `pickPart` and `pickedParts` (`element-ops.ts`), `PanelDefinition.first` (`panel.ts`); in `packages/editor`: the services (`services.ts`), a double click on a part (`editor.ts`), panels over the properties and `PanelProps.Control` (`ui/panels.ts`, `ui/Panels.svelte`, `ui/PanelControl.svelte`), the picker's kinds on two lines (`ui/ColorPicker.svelte`); in `packages/extensions/select`: parts picked by the selection tool (`tool.ts`, `parts.ts`).
- Tests: `theme.test.ts`, `disputes.test.ts`, `areas.test.ts` in the map package; "how a map looks" in `apps/web/src/maps-in-editor.test.ts`; `tests/e2e/map-style.spec.ts`; the pictures of the sets in `tests/e2e/map-visual.spec.ts`.

## Context

A map could be made and its area chosen ([0074](0074-inserting-a-map.md)), and looked one way. The users asked for colouring, for sea, forest and towns each by itself, and for disputed areas. They decided that a map follows the borders the United Nations recognize unless the user says otherwise, with a choice for each area; that there are more sets of borders, after who recognizes them; and that this choice only comes up where a map shows an area whose borders are disputed. The sets, with a source for each, are in the map data ([0072](0072-the-map-data-package.md)), and every set's placing of the areas on a map is in the map's own data, so all of this can be chosen without the world's.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### The data

As [0071](0071-map-data-and-the-map-element.md) has it: `theme`, `layers`, `areas`, `recognition`, `disputed`. One value is new:

- **`recognition: "marked"`**: no set is followed; every disputed area is marked (hatched, with a dashed border). The plan would have written `"marked"` for each area in `disputed`. Then the areas that come into the map when its view is changed would not be marked, nor those of the next map. A choice for one area still goes before it. It cannot be the id of a set: those are `"un"`, `"eu"` and countries' ids.

What two users can change apart from each other is an entry of its own in one of the four shared maps, so both changes stay. The colour set, the set of borders and one property of one layer are one value each: one of the two holds for both users.

### Colour sets

A map says only which set it has and what the user has changed. **The colours of a set never change once it is released; a new look gets a new name.** The names are part of the file format:

| Name        | What it is for                                               | Off in it, beside what is off in all         |
| ----------- | ------------------------------------------------------------ | -------------------------------------------- |
| `atlas`     | Muted colours of nature: what a new map has                  |                                              |
| `political` | Each country its own colour                                  | Forest, built-up land, ice, roads, relief    |
| `plain`     | Light land and sea, thin borders: something else is the news | Forest, built-up land, rivers, roads, relief |
| `dark`      | Light lines and names on dark land                           |                                              |

On a map of a small area, under some 290 km wide, every set has built-up land, rivers and roads ([0087](0087-drawing-fine-maps.md)). Off in all: ferries, railways, provinces, the grid, the scale. All of Europe with provinces is drawn too slowly ([0073](0073-the-map-element.md)).

Each set also has the colour of the forest, and eight colours for the bands of height ([0079](0079-map-topography.md)), and the names' colours, which come with the names. What was held to (`theme.test.ts`):

- **Names can be read on every surface,** 4.5 to 1, what [WCAG asks of ordinary text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html): on land, forest, built-up land, ice, each country's colour and each band of height; names on water on the water, and rivers' on land and in forest.
- **No two countries' colours look the same to anybody.** The map data gives neighbours different numbers, always the same for a country, so two maps agree. The colours were searched for by a script, with the three kinds of colour blindness [simulated](https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html), and then chosen by eye: at the least 9 apart (CIE76; 2 can just be told apart), 5 in `plain`, which is meant to be quiet.
- **Nothing rests on colour alone:** what is disputed is hatched and has a dashed border; countries have a border between them.

**Choosing a set takes away the colours the user gave the layers**, and "a colour for each country", in the same step; what is turned off, widths and dashes stay, and so do the colours of single countries.

**The coast is drawn under the ice**, not over the borders as before. In Antarctica the ice goes on over the sea, and the line where the land ends lay across the white like a border. What is left of it is the outer edge.

**The hatching is hatching on a small map too.** Its lines keep their place on the map, but every other one is left out until they are at least seven device pixels apart (and one is put in between from 56). The renderer draws a finer pattern as its average colour ([0059](0059-palette-colours-and-patterns.md)), which on a map 600 pixels wide told nobody that the area is disputed. It is drawn at 60 %, so that what is under it can be read.

### Picking a country

Interface 2.6 lets a type have **parts that are picked one by one** (`ElementTypeEditing.picking`): the part at a point, how the picked ones are shown, and what Delete does with them. The selection tool does the rest, as a click in an open table goes to its cells: a click on the element that is selected already picks the part there, Shift one more or one less, a drag moves the element as ever. The background a frame is filled with counts as the frame. A double click on a map picks as well: the first of the two selected it, where an empty frame would get a text. Escape lets go of the parts first, and Delete is for them and never for the map. Since [0080](0080-names-on-a-map.md) names are parts too, and can be dragged.

The parts are in the `parts` service, with a list (`parts`) beside the range that table cells have, and the frame that is selected meanwhile (`frame`).

**What is at a point** is read from the map's own data at full detail: the province where provinces are shown, else the disputed area or the country. A lake is the country it lies in, but for a large one ([0084](0084-areas-on-a-map.md)). Islands no larger than eight pixels are taken from eight pixels away. The line round what is picked is round all that the colour is for: a country with the disputed areas that are shown as part of it, but for those that have a colour of their own.

"Colour countries" is a tool that does the same with every click, also through what lies on the map; a drag picks all it passes. All areas can also be chosen from a list in the panel, for the keyboard and for what is too small to hit.

A map with details from OpenStreetMap has its countries, borders and disputed areas in the same form since [0090](0090-fine-borders.md), so all of this goes for it too.

### The panel

A map has a panel of its own over the properties, not fields among them: the layers are a table with a box and a colour at the same place in each row, which a list of fields cannot be. The properties of its frame come after it. `PanelDefinition.first` puts it there, and `PanelProps.Control` gives it the program's own controls.

- **Layers** (`layer-list.ts`): one row for each, with what else can be set under it in advanced mode. A new layer is a new row. Forest, height colours and relief came with [0079](0079-map-topography.md).
- **The colour sets** are small pictures of the user's own map, from the same scene the map is drawn from.
- **What is worked out from a map's data** (which sets disagree, on what) is kept with the data and not worked out at each change.
- Several selected maps are changed together.

The values are read as the map is drawn now (`SceneQuery.shown`), so a map opened with old data ([0074](0074-inserting-a-map.md)) is described by what is seen.

### Borders

The part about borders is there when a disputed area is on the map. In it:

- **"Borders as recognized by"**, only when some set has one of these areas otherwise than the United Nations (the users' rule). It lists those sets alone: the UN, the EU, the USA and Norway; under a heading the parties to these very conflicts; under another the rest. A set that was taken over from another map stays in the list while it is followed.
- Folded under it, in one line each: the sets that are known to have all of these areas as the UN does, and those no source was found for on all of them. Of the latter nothing else is said.
- **"Show every disputed territory hatched"**, which goes back to the set there was.
- The areas the sets do not agree on, those that take most of the map first; a click picks one.
- The areas the user has chosen for, with "Remove your changes". The set is then listed as "with your changes".

**For one disputed area** the panel says who holds it and who claims it, and offers to show it as part of any country that holds it, claims it, or that some set has it in (the only way Antarctica is offered for the claims there); as an area of its own; or as disputed. Each choice says which sets have it so. No text says that one of them is right. Where the set that is followed has no source for the area, the panel says so and that the UN is followed there. A choice that is what the set has is stored as no choice, so that the area follows the set again.

**Two maps in a presentation do not contradict each other:** a new map takes over the set of borders and the colour set of the map the user worked with last, or of the last one there is.

## Measured

On one laptop that others used at the same time (load 7 to 20 on 16 processors), 2026-12-26, no window and no graphics card, 1 280 by 720 (`apps/web/map.html`, the page of [0073](0073-the-map-element.md)); milliseconds in `render()`, median / 95 %. The targets of [0004](0004-rendering-engine.md) are 16.7 and 33 for 95 % of the frames.

| Europe, all of it / in, from 1 to 30 times | Chromium              | Firefox               |
| ------------------------------------------ | --------------------- | --------------------- |
| `atlas`                                    | 8.2 / 10.7; 2.5 / 8.0 | 22 / 25; 9 / 21       |
| `political`                                | 6.4 / 10.5; 2.2 / 6.0 | 15 / 20; 6 / 19       |
| `plain`                                    | 7.9 / 10.3; 1.8 / 6.0 | 12 / 16; 5 / 13       |
| `dark`                                     | 6.2 / 7.6; 2.1 / 6.5  | 22 / 27; 9 / 22       |
| `atlas`, every disputed area marked        | 6.7 / 8.1; 2.1 / 6.1  | 25 / 32; 9 / 23       |
| 1 000 km with every layer on               | 1.8 / 2.4; 0.8 / 1.8  | not in a quiet moment |

In the same program a change (a colour set, a layer, a country's colour, a set of borders, a country picked) on a map of Europe takes 46 to 55 ms in Chromium and 65 to 83 in Firefox, from the command to the next frame, with the panel open and its small maps drawn again (development build, median of seven). With the machine busier the numbers in Firefox were twice as high.

## User behaviour (Claude's choices)

1. A new map takes over the colour set of the one before, as well as its borders. The colours of single layers and countries it does not.
2. A click on a map that is not selected selects it; the next picks a country. A double click does both.
3. A click on a disputed area picks that area, also where it is shown as part of a country; "Choose all of …" is beside it. A colour is for what is outlined.
4. A lake is not picked: the country under it is. Since [0084](0084-areas-on-a-map.md) one of at least 24 pixels both ways is.
5. Where provinces are shown, a click picks the province.
6. Delete takes the colour from the areas that are picked and never deletes the map meanwhile.
7. Choosing a colour set keeps what the user turned on and off, and the colours of countries.
8. The first eight colours for a country are the presentation's palette, and follow it.
9. Patterns for countries are in advanced mode, as patterns are elsewhere.
10. The panel stands over the position and the frame's properties, with the layers folded out; whether they are folded is remembered.
11. Ferries and railways are off in all four sets, and can be turned on in quick mode. Provinces, the coast, the grid and the disputed border's line are advanced.
12. A set of borders is left out of the choice where it has nothing else to say than the UN, even when the user looks for it; the line below says why.

## Known limitations

- What is picked is not shown on a map that is turned, and a click there picks nothing. Only a map without a frame can be turned. The list works.
- A country no larger than a pixel or two inside another (the Vatican) is hard to hit; it is in the list.
- The source of each placing is in the map data's own files, not in the map: the panel does not link to them.
- A map a set was taken over to, that shows nothing the set has an opinion on, says so nowhere: the set is followed again when the map's area is changed to a place where it has.
- Two users who give a map a colour set and a layer a colour at the same time get both: the colour stands over the new set.
- Lines of the hatching come and go as the camera flies in or out past a doubling.
- In `political`, whose ice is off, Antarctica is the land without the shelves of ice.
- The small maps leave out rivers, roads and what the user has coloured.

## Alternatives considered

- **Fields in the properties panel** (`properties`), with a way to put two on one line: a new layer would be three to five fields, and the areas, the borders and the sets would each need a control of a new kind.
- **`"marked"` for each area in `disputed`:** see "The data".
- **A list of ready colours for countries instead of the palette:** the colours of the presentation belong to it, and a set's own colours are there with "a colour for each country".
- **A colour for a disputed area shown as part of a country colours the whole country:** what is coloured would not be what was clicked.
