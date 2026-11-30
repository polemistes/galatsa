# 0021 Colours, the palette and the canvas's background

- Status: proposed
- Date: 2026-11-30
- Code: `Fill`, `readFill`, `isFill`, `fillCss`, `linearGradientLine`, `radialGradientEllipse`, `BACKGROUND_SETTING`, `paletteSetting`, `BACKGROUND_SLOT`, `DEFAULT_PALETTE` and `readPalette` in `packages/extension-api/src/fill.ts`; `DrawContext.fill(path, fill, box?)`, the field control `fill`, `CommandDefinition.selectionMenu` and `isBackground` in `packages/extension-api`; `FillValue` and `FrameData.fill` in `packages/core`; `backgroundsToBack` and `settleBackgrounds`, the restacking, removing a frame, ungrouping and a frame's fill on the clipboard in `packages/extensions/basics`; the band in a frame in `packages/extensions/select`; `paint.ts`, `CanvasRenderer.setBackground` and `Thumbnails.setBackground` in `packages/renderer`; the built-in extension `editor.canvas` (`packages/editor/src/background.ts`), `Editor.background`, `palette`, `previewBackground` and `importBackground`, the pointer passing over background elements in `services.ts`, `context-menu.ts` and `editor.ts`, and `ColorPicker.svelte`, `color-picker.ts` and `BackgroundDialog.svelte` in `packages/editor/src/ui`; `PlayerOptions.background` and `Stage.setBackground` in `packages/player`; the shape type's fill in `packages/extensions/shape`; `use-as-background` in `packages/extensions/image`; `tests/e2e/colors.spec.ts`, `tests/e2e/colors-visual.spec.ts`, `tests/e2e/webkitgtk/colors_check.py`

## Context

Users asked for four things that belong together:

- a fill that is one colour or a gradient between two colours, straight or round;
- the presentation's own palette of six to eight colours, shown first in every colour picker;
- a background for the canvas, a colour or a gradient that fills the whole screen whatever the zoom, also in the presentation, reached from the canvas's menu and the toolbar;
- an image used as a background: put at the back, not selectable with a click or a band, zooming and moving with the canvas, listed in a background dialog where it can be detached or deleted, and chosen from a file there.

The colour fields used the browser's colour picker, which knows no palette, cannot say "none" and looks different in every browser. Frames already had a `fill` in the model, a CSS colour.

## Decision

### One value for fills

`Fill` (`fill.ts`) is plain JSON, stored as it is in element data and in document settings:

- a colour: `"#rrggbb"` or `"#rrggbbaa"`;
- a straight gradient: `{ "kind": "linear", "from", "to", "angle" }`, the angle in degrees within [0, 360);
- a round gradient: `{ "kind": "radial", "from", "to" }`, `from` in the centre.

Where a field allows it, none is `null`. `readFill` reads exactly these forms (a gradient with other keys, or a colour in another syntax, is not a fill); `isFill` is what a command may write; `normalizeFill` writes colours in lower case.

The gradients mean what CSS's mean, so that a swatch in the page (`fillCss`) and the canvas show the same ([CSS Images Module Level 3](https://www.w3.org/TR/css-images-3/#gradients), checked 2026-11-30): for `linear-gradient`, "0deg points upward, and positive angles represent clockwise rotation", and the gradient line through the box's centre is `abs(W * sin(A)) + abs(H * cos(A))` long, so the corners take the two colours; for `radial-gradient` without a size, the ending shape is an ellipse of size `farthest-corner`, with the aspect ratio `farthest-side` would give, that is through the corners with radii `W/2 * √2` and `H/2 * √2`.

### Drawing it

`DrawContext.fill(path, fill, box?)` takes a fill where it took a colour (a colour is a fill, so every caller stays as it was). A gradient spans `box` (an element's whole box), or the path's bounds.

The renderer builds paths in device pixels under the identity transform ([0004](0004-rendering-engine.md)). A straight gradient's two ends are mapped to device pixels in float64 and the gradient made there; element matrices only turn, scale evenly and move, so the ends are all that is needed. A round gradient is a circle of the ellipse's radius in device pixels, under a transform set just before `fill()` that only turns and squeezes it into the ellipse: the canvas places a gradient by the transform in force when the path is filled, while the path was already built. (That this is how the canvas behaves is confirmed by the pictures of a round gradient in Chromium, Firefox and WebKitGTK, not read in the HTML standard.)

**At any zoom.** The canvas works in 32-bit floats; a transform that scaled the unit circle up to the ellipse made the canvas take every point of the path back into the unit circle, and a round gradient was not drawn at all from a zoom of about 2^23 (Chromium), 2^26 (WebKitGTK). So gradients are handed over in numbers of about the size of the screen, worked out in float64: a straight gradient whose line reaches more than 2^20 device pixels beyond the screen is cut to the part across the screen, with the colours at the cuts; a round gradient larger than 2^20 pixels is given, where the screen is near its centre, as a circle as far as the screen reaches with the colour there, and where the screen is far from its centre, as a straight gradient across the screen along the direction from the centre, whose rings are straight there to well under a pixel's worth of colour. The colours at the cuts are mixed as the canvas mixes them (premultiplied by alpha). A box of no size fills with the end colour. Frames are filled with a fill over their box. Shapes take a fill as their fill (their outline stays one colour).

### The canvas's background

A document setting, `core.background` (the example [0001](0001-document-model-and-file-format.md) gave for a setting): a fill, or `null` or nothing for white. It belongs to the screen, not to the canvas: the renderer paints it over the whole drawing area before the elements, in screen pixels, so it looks the same at every zoom and wherever the camera is. The editor's canvas, the thumbnails and the presentation draw it; each follows the document (`setBackground`), and the presentation reads it again after every change it is told of. A region drawn to a picture (`renderRegion`) has it over the whole picture, as a screen of that shape would.

### The palette

Eight document settings, one per colour, `core.palette.0` to `core.palette.7`, so that two users changing two colours at once both keep their change and undo takes back one colour. Where one is missing, or is not a colour, the default's colour stands (dark slate, white, blue, green, yellow, orange, red, purple). A palette colour is a plain colour: changing the palette changes nothing that is coloured already.

### The program's colour picker

`ColorPicker.svelte` replaces the browser's picker in the properties panel and in the toolbar over the selection, for the controls `color` and `fill`, and is the background dialog's. A swatch (with a red stroke for none and a "?" for values that differ) opens a panel:

1. for a fill: one colour, a straight gradient or a round one; for a gradient, its two ends ("From" and "To", or "Centre" and "Edge"), the one being edited marked, and the straight one's angle;
2. the presentation's colours, with "Change the palette";
3. any colour: a square of saturation and brightness, a hue slider and a colour code (`#rrggbb` or `#rgb`);
4. "None" where the field allows it, and "Close".

Every choice is one undo step. A colour dragged in the square or on the slider is previewed (through the field's gesture, as before) and written once when it is let go; the arrow keys in the square preview, and letting go of the key writes. A panel closed before a preview was let go drops it. "Change the palette", then a colour of the palette, makes the square, the slider and the code change that palette colour (one undo step each) instead of the field.

**Keyboard.** The swatch is a button; Enter or Space opens the panel with the keyboard on the palette (on the colour the field has, if it is there). The palette is one stop in the Tab order and the arrow keys, Home and End move along it; Tab goes through the rest; Escape closes the panel and gives the keyboard back to the swatch. A press outside, or the keyboard leaving it, closes it.

### Background images

An element is a background when its `ext` slot `core.background` is `true` (an envelope-level mark, [0001](0001-document-model-and-file-format.md) section 9.4, so any element type could be one; the program offers it for images). The editor's pointer passes over it as over empty canvas: `SceneQuery.elementAt` (also with `locked`, so the padlock of [0019](0019-around-the-selection.md) is never shown for it) and `elementsIn` (bands, select all, "Show everything") leave it out, and the editor's own hit tests (the context menu, the double click) do too. So a drag on it moves the canvas, a right click gives the canvas's menu, a double click starts a text, and Delete never reaches it.

A background is never selected, whatever asks for it: the editor's selection service lets none in, and drops one from the selection when an element becomes one (undo of a detach). The band of the selection tool in a frame leaves it out too, and removing a frame or a group selects what was in it except backgrounds.

Backgrounds stay at the back of the container they are in: "To the back" and "Send backward" stop in front of them (and are greyed out right in front of them), and a background left in front of something by another change goes to the back again with the restack. When a frame or a group with a background in it is removed, the background goes to the back of the container it is in now, so that it covers nothing that lay behind the frame. It is drawn as any element: it zooms and moves with the canvas, and with the frame it is in.

- **"Use as background"** (`galatsa.image/use-as-background`) is in the context menu of selected images that are not backgrounds yet. It marks them and puts them at the back of where they are, the canvas or the frame they are in (whose background they then are), keeping their order among each other; one undo step, and they leave the selection.
- **The background dialog** says why an action on a background image is refused: where the frame it is in is locked, it names the frame and says to unlock it first. A frame that is gone is not given as its place.
- **The background dialog** ("Change the background …", `editor.canvas/change-background`, in the canvas's menu and the toolbar) has the canvas's background, with the picker, shown on the canvas while a colour is dragged; and the background images, by name (the element's, else the file's), where they are (on the canvas, or in a frame), with "Detach from the background" (`editor.canvas/detach-background`) and "Delete" (the basics' delete), each one step; and "Choose an image …", which imports the file and puts it at the back of the canvas so that it covers what is seen of it, proportions kept and centred (`editor.canvas/add-background-image`, one step with the import's paste). It is a modal dialog, opened and closed through the panel service (`editor.canvas/background`).

### Changes to the extension interface

All additive: `Fill` and its helpers; `FillValue` in core, the type of a frame's `fill` (the clipboard takes a frame's fill as a fill and refuses other CSS colours); `DrawContext.fill` takes a fill and a box; the field control `fill`; `CommandDefinition.selectionMenu` (an entry in the context menu of a selection, shown only where the command would be accepted for it, in groups after the editor's own and before "Select all"); `isBackground`. The interface's minor version is raised when this is merged.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

1. The background belongs to the screen (it stays put while the canvas moves); a background that moves with the canvas is an image used as a background.
2. The default palette's eight colours.
3. A new gradient made from a colour runs from it to white, or to dark slate for a light colour, at 180° (downwards, CSS's default); one made from none starts from what none looks like (white for the canvas, black elsewhere).
4. Choosing a palette colour closes the picker for one colour; for a gradient it stays open, so both ends can be chosen.
5. The arrow keys move the point in the square by 1 % (10 % with Shift); one undo step per press.
6. "Change the background …" comes last in the canvas's menu, before "Select all", and has a button in the toolbar.
7. Background images are left out of "Select all" and "Show everything" too.
8. An image chosen in the dialog covers what is seen of the canvas (nothing left uncovered), rather than fitting inside it.
9. "Use as background" does not take an image out of a group; it goes to the back of the group.
10. None for the canvas's background means white.

## Known limitations

- An image used as a background inside a group moves with the group, which can still be selected by its other members.
- The picker has no field for opacity; a colour with an alpha part keeps it until another colour is chosen.
- A gradient of a shape turned during a drag of the shape tool's preview is drawn over the unturned box.
- The thumbnails are drawn again for every change of the background, all of them, in idle time ([0018](0018-path-panel-and-side-panels.md)).
- Exports (later) must draw the background too.

## Tests

- `packages/extension-api/src/fill.test.ts`: fills read and refused, angles in range, normalised and compared, as CSS; the background and the palette from settings.
- `packages/renderer/src/paint.test.ts`: a straight gradient on its CSS line through the element's matrix, a round one under the ellipse's transform, a frame's gradient, the background the same at a zoom of 2^-20 and 2^20, `setBackground`, and the background in a region drawn to a picture; `thumbnails.test.ts`: drawn again for a new background, not for the same.
- `packages/extensions/shape/src/shape.test.ts`: a gradient as the fill, drawn over the box, written in lower case as one step; refused for the outline.
- `packages/extensions/image/src/image.test.ts`: "Use as background" as one step, at the back in order, the selection let go, not twice nor for a locked image.
- `packages/editor/src/background.test.ts`: the background set, drawn, previewed and undone; refused values; the dialog from the canvas's menu and the toolbar; the palette, one step, changing nothing coloured; background elements passed over by a click, a band, select all and the padlock, a drag moves the canvas, a right click gives the canvas's menu, a double click starts a text; listed with their frame, detached and deleted as one step; an image filling the visible part, at the back; an extension's entry in a selection's menu where it would be accepted. `import.test.ts`: an image file imported as a background. `ui/color-picker.test.ts`: colours and hue, saturation and value, codes, keys, modes and ends, where the panel stands.
- After the review: `packages/editor/src/background.test.ts` also has backgrounds never selected (the selection service, a band in a frame, removing a frame or a group, undo of a detach), backgrounds kept at the back by "To the back" and "Send backward" on the canvas and in a frame, two palette colours changed at once by two users both kept and undone one by one, the dialog's reason in a locked frame, and a frame that is gone given as no place; `packages/renderer/src/paint.test.ts` round gradients at a zoom of 2^30, far from and at their centre; `packages/editor/src/overlay.test.ts` a gradient's box projected in the overlay; `packages/extensions/basics/src/commands.test.ts` a frame filled with a gradient copied and pasted, and CSS colours that are not fills refused.
- `packages/format/src/colors.test.ts`: save and open give the same document with a background, a palette, gradient fills and a background image.
- `tests/e2e/colors.spec.ts` (Chromium and Firefox, and WebKit where Playwright's WebKit runs): the picker with the keyboard and the mouse, gradients, a drag in the square as one step, a code, the hue slider moved back and let go without a step, a key and a drag on it one step each, an emptied angle, the swatch's name, None from the toolbar over the selection; the palette changed from the picker; the background from the canvas's menu, at 2^-20 and 2^20, in the thumbnail and the presentation, undone; an image used as a background, not selectable, a drag moves the canvas, listed, detached, deleted and chosen from a file in the dialog; a band in a frame and removing the frame, and the dialog's reason in a locked frame; a round, a turned round and a turned straight gradient at a zoom of 2^30.
- `tests/e2e/colors-visual.spec.ts` (Chromium and Firefox; pictures stored for those on Linux only): pictures of a straight and a round gradient.
- `tests/e2e/webkitgtk/colors_check.py`: in WebKitGTK with real input, the two gradients drawn, the round one right at a zoom of 2^30, the background the same at both zooms, the picker over the selection, and a background element passed over by a click and a drag.
