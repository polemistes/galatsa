# 0025 Guides and snapping

- Status: proposed
- Date: 2026-12-01
- Code: `snapMove`, `snapValue`, `snapScale` and `guidesFor` in `packages/extensions/select/src/snap.ts`; `snapTargets`, `pointIn`, `viewIn`, `drawingParent`, `frameAtExactly`, `drawGuides`, `contextIn`, `snapping`, `SNAP_DISTANCE` and `GUIDE_COLOR` in `packages/extensions/select/src/guides.ts`; the drags of the selection tool (`tool.ts`) and the frame tool (`frame-tool.ts`); `frameShapeOf` exported from `packages/extensions/basics/src/frames.ts`; the drawing tool of `packages/extensions/shape/src/tool.ts`; `GuideService` and `EditorServices.guides`, `SceneQuery.boundsIn` and `SceneQuery.children`, and the `inSpace` argument of `ToolHandler.drawOverlay` in `packages/extension-api` (interface 1.16); `GUIDES_SETTING` in `packages/editor/src/user-settings.ts`, the command `editor.canvas/guides` (`TOGGLE_GUIDES`) in `background.ts`, the frame of `canvasPlace` in `editor.ts`, the services in `services.ts`, `ToolController.drawOverlay` and the editor's overlay, and the check mark of canvas entries in `context-menu.ts`; `packages/editor/src/guides.test.ts`, `packages/extensions/select/src/snap.test.ts`, the drawing tool's guides in `packages/extensions/shape/src/shape.test.ts`, `tests/e2e/guides.spec.ts`

## Context

Moving, resizing and drawing elements gave no help to line them up: 0008 listed "no snapping and no guides while dragging" among its limitations, and the package F1-11 of the plan asks for lines that show when edges and centres line up, when spaces are equal and when an element gets the width or height of another, with snapping that can be turned off with a key while dragging, and a snapping distance that is the same on screen at every zoom.

The canvas is infinite and zooms from 2^-32 to 2^32 inside every frame, however far the frame is from the root (0009). Root space loses precision there: a pointer's position in root space is known to 2^-12 units 2^40 from the root, which at zoom 2^32 is a million pixels. Snapping that compared root coordinates would snap to nothing, or to everything, deep in such a frame.

## Decision

### What snaps, and where it is worked out

A drag is worked out in **one space: the local space of the container the dragged elements are in** (the container the user sees the first of them in), from the pointer in the camera's space (`ToolPointerEvent.local`, 0009) carried into that space by `scene.offset`. Both are small numbers near the elements, so the arithmetic is exact at any zoom and any distance from the root. The pointer's movement used to come from root space (`event.world`); it now comes from the same local positions, so moving and resizing are exact deep in a far frame too, guides or not.

What the dragged box snaps to, worked out once when the drag starts (`snapTargets`):

- the other elements **in the same container**, as the user sees them (a group is one element), whose bounds in that space lie at least partly **on screen**, except backgrounds, which count as empty canvas (0021, E28);
- the **edges and the centre of the frame** they are in, when they are in a frame.

Along each axis (`snap.ts`):

- **Alignment**: an edge or the centre of the box comes onto an edge or the centre of a target.
- **Equal spacing**: in the box's row (the targets that overlap it across the axis), midway between its nearest neighbours on either side, or as far from its neighbour as that neighbour is from the next one, on either side.
- **Equal size**, while the size changes (a resize, a scaling, a drawing): the width or height of a target.

The nearest of these within the snapping distance wins, an alignment over a spacing as near. The two axes snap separately. **The snapping distance is 6 CSS pixels on screen** (`SNAP_DISTANCE`), divided by the zoom into units of the space, so it is the same on screen at every zoom.

What each drag does:

| Drag                               | Snaps                                                                                                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Moving the selection               | The box of the selection, by its edges, centre and spacing. With Shift, only along the axis it keeps to.                                                                               |
| A side handle; a corner with Shift | The dragged edges, to places and to sizes (with Alt both edges move about the centre).                                                                                                 |
| A corner (scaling)                 | The factor: the one nearest that puts an edge or the centre on a place, or gives a target's size.                                                                                      |
| Drawing a shape or a frame         | The press point to places; the far corner to places and to sizes (a line's end to places, and before those to the towns and lines of a map, [0085](0085-following-lines-on-a-map.md)). |

A turned element (a single selected element with a rotation) does not snap when resized or scaled: its edges are not along the axes. Moving it snaps its bounding box. Rotating does not snap (Shift already turns in steps of 15 degrees).

### Guides on the canvas

The lines are drawn while the drag lasts, in the space they were worked out in, in a red apart from the blue of the selection (`GUIDE_COLOR`):

- an alignment is a line across the axis through every target that shares the place, from the first to the last of them and the box;
- an equal spacing is drawn as each of the equal spaces, with a small tick at each end;
- an equal size is drawn along the edges of the box and of the nearest target of that size, just outside them, with ticks.

To draw them where they were computed, a tool's overlay gets a second argument, `inSpace(space)`, a drawing context in a container's space (the editor's projection of 0013, which goes through the offset between that space and the camera's, never through root coordinates). Without it (a call made by hand in a test) the guides are drawn through root space.

### Turning them off

- **Mod held during a drag** (Ctrl, Cmd on macOS) turns snapping and the guides off while it is held. Pressing or letting go of Mod (or Shift, or Alt) during a drag takes effect at once, without waiting for the pointer to move. Where the pointer is let go, the modifiers of that event count.
- **A setting of the program** "Guides" turns them off altogether. It belongs to the user, not to the presentation, and is kept with the other settings (0017), under the key `editor.canvas.guides`. It is switched with the editor's own command `editor.canvas/guides` (`TOGGLE_GUIDES`, not an undo step), which stands in the menu of empty canvas with a check mark while it is on (the menu's check mark, 0024, is now shown for the canvas's entries too), and which the command search will find.

Extensions read it through a service of the editor, `EditorServices.guides`, which has only `enabled()`: the shape tools of `galatsa.shape` follow it as the selection tool does, and no extension can change it, as `servicesFor` keeps every extension from changing the program's settings. (A first version had `setEnabled` on the service and the command in the selection extension; the review of the package took it out.)

### Drawing goes into the frame it starts in

The shape tools placed every new shape on the canvas in root coordinates (0010, known limitations). Since they now snap in the space of the container the drag starts in, a shape is put into that container, placed in its space from the pointer in the camera's space. The shape tools and the frame tool choose it the same way (`drawingParent`):

- **The frame on top at the press** that can take it (open: seen and not locked), as `topFrameAt` of 0014 and 0022 finds it: the frontmost whose shape holds the press, where frames that clip it let it be seen. Where root space is precise enough this is `frameAt`. Deep in a frame far from the root (beyond the precision budget of 0001 section 7) root space cannot tell one frame from another, so the press is carried into each open frame's own space from the camera's (`frameAtExactly`), never through root coordinates, with the same rules. The menu of empty canvas (`canvasPlace`, 0019) finds its frame the same way there.
- **Only where it is on top.** That frame is taken only when what is on top at the press, locked elements included (the editor's hit test), is the frame itself or something in it. Where something else lies over the frame (a shape on the canvas, a locked frame), what is drawn goes into the container of what is on top there if that is a frame that can take it, and otherwise on top of the canvas, so that it is never drawn under something and hidden. The menu of empty canvas needs no such rule: it opens only on empty canvas or a frame's background, and a right click on anything else, locked or not, selects it.

### Interface 1.16

Additive:

- `EditorServices.guides` (`GuideService`): whether guides are on, and switching them.
- `SceneQuery.boundsIn(id, space)` and `SceneQuery.children(space)`: bounds in a container's space and the elements in a container as the user sees them, answered from the editor's live resolution. A resolver built from the document for each drag took 40 to 80 ms for 2,000 elements in Node; the live one, which keeps its results, takes 2 to 5 ms.
- `ToolHandler.drawOverlay(ctx, inSpace?)`: a drawing context in a container's space.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when the users have tried them:

1. The snapping distance is 6 CSS pixels on screen.
2. Elements snap to the other elements in the same container that are on screen, and to the edges and centre of the frame they are in; not to elements in other frames, nor to elements off screen, nor to backgrounds.
3. Mod (Ctrl, Cmd on macOS) held during a drag turns snapping off for that moment. Alt was not chosen because it already scales and resizes about the centre and draws from the centre; Shift keeps a move to one axis, resizes freely from a corner and draws squares. E10 (no Alt with a letter) does not apply to a modifier held while dragging, but Alt is taken anyway.
4. Guides can be turned off altogether: a setting of the program, on by default, switched from the menu of empty canvas (with a check mark, after "Change the background") and the command search. No shortcut of its own.
5. Snapping includes equal spacing (midway, or the neighbours' spacing continued on either side) and equal sizes (only while the size changes), besides edges and centres.
6. A turned element is not snapped when resized or scaled.
7. A shape drawn on a frame goes into the frame (0010 asked for it under the camera deep in a frame; it now holds everywhere, as for frames, text and the menu of empty canvas), but only where nothing else lies over the frame there; elsewhere it goes on top of what is there.
8. The guides are red (#e11d48), one pixel wide.

## Known limitations

- The handles of the selection are still placed and hit in root space (0008, known limitations): deep in a frame far from the root (at zoom 2^32, 2^40 from the root), a press on a selected element may take a handle. Moving from nothing selected, drawing and snapping are exact there; resizing and scaling with the handles are not.
- The scaling command takes its anchor in root space; the factor is snapped in the container's space, but the anchor carries root space's precision.
- When a drag moves the selection into another frame (0014), it still snaps to what is in the container it came from.
- Targets are worked out when the drag starts: an element that comes on screen during the drag (the canvas does not scroll during a drag now) is not a target.
- A selection in several containers snaps in the space of the first element's container, with the others' bounds carried there.
- Text being typed, images being placed and paths being edited do not snap.
- The arrow keys do not snap.

## Tests

- `packages/extensions/select/src/snap.test.ts` (written before the code): edges and centres within the distance and not beyond it, at four scales (1, 2^-20, 2^10, 2^-40 units to the pixel); the nearest place, an alignment over a spacing as near; the frame's edges and centre; one axis only; midway between neighbours and the guides of both spaces; a spacing continued on either side, not out of the row, and in a column; a dragged edge to places and to sizes, also about the centre; a scaling to an edge and to a size, never below the minimum (where the nearest snap lies below it); guides for shared edges across all that share them, sizes along the axes asked for, nothing near but not on; 120 moves among 2,000 targets.
- `packages/editor/src/guides.test.ts` (the editor with pointer events): a move snaps within 6 px and not at 7 px, from either side, with its guide drawn in the container's space at the right place, at zoom 1, 2^-10 and 2^20 at the root, 2^32 in a frame near the root, and 2^20 and 2^32 in a frame 2^40 from the root; a side resize to another's width and a corner scaling to its size (where handles are exact); midway between two elements with both spaces drawn; Mod held, and Mod pressed and let go without moving; the setting from the canvas menu with its check mark, not an undo step and remembered; the frame's edges and centre; not elements off screen nor in another frame, nor a background; drawing a frame whose corners snap, in the frame it starts in, at every zoom of the list; at zoom 2^20 and 2^32 in a frame F 2^40 from the root with a frame G in it (the camera in F, outside G), a press in G draws into G, one beside G into F and one beside the frame just drawn into F, and the menu of empty canvas finds G and F (the earlier `drawingParent`, which trusted root space when what it found was inside the camera's frame, fails it, as does `canvasPlace` with `frameAt` alone); a frame drawn over a shape on the canvas and over a locked frame goes on top of the canvas, not into the open frame under them; with Mod, no snap; and moving one of 2,000 aligned elements on screen, compared with guides off.
- `packages/extensions/shape/src/shape.test.ts`: drawing snaps both corners to another shape's edge and size, with guides drawn; not with Mod, nor with guides off; a shape drawn on a frame goes into it, in its space.
- `tests/e2e/guides.spec.ts` (Chromium; also `editor-firefox` and `editor-webkit`): a shape dragged 4 px from another's edge snaps onto it, with the guide's red pixels on the canvas while dragging and none after; not with Ctrl (Cmd) held; turned off from the menu of empty canvas, where it shows checked, and then not snapping.

Measured in Node (the editor without drawing, 2,000 squares in a grid, all on screen and all lined up, the worst case for guides): starting a drag about 10 ms against 3 ms with guides off, and 3.5 ms against 3 ms a pointer move.

## Alternatives considered

- **Snapping in root space**, as handles are placed: simpler, but useless deep in a frame far from the root, where the plan asks for it to work.
- **Alt to turn snapping off**, as in some presentation programs: Alt is taken by scaling and drawing from the centre.
- **A setting of the selection extension** (`galatsa.select.guides`): the shape tools could not read it.
- **`setEnabled` on the guide service**, with the command in the selection extension: it let every extension change a setting of the program.
- **Every element on screen as a target**, in any frame: lines to things in other frames are confusing when the moved element stays where it is, and an element snapped to something it does not move with comes apart from it as soon as either frame moves.
- **A spatial index of the targets** (a grid): sorted arrays of the targets' edges and sizes, searched by bisection, are enough; the rows for spacing are scanned, which costs little next to the rest of a pointer move.
