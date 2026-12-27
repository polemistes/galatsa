# 0082 Places, and what lies on a map

- Status: proposed
- Date: 2026-12-27
- Code: in `packages/extensions/map`: the pin and the way between the globe and a map (`pin.ts`), what lies on a map and where pins put it (`on-map.ts`), the work after a command (`follow.ts`), "Loosen from the map" and "Fasten to the map" (`pin-commands.ts`); the place: its data, where its name stands and its drawing (`place.ts`), its symbols (`symbols.ts`), commands, properties and editing (`place-commands.ts`), handles (`place-handles.ts`), the tool (`place-tool.ts`) and its panel (`PlacePanel.svelte`, `place-search.ts`, `coordinates.ts`); what lies on the map drawn while its view is chosen (`chooser.ts`); the search field shared by two panels (`SearchField.svelte`). In `packages/extension-api` (interface 2.8): `AfterCommand.stage`, `CommandDone` and `ElementsThen` (`command.ts`), `ElementTypeEditing.points` with `ElementPoints`, `DrawnPoints` and `PlacedElement`, `TextEditTarget.optional` (`element-editing.ts`), `outOfBox`, `intoBox` and `mapDrawnPoint` (`placed.ts`). In `packages/extensions/shape` (`points.ts`, `connect.ts`) and `freehand` (`points.ts`): the points of lines, free shapes and strokes. In `packages/core`: `yLookupBefore` (`ydoc/snapshot.ts`), and `contentBounds` stops at the edge of a frame that cuts off what is in it (`model/route.ts`, `clipsContent` in `model/resolve.ts`).
- Tests: `apps/web/src/pins-in-editor.test.ts` (any commands, several users, each rule below, with the program's extensions); `pin.test.ts`, `place.test.ts` and `coordinates.test.ts` in the map package; "runs in stages" in `packages/extension-api/src/command.test.ts`; `packages/format/src/maps.test.ts`; `tests/e2e/map-places.spec.ts`.

## Context

[0071](0071-map-data-and-the-map-element.md) decided that what is laid on a map is ordinary elements in the map's frame, that each has a pin that says where on Earth it belongs, and that its place is worked out from the pin and stored. A map can now be made, coloured and named, but what lies on it stayed where it was in the frame when the map showed another part of the world ([0074](0074-inserting-a-map.md)).

The pin decides where everything on a map ends up, also when two users work at the same time and when something is undone. What must not happen is that somebody's work is lost by it: a town that is at the wrong place, with nothing left that says where it was put.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### The pin

The `ext` slot `galatsa.map.pin`, one JSON value (`pin.ts`):

| Form                               | For                                                                                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{at: [lon, lat]}`                 | An element as a whole: the middle of its box. It keeps its size and turn                                                                                                                       |
| `{top: [lon, lat]}`                | The same for one whose height follows what is in it (a text, a table): the middle of the upper edge of its unturned box                                                                        |
| `{ends: [[lon, lat], [lon, lat]]}` | A line or an arrow drawn between two ends                                                                                                                                                      |
| `{runs: [[point, …], …]}`          | A free shape, a curved arrow, a front line, a stroke drawn by hand: every point. `[lon, lat]`, or with handles `[lon, lat, inLon, inLat, outLon, outLat]`, null for a handle that is not there |
| `{runs: […], closed: true}`        | An area: every run is a ring on the globe ([0084](0084-areas-on-a-map.md))                                                                                                                     |
| `{off: true}`                      | The user has loosened it from the map                                                                                                                                                          |
| `{away: true}`                     | It was put where the map shows nothing of the Earth (a corner beside the world), and stays there as a loosened one does, until it is moved                                                     |

A value of a form this version does not know is left alone, and so is the element. Degrees have ten decimals, a hundredth of a millimetre on the ground. A run of more than 64 points, none with a handle, is one list, `[lon, lat, lon, lat, …]` ([0084](0084-areas-on-a-map.md)).

**What 0071 had otherwise:**

- **There is no `view` in a pin.** It was to be the id of the view the place was worked out for, so that a pin left over from a merge would be known. Written at every change of the view, it would make that change a write to every pin, and one of two users would lose a place the other had just moved. Not written then, it says nothing. Nor is it enough: the size of the frame decides the place too, and another user may have changed that. Whether an element stands where its pin says is worked out instead, from the map as it is.
- **`top`.** A text grows downwards while it is typed in, outside any command. Pinned by its middle, it would be moved up by the next command.
- **`away`.** Without it, a title in the corner of a map of the world would be pinned to the Canary Islands when the map came to show Europe.
- A stroke drawn by hand is pinned point by point too, as a free shape is: it is mostly a border or a route.

### The pin is the truth

After every command, in its undo step, in this order:

1. **The map gets all of its frame** ([0074](0074-inserting-a-map.md)).
2. **What the command did not itself move on the map goes where its pin says.** Whatever put it elsewhere: another view, another size of the frame, an undo, another user. Only its place is written, and its pin is not. What never had a pin, in a presentation from before there were pins, gets one from where it was _before_ the command.
3. **Lines are put back on what they are fastened to** ([0063](0063-lines-fastened-to-elements.md)).
4. **What the command moved on the map, what is new on it, and what followed in step 3 is pinned where it now is.** What no longer lies on a map loses its pin.

"Moved on the map" is what differs between a town the user dragged and one that has another number for its place since the frame's left side was dragged, or since all of it was made larger. So before and after the command are compared, in the frame and on the plane the globe is laid out on: standing still in either is standing still (`areStill`). What came to the map in the command (new, pasted, dropped on it) counts as moved, so **a copy lands where it is pasted**, not at the same place on Earth; what came _with_ its map, in a copy of all of it, keeps its pin.

**Why this holds for several users.** A change of the view writes places and never pins. A move or an insertion writes both, together. Two users who move the same element write the same two keys, so one of them has both. Whatever is merged, each pin is then what somebody last meant, and step 2 puts the element there. The places in the document can be wrong for a while, since receiving a change writes nothing ([0074](0074-inserting-a-map.md)); **the next command puts them right, whatever it is and wherever**, as the first command after a presentation is opened looks over all its maps.

**A place does not move because it is made larger.** By a number in the panel, whose corner stays where it is, or by the corner of several that are selected, which would move them apart, each grows about its middle. Its name grows with it where it is scaled with the map or with others (`fitSize`), as the map's own names do.

**Points are compared one by one.** When a point of a free shape is dragged, the others keep their pins to the last decimal, also those behind the globe. An end that is fastened to something that is there follows it, and not its pin, which is then the middle of what it is fastened to. The end of a line whose element is deleted stays where it is, and is pinned there.

### What lies on a map

All that is in the map's frame, but for what is used as a background.

- **A group is what is in it:** each member has its own pin, and moving the group moves them all.
- **A frame inside the map's frame is one thing where it can be seen** (it draws a fill or an outline, or cuts off what is in it): a card with a picture and a text must not come apart. Its middle is pinned, and what is in it has no pins. One that cannot be seen only holds things together, as a group does, and each thing in it is pinned. 0071 had everything pinned.
- **The nearest map** counts: what lies on a small map in the corner of another belongs to the small one, and the small one, as a thing, to the large.
- **What is locked follows too.** Locking keeps it from being moved by hand; a town is where it is.

### What a map cannot show

Only the globe has places it cannot show. An element there is put just outside the frame, on the side it lies, and the frame cuts it off; it keeps its pin, also when it is moved about out there with all else, and comes back with its side of the globe. A line or a shape of which something is seen has its other points on the edge of the globe. (An area on a map that cuts the world open through it: [0084](0084-areas-on-a-map.md).)

Everything else on Earth has a place in every other projection, often far outside the frame. What a frame cuts off no longer counts in the overview of a presentation (`contentBounds`): it would show an almost empty canvas.

A map in a projection of a later version is left alone, with all on it.

### Interface 2.8

- **`AfterCommand.stage`:** "first" decides where elements are, "last" writes down where they came to be, and what has no stage follows, between the two. The order of the program's extensions no longer matters. Each is told what those before it moved, so the end of a line knows that its town was moved by the map. `CommandDone.moved` is what the command itself moved: a line that only the map moved does not let go of what it is fastened to.
- **`CommandDone.before`:** the elements as they were before the command, resolved, with their data and `ext`. The registry notes the first old value of each key that is written, and nothing is copied.
- **`ElementTypeEditing.points`:** the points an element is drawn through, and the element with them elsewhere. The map needs to know nothing of shapes, nor of any type that comes later.
- **`TextEditTarget.optional`:** an element that is something without its text stays when the text is left empty.

### The place

`galatsa.map/place`, typeVersion 1 (`place.ts`). The box is the symbol, so its middle is the place, whatever the size of the symbol and the length of the name.

| Key              | Value                                                                                             | Missing or null |
| ---------------- | ------------------------------------------------------------------------------------------------- | --------------- |
| `symbol`         | The name of a symbol ([0083](0083-symbols.md)). One not known is drawn as a dot                   | `"dot"`         |
| `image`          | An asset: an image of the user's own as the symbol ([0083](0083-symbols.md))                      | None            |
| `hold`           | How much of the screen's height the symbol takes at the most ([0083](0083-symbols.md))            | No limit        |
| `color`          | The symbol's colour                                                                               | Dark            |
| `outline`        | The line round the symbol and the letters, which parts them from the map                          | White           |
| `text`           | Shared rich text: the name, with a text box's attributes                                          | Empty           |
| `side`           | Where the name stands: `e`, `ne`, `n`, `nw`, `w`, `sw`, `s`, `se`, or `none`                      | `"e"`           |
| `move`           | `[dx, dy]` from there, in the size of the name                                                    | `[0, 0]`        |
| `style`, `scale` | Text style and scale, as a text box's ([0023](0023-text-styles.md)); so a place can have any font | Body text, 1    |
| `textColor`      | The name's colour                                                                                 | The style's     |

- `textColor` is new since 0071: on the dark colour set a name must be light, and a style is the whole presentation's.
- `layout`, the stored line breaking, is gone. Each line is held at its start, middle or end, as a map's names are ([0080](0080-names-on-a-map.md)), and laid out wider than it can be, so no line is broken but where the user breaks it, and nothing depends on what a browser measures.

The name is found with the pointer by the program's own letter widths. The drawing and all exports go through what every text goes through; nothing was added to them. How much of a place is drawn follows its own sizes and not the renderer's `detail`, which knows only the box: a name can be read long after its symbol has become a dot.

### Adding places

The tool is in the Insert menu, on the map's panel ("Add a place …") and on the key S. A click makes a place, and its name is written at once, as with the text tool. A panel over the canvas finds towns by name in the map data, in Norwegian and English, and puts them where they are, one after another; Enter may come before the answer. In advanced mode the field takes coordinates too, as people write them: "60.39, 5.32", "60,39 N 5,32 Ø", "60°23′34″N 5°19′12″E".

**A town of the map can be made a place of its own:** picked on the map, it becomes an element with the same name, on the same side, as large, and in the same colour, and the map's own is hidden (`names/<id>/hide`). A town that is looked up hides the map's own too.

A new place is as large as suits the map under it (in line units, [0073](0073-the-map-element.md)), and has the colour of the names in its colour set.

### While the view is chosen

What lies on the map is drawn where it goes, by the same code as the command uses (`Riders`), so nothing jumps when the user is done.

## Measured

On one laptop that others used at the same time (a load of 14 to 24 on 16 processors), 2026-12-27, the development build, no window; milliseconds, the least / the median / the most.

| What                                                                     | Chromium        | Firefox      |
| ------------------------------------------------------------------------ | --------------- | ------------ |
| The command that changes the view of a map with nothing on it            | 1.2 / 1.7 / 2.7 | 2 / 3 / 5    |
| … with 300 places on it, all moved, in one undo step                     | 29 / 35 / 42    | 48 / 57 / 98 |
| One of the 300 moved                                                     | 3.1 / 4.2 / 6.5 | 7 / 8 / 14   |
| A step of the arrow keys while the view is chosen, with the 300 drawn on | 16 / 20 / 31    | 11 / 13 / 23 |

The goal was less than 100 ms for the 300, beside making the map's data. Most of it is Yjs and the record of who has worked on what, for 300 elements.

## User behaviour (Claude's choices)

1. Everything drawn, dropped or pasted on a map is fastened to it at once. Titles and legends are loosened by the user: "Loosen from the map", in the menu of a right click and in the command search.
2. A loosened element stays loosened when it is moved, copied or put on another map. Out of a map, it forgets it.
3. "Fasten to the map" fastens it where it stands, not where it once was.
4. An element keeps its size when the map shows more or less of the world. Lines, free shapes and strokes grow and shrink with it, since each of their points has its place.
5. A frame on the map that can be seen is one thing. One that cannot is as a group.
6. A town that is looked up and lies outside what the map shows is not added; the panel says so. The map is not moved by itself. Those that are on the map come first in the list: "York" is the one in England on a map of England.
7. A place whose name is left empty stays, as a symbol.
8. Enter in a name begins a new line, as in every text; Escape or a click beside it is the end. Empty lines at the end do not move the name.
9. With the place tool, a click outside a map makes a place there too: on an image of an old map, say.
10. A place has two handles, one at the end of its name and one under its symbol. It grows about its middle. Its name goes to the nearest of eight sides, and stands there exactly when it is let go within eight pixels of it; Ctrl (Cmd) lets it stand anywhere.
11. Choosing a side in the properties puts the name on that side, not as far from it as it was moved from the other.

## Known limitations

- After a merge, or an undo of a view that another user has worked in meanwhile, something can stand at the wrong place until the next command of any of them. A presentation started at once shows it so.
- Between its points, a line is as straight as before: a long arrow does not bend with the globe, and the side of a large drawn area may leave a border it was drawn along by hand. An area made of the map data has points enough ([0084](0084-areas-on-a-map.md)), and so has a side that follows a line ([0085](0085-following-lines-on-a-map.md)).
- A box drawn round a region keeps its size when the map shows more; a free shape follows.
- A line that goes off the edge of the world is pinned as one thing, and so is an area that is drawn or dragged off it. An area that the edge of the world goes through on another map is cut there, and whole again where it is not ([0084](0084-areas-on-a-map.md)).
- Near the poles, on maps a few kilometres wide, a place is moved by up to a ten-thousandth of the map's width when it is pinned.
- The name of a place is not in a PDF's hidden text, which has only the text boxes ([0038](0038-pdf-export.md)).
- While a corner of the map is dragged, the names of places keep their size, and get the new one when it is let go; places scaled together are seen to move apart until then.
- A title one user loosens while another changes the view may stand where that view put it.
- Two places can lie on top of each other, and on the map's own names; the program moves neither.
- The bar over a name being written has bold and italic, and no colour or size of single letters.

## Alternatives considered

- **Writing the pins with every change of the view:** then another user's move of a town at the same time is lost half of the time.
- **Trusting the place where the ids of the views agree** (0071's idea): wrong as soon as another user has scaled the frame.
- **Asking whether an element was moved from its pin alone,** without what was before the command: a town that stands wrong after a merge would be pinned there for good by the drag of a side of the frame.
- **The map before the shapes in the list of extensions,** and one piece of work: the pins of fastened lines have to be written after they have followed.
- **The map changing shapes' data itself:** it would have to know the kinds of shapes, and every type to come would need code in the map.
- **Working out places when they are drawn:** the player would need the pins and the projections, and selection, snapping and exports all use the stored place ([0063](0063-lines-fastened-to-elements.md)).
- **A lower limit on how far out something may be put,** so that everything out of sight is parked beside the frame: a line that goes out of the map would then go another way.
