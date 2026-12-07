# 0060 Rulers, the user's own guides and the grid

- Status: proposed
- Date: 2026-12-07
- Code: in `packages/editor`: the guides as data (`ruler-guides.ts`), the rulers' numbers and the grid's step (`rulers.ts`), the rulers, dragging guides, drawing guides and the grid, and what elements snap to (`ruler-control.ts`), the rulers on the page (`ruler-view.ts`, mounted by `dom.ts`), the commands (`guide-commands.ts`, in the canvas extension of `background.ts`), the settings `RULERS_SETTING` and `GRID_SETTING` (`user-settings.ts`), the pointer and the overlay (`editor.ts`), the guide service (`services.ts`); in `packages/extension-api`: `GuideService.lines` and `grid`, `GuideLines`, `GuideGrid` (interface 1.36); in `packages/extensions/select`: `SnapTargets.lines` and `grid` (`snap.ts`), filled by `snapTargets` (`guides.ts`).
- Tests: `packages/editor/src/ruler-guides.test.ts`, `rulers.test.ts`; `packages/format/src/ruler-guides.test.ts`; `packages/extensions/select/src/snap.test.ts`; `tests/e2e/rulers.spec.ts` (Chromium, Firefox, and WebKit in GitHub); `tests/e2e/webkitgtk/rulers_check.py`.

## Context

Package F3-13 of the plan asked for rulers along the top and left in advanced mode, in the units of the frame the camera is in ([0009](0009-camera.md)) with the origin at its corner and ticks that follow the zoom; guides of the user's own, dragged out of the rulers, that elements snap to and that follow their frame; and a grid that can be turned on, with snapping. Guides and the grid are never drawn in the presentation, the thumbnails or an export. All of it is to be exact at zoom 2^-20, 1 and 2^20 and in a frame 2^40 from the root, as the guides of [0025](0025-guides-and-snapping.md) are.

## Decision

### Where it lives

In the editor's own canvas extension (`editor.canvas`, as the background and the switch for guides of [0025](0025-guides-and-snapping.md)): its commands are commands like any other's, and the selection tool snaps to the guides through the guide service, as any tool can. The rulers themselves are part of the editor's view of the canvas, as the selection's outline is: two strips the page paints over the canvas's top and left edges (`ruler-view.ts`), 20 CSS pixels across, which take no pointer events; the editor finds presses on them by their place. Their left one's numbers are turned a quarter, so it stays narrow. They are painted from a model the editor makes each time it draws the canvas (`RulerControl.model`).

### The numbers

The rulers count in the camera's own space: the frame the camera is anchored in, or the root, with 0 at the frame's top-left corner. Numbers are 1, 2 or 5 times a power of ten apart, at least 64 CSS pixels, and further where the numbers are long (a number is about 6.2 pixels a character in the 10-pixel type). Between them are small ticks at the smallest division (into 10, 5, 4 or 2) at least 5 pixels apart, with a longer one halfway where there is a half. A number has no more decimals than its step (2.5 for a step of 0.5), in the user's language. Since everything is worked out in the camera's space, where numbers near the view are small at any zoom, it is exact at any zoom and distance from the root; the test checks every number's place against the editor's projection of the space. The selection's extent is shaded on both rulers, and every guide on screen has a mark on its ruler.

### The guides as data

A guide belongs to the frame it was made in and is kept in the frame's `ext`, one key per guide: `"core.guides.<id>": {axis, at}`, `axis` `"x"` for a vertical line (out of the left ruler), `"y"` for a horizontal one, `at` the share of the frame's width or height from 0 to 1. So it follows the frame when the frame is moved, resized or copied. Guides on the canvas itself are document settings under the same keys, with `at` in root units. Removing a guide deletes its key, so nothing of it is left in a copy for sharing. The readers are total: a value that is not a guide (no axis, a place that is not a finite number, outside 0 to 1 in a frame) is no guide.

**One key per guide, not one map.** The plan had one `Y.Map` in the slot `core.guides`. Two users who add the first guide of a frame at the same time would each make the map, and one map would win, losing the other's guide. With a key per guide in the `ext` map (and the settings map) every element has already, adds, moves and removals of different guides by two users are all kept (tested). The format needs nothing new (tested by saving and opening).

### Dragging guides

- A press on the top ruler drags out a horizontal guide, on the left ruler a vertical one, into the frame the camera is in (or the canvas). It is made when the pointer is let go on the canvas, as one undo step; let go over its ruler again, nothing is made. In a locked frame nothing is made (a guide is part of the frame).
- With the selection tool, a press within 4 CSS pixels of a guide takes it, before what lies under it. The cursor shows it over a guide. Dragged, it moves (one undo step); let go over its ruler or off the canvas, it is removed (one undo step). A guide of a locked frame is not taken.
- While dragged, a guide lands on the ruler's small ticks; with Mod held, exactly under the pointer. Its place is worked out in the camera's space and carried into its frame's space by the offset between them.

The same can be done without dragging, which keyboard users need: "New horizontal guide" and "New vertical guide" in the menu of empty canvas put one where the menu was opened, in the frame there; from the command search, across the middle of the view in the frame the camera is in. "Remove the guides here" removes a frame's guides (or the canvas's) as one undo step.

### Snapping

Elements dragged in a container snap to the guides of the frame they are in (the nearest frame above the container), or of the canvas, carried into the container's space: a guide is one more place, as an edge of another element is, and is drawn in red while it holds, as alignments are ([0025](0025-guides-and-snapping.md)). Within the same 6 pixels on screen, the nearest wins.

The grid's lines are places too, while the grid is shown: the nearest line along each axis. No line is drawn for a snap to the grid.

Both go through the guide service (`GuideService.lines` and `grid`, since 1.36), which the selection tool reads when a drag starts (`snapTargets`). Turning guides off ([0025](0025-guides-and-snapping.md)) or holding Mod turns off all snapping, to these as well.

### The grid

The grid's step follows the zoom: the smallest division of the rulers' plain numbered step whose lines are at least 16 pixels apart, so its lines meet the rulers' numbers. Its lines are counted from the corner of the frame the camera is in. It is drawn across the whole view, lightly, under everything else of the editor's overlay (over the elements, as the overlay is).

### Never in the presentation or an export

Guides and the grid are drawn by the editor in its overlay, and the rulers are page elements beside it. The presentation, the thumbnails and every export draw from the document with renderers of their own, which have no overlay: nothing of these can reach them (tested with the presentation, a PNG and an SVG of a slide).

### Interface 1.36

Additive: `GuideService.lines?(space)` and `GuideService.grid?(space)`, optional so that services made by hand in tests need not have them.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when the users have tried them:

1. The rulers are shown in advanced mode only, on by default; "Rulers" in the menu of empty canvas (with a check mark) and the command search turns them off. With them go the guides: hidden and not snapped to while the rulers are off.
2. The grid is off by default; "Grid" turns it on, in advanced mode only. Its squares get smaller as one zooms in, rather than having a size the user sets.
3. The top ruler gives horizontal guides and the left one vertical guides. A guide goes into the frame the camera is in.
4. Guides are teal (#0891b2), one pixel wide, across their frame only (the canvas's across the view).
5. A guide is taken with the selection tool only, before what lies under it, within 4 pixels; other tools draw over guides.
6. A guide dragged lands on the ruler's small ticks; Mod gives the exact place.
7. Dragged back onto its ruler, or off the canvas, a guide is removed.
8. The grid's lines are drawn over the elements, lightly.
9. Turning off "Guides" (the snapping of [0025](0025-guides-and-snapping.md)) also stops snapping to the user's guides and the grid; the guides stay visible.

## Known limitations

- The guides of every frame on screen are drawn, however small the frame is there; many frames with guides, zoomed out, give many lines.
- Guides cannot be moved with the keyboard; they can be added from the menu and the command search and removed with "Remove the guides here".
- The ruler shows the units of the frame the camera is anchored in. Looking at a frame nested in another, it is the inner one once the view's centre is in it ([0009](0009-camera.md)); a guide dragged out goes there.
- A right click on a ruler opens the menu of what lies under it.
- The grid is drawn over the elements, not under them: the editor's overlay is drawn after the document.
- Elements snap to the guides of their own frame only, not to those of a frame around it.

## Tests

- `packages/editor/src/ruler-guides.test.ts` (written before the code): the readers are total over 5,000 random values; places stored as shares within the frame; two copies that each add a guide in a frame and on the canvas, move one and remove one, merged both ways, end alike with every change kept (40 rounds); a removed guide leaves nothing in a copy for sharing.
- `packages/format/src/ruler-guides.test.ts`: saved and opened, a frame's guides and the canvas's are as they were.
- `packages/extensions/select/src/snap.test.ts`: a guide snaps within the distance and not beyond, along its axis only, and shows as a line, at three scales; the nearest line of the grid, for a move, a dragged edge and a scaling, with no line drawn; an element's edge nearer than the grid wins.
- `packages/editor/src/rulers.test.ts`: nice steps and the numbers' decimals in two languages; every number of both rulers where its value is on screen, at zoom 1, 2^-20 and 2^20 at the root and at zoom 2^20 and 1 in a frame 2^40 from the root, and 0 at the frame's corner there; none in quick mode or with the setting off; the selection's extent; a guide dragged out of the top ruler onto the ruler's ticks, as one undo step, and exactly with Mod; into the camera's frame as a share; not made over its ruler nor in a locked frame; moved and removed by dragging, each one step, with the cursor; taken before a shape under it, a press beside it moving the shape; nothing in quick mode; following its frame when moved and resized, across the frame only; added from the menu of empty canvas and cleared; a moved element snapping to a guide within 6 px and not at 7 px at zoom 1, 2^-10 and 2^20; to its frame's guides at zoom 2^20 in a frame 2^40 from the root; not with Mod nor with the rulers off; to the grid, whose step follows the zoom and whose lines count from the camera's frame.
- `tests/e2e/rulers.spec.ts`: the rulers shown; a guide dragged out of the top ruler drawn and kept, a shape snapping onto it, the guide moved and removed by dragging; with guides in a frame and the grid on, drawn on the canvas but not in the presentation, a PNG of the slide or its SVG.
- `tests/e2e/webkitgtk/rulers_check.py`: the rulers, a guide dragged out (undo and redo), moved and removed, with real mouse input in WebKitGTK.

## Alternatives considered

- **One `Y.Map` of guides per frame**, as the plan had: two users making the first guide of a frame at once would lose one.
- **A guide's place in units, not as a share**: it would not follow its frame when the frame is resized.
- **The rulers drawn in the canvas's overlay**: the drawing context cannot turn text, and the left ruler would have to be wide enough for its numbers lying down.
- **A grid of a size the user sets** per frame: one more setting to explain; a grid that follows the zoom, as the rulers do, is useful at any zoom, and its lines meet the rulers' numbers.
