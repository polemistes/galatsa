# 0051 Image adjustments and masks

- Status: proposed
- Date: 2026-12-04
- Code: in `packages/extension-api` (interface 1.29): `color-matrix.ts` (`ColorMatrix`, `applyColorMatrix`, `composeColorMatrix`), `ImageDrawOptions.colorMatrix` (`draw.ts`), the `range` field control and `SelectOption.advanced` (`fields.ts`); in `packages/renderer`: versions with a colour matrix in `images.ts` (`ImageCache.pick` with a matrix, `adjustNow`, `workerAdjuster`), `draw-context.ts`; the image extension (`view.ts`: the keys, the matrices, the mask, hit testing; `index.ts`: the fields and commands; `crop.ts`: Shift and moving the image under the crop); in `packages/extensions/shape`: `traceMask`, `insideMask`, `maskKinds` (`draw.ts`); in `packages/editor`: the slider (`FieldControl.svelte`, `Properties.svelte`); `packages/renderer/src/svg-canvas.ts` (an image's transform, see "Found on the way"); the desktop app's check `adjust`; tests in `packages/extensions/image/src/adjust.test.ts`, `image.test.ts`, `packages/renderer/src/images-adjust.test.ts`, `packages/format/src/image-adjustments.test.ts`, `tests/e2e/image-adjust.spec.ts`, `tests/e2e/export-svg.spec.ts`, `tests/e2e/webkitgtk/image_adjust_check.py`

## Context

Phase 3 plan, F3-05: brightness, contrast, saturation, black and white, sepia and a tint for an image file, a mask in the form of a closed shape kind, "Reset adjustments", and in the crop tool Shift for fixed proportions and moving the image under the crop (the known limitations of [0012](0012-images-and-assets.md)). The plan fixed the keys and how the adjustments are computed (T27): one colour matrix, applied by the renderer itself to the pixels of the version drawn, not by the canvas's `filter`, so every engine gives the same pixels; the original file is never touched.

## Decision

### The data

New keys in `galatsa.image/image`, each optional, read by `readImage`:

| Key                                    | Value                                                                     | Missing or wrong |
| -------------------------------------- | ------------------------------------------------------------------------- | ---------------- |
| `brightness`, `contrast`, `saturation` | -1 to 1, 0 unchanged; out of range drawn clamped                          | 0                |
| `filter`                               | `none`, `grayscale` or `sepia`; a later version's drawn as none, silently | `none`           |
| `tint`                                 | A colour `#rrggbb` or `#rrggbbaa` (the alpha its strength), or null       | null             |
| `mask`                                 | A shape kind's name, or null; a kind this version lacks is a rectangle    | null             |
| `maskRadius`                           | Corner rounding as a part of the box's shorter side, 0 to 0.5             | 0.1              |

What the plan left open (Claude's choices):

- **`maskRadius` is a part of the shorter side,** not world units as a shape's corner rounding: resizing or scaling an image then never has to change its data. Its default 0.1 makes the rectangle mask rounded, so "Rounded rectangle" is one choice in quick mode.
- **A mask kind** must be a closed kind (rectangle, ellipse, triangle, speech bubble today); its parameters take their defaults. A name of a later version's kind, or of an open one, is kept and drawn as a plain rectangle, without a report, as the plan asked.

The asset id is the same before and after every adjustment (a test, and the browser test).

### The matrix

`adjustmentMatrix` composes, in this order: brightness (adds the amount to each channel: 1 white, -1 black, as presentation programs' brightness), contrast (about the middle grey, slope 1 + amount below 0 and 1 / (1 - amount) above, at most 100: -1 grey, 1 a step), saturation (CSS `saturate(1 + amount)`), the filter (`grayscale` is saturation -1; `sepia` is CSS `sepia(1)`) and the tint. Grey uses the Rec. 709 weights 0.2126, 0.7152, 0.0722, as the CSS filters do; the sepia numbers are those of [Filter Effects Module Level 1, 13.1.2](https://www.w3.org/TR/filter-effects-1/#sepiaEquivalent) (checked against the source). Channels are the stored sRGB values, not linear light, and not premultiplied by alpha.

**The tint** (Claude's choice): the image's grey in the colour, its brightest channel at 1 for white, black kept black, mixed with the image by the colour's alpha. A matrix cannot map black to black, white to white and grey to the colour, which a non-linear "recolour" does; this is what a matrix can do, and is like sepia.

### How the renderer applies it

`DrawContext.drawImage` takes `colorMatrix` (1.29). The image cache keeps versions with a matrix next to the decoded versions, in the same byte budget, evicted the same way:

- **The version drawn** is made in a worker (made from a string, like the decoding worker; the matrix code is the same function the main thread uses, `applyColorMatrix`, written into it), from a copy of the decoded version. Where no worker can be made, or it does not answer, it is made on the main thread. The plan said "in the worker that decodes": Chromium and Firefox decode with `ImageDecoder` and have no worker of ours, so one worker applies matrices in every engine.
- **It is made once the same matrix has been asked for 120 ms** (`ADJUST_SETTLE_MS`, a choice): a slider being dragged asks for a new matrix at every pointer event and never starts the large one.
- **Meanwhile**, a version with the same matrix of another size is drawn, or one made at once on the main thread from the smallest decoded version, scaled down to 512 by 512 if it is larger (`ADJUST_NOW_PIXELS`, a choice). So the drag is followed at every frame, slightly soft, and sharpens a tenth of a second after it stops.
- Exports wait for the exact version as for any image (`renderRegion` settles the cache), so PNG, JPEG, PDF, SVG (the adjusted pixels embedded) and the player draw the adjusted pixels.

Measured (`image-adjust.spec.ts`, a 12-megapixel JPEG filling the view, 60 slider moves a frame apart): no frame over 33 ms in Chromium and Firefox, `render()` at most 7 ms; 53 to 60 small versions made at once and one large one, in the worker. The 12-megapixel zoom test's limits are used (no frame over 100 ms, at most three over 50 ms, drawing under 25 ms).

### The mask

The image is drawn clipped to the kind's outline (`traceMask`, the shape extension's own outlines, so a new closed kind is a mask too, with a label of the image extension's own: a test checks that every closed kind has one). **A masked image is hit inside its mask only** (`insideMask`), so what is behind it can be clicked beside it.

### Commands, fields, modes

`set-style` sets any of the keys (and opacity), one undo step, refusing values out of range, unknown filters and kinds that are not closed; it is in quick mode now, since quick fields use it. `reset-adjustments` sets brightness, contrast, saturation, filter and tint back to none in one step (the mask, the crop and the opacity stay); it is a button under the fields, beside "Show the whole image".

**Quick:** the filter with "None" and "Black and white", and the mask with "None", "Rounded rectangle" and "Ellipse". **Advanced:** sepia, the three sliders and the tint under "Adjustments", every closed kind and the rounding under "Mask". An option of a select can now be for advanced mode only (`SelectOption.advanced`); in quick mode it is shown while it is the value.

**The slider** (`range`, 1.29) is a new field control: dragging shows each value as a preview (the same gesture as a colour being dragged), and it is set once, one undo step, when let go; the arrow keys step it. `percent` shows the value as a percentage beside it.

### The crop tool

- **Shift keeps the proportions** of the crop: a corner follows the side that changes most, from the opposite corner; a side changes the other side about its middle; within the image.
- **Dragging inside the crop moves the image under it** (the cursor a hand): the element is previewed with the moved crop (a gesture), the overlay shows the whole image moving, and on release `crop` runs with `move: true`, which keeps the box where it is and refuses a crop of another size.

### Concurrent edits and deleted content

The keys are plain values in the image's data: two users setting different keys keep both (a test). There is no content inside an image that is deleted; "Reset adjustments" writes the default values, so a reset tint is not in a copy to share (a test).

### Size

The standalone player grows by 10 867 bytes minified (264 869): the renderer's versions with a matrix and their worker, the matrices and masks, their texts. The whole player (`viewer-bundle.test.ts`) is 274 040. Both limits are set to that plus 15 %.

### Found on the way

The SVG export put an image's transform on an inner `<svg>` element, which SVG 1.1 does not allow and WebKit ignores: in Safari and WebKitGTK every image in an exported SVG was drawn at its pixel size in the corner (since [0045](0045-export-to-svg.md)). The transform is now on a group around it; the WebKitGTK check shows the adjusted, masked image in the SVG.

## Known limitations

- The tint is linear (see above); there is no duotone or "recolour" with two colours.
- A mask is the kind's outline at its default parameters: a speech bubble's tail cannot be moved, and a mask cannot be moved or sized apart from the image.
- The crop tool still works in root space (as before, [0012](0012-images-and-assets.md)), so its handles and moving the image are imprecise deep inside a frame far from the root.
- The matrix works on the stored sRGB values; a browser that keeps canvas pixels premultiplied by alpha loses some precision in the faint parts of a transparent image.
- The slider has no number box beside it; the value is shown as a percentage only.
- The desktop app's check `adjust` tells whether the web view allowed the worker; where it does not, matrices are applied on the main thread (correct, slower).
