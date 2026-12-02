# 0045 Export to SVG

- Status: proposed
- Date: 2026-12-02
- Code: `packages/renderer/src/svg-canvas.ts` (`SvgCanvas`), `CanvasRenderer.renderRegionSvg` in `renderer.ts`; `SvgRenderer` and `ExportContext.renderSvg` in `packages/extension-api/src/transfer.ts` (interface 1.24); `renderSvg` and `svgFontFaces` in `packages/editor/src/export-render.ts`; the SVG exporter in `packages/extensions/export-image/src/index.ts` (`SVG_EXPORTER`) and its messages; `tests/e2e/export-svg.spec.ts`

## Context

F2-16 (split from F2-05) asks for a drawing context that writes SVG instead of painting, so that the element types need no change (they draw through the drawing context only, [0005](0005-extension-interface.md)); text as text with the fonts embedded, or as outlines, by choice; image files embedded. Approved when an SVG drawn again by the browser equals the PNG export of the same region within a threshold, for each element type and frame style.

## Decision

### A canvas that writes SVG

The renderer draws through the part of the Canvas 2D API it uses (`Canvas2D`, [0004](0004-rendering-engine.md)), and every element type draws through the drawing context the renderer makes over it. So the SVG is made one level below the element types: `SvgCanvas` is a `Canvas2D` that records what is drawn as SVG, and the renderer draws a region into it as it draws one into a canvas (`renderRegionSvg`). Nothing in the element types, the frame styles or the drawing context changed.

- **Paths.** As a canvas does, each point goes through the transform in force when it is added; arcs and ellipses become cubic curves (at most a quarter turn each) first, so any transform is exact. A fill is written in the picture's coordinates. A stroke is written in the coordinates of the transform in force when it is stroked, with that transform on it, so its width and dashes are those the element gave.
- **Paint.** Colours as they are given; linear and radial gradients with the transform they were used with; the global alpha as `opacity`; joins, caps, the miter limit, dashes, and the fill rule.
- **Clipping.** A clip opens a group with a `clipPath` that ends when the state it was made in is restored.
- **Text** is written as `<text>` with the font, size, weight and style the renderer drew it with and its transform (which carries the renderer's stretching of each piece to the stored line widths, [0032](0032-same-text-everywhere.md)). Its width is pinned to the width the browser's canvas gives it in that font (`textLength`), so a viewer that sets the letters a little differently still puts each piece where the canvas does. The program's font files for each family used are embedded as `@font-face` rules with data URLs (`svgFontFaces`), with their Unicode ranges.
- **Images** are embedded as PNG, once per picture drawn, at the resolution the renderer chose for the picture's size, and cropped as drawn.
- **The background** is what the renderer draws (the canvas's colour or gradient), or nothing with "Transparent background".

The region is first drawn on a canvas until the images and fonts it needs have come (as `renderRegion` does), then once into the SVG canvas.

### In the export

`ExportContext.renderSvg` (interface 1.24) draws a region into an SVG file's text. SVG is a third format of the picture exports ([0034](0034-export-to-pictures.md)): "SVG drawing", with the same scopes (a slide, every slide of a path, the selection, the whole canvas), the width (the SVG's size in pixels; it scales without loss), one picture per step of a slide by choice, and a transparent background by choice.

**Measured** (`export-svg.spec.ts`, a slide with the canvas's gradient background, frames of the three styles, one of them clipping with a radial fill, the seven kinds of shape, a text in serif italic and Greek, and an image file; 960 pixels wide): the SVG drawn by the browser differs from the PNG export in 0.69 % of the pixels in Chromium and 0.07 % in Firefox (perceptual threshold 0.1), at the edges of shapes and letters. The test fails above 2 %.

## Deviation from the plan

**Text as outlines is not offered.** It needs the outlines of the glyphs, which the canvas does not give: the font files would have to be read (they are WOFF2, compressed with Brotli, which a page cannot count on unpacking: the browsers' DecompressionStream has gzip and deflate; written from memory, not checked) and their glyphs laid out as the text engine does. That is a package of its own; text as text with the fonts embedded keeps the letters exact wherever the SVG is opened, and drawing programs (Inkscape) can turn it into outlines. It can come with the fonts of phase 3 (F3-15).

## User behaviour (Claude's choices)

- SVG is offered beside PNG and JPG in the export menu, with the same choices.
- Text stays text, with the fonts embedded; there is no choice of outlines (above).
- Images are embedded at the resolution the picture's width calls for, as PNG.

## Known limitations

- An image is embedded as PNG even when its file is a JPEG, so a photo makes a larger SVG than the JPEG it came from.
- Every file of a font family that is used is embedded, also the files for scripts the text does not use (the browser picks by Unicode range); an SVG with a little text is some hundred kilobytes.
- A stroke painted with a gradient would place the gradient wrongly; no element type does that today.
- WebKit's SVG renderer is not measured here (it runs in GitHub's tests, without a recorded figure).

## Tests

- `packages/renderer/src/svg-canvas.test.ts`: fills through a transform, strokes in their own coordinates with width, dashes and opacity, a full circle as four curves, clipping until restore, gradients with their transform, text with its font and width, the font strings the renderer writes, and what is left open closed.
- `tests/e2e/export-svg.spec.ts` (Chromium, Firefox, WebKit): the slide above as PNG and as SVG; the SVG is the PNG within the threshold, its text is text, a font is embedded and so is the image.
