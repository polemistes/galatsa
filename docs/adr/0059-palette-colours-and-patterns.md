# 0059 Colours that follow the palette, patterns and dashed lines

- Status: proposed
- Date: 2026-12-07
- Code: in `packages/extension-api` (interface 1.35): colours of the palette, patterns and how fills are looked up (`fill.ts`), kinds of line (`stroke-dash.ts`), a frame's `strokeDash` and palette outline (`frame.ts`); in `packages/renderer`: the palette of a frame and the lookup (`canvas.ts`, `paint.ts`, `renderer.ts`), patterns (`pattern.ts`, `path.ts`), text while it is edited (`text-dom.ts`, `text-edit.ts`); in `packages/editor`: everything drawn again when the palette changes (`scene-source.ts`), the picker (`ui/color-picker.ts`, `ui/ColorPicker.svelte`), no pattern as the background (`background.ts`); in `packages/extensions`: shapes' `strokeDash` (`shape`), frames' field (`basics`), text and table colours (`text`), series colours (`chart`), an image's tint (`image`), dashes from PowerPoint (`pptx`), whether the background is opaque (`export-image`).
- Tests: `packages/extension-api/src/fill.test.ts`, `frame.test.ts`; `packages/renderer/src/pattern.test.ts`; `packages/editor/src/ui/color-picker.test.ts`, `background.test.ts`; `packages/format/src/palette-and-patterns.test.ts`; `packages/extensions/pptx/src/pptx.test.ts`; `tests/e2e/palette-patterns.spec.ts` (Chromium, Firefox, and WebKit in GitHub), `export-svg.spec.ts`, `export-html.spec.ts`.

## Context

Package F3-16 of the plan asked that a colour chosen from the presentation's palette follows the palette, so that changing a palette colour changes everything in it, as one undo step, in editing, thumbnails and presentation; that "Detach from the palette" makes it a plain colour; that areas can be filled with a pattern (stripes, dots, a grid, hatching) in two colours, with a density and an angle, the same in three engines at any zoom and in a frame far from the root; and that shapes, frames and lines can be dashed or dotted. The palette itself is from [0021](0021-colours-and-the-canvas-background.md).

## Decision

### A colour of the palette

Wherever a colour is stored (a fill, a gradient's ends, a pattern's two colours, an outline, a line, a text and its characters, a table, a chart's series, an image's tint, a frame, the canvas's background), it may be `"palette:<n>"`, n from 0 to 7, or `"palette:<n>/<aa>"` with a transparency of its own (two hexadecimal digits, as in `#rrggbbaa`). It is looked up in the presentation's palette (`core.palette.<n>`, the default palette where a colour is not set) when it is drawn: `resolveColor` and `resolveFill`. A palette colour that is itself transparent and a reference with its own transparency are multiplied.

**The renderer looks it up.** The plan suggested that each type's reader look it up. Instead the renderer sets the palette on its drawing state for each frame, and every colour drawn goes through it: fills, strokes, gradients, patterns, text, the background. One place, so no type can forget, and an extension of another author gets it for nothing. What must know the colour outside drawing looks it up too: a chart's contrast for its labels, an image's tint (a colour matrix), whether an image export's background is opaque, the text being edited in the page, the picker's swatches.

**A palette change draws everything again.** When a `core.palette.<n>` setting changes, every live element is drawn again (`elementsReading`), frames too, since any element may hold a palette colour. A palette change is one undo step, as before ([0021](0021-colours-and-the-canvas-background.md)).

### The picker

A click on a colour of the palette writes the reference, with the transparency the colour had. The picker then says "Follows palette colour N" and offers "Detach from the palette", which writes the colour the reference stands for now. A colour changed in the square, the slider or the code is a plain colour. A chart's automatic series colours are shown as the palette colours they follow.

### Patterns

```
{ kind: "pattern", pattern: "stripes" | "dots" | "grid" | "hatch",
  color, background (null: nothing behind), scale (> 0), angle }
```

`scale` is one repeat in the element's units; `angle` in degrees, 0 up, clockwise, kept within [0, 360), as for straight gradients. As other fills ([0021](0021-colours-and-the-canvas-background.md)), a pattern is read with exactly its keys. The share of a repeat a line covers, and a dot's radius, are shared by the renderer and the swatches (`PATTERN_SHARE`): stripes 0.5, hatching 0.15, the grid's lines 0.12, a dot's radius 0.25. Lines and dots are placed from the element's own origin, so the pattern moves and turns with it.

**Drawn in float64, never with the canvas's patterns.** `createPattern` places tiles with the canvas's transform in 32-bit floats, which comes apart at deep zoom, as gradients did ([0021](0021-colours-and-the-canvas-background.md)). `pattern.ts` works out, in device pixels and float64, the bands (stripes, hatching, both directions of the grid) or the dots that fall in the part of the path that is on the screen; the path clips them. Within a frame, the element's matrix is in the frame's space, as for everything else ([0004](0004-rendering-engine.md), [0014](0014-stacking-and-frames.md)), so a frame far from the root is drawn as well as the root.

**From far away, the average colour.** Where a repeat is smaller than 4 device pixels (8 for dots), or one fill would need more than 100 000 bands or dots, the pattern is filled with the colour it averages to: its colour over its background, weighted by the share it covers. That is what it looks like from far away, and no more work than a colour. These thresholds are snubletråder (E29), set by eye.

**Where.** A pattern can fill shapes and frames. It is offered in advanced mode only, beside a colour and the two gradients. It is not a background of the canvas: a pattern belongs to an area, not to the screen, and the background command refuses one.

**The exports.** The SVG export draws a pattern's bands and dots as paths in a clip, as the canvas does; the HTML file draws it with the player's renderer; PNG and the pages of a PDF are pictures from the renderer. All show it.

### Dashed and dotted lines

`strokeDash`, `"solid"`, `"dash"` or `"dot"`, in a shape's data (outlines and lines) and a frame's (its outline); absent is solid. The dashes are worked out from the line's width when it is drawn (`dashStyle`): a dash 4 widths long and a gap of 3; a dot a square as long as the line is wide, then a gap of one width. Dots are square: dashes of no length with round ends are not drawn alike by every engine, nor by the renderer's very wide strokes at deep zoom.

**From PowerPoint.** `prstDash` `dot` and `sysDot` are read as dotted, `dash`, `lgDash` and `sysDash` as dashed. Dash-dot kinds and a file's own dashes (`custDash`) are read as dashed and told to the report.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

1. A colour clicked in the palette follows it; one changed in the square, the slider or the code does not.
2. Patterns are in advanced mode only, and not for the canvas's background.
3. A new pattern is stripes at 45 degrees, 16 units apart, in the colour the fill had over a colour that stands apart from it. The picker offers a distance from 2 to 200.
4. Dots in a dotted line are square.
5. An image's tint chosen from the palette follows it.
6. A chart's automatic series colours are shown in the picker as the palette colours they follow.
7. The picker scrolls when it is taller than the window, and stands where it fits after its mode changes.

## Known limitations

- **Copying between presentations**: a copied or pasted element, a fragment, an import and "Get from another presentation" keep `palette:<n>`, and so take the colours of the palette where they land, not where they came from.
- **Patterns from PowerPoint** (`pattFill`) are still told to the report and read as their foreground colour; they are not read as our patterns.
- **The average colour** is drawn below the threshold, so a pattern zoomed out past it changes from lines to a flat colour at once, not gradually.
- **WebKit** was tested in GitHub only; WebKitGTK and the desktop app were not tried.

## Alternatives considered

- **Each reader looks up the palette** (the plan's suggestion): every type would need the settings and would have to remember it, an extension by another author too.
- **The canvas's patterns (`createPattern`)**: fast, but placed in 32-bit floats, so they drift and break at deep zoom.
- **Round dots for dotted lines**: zero-length dashes with round caps are drawn differently by the engines.
