# 0063 Lines fastened to elements

- Status: proposed
- Date: 2026-12-07
- Code: in `packages/extensions/shape`: the four keys of a fastening and the ends of a kind (`kinds/ends.ts`), the right-angle line (`kinds/elbow.ts`), the heads shared with the arrow (`headedRun` in `kinds/arrow.ts`), where an end stands and what follows after a command (`connect.ts`), the handles on the ends (`end-handles.ts`), fastening while drawing (`tool.ts`), the command `move-end`, the work that ends every command, the change of kind between lines and the references (`index.ts`); in `packages/extension-api`: `AfterCommand` and `CommandRegistry.registerAfter` (`command.ts`), `EditContributions.afterCommands`, `ElementTypeEditing.handles` with `ElementHandles` and `HandleDrag` (`element-editing.ts`), `elementHandles` (`element-ops.ts`), `SceneQuery.elementAt`'s `except` (`services.ts`), interface 1.38; in `packages/extensions/select`: the element's own handles in the selection tool (`tool.ts`); in `packages/editor`: `except` in `elementAt` (`services.ts`).
- Tests: `packages/extensions/shape/src/connect.test.ts`; `packages/extension-api/src/command.test.ts` ("work that ends every command"); `packages/format/src/connectors.test.ts`; `tests/e2e/connectors.spec.ts` (Chromium, Firefox, and WebKit in GitHub); a fastened right-angle line in `tests/e2e/export-svg.spec.ts` and `tests/e2e/export-images.spec.ts`; the right-angle line's pictures in `tests/e2e/shapes-visual.spec.ts-snapshots/`.

## Context

Package F3-18 of the plan: the ends of a line or an arrow can be fastened to an element and follow it; handles on a line's ends, a known limitation of [0010](0010-shapes.md); and a line kind with right angles. The plan fixed the data (`fromEl`, `toEl`, `fromAt`, `toAt`) and how a line follows (T29, Claude's choice, approved with the plan): its place is stored as every element's is and put right in the same undo step as the change that moved what it is fastened to, through a new point of the interface that the command registry calls at the end of each command. Working out the place when the line is drawn was turned down: selection, hits, snapping, export and the player all use the stored place.

## Decision

### The data

Four keys in a shape's data, parameters (of the kind "data", without a field) of every kind drawn from point to point: the line, the arrow and the right-angle line. As parameters of those kinds they are removed when a line becomes a rectangle, as other parameters are ([0010](0010-shapes.md)).

| Key      | Value                                                                                                                     | Default |
| -------- | ------------------------------------------------------------------------------------------------------------------------- | ------- |
| `fromEl` | The id of the element the start is fastened to, as a whole string, listed in `refs`; or null                              | null    |
| `fromAt` | Where on it: `[u, v]`, fractions of its box (turned with it); or null for the middle of the side that faces the other end | null    |
| `toEl`   | As `fromEl`, for the end                                                                                                  | null    |
| `toAt`   | As `fromAt`, for the end                                                                                                  | null    |

The reader is total and lenient by the growth rule of [0010](0010-shapes.md): a point far outside the box (beyond 4 boxes, a tripwire against nonsense, E29) is drawn at that reach, and a value of the wrong form is reported. The keys do not change how the line is drawn: its box is written where its ends are, as for any element. A line lists the ids in `refs` (`references`), so copying both a line and what it is fastened to gives the copy new ids, and the line copied alone keeps the old ids ([0001](0001-document-model-and-file-format.md), section 3.5) and then lets go (below). Nothing is hidden: letting go writes null and takes the id out of `refs` in the same command.

A right-angle line, the kind `elbow`, has its box from end to end and goes from one corner to the opposite one along the box's sides: `start` (`[0 or 1, 0 or 1]`, a data parameter) is the corner it starts at; `route` ("hvh", "vhv", "hv", "vh") whether it leaves and arrives along the width or the height, three pieces or two; `mid` (0 to 1) where the middle piece is. It has the arrow's heads (the same parameter objects). Its ends are a corner and the opposite one; a straight line's are the middles of the box's two short sides, as before. A kind says where its ends are and which box puts them at two points (`ShapeKind.ends`, default the straight line's).

### Following: work that ends every command

`AfterCommand` (interface 1.38, `EditContributions.afterCommands`): a function the registry calls once after each outermost command that is an undo step, after its follow-ups and inside its step, with the ids of the elements that command moved. The registry notes them from the document (an `observeDeep` of the elements while the command runs): an element whose `parent`, `pos`, `rebase`, `size`, `rot`, `dissolved` or `purged` was written, whose delete marks changed, or that was created. A change of data alone (a colour) is not a move, and with nothing moved, nothing is called. What the function writes is not given to it again. Since 2.8 there may be work before it, whose moves it is told of as well: a line follows an element that its map has moved, and a line that only its map moved does not let go ([0082](0082-places-and-pins.md)). If it throws, the command is done again without it and the user is told, as when a follow-up fails ([0020](0020-editing-the-path-on-the-canvas.md)).

The shape extension's function puts the lines right. For each line with a fastened end, in its parent's space (so it is exact deep in a frame far from the root):

- an end whose element, or a container that element is in, was moved goes to its fastening point again;
- if the line, or a container it is in, was moved and the element an end is fastened to was not, the end lets go where it no longer stands on it (the user moved the line, or that end); an end fastened to the middle of a side still counts as on it at the middle of any side;
- an end fastened to something gone (deleted, a dissolved group's) stays where it is and keeps its fastening, so undo of the delete fastens it again;
- a line the user may not change (locked, in a locked container) is left as it is;
- when the line already stands where it should, nothing is written. A line moved together with both its elements writes nothing.

Where an end stands: at `[u, v]` of the element's box, turned with it; or (null) at the middle of the side that faces the other end, judged from the element's centre in its own axes. The other end counts as its fastening point, the centre of what it is fastened to, or where it is. A group's box is its bounds. Nothing can be fastened to a line drawn from point to point, to the line itself, or to a group the line is in, so lines never wait for each other.

A right-angle line's route follows the sides its ends leave: across from a left or right side, up or down from the top or bottom, so two ends on facing sides give "hvh" or "vhv" and the others "hv" or "vh".

### The handles on the ends

`ElementTypeEditing.handles` (interface 1.38): an element type may have handles of its own, which the selection tool shows when the element is the only one selected, instead of the box's (unless they say `box: true`). A press on one gives the drag to the type (`ElementHandles.drag`), which previews through a gesture and ends in one command, as a tool does. The selection tool draws them as discs and asks `elementHandles` (in `element-ops.ts`), which reads the model and refuses where the content may not be edited.

A line's handles are its two ends. A drag moves that end from where it was taken; over an element it may be fastened to (`SceneQuery.elementAt` with `except`, interface 1.38, passing over the line itself), the element is marked: its box and the middles of its sides, the chosen one filled. Let go, the command `galatsa.shape/move-end` (`{ id, end, x, y, to, at }`, one undo step, offered to no menu: `internal`) moves the end, fastens it or lets it go, and keeps the other end on what it is fastened to (its side may turn to face the moved end).

### Drawing

The tools of the line, the arrow and the right-angle line fasten the start to the element the drag starts on and the end to the one it ends on, with the same marking, in both modes. The insert command takes the four keys as parameters, refuses an element that cannot hold an end, and puts the line on its fastening points before it is selected.

### A change of kind

A line that becomes another kind drawn from point to point keeps its ends where they are (a right-angle line gets a box from end to end, not turned); one that becomes a box kind gets a square as before ([0010](0010-shapes.md)), and loses its fastenings.

## User behaviour (Claude's choices)

- An end is fastened when it is let go on an element (not on the frame the line is in, nor on an area on a map, and other lines are looked under, [0085](0085-following-lines-on-a-map.md)), in both modes, with the element marked while the end is over it. Mod (Ctrl, Cmd on a Mac) held down fastens nothing, as it stops snapping elsewhere (the plan's choice).
- Let go within 10 screen pixels of the middle of a side, the end is fastened there; elsewhere on the element, to the middle of the side facing the other end, which may change as things move. Any point of the box (`fromAt`) is in the format, for an importer, but not offered with the mouse.
- Moving a line on its own lets go of what it is fastened to, as in presentation programs; moving it with what it is fastened to keeps it fastened.
- A line's handles are its two ends only: no box, no rotation handle. A line is turned and lengthened by its ends.
- The right-angle line has the key J and the arrow's heads; its direction and the place of its bend are fields in advanced mode. Its drawing tool is in advanced mode only, so that quick mode's toolbar is no wider (with one more button, Settings went into the toolbar's More menu at 1280 pixels); lines and arrows are fastened in quick mode too.
- What an end is fastened to cannot be seen in the properties panel. The marking shows while an end is dragged.

## Known limitations

- **A line does not follow while a text it is fastened to grows as it is typed in**: the height follows each edit outside a command (`fit`), and the work that ends commands is not run there. The end is put back on it by the next command that moves the text. A command that changes only the line's look does not let it go.
- **Two copies merged**: opening, showing and receiving others' changes never writes to the document (the rule from F2-14), so a line can stand wrong after two copies were merged, until one of its ends' elements is moved. Noted in `fase-4.md` of the plan.
- **A right-angle line whose ends leave sides that face away** from each other (both on the right) goes through the elements; no route around them.
- **No undo of letting go apart from the move**: letting go is part of the step that moved the line.
- **Locked lines do not follow**; nor do lines the user does not see.
- The checks with Playwright's WebKit run in GitHub only; there is no WebKitGTK script, since the handles and the tool use the pointer events every tool uses.

## Alternatives considered

- **Working out the place when the line is drawn** (the plan's alternative): turned down by the plan, since everything else reads the stored place.
- **One follow-up per command that moves things** (`follows`): every moving command of every extension would need one, and a new command would silently not be followed. The registry's note of what moved covers them all.
- **All changed elements instead of moved ones**: a change of the line's colour would then count as moving it, and let go of an element that had grown outside a command.
- **Handles drawn by the shape extension in an overlay**: the selection tool owns the press; a type's own handles in the selection tool are general (a callout's tail, a speech bubble's point could use them).
