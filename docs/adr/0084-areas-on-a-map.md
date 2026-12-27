# 0084 Areas on a map

- Status: proposed
- Date: 2026-12-27
- Code: in `packages/extensions/map`: the area made of the world's data (`make/area.ts`, `make/rings.ts`, `shapes` in `make/world.ts`), the commands and the drawing tool (`areas-make.ts`), how a new area looks (`area-look.ts`), an area that a map cuts (`areas-cut.ts`), its pin (`pin.ts`, `on-map.ts`), lakes that are picked (`areas.ts`). In `packages/extensions/shape`: areas among other shapes (`areas.ts`), the name in one (`name.ts`, `name-commands.ts`), long runs (`nodes.ts`), the pen that closes (`pen-tool.ts`). In `packages/extension-api` (interface 2.10): `DrawnPoints.isArea`, `ElementTypeEditing.areaLook` with `AreaLook` and `AreaThere` (`element-editing.ts`), `areaGround` (`element-ops.ts`), `TextEditingService.edit` (`services.ts`), `SelectionMenuEntry.text` (`command.ts`). In `packages/editor`: the double click on a shape with a name and the part under a right click (`editor.ts`, `context-menu.ts`). In `packages/core`: `deepestPoint` (`model/middle.ts`, it was the map's), and plain values read in one pass (`ydoc/encode.ts`).
- Tests: `make/area.test.ts`, `make/area-on-map.test.ts` (how far from the border), `areas-cut.test.ts` and `area-look.test.ts` in the map package; `name.test.ts` in the shape package; `apps/web/src/areas-in-editor.test.ts`; `packages/format/src/maps.test.ts`; `tests/e2e/map-areas.spec.ts`.

## Context

A map can be coloured ([0078](0078-layers-colours-and-disputed-areas.md)), and what lies on it is fastened to the globe ([0082](0082-places-and-pins.md)). But a country's colour is a part of the map: it cannot be shown by itself in a presentation, moved, or put together with others to a realm that is not on any map today. This record is about countries, provinces, lakes and disputed areas as shapes of the user's own, about areas drawn on a map, and about a name in the middle of one.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### An area is a free shape

There is no new element type. An area is a free shape ([0053](0053-free-shapes.md)) with closed runs, so it has the fill, outline, points, export and presentation every shape has. Four things are new to it: how it is made, how it is pinned, how it looks when it is new, and its name.

### Made of the world's data

"Make a shape of …" takes what is picked on the map: countries, disputed areas, provinces and lakes. A name that is picked stands for what has it, and a town's for its country. The worker makes the shape (`make/area.ts`), from the map data and not from the map's own piece of it, so that it is whole when the map comes to show more.

- **What belongs to a country is what the map shows as belonging to it:** the set of borders the map follows, and the user's own choices, wherever on Earth it lies. A disputed area with a colour of its own is not a part, as it is not a part of the line round what is picked. What an area is called and to whom it belongs comes from the map data; nothing here has words of its own for it.
- **Several are one** without the borders between them. Every side that two of them have, one the one way and one the other, is taken out (`joined`). It is done by the sides and not by the data's shared arcs, since provinces are in files by region. Areas of different layers that lie beside each other are put together too. Where they lie over each other (a province, and a disputed area in it), they are one shape with two parts.
- **Always the finest data**, whatever level the map has. A map of a continent is made of the next level, whose points are among the finest one's; the area is then finer than the border under it, and still lies on it when the map shows less of the world.
- **At most 9 500 points.** A free shape can have 10 000; the rest is for the edge of the world. The points that matter least are left out by the distance they are from the line without them (Douglas and Peucker), and islands smaller than that. The map's own way, by the area a point spans, lets go of long, thin inlets: with as many points, the worst place on Norway's coast was seven times as far off (2.1 km against 0.3).
- **A point every degree at the least** on long, straight borders. The globe has the shortest way between two points, and a shape a straight line.
- **Without the fine data** (the web edition without a network, a Linux machine without the package), the area is made of the coarse data, and the user is told so. It is no error.

The command `insert-area` puts it on the map, as the one undo step. It takes any rings of places and knows nothing of countries. The areas of a map file are put in many at a time, by a command of their own ([0086](0086-importing-map-files.md)).

**The border and the outline.** Measured on maps 1 920 pixels wide (`make/area-on-map.test.ts`): how far the farthest point of the border in the map's data is from the area's outline.

| Map                                  | Data  | Pixels |
| ------------------------------------ | ----- | ------ |
| All of Norway (2 900 km across)      | 1:10m | 0.20   |
| The south of Norway (960 km)         | 1:10m | 0.60   |
| Egypt                                | 1:10m | 0.00   |
| Norway on a map of Europe (6 500 km) | 1:50m | 0.54   |
| Russia (8 900 km)                    | 1:50m | 0.50   |
| The world                            | 1:50m | 0.07   |

The map's own line, thinned for the screen, is itself up to 0.7 pixels from the border it stands for. Canada is the one country whose outline is more than half a pixel off on a map of itself (0.9), and so are the largest put together; the program then says that the outline has less detail than the map.

### The pin of an area

| Form                                    | For                                                                  |
| --------------------------------------- | -------------------------------------------------------------------- |
| `{runs: [[point, …], …], closed: true}` | An area: every run is a ring on the globe, holes the other way round |

- **The pin is the truth, as before** ([0082](0082-places-and-pins.md)): another view writes places and never pins. New is that the shape may have other runs than its pin. Where a map cuts the world open through an area (Russia, on a map of the world with Europe in its middle; Antarctica, round a pole), it is drawn as the pieces that makes, with points along the edge of the world (`areas-cut.ts`, by d3-geo). On a map that does not cut it, it is one again.
- A ring is taken as going round the smaller of the two areas it parts, whichever way it was drawn.
- The globe cuts nothing: a place behind it is drawn on its edge, as for other shapes, so that each point keeps its pin.
- When a point is moved by hand, the others keep their pins. If the area is then in pieces, the pieces are what it is from then on.

**Long runs are lists of numbers.** A run of more than 64 points, none with a handle, is stored as `[x, y, x, y, …]`, in a shape's `nodes` as in a pin, instead of an object for each point. That is a fifth smaller. With plain values read from the document in one pass and not three (`ydoc/encode.ts`), the command that moves five countries of so many points took a third of the time.

### How a new one looks

A type that fills a frame can say how areas drawn on it look (`areaLook`, interface 2.10). The map says: thin lines over a faint colour, so that what is under it is seen; the outline as wide as a border; and the colour that is used least by the areas beside it, and then by all. There are six colours for the light colour sets and six for the dark one, chosen so that no two look alike to the colour blind (at least 9 apart, CIE76, as [0078](0078-layers-colours-and-disputed-areas.md) measures it), and at least 3 to 1 against land, sea and forest. Each has its lines another way, so the colour is not the only thing that tells two areas apart, and none at 45 degrees, as the hatching of disputed areas is. The colours are written in the shape: they can be changed here without changing anybody's map.

A new area is put over the map and the areas that lie lowest, and under everything else: places, names, arrows.

### Drawn by hand

The map's panel has "Draw a territory" in both modes. It is the pen of [0053](0053-free-shapes.md), but it closes whatever is drawn, and shows the area as it will be. The pen itself (D, advanced mode) gives a closed shape on a map the same look and place; an open one stays a line. Both follow the borders, coasts and rivers of the map ([0085](0085-following-lines-on-a-map.md)).

### A name in the middle

A closed free shape can have a text (`name.ts`):

| Key           | Value                                          | Missing or null       |
| ------------- | ---------------------------------------------- | --------------------- |
| `text`        | Shared rich text, with a text box's attributes | The shape has no name |
| `textStyle`   | A text style ([0023](0023-text-styles.md))     | Body text             |
| `textScale`   | The style's size is multiplied by it           | 1                     |
| `textColor`   | The letters' colour                            | The style's           |
| `textOutline` | The line round the letters                     | None                  |

It stands in the middle of the largest circle that fits in the largest part, worked out from the outline when it is drawn. So nothing of where it stands is stored, two users who change the outline and the name do not disturb each other, and it is right when the map shows something else. Lines are broken only where the user breaks them. New areas have the text from the start, empty, so that two users who begin to write at the same time write in the same one.

Another kind of closed shape shows a name it was given as a free shape, but is not offered one: in a rectangle one expects the text to be broken to its width, and that is another thing.

### Interface 2.10

- `DrawnPoints.isArea`: every run is closed. `moveTo` may then be given any number of closed runs.
- `ElementTypeEditing.areaLook` and the helper `areaGround`.
- `TextEditingService.edit`: a command can begin the writing of a text, as Enter does.
- `SelectionMenuEntry.text`: an entry that names what it is for ("Make a shape of Norway").
- A right click on parts of an element (countries) picks the one under it, unless it is among those that are picked.
- A type that has both a tool for a double click and a text (`openTool`, `textPartAt`): the double click edits the text on its letters, and elsewhere opens the tool, where the mode has it.

## Measured

On one laptop that others used at the same time (a load of 12 to 26 on 16 processors), 2026-12-27, the development build, no window, 1 500 by 900 pixels. Norway, Canada, the United States and Russia with 9 500 points each, and Germany with 3 000, on a map of the world.

| What (Chromium)                                                                 | Milliseconds |
| ------------------------------------------------------------------------------- | ------------ |
| Making one, from the click until it is there                                    | 300 to 500   |
| Another view of the map: the command, with the five moved                       | 130 to 200   |
| Where the five go for each step while the view is chosen, least / median (Node) | 37 / 84      |
| Drawing a frame with the five, least / median                                   | 31 / 42      |
| The same without them                                                           | 9 / 13       |

Some 5 ms a frame for each country of so many points; half of it is the lines of the pattern. The countries of most maps have a third of the points or fewer. Points nearer each other than 0.3 pixels are not drawn, and a thin outline of so many points has no round corners.

## User behaviour (Claude's choices)

1. "Make a shape of …" is in the map's panel, in the menu of a right click, and in the command search. Several that are picked become one shape. One for each is made by making them one at a time.
2. In the menu it says which country it is for. A right click on a town's name is for its country.
3. When it is made with the selection tool, it is selected. With "Colour countries" the map stays selected, for the next country.
4. A lake is picked with a click where it is at least 24 pixels both ways; a smaller one is the country it lies in, as all lakes were before ([0078](0078-layers-colours-and-disputed-areas.md)). It can then be coloured too. A drag with the colouring tool passes over lakes.
5. The area is called what is picked is called, in the map's language, and has no name written in it until the user writes one: the map has the country's name already.
6. In quick mode a double click on an area writes its name. In advanced mode it opens the tool for its points, but for a double click on the letters. Enter writes the name in both.
7. New areas on a map are hatched. An ellipse or a rectangle drawn on a map is not: it may be the ground of a legend.
8. Two corners and Enter with "Draw a territory" is no area, and nothing is made.
9. The user is told that the outline is coarser than the map only when it can be seen on the map as it is, and only once, when it is made.

## Known limitations

- An area does not follow the map when its borders are chosen otherwise, or its data updated: it is a shape of its own.
- The outline of Norway was made with points for maps of about 600 km and up. Closer, it is seen to leave the border at the coast (3 pixels on a map 190 km across). Canada's does from about 6 000 km. Smaller countries have all their points.
- An area that was made before a map got details is coarser than the map ([0089](0089-details-for-a-map.md)). One made of a country on such a map has the map's own fine border, and is of what the map shows ([0090](0090-fine-borders.md)).
- A country is all of it: the shape of Norway reaches from Svalbard to Bouvet Island in the South Atlantic, and the box round it when it is selected goes far outside the map.
- Antarctica is the land; the shelves of ice are not in it, as they are not in the map's land.
- The Vatican is 75 by 130 metres in the map data, and so is the shape.
- An area that is dragged where the map cuts it in two is fastened in two pieces from then on, with a line where the cut was. One that is dragged off the edge of the world is fastened as one thing.
- Each country of 9 500 points makes the presentation some 350 kB larger before it is packed, and as much for each view that can be undone.
- Between its points, an area the user has drawn has straight sides: only what is made of the map data, or follows its lines ([0085](0085-following-lines-on-a-map.md)), has points enough to follow the globe.
- The name cannot be moved from the middle, and has no bold or italic of its own for single words; the text style and the field for the line round it have to do.
- A name written in an area of a country can lie on the map's own name of that country, which the user hides ([0080](0080-names-on-a-map.md)).
- The name is not in a PDF's hidden text ([0038](0038-pdf-export.md)).
- Two users who make an area of the same country at the same time get two.

## Alternatives considered

- **An element type for areas:** it would need everything free shapes have, and could not be edited as one.
- **From the map's own data:** at hand at once, but cut at the edge of the map, and as coarse as the map is.
- **As many points as the map needs now:** a smaller file, but the area would leave the border as soon as the map showed less of the world.
- **One run in the shape for each in the pin, always:** then an area that is cut would have a line across the map, or be fastened as one thing, as before.
- **Winding decides what is inside:** right for the map data and for half of what people draw.
- **A colour from the presentation's palette:** the first ones are often the background's and the text's, and nothing says that two of them differ on a map.
- **The name's place stored:** wrong as soon as another user moved a point, or the map showed something else.
