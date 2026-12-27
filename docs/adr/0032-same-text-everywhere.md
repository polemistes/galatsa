# 0032 The same text on every machine: line breaking stored with the text

- Status: proposed
- Date: 2026-12-01
- Code: `packages/renderer/src/stored-layout.ts` (and `fragmentRanges` in `rich-text.ts`, `layoutText` in `draw-context.ts`, `textLayout` and `drawnText` in `renderer.ts`, `fonts.ts`); the `layout` key in `packages/extensions/text`; `TextLayoutOptions`, `TextEditingService.layout`, `FittedSize`, `fitElementSize` and `applyScale` in `packages/extension-api`; the fit after typing (`packages/editor/src/text-edit.ts`) and after `resize` (`packages/extensions/basics/src/transform.ts`); the measurement in `bench/` (`text-layout.html`, `src/text-samples.ts`, `src/text-compare.ts`), `tests/e2e/text-layout-measure.spec.ts`, `tests/e2e/webkitgtk/text_layout_measure.py`, `.github/workflows/text-layout.yml`; `tests/e2e/text-engines.spec.ts`

## Context

The browser breaks the lines of a text ([0011](0011-text.md)), and engines break the same text differently, while the box's height is stored. A presentation made in one engine could show text standing out of its box in another. In phase 2 presentations are opened in strangers' browsers and in the desktop app on the system's engine, so this had to be settled first. The starting point (T13, Claude's choice) was to store the line breaking with the text and have every engine draw by it, if a measurement showed that the glyphs agree well enough for the stretching of each fragment not to show; otherwise, a layout of our own (HarfBuzz as WebAssembly).

## The measurement

A test set (`bench/src/text-samples.ts`): ten texts (Norwegian, English, Greek, long words and a URL, lists, mixed styles inside words, numbers, runs of spaces, a title, paragraphs) in the three bundled families, regular, bold and italic, at widths of 3 to 30 font sizes: 540 cases, 6,418 lines. Each was laid out with the renderer's browser layout after its fonts had loaded, and compared with Chromium on Linux: Chromium 158, Firefox 159 and WebKitGTK 2.54.3 here, and Chromium 158, Firefox 159 and WebKit 27.2 on GitHub's Ubuntu, macOS and Windows runners (runs 46711197998 and 46718698776, the same numbers).

| Against Chromium on Linux             | Firefox (all three systems)       | WebKit (all three; WebKitGTK)   | Chromium (macOS, Windows) |
| ------------------------------------- | --------------------------------- | ------------------------------- | ------------------------- |
| Cases with a line starting elsewhere  | 60 of 540 (34 with another count) | 0                               | 0                         |
| Fragment widths, same text, same line | 95 % equal, max 0.02 em           | 95 % within 0.02 %, max 0.04 em | equal                     |
| Stretch to draw Chromium's widths     | at most 0.24 %                    | at most 0.24 %                  | at most 0.24 %            |

Firefox breaks a URL after "/" ([Mozilla bug 1963894](https://bugzilla.mozilla.org/show_bug.cgi?id=1963894), comment 3: Firefox allows a break after a slash, Chromium does not) and keeps "2026-12-01" together where Chromium breaks after a hyphen. The glyphs agree: 0.24 % is 0.7 pixels on a 300-pixel line. **T13 holds.** A layout of our own is not needed, and would cost more than the whole player: `hb.wasm` alone is 369 kB in harfbuzzjs 0.10.1 ([jsDelivr](https://cdn.jsdelivr.net/npm/harfbuzzjs@0.10.1/)), and it does not break lines.

## Decision

### What is stored

A text box's data key `layout`, plain JSON:

```json
{
  "for": "1c7ebc3663347202b0975af50975",
  "h": 3600,
  "lines": [
    [0, 0, 988, 0, 5801],
    [13, 1200, 2188, 0, 7622, 7800, 1200.5]
  ]
}
```

Per line: its first character (UTF-16 index in the text), top, baseline, then left edge and width of its list marker (first line of a list paragraph) and of each fragment; in reference pixels (1,000 per em), rounded to hundredths, so a text scaled as a whole keeps its lines. Which characters a fragment holds, its font and colour follow from the text by one rule (`fragmentRanges`) that every layout uses, and are not stored. `for` is a key of what the lines are for: two cyrb53 hashes ([bryc/code](https://github.com/bryc/code/blob/master/jshash/experimental/cyrb53.js), "Public domain (or MIT if needed)", credited in the code) of the layout version, family, line height, alignment, width in font sizes, and each paragraph's list and runs with their font and text. Not the colour.

### Who writes it

Only a change of the text, its look or its width stores lines, on the machine that makes it, in the same undo step: typing in place (the editor fits the element after each edit with its type's `fitSize`, which now returns the lines with the height), the text's commands that already fitted the height ([0023](0023-text-styles.md)) and now also the alignment, resize and scale (which now fit, settling 0011's "Height outside editing"), paste, and the editor's untracked fits after another user's change of a style or late fonts. An undo gives back the lines that belong to the text it gives back.

### Who reads it

The text type hands the stored value to `DrawContext.layoutText`. The renderer reads it once per stored object and checks the key: where it is for the text as it is, the text is drawn by it in every engine, with no layout at all; otherwise the renderer lays the text out itself, as before. The editor, the thumbnails and the player draw through the same view and renderer, so the player draws by stored lines with no change of its own. Reading asks the font waiter once for the fonts the text needs, since nothing else would load a script other than Latin.

Opening, showing, presenting and exporting only read; checked with 540 texts opened in Firefox.

### Two users at once

Each stores lines for its own version; after the merge neither key is for the merged text, so neither is used, and each engine lays the text out until the next change. No merge can leave lines for another text.

### Chromium's font check

Chromium 158 answers `document.fonts.check()` with true for Greek text before the Greek face of Noto Sans has loaded (seen here; Firefox answers false), so the text was laid out, and would have been stored, with a fallback font. The font waiter now also waits for the faces whose `unicode-range` covers the text (`fonts.ts`).

WebKit (Playwright's 27.2, December 2026) answers true as well, and gives a face the status "error" while it loads, as soon as text may be shown in a fallback font: at once, with the `font-display: swap` of the Fontsource packages. The waiter took that for a face that could not be loaded, so every text after the first in a face was laid out in a fallback font, drawn in the right one, and stood in the wrong place for as long as the layout was kept: names on a map beside their towns, centred text off its middle. It was hidden where the system has Noto Sans itself, and where the fonts come before the text does. A face now counts as done with only when it is loaded, or when `document.fonts.load` has settled for the text without loading it (`tests/e2e/late-fonts.spec.ts` holds the font files back).

### Extension interface (since 1.20)

`DrawContext.layoutText(…, options?)` with `stored`; `TextEditingService.layout` (`{ height, stored }`); `fitSize` may return `FittedSize` with `data`, written by `fitElementSize` with the size, which is also called after resize, scale and each edit in place.

### The player's size

Minified, the whole player with the text view is 235 kB; without the browser's text layout it would be 5.9 kB smaller (`scripts/measure-player-text.ts`). Kept: texts without stored lines still need it. The unminified tripwire in `viewer-bundle.test.ts` went from 400 to 415 kB (measured 406 kB).

## User behaviour (Claude's choices)

1. A text is drawn where the machine that last changed it broke its lines, in every browser and in the app.
2. Editing a text in another browser shows that browser's lines when editing starts; the first change stores them. Ending without a change keeps the stored lines.
3. A text box's height always follows its text, also after a resize or a scale.
4. A text made by another program, or changed by two people at once, is shown as each browser breaks it until it is next changed.

## Known limitations

- After a merge of concurrent changes to one text, its box may not fit in every engine until the next change; fitting on receiving is left to the work on synchronisation.
- Characters no bundled font has (emoji) are drawn with each system's fallback, stretched to the writer's widths. Not measured.
- Safari itself was not measured, only Playwright's WebKit on macOS; the users' check of the HTML export (F2-03) will show it.
- Raising `LAYOUT_VERSION` (new fonts) makes all stored lines unused until each text is changed.
- Typing lays the text out once more per key (here, headless, Chromium / Firefox: 1 / 1 ms for 200 characters, 4 / 2 ms for 2,000, 48–80 / 8–17 ms for 20,000).

## Tests

`packages/renderer/src/stored-layout.test.ts`, `fonts.test.ts`; `packages/editor/src/stored-layout.test.ts` (commands, colour, resize and scale, two users); `packages/format/src/stored-layout.test.ts` (save and open, file for sharing); `tests/e2e/text-engines.spec.ts`: the 540 cases made in Chromium, opened in Firefox and (in GitHub) WebKit, drawn by their stored lines at the same characters and heights, with nothing written; without them Firefox breaks 60 elsewhere; edited there, the file gives Chromium that engine's lines. Passed here and on all three GitHub systems. The benchmark of [0004](0004-rendering-engine.md) meets its targets (Chromium `render()` p95 9.5–9.7 ms, Firefox 12.5 ms).
