# 0062 Drawing by hand

- Status: proposed
- Date: 2026-12-07
- Code: the extension `packages/extensions/freehand`: the data and its reader (`model.ts`), simplifying, smoothing, drawing, hitting and the eraser's sweep (`geometry.ts`), the view part (`view.ts`), the tools' choices (`options.ts`), the pen, the highlighter and the eraser (`tools.ts`), the commands, the properties and the panel "Drawing" (`index.ts`); in `packages/extension-api`: `ToolPointerEvent.samples` and `ToolDefinition.folded` (`tool.ts`, interface 1.37); in `packages/editor`: the folded pointer positions (`dom.ts`, `editor.ts`), a finger moving the canvas once a pen is seen (`pointers.ts`), folded tools in quick mode (`ui/toolbar.ts`), three icons (`ui/icons.ts`).
- Tests: `packages/extensions/freehand/src/freehand.test.ts`; `packages/format/src/freehand.test.ts`; `packages/editor/src/pointers.test.ts`, `packages/editor/src/ui/toolbar.test.ts`; `tests/e2e/freehand.spec.ts` (Chromium, Firefox, and WebKit in GitHub), `tests/e2e/freehand-measure.spec.ts` (Chromium and Firefox), strokes in `tests/e2e/export-svg.spec.ts` and `tests/e2e/export-images.spec.ts`; `tests/e2e/webkitgtk/freehand_check.py`.

## Context

Package F3-04 of the plan: a pen, a highlighter and an eraser, with pressure where the device has it, smoothing, and colour and width chosen while the tool is in use. [0001](0001-document-model-and-file-format.md) sketched one element holding many strokes; the plan chose one element per stroke instead (T28, Claude's choice, approved with the plan), so that moving, deleting, ordering, "one at a time" and undo work as for every other element, with no new code. Drawing during a presentation is not part of it.

## Decision

### The data

One element per stroke, of the type `galatsa.freehand/stroke`. Its box holds the stroke: the points' bounds, padded by the widest radius. The data, as `model.ts` lists it:

| Key         | Value                                                                                                                | Default   |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | --------- |
| `points`    | One JSON list, flat: x, y and pressure per point; x and y as fractions of the box, pressure 0 to 1 (0.5 without one) | none      |
| `color`     | A colour as the shapes store it, palette colours too                                                                 | `#1e293b` |
| `width`     | The width at pressure 0.5, in the box's units                                                                        | `2`       |
| `kind`      | `pen` or `highlight`                                                                                                 | `pen`     |
| `smoothing` | How much the line is smoothed when drawn, 0 to 1                                                                     | `0.5`     |

`points` is one value, not a Yjs list: a stroke is written once, when the pen is lifted, and two users never add points to the same stroke. The reader is total and lenient as for shapes ([0005](0005-extension-interface.md)): a kind it does not know is drawn as a pen, a number out of range as the nearest in range, and only a value of the wrong form is reported. More than 20 000 points (a tripwire, E29) are left out of the drawing. A stroke has no hidden content: the eraser removes whole elements.

### Drawing a stroke

- **The positions.** Browsers fold the pointer moves between two frames into one event; the ones folded away are taken from `getCoalescedEvents()` where the browser has it, and passed to tools as `ToolPointerEvent.samples` (interface 1.37), only for moves with a button down. A tool that does not read them gets what it got before.
- **Pressure** counts only for a pointer of type `pen`, and only while the setting "Pressure" is on; a mouse and a finger draw at 0.5. The radius at pressure p is w/2 × (0.25 + 1.5 p): a quarter of the width at no pressure, the width at 0.5, and 1.75 times it at full pressure.
- **Width** is chosen in pixels on the screen: the stroke's `width` is the pixels divided by the zoom, so a stroke is as wide on the screen as the panel said while it was drawn, at any zoom.
- **Simplified when lifted.** The points are simplified (Ramer–Douglas–Peucker, counting the radius as a third coordinate) to within a quarter of a screen pixel, then fitted to their box.
- **Smoothed when drawn.** Smoothing is not stored: when drawn, the line is resampled and smoothed with a Gaussian whose reach is the smoothing times twice the width, narrowing towards the ends so the ends stay where they were drawn. The line shown while drawing is worked out by the same function (`finishedLine`) from the same points, so the stroke does not move when the pen is lifted.
- **Where it goes.** The stroke goes into the frame the press starts in, chosen as shapes drawn with a tool are ([0025](0025-guides-and-snapping.md), `drawingParent`), worked out in that frame's space, so it is exact deep inside frames far from the root (tested at zoom 2^20, 2^40 from the root).
- **One undo step per stroke.** Pressing Escape while drawing drops the stroke; a press without moving makes a dot.

### The pen and the finger

Once a pointer of type `pen` has been seen, a finger moves the canvas instead of using the tool, and a pen that goes down while a finger is down takes over from the finger (`pointers.ts`). Before a pen is seen, a finger draws, so a tablet without a pen can draw too.

### The eraser

The eraser removes every stroke its path touches: the path's segments against each stroke's line, within the stroke's radius and the eraser's. Strokes touched are shown grey until the eraser is lifted, and removed then, as one undo step. It removes strokes only: shapes, texts and other elements are left alone. Rotated strokes are hit in their own space.

### The tools and the panel

- **Pen** (key N), **highlighter** (key H) and **eraser** (key X) are one button in the toolbar with a menu, in quick mode too: `ToolDefinition.folded` (interface 1.37) asks for that, since three more buttons made the quick toolbar too wide at 1280 pixels. The button shows the last of the three used.
- **The panel "Drawing"** is shown in the properties column while one of them is the tool. In both modes: colour (not for the eraser) and three widths per tool (thin, medium, thick: the pen 2, 4 and 8 pixels, the highlighter 12, 20 and 32, the eraser 10, 24 and 48). In advanced mode also: a free width in pixels, smoothing, and pressure on or off (the pen).
- The choices are the user's settings, kept on the machine, not in the document: the next presentation draws with the same pen.
- A stroke's properties (colour, width, smoothing, kind) are changed as for any element, each as one undo step.

### How a stroke is drawn

- **One width** (a mouse, a highlighter, pressure off): the line, stroked with round ends and joins.
- **Varying width, close up**: one shape, the union of a circle at each point and the band between each two circles, filled as one path with every part turning the same way. A circle is left out only where the line goes straight on in one width: even a slight turn leaves a wedge between two bands' ends, and a change of width a gap, each seen as a thin line across a thick stroke.
- **Varying width, thin on the screen** (no wider than 4 device pixels in radius), with opaque ink: runs of polylines, each stroked in one width, cut wherever the radius has moved by more than a quarter of a device pixel. This is about a sixth of the time of the shape, and shows no steps at that size. See-through ink is drawn as one shape, since runs overlap where they meet.
- **A highlighter** is drawn at 40 % opacity, in one width.
- **Level of detail.** The line is simplified to within a quarter of a device pixel for each power of two of the zoom, each level kept once worked out. What is worked out from a stroke's points is kept by the data's own list of points (a weak map), since the renderer reads an element's data with every frame.

The view part draws through `DrawContext`, so the player, the thumbnails and the exports draw strokes as the canvas does.

### Measured

`tests/e2e/freehand-measure.spec.ts` draws 500 strokes of a pen with pressure (80 points each before simplifying, width 4, smoothing 0.5) in a grid, against the benchmark's targets (95 % of frames within 16.7 ms in Chromium and 33 ms in Firefox and WebKit, none over 100 ms): all in view, panning close up, and zooming from all to one. On the development machine, headless, 2026-12-07:

| Browser  | All in view, median / 95 % | Panning, 95 % | Zooming, 95 % | All frames, 95 % / most |
| -------- | -------------------------- | ------------- | ------------- | ----------------------- |
| Chromium | 4.4 / 5.1 ms               | 3.2 ms        | 8.0 ms        | 5.5 / 9.9 ms            |
| Firefox  | 19 / 21 ms                 | 3 ms          | 18 ms         | 20 / 31 ms              |

Drawn as one shape at every size, Chromium's frames with all in view took 15–16 ms, at the target's edge; the runs brought that to 5. Frames drawn back to back in one script, without the browser showing each, gave one frame of over 800 ms in Chromium: the browser had held the canvas's work and did it at once. The test therefore shows each frame before drawing the next, as the screen does.

## User behaviour (Claude's choices)

1. The pen draws with the pressure of a pen only; a mouse and a finger draw in one width.
2. Once a pen is seen, a finger moves the canvas; before that, a finger draws.
3. Widths are chosen in pixels on the screen, so a stroke is drawn as wide as it looks, at any zoom.
4. The three widths per tool: the pen 2, 4 and 8 pixels, the highlighter 12, 20 and 32, the eraser 10, 24 and 48.
5. The tool's choices are the user's settings, not the document's.
6. The three tools are one button with a menu in both modes, with the keys N, H and X.
7. The tool stays after a stroke, for the next; drawing a stroke clears the selection.
8. The eraser removes whole strokes, and only strokes.
9. A highlighter is see-through at 40 %, in one width, yellow unless chosen otherwise.

## Known limitations

- Drawing during a presentation is not here (the plan: the audience layer in phase 5, or a wish of the users').
- The eraser removes whole strokes; it does not cut a stroke in two.
- Pressure has only been tested with pointer events sent by the tests, not with a real pen; the users try with a pen if they have one.
- Where a browser does not have `getCoalescedEvents()`, a fast stroke has fewer points.
- Highlighter strokes over each other darken where they overlap.
- The measurement is a regression check in a headless browser on the development machine, not a measurement on the users' machines.

## Alternatives considered

- **One element with many strokes** ([0001](0001-document-model-and-file-format.md)): fewer elements, but moving, deleting, ordering, "one at a time" and undo of a single stroke would each need code of their own.
- **Storing the smoothed line.** The points would be many more, and changing the smoothing afterwards would not be possible.
- **An outline polygon** (the line's two sides joined): one contour per stroke, but sharp turns make the inner side loop back, and filled, a loop can cancel out and leave a hole.
- **Constant width when the width is not seen.** Simplest, but at the sizes where it saved time the varying width still showed as lighter and darker parts of the line.
