# 0053 Free shapes: points and curves

- Status: proposed
- Date: 2026-12-06
- Code: in `packages/extensions/shape`: `nodes.ts` (the points: reading, writing, drawing, fitting the box, editing), `kinds/path.ts` (the kind), `convert.ts` (any shape made a free shape), `pen-tool.ts`, `point-tool.ts`, the six new kinds in `kinds/`, `DataParam`, `ShapeOutline.lines`, `strokeEnds` and `fills` in `kind.ts`, the commands in `index.ts`, `isMaskKind` in `draw.ts`; in `packages/extension-api` (interface 1.31): `ElementTypeEditing.openTool` (`element-editing.ts`); in `packages/editor`: the double click that opens it (`editor.ts`), the icons; `apps/web/src/shape-gallery.ts` (`?converted=1`).
- Tests: `packages/extensions/shape/src/path.test.ts` and `kinds.test.ts`, `packages/format/src/free-shapes.test.ts`, `tests/e2e/free-shapes.spec.ts`, `tests/e2e/shapes-visual.spec.ts` (converted shapes compared pixel by pixel), `tests/e2e/export-svg.spec.ts`, `tests/e2e/webkitgtk/shape_check.py`.

## Context

The shape framework ([0010](0010-shapes.md)) draws kinds whose outline is worked out from a few numbers. Package F3-03 asks for shapes of any form: points and curves drawn with a pen, every shape made into one, its points moved afterwards, and six more ready-made kinds (block arrow, star, polygon, parallelogram, cross, cloud).

## Decision

### One more kind, `path`, with its points in the data

A free shape is a shape of kind `path` in the same element type, so it keeps the fill, outline, opacity, fields and export of every shape. Its form is one new key:

| Key     | Value                                                                                          |
| ------- | ---------------------------------------------------------------------------------------------- |
| `nodes` | A list of runs `{ closed, points, role? }`; a point is `{ x, y, in?, out? }`, handles optional |
| `join`  | `round`, `miter` or `bevel` (default `round`)                                                  |
| `cap`   | `round`, `butt` or `square` (default `round`)                                                  |

- Positions are **fractions of the box**, as every shape parameter is (0010), so a resize never rewrites the points. A point without handles is a corner; `out` of one point and `in` of the next make the cubic curve between them.
- A run of more than 64 points, none with a handle, has its points as one list of numbers, `[x, y, x, y, …]`, since [0084](0084-areas-on-a-map.md): the outline of a country has thousands.
- A closed run is filled and stroked; an open run is only stroked. A run with `role: "mark"` is filled with the outline colour, as an arrowhead is. A shape of open runs only has no fill field.
- `nodes` is a **data parameter** (`DataParam`, new in the framework): a value with its own reader, kept out of the fields and the change-style command. It is written whole on every change. That is simple and safe to merge: two users who move points at once keep one of the two versions of the whole shape, never a mix that crosses itself.
- **Growth.** The reader is total. Extra keys in a run or a point, and roles it does not know, stay in the data and are drawn as plain runs; points past 10 000 are not drawn. A value of the wrong form is drawn as the default (a rectangle filling the box) and reported, as for any parameter. Writing is strict: only the keys above, finite numbers within 2²⁰ of the box, at most 10 000 points. Points this version would not write itself are not changed here: the commands and the point tool leave such a shape alone (`nodesEditable`), so nothing a later version wrote is lost; it can still be moved, resized, styled and deleted.
- **10 000 points** is a trip wire, measured when this was written (Node, warm, one shape of 10 000 curved points): reading 2 ms, drawing 5–6 ms, bounds 1 ms, hit test 1.3 ms. That fits a frame. Above it the commands refuse, and the reader draws the first 10 000.
- No new element type and no new type version: the kind and keys are new, and an older version draws an unknown kind as the framework's fallback, as for any later kind.

### Making any shape a free shape

"Convert to free shape" works on every kind and keeps the element (its id, place in the path, frame and style). The kind's outline, as drawn now, becomes points: arcs become cubic curves (within 0.03 % of the size), points closer than 10⁻⁹ of the size merge, the box is fitted to the points so a turned shape stays where it was, and the old kind's parameters are removed. Lines stay open runs, arrowheads become mark runs, and the old kind's joins and ends go to `join` and `cap`. The gallery test draws every kind both ways; they differ in at most one pixel in 2 000.

Changing the kind field to "Free shape" does the same. After every change of points, the box is fitted again (`fitNodes`) so that the points that did not move stay in place on the canvas.

### The tools

- **Pen** (`d`): a click puts a corner, a drag puts a curve whose handles follow the drag. A click on the first point closes the shape; a click on the last point or Enter finishes it open; Backspace takes back the last point, Escape drops the drawing. One insert, one undo step.
- **Edit points** (`e`, or a double click on a free shape with the select tool): drag points and handles, click an edge to add a point, a double click on a point turns it between corner and smooth, Delete removes the picked points, Mod+A picks all. Shift adds to the pick. A smooth point's opposite handle turns with the one dragged; Alt drags one alone. Escape clears the pick, then ends the tool. Each action is one undo step. Started on another kind of shape, the tool makes it a free shape first.
- **Close and open** the shape are commands in the properties panel and the command search.

Tools and commands work in the box's local units in the frame's own space, so they are exact at any zoom (tested at zoom 2²⁰ in a frame 2⁴⁰ from the root).

### The six new kinds

Block arrow (head length, shaft width), star (tips 3–32, inner radius), polygon (sides), parallelogram (slant), cross (arm width) and cloud (no parameters). They are ordinary kinds of 0010 and follow its rules; image masks have them too.

### Choices about user behaviour (Claude's)

- The new kinds, the pen and the point tool are in **advanced mode** only, to keep quick mode short.
- **Shortcuts `d` (pen) and `e` (edit points).** `p` is taken by the tool that edits the path on the canvas ([0020](0020-editing-the-path-on-the-canvas.md)).
- **The double click** with the select tool opens the point tool on a free shape. The interface asks the element type which tool its double click opens (`openTool`, 1.31), so other types can use it.
- **The point tool converts** a shape that is not free when it starts, rather than refusing it.
- The **cloud** is our own design: nine circular bumps of different sizes, scaled to the box.

## Known limitations

- Two users who change the same shape's points at the same time keep one version (last writer wins on the whole value), and the box and the points may come from different users for a moment, until the next change fits them again.
- Arrowheads become plain marks on conversion: they no longer follow a changed outline width.
- The pen does not snap to guides or other points; Shift only keeps the angle to steps of 15°. On a map it goes to the map's lines and places, and follows a line from one point on it to the next ([0085](0085-following-lines-on-a-map.md)).
- No boolean operations (union, difference), no knife, no simplifying of points.
- The bundle of the viewing part grew from 57 137 to 67 647 bytes (the reader, the drawing of points, the new kinds and their texts in two languages).
