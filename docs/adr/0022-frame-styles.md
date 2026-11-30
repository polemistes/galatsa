# 0022 Frame styles

- Status: proposed
- Date: 2026-11-30
- Code: `FrameStyle`, `FRAME_STYLES` and `FrameData` in `packages/core`; `FrameLook`, `readFrameLook`, `frameValueProblem`, `frameDataProblems`, `frameShape`, `frameStroke`, `insideFrameShape`, `DEFAULT_FRAME_STROKE`, `FRAME_STROKE_PIXELS`, `BRACKET_SHARE` in `packages/extension-api/src/frame.ts`, and `EditContributions.frameProperties` with `EditorHost.properties` for frames; `set-frame`, `frameFields`, `FRAME_STYLE_SETTING`, `lastFrameStyle`, `style` on `frame`, and a frame's data on the clipboard in `packages/extensions/basics`; frames drawn and hit in `packages/renderer/src/renderer.ts`; the dashed outline in `packages/extensions/select/src/frames.ts`; the frames' section in `packages/editor/src/ui/properties.ts`; `tests/e2e/frame-styles.spec.ts`, `tests/e2e/frame-styles-visual.spec.ts`

## Context

A frame was drawn only while editing: a thin dashed outline and its name, never in the presentation. The model already had a `fill`, a `stroke` and `clip` for frames ([0001](0001-document-model-and-file-format.md) section 5.2, [0021](0021-colours-and-the-canvas-background.md)), but no field showed them, and the outline was always one device pixel wide. Users asked for frames that can be seen, in the presentation too:

- a style: invisible (as before), a rectangle, an ellipse, or corner brackets;
- a fill (a colour or a gradient), an outline (its colour and width) and "Clip the contents", in the properties panel;
- the frame tool remembering the style chosen last.

## Decision

### The model

A frame's `data` (`FrameData`) has:

| Key           | Value                                                                      | A new frame        |
| ------------- | -------------------------------------------------------------------------- | ------------------ |
| `style`       | `"none"` (the default when missing), `"rect"`, `"ellipse"` or `"brackets"` | the remembered one |
| `fill`        | a fill ([0021](0021-colours-and-the-canvas-background.md)) or null         | null               |
| `stroke`      | a colour `"#rrggbb"` or `"#rrggbbaa"`, or null                             | `"#1e293b"`        |
| `strokeWidth` | a number from 0 to 2^46, in the frame's units                              | 2 screen pixels    |
| `clip`        | a boolean                                                                  | false              |

Every key is plain JSON, replaced as a whole, so two users changing two keys of one frame both keep their change. `readFrameLook` reads the data with defaults for what is missing or not a value of its key (an unknown style reads as `"none"`); `frameValueProblem` says what a command may write, and the clipboard refuses a pasted frame whose data has anything else. Nothing was kept for older documents: there are none to read.

### Drawing

`frameShape` and `frameStroke` build a frame's outlines in its own space, its box from (0, 0) to (w, h), so that everything that draws a frame (the renderer now, the exports later) draws the same:

- **What is drawn.** In a visible style, the fill under the frame's contents and the outline over them. An invisible frame draws neither, whatever its data says. Clipping holds in every style.
- **The shape.** The fill and the clip follow the ellipse inside the box for `"ellipse"`, and the box for the other styles.
- **The outline lies inside the box.** Its centre runs half its width in from the edge, so its outer edge is the box's; it is never wider than the frame's shorter side. A rectangle is the box, an ellipse the ellipse inside it, and brackets are the four corners of the box, each with two arms of 15 % of the shorter side (`BRACKET_SHARE`; at least twice the outline's width, so that a thick line still shows a corner, and at most half the side), with mitred corners and flat ends. A bracket's line is at most a quarter of the shorter side (`BRACKET_MAX_WIDTH`), so its arms always reach out of the corner and never shrink as the line grows.
- **Hit testing.** A frame is hit inside its shape, as it looks: an ellipse not in the corners of its box, where a click takes what lies behind it. Its name above it is a handle in every style. What is inside a clipping frame is hit only inside its shape, so what a clipping ellipse cuts away from its corners is not hit.
- **Putting things into a frame.** Where something goes when it is dropped, pasted, made with "New frame here" or as a new text, or drawn with the frame tool (`frameAt`, `topFrameAt`), an ellipse counts only inside its ellipse, and nothing counts where a clipping ellipse around it (however far up) cuts it away. So nothing is put where it could not be seen.

Since all of it lies inside the box, the frame's bounds stay its box (culling, [0004](0004-rendering-engine.md)), and a slide that follows a frame, which shows the frame's box with no room around it ([0020](0020-editing-the-path-on-the-canvas.md)), shows all of it: an ellipse meets the edges of the screen on the frame's longer side, with the whole of its outline seen. The renderer draws frames for the editor, the player and the thumbnails alike, so the styles look the same in all three.

While editing, the name of every frame stands above it as before; the dashed outline is drawn only for frames that draw nothing (`frameDrawsNothing`): invisible ones, and those in a visible style without fill and without an outline (none, or of width 0), which have nothing else to show where they are.

### A frame around elements

Put around elements (`frame` with `ids`), an ellipse is centred on their bounds and √2 times their size, with its margin and its outline outside that, so that it holds all of them. Drawn at a rectangle (`frame` with `rect` and `ids`, the frame tool), an ellipse takes in only the elements that lie wholly inside its ellipse, within its outline; the others stay where they are.

### The fields

A frame's type is core's, so the fields could not come from an element type ([0005](0005-extension-interface.md) section 3.9). An editing part gives them in `contributes.frameProperties` (fields read from the frame's look), and `host.properties("core/frame", mode)` lists them; the properties panel shows them in a section headed "Frame". The basics extension gives, all in quick mode:

1. **Style**, a choice: Invisible, Rectangle, Ellipse, Corner brackets;
2. **Fill**, the program's colour picker for a fill, with None;
3. **Outline**, the picker for a colour, with None;
4. **Outline width**, a number;
5. **Clip the contents**, a checkbox.

Fill, outline and its width apply only to frames in a visible style, so they appear when a style is chosen. Every field runs the basics' `set-frame` with a `FieldChange`: one key of the frames' data, as one undo step, refused for what is not a frame, locked frames, values the key does not take, and a change that changes nothing. A colour dragged in the picker is previewed and committed once, as for shapes ([0021](0021-colours-and-the-canvas-background.md)). When a visible style is chosen for a frame that would show nothing (no fill, and no outline or one of width 0), the same step gives it the outline a new frame has, so choosing a style always shows the frame. The toolbar over the selection offers a frame's fill as its colour, as it offers a shape's ([0019](0019-around-the-selection.md)), since that is the first colour field.

### The style chosen last

A style chosen with `set-frame` is remembered as the user's own setting `galatsa.basics.frameStyle` (through the settings service, [0020](0020-editing-the-path-on-the-canvas.md); not an undo step, and not in the document). The basics' `frame` command takes a `style`, and without one gives the new frame the remembered style (`lastFrameStyle`, `"none"` until one is chosen). So the frame tool, "New frame here" and a frame put around a selection all make frames in the style chosen last, without knowing about it.

### Changes to the extension interface

All additive: `FrameStyle` and `FRAME_STYLES` in core, `FrameData.style` and `strokeWidth`; `FrameLook` and its helpers; `EditContributions.frameProperties`; the `style` argument of `frame` and the command `set-frame` in the basics. The interface's minor version is raised when this is merged.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

1. An ellipse clips its contents to the ellipse; the other styles clip to the box.
2. The outline lies inside the frame's box rather than across its edge, so a slide that follows a frame shows all of it.
3. An invisible frame draws neither fill nor outline, and its panel shows only the style and clipping.
4. A new frame carries an outline of dark slate (the palette's first colour), 2 pixels wide on screen at the zoom it is made at, which shows when a visible style is chosen; choosing a visible style for a frame that would show nothing gives it that outline.
5. The arms of corner brackets are 15 % of the shorter side; a bracket frame's fill covers its whole box.
6. While editing, the dashed outline is drawn only for frames that draw nothing; every frame keeps its name.
7. What is remembered is the style alone, not the colours or the width, and it is the style chosen last for any frame; it applies to the frame tool, "New frame here" and a frame around a selection.
8. The outline's width is in the frame's units, as a shape's is: it grows and shrinks with the zoom.
9. All five fields are offered in quick mode.
10. An ellipse frame is hit, and found for what is put into it, only inside its ellipse, whether it clips or not.
11. The line of corner brackets is at most a quarter of the shorter side.
12. An ellipse drawn with the frame tool around elements leaves out those not wholly inside it, rather than growing.

## Known limitations

- Patterns as fills come later.
- Exports (later) must draw frame styles too.

## Tests

- `packages/extension-api/src/frame.test.ts`: a frame's look read with defaults, values refused; every style's outline inside the box with its outer edge on the box, an ellipse as one ellipse, brackets as four corners with arms of their share, an outline wider than the frame kept within it, corner brackets showing and growing however thick their line; the shape for fill and clip; points inside the shape.
- `packages/renderer/src/frame-styles.test.ts`: an invisible frame draws nothing of its own; a rectangle's fill under the contents and its outline over them, inside the box; an ellipse and brackets inside the box; clipping to the ellipse, and to the box for an invisible frame; what a clipping ellipse cuts away is not hit; an ellipse is hit only inside its ellipse, and what lies behind its corners is hit. `paint.test.ts`: a frame's gradient fill.
- `packages/extensions/basics/src/frames.test.ts`: a new frame invisible with its outline 2 pixels on screen, a style asked for and one refused; each key changed as one step, written in lower case and normalised; an outline given where a visible style would show nothing; refused for other elements, locked frames, unknown keys, bad values and no change; the style chosen last for the next frames, outside the undo steps; an ellipse around elements holds them, one at a rectangle takes in only what it holds; frames found only inside an ellipse and not where a clipping ellipse (also two levels up) cuts them away, and moving into the frame under elements refused from there; the fields in quick mode. The random commands of the undo and concurrency tests (`testing.ts`) change frames too.
- `packages/editor/src/ui/properties.test.ts`: the frames' section, its fields by style, mixed values; a change of two frames as one step that undo takes back; a colour dragged on a frame previewed and committed once. `packages/editor/src/clipboard.test.ts`: a paste over a clipping ellipse goes into it in the middle and stays on the canvas in its corner. `packages/extensions/select/src/frames.test.ts`: the dashed outline for frames that draw nothing, and only for them. `selection-toolbar.test.ts`: the toolbar over the selection offers a visible frame's fill, and no colour for an invisible one.
- `packages/format/src/frame-styles.test.ts`: save and open give the same document with every style, fills, outlines and clipping.
- `tests/e2e/frame-styles.spec.ts` (Chromium and Firefox, and WebKit where Playwright's WebKit runs): a frame drawn with the tool is invisible; its style, fill, outline width and clipping changed from the panel with the keyboard, one step each, taken back one at a time; the frame tool makes the next frame in the style chosen last, also after the page is opened again; a click in an ellipse's corner takes what lies behind it, its name selects it, and a drop with its middle in a clipping ellipse's corner stays on the canvas while one in the middle goes in.
- `tests/e2e/webkitgtk/frame_styles_check.py`: in WebKitGTK with real input, a frame drawn with the tool made a clipping ellipse, its fill, outline and clipping read back from the canvas, and Ctrl+Z taking the clipping back.
- `tests/e2e/frame-styles-visual.spec.ts` (Chromium and Firefox; pictures stored for those on Linux only): a picture of each style while editing and in the presentation, with a shape reaching out of the frame (clipped by the rectangle, the ellipse and the invisible frame, not by the brackets); the slide that follows the ellipse shows its outline at the stage's edges, and the stage's corners outside it.
