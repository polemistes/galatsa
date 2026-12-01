# NNNN The same text on every machine: line breaking stored with the text

- Status: proposed
- Date: 2026-12-01
- Code: in `packages/renderer`: `stored-layout.ts` (the stored form, its key, reading and writing it, `StoredLayouts`), `fragmentRanges` and `lineText` in `rich-text.ts`, `Line.start` and `RichTextLayout.stored` in `text.ts`, the fragments of both layouts by `fragmentRanges` (`text.ts`, `text-dom.ts`), `layoutText` with a stored layout in `draw-context.ts`, `textLayout`, `textHeight` with an owner and `drawnText` in `renderer.ts`, waiting for a script's face in `fonts.ts`; in `packages/extensions/text`: the `layout` key (`model.ts`), drawing by it (`view.ts`), storing it in `fitSize` and fitting after a change of the alignment (`index.ts`); in `packages/extension-api`: `TextLayoutOptions` (`draw.ts`), `TextEditingService.layout` and `TextLayoutResult` (`services.ts`), `FittedSize` (`element-editing.ts`), data in `fitElementSize` and a fit in `applyScale` (`element-ops.ts`), the test services (`testing-services.ts`); in `packages/editor`: the service (`services.ts`), the fit after each edit in place (`text-edit.ts`, `editor.ts`); the fit after `resize` in `packages/extensions/basics/src/transform.ts`; the measurement: `bench/text-layout.html`, `bench/src/text-samples.ts`, `text-layout.ts`, `text-compare.ts`, `tests/e2e/text-layout-measure.spec.ts`, `tests/e2e/webkitgtk/text_layout_measure.py`, `.github/workflows/text-layout.yml`, `scripts/measure-player-text.ts`; `tests/e2e/text-engines.spec.ts`

## Context

The browser breaks the lines of a text ([0011](0011-text.md)), and browser engines break the same text at the same width in different places. Measured in the review of F1-08: the same text made five lines in Chromium and four in Firefox. A box's height is stored, so a presentation made in one engine and opened in another could have text that stands out below its box or leaves space. In phase 1 that was a footnote. In phase 2 a presentation is opened in strangers' browsers (the HTML file, F2-03) and in the desktop app, which runs on the system's engine (WebKitGTK on Linux, WebKit on macOS, WebView2 on Windows), so it had to be settled first.

The plan's starting point (T13, Claude's choice) was to store the line breaking with the text and have every engine draw by it, and to measure first whether that holds: whether glyphs differ so much between engines that stretching each fragment to the stored width would show. The alternative was a text layout of our own that is the same everywhere (HarfBuzz compiled to WebAssembly).

## The measurement

**The test set** (`bench/src/text-samples.ts`): ten texts (Norwegian, English, Greek, long compound words with a URL, a list with bullets and numbers, mixed bold, italic and colour inside words, numbers and punctuation, runs of spaces and an empty paragraph, a title, three paragraphs), each in the three bundled families, regular, bold and italic, at six widths from 3 to 30 font sizes (3 forces breaks inside words; 12 is the width of a new text, `NEW_TEXT_WIDTH`; 30 a wide title): 540 cases, 6,418 lines and some 7,000 fragments.

**How** (`bench/text-layout.html`): every case is laid out with the renderer's browser layout (`DomTextEngine`, 0011) after the fonts have loaded for every character, and for each line its first character, top and baseline are read, and for each fragment its left edge and width as the browser placed them, and the width the canvas's `measureText` gives the same text (what drawing stretches). `bench/src/text-compare.ts` compares each engine with Chromium on Linux. Runs: Chromium 158, Firefox 159 and the system's WebKitGTK 2.54.3 on this machine (Arch Linux; WebKitGTK under Xvfb), and Playwright's Chromium 158, Firefox 159 and WebKit 27.2 on GitHub's Ubuntu, macOS and Windows runners (`text-layout.yml`, runs 46711197998 and 46718698776, the same numbers in both).

| Against Chromium on Linux                 | Firefox (Linux, macOS, Windows) | WebKit (Linux, macOS, Windows; WebKitGTK) | Chromium (macOS, Windows) |
| ----------------------------------------- | ------------------------------- | ----------------------------------------- | ------------------------- |
| Cases with a line starting elsewhere      | 60 of 540 (11 %)                | 0                                         | 0                         |
| Of them, with another number of lines     | 34                              | 0                                         | 0                         |
| Lines starting elsewhere                  | 205 of 6,418 (3.2 %)            | 0                                         | 0                         |
| Fragment widths, same text on same line   | 95 % equal; max 2.1 % (0.02 em) | 95 % within 0.02 %; max 4.6 % (0.04 em)   | all equal                 |
| Stretch to draw Chromium's width          | max 0.24 %                      | max 0.24 %                                | max 0.24 %                |
| Height, where the number of lines is same | equal                           | equal                                     | equal                     |
| First baseline below the line's top       | 0.988 em in all three families  | the same                                  | the same                  |

Where Firefox breaks elsewhere: all 54 cases of the URL and compound words (after "/" in the URL; Firefox allows a break after a slash unless a digit follows, Chromium does not: [Mozilla bug 1963894](https://bugzilla.mozilla.org/show_bug.cgi?id=1963894), comment 3, read 2026-12-01), and 6 cases of the numbers (Chromium breaks the date "2026-12-|01" after a hyphen, Firefox keeps it together). The few larger width differences are fragments that end inside a word broken because it is wider than the box ("Tr|", "?"), where Firefox and WebKit shape the last glyph with the one that went to the next line; 0.02 to 0.04 em, half a pixel at 24 pixels.

**What it means.** The glyphs are the same everywhere: the engines shape the same font files the same way (HarfBuzz is used by Chrome and Firefox, [HarfBuzz's README, "Users"](https://github.com/harfbuzz/harfbuzz), read 2026-12-01; WebKitGTK depends on it, [Arch Linux's webkitgtk-6.0 package](https://archlinux.org/packages/extra/x86_64/webkitgtk-6.0/), read 2026-12-01; WebKit on macOS uses Core Text, from memory, not checked, and agreed here as closely). What differs is where lines may break. Drawing another engine's stored layout asks the canvas for at most 0.24 % of stretch, a 300-pixel line 0.7 pixels; the threshold the plan named, "the stretching shows", is far away. **T13 holds; no layout of our own is needed.**

Why not the alternative anyway: HarfBuzz as WebAssembly is 369 kB (`hb.wasm`) and 77 kB of JavaScript around it in harfbuzzjs 0.10.1 ([the package's files on jsDelivr](https://cdn.jsdelivr.net/npm/harfbuzzjs@0.10.1/), read 2026-12-01), more than the whole player (235 kB minified, below), and it shapes but does not break lines or lay out rich text; we would own Unicode line breaking and bidirectional text as well.

**Measured afterwards** (`tests/e2e/text-engines.spec.ts`, the control): the same 540 texts made in the editor in Chromium and opened in Firefox without their stored lines break elsewhere in 60 cases, as above, and in WebKit in none; with them, in none, on this machine and on GitHub's Ubuntu, macOS and Windows runners (run 46718698776).

## Decision

### What is stored

A text box keeps its line breaking in its data, key `layout` (`packages/renderer/src/stored-layout.ts` reads and writes the inside; the text extension only carries it):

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

- `lines`: per line, its first character (an index in the text, UTF-16 code units, the "\n"s counted), its top and its baseline, then a left edge and a width for its list marker (on the first line of a list paragraph) and for each of its fragments.
- Numbers are reference pixels, 1,000 per em (0011's reference size), rounded to hundredths: they do not depend on the font size, so a text scaled as a whole keeps its lines.
- Which characters a fragment holds, its font and its colour are not stored: they follow from the text and the line starts by one rule, `fragmentRanges` (one fragment per run with visible characters on the line, from its first visible character to its last), which the browser's layout, the simple layout and the reader all use.
- `h`: the height of the laid-out text.
- `for`: a key of what the lines are for: two 53-bit hashes (cyrb53 by bryc, "Public domain (or MIT if needed)", [jshash/experimental/cyrb53.js](https://github.com/bryc/code/blob/master/jshash/experimental/cyrb53.js), read 2026-12-01; credited in the code) of the layout version, the CSS family, the line height, the alignment, the width in font sizes, and each paragraph's list and runs with their font (weight and slant) and text. Not the colour.

It is plain JSON in the shared document (one value, not shared types), in `document.json` and `ydoc.bin` as any data key ([0001](0001-document-model-and-file-format.md)). It is kept in a file for sharing: it is part of how the text looks.

### Who writes it, and when

Only a change of the text, its look or its width lays the text out and stores its lines, on the machine that makes the change, in the same transaction and undo step:

- **Typing in place**: after each edit, with the height (the editor's `TextEditController` fits the element with its type's `fitSize`, which lays the new text out with the renderer and returns the height and the lines).
- **Commands**: the text's commands fit what they change, as they fitted the height ([0023](0023-text-styles.md)): bold, italic and lists, the style and keys set over it, a change of a style (every text of it), "Reset to the style", "Update the style from this text", a new text with text in it. The alignment now fits too: it does not break the lines anew, but moves them, and where they stand is stored. The colour lays nothing out.
- **Resize and scale** (`basics/resize`, `applyScale`): each resized element is fitted, so a text's height follows its lines at the new width in the same step (0011's known limitation "Height outside editing" is settled).
- **Paste** fits what it made (0023); **another user's change of a style** and **fonts that loaded after a fit** fit with the editor's untracked origin (0023), and those fits store lines too.

An undo gives back the lines that were stored with the text it gives back: they were written in the same step.

### Who reads it

The text type's `draw` hands the stored value to `DrawContext.layoutText` (`options.stored`). The renderer reads it once per stored object, text, style and width (`StoredLayouts`) and checks the key: where it is for the text as it is, the text is drawn by it in every engine, and nothing is laid out (no hidden element, no reflow); each fragment is stretched to its stored width as the drawing already did (0011). Where it is not (another text, style or width, an older layout version, malformed, missing), the renderer lays the text out itself, as before. The editor's canvas, the thumbnails and the player draw through the same view and renderer, so the player draws by the stored lines without any change of its own.

Drawing by stored lines lays nothing out, so nothing would load the fonts their characters need (Latin is loaded ahead, 0011): the reader asks the font waiter for them once, and the renderer draws again when they have come.

### Opening, showing, presenting and exporting never write

Reading is all they do. A text without lines for it is laid out where it is shown, as before, and nothing is written; checked: opening the 540 texts in Firefox and drawing every one of them wrote nothing to the document (`text-engines.spec.ts`).

### Two users at once

The lines are derived from the text, and their key says which text. Two users who change the same text at once each store lines for their own version; Yjs merges the texts, keeps one of the two `layout` values, and neither is for the merged text, so it is not used: each engine lays the text out itself until the next change stores lines for it again. So no merge can leave lines for another text than the one there (`packages/editor/src/stored-layout.test.ts`).

### A finding on the way: Chromium's `check` and scripts other than Latin

Chromium 158 answers `document.fonts.check('400 1000px "Noto Sans"', "Η γρήγορη …")` with true while the Greek face of Noto Sans has not loaded (seen here, headless; Firefox answers false). The text was then laid out with a fallback font and the layout kept, in Chromium, until the text changed; with this package, those lines would also have been stored for everyone. The font waiter now also looks at the faces that would be used (`FontFace.status` of those of the font's family, weight and style whose `unicode-range` covers a character of the text) and waits for them. Found by the control of the end-to-end test: 92 texts broke elsewhere instead of the measured 60; 60 after the fix.

### Changes to the extension interface (since 1.next)

All additive for extensions:

- `DrawContext.layoutText(content, style, width, options?)` with `TextLayoutOptions.stored`.
- `TextEditingService.layout(content, style, width, id?)` gives `{ height, stored }` (`TextLayoutResult`); a new member of a service the host implements.
- `ElementTypeEditing.fitSize` may return a `FittedSize` with `data`, keys that `fitElementSize` writes with the size where they differ; it is also called after a resize and a scale, and after each edit in place.
- `applyScale` fits each resized element.

In the renderer (not the extension interface): `textLayout`, `textHeight(…, owner)`, `drawnText(id)`, `RichTextLayout.stored`, `Line.start`, and the exports of `stored-layout.ts`.

### The player's size

`scripts/measure-player-text.ts`, minified as a page would ship it, the whole player with the text extension's viewing part: 235,403 bytes (70,920 gzipped). Without the browser's text layout (`text-dom.ts` taken out, so only stored lines and the simple layout remain): 229,483 (68,880), so not needing it would save 5.9 kB (2.0 kB gzipped). Not worth it: a text without stored lines (made by an importer, changed by two users at once, or older than this) would then be broken by the simple layout, at spaces only. The stored lines' own code is 6.3 kB minified. The unminified bundle that `scripts/lib/viewer-bundle.test.ts` keeps a tripwire on went to 406,302 bytes; its ceiling was raised from 400 to 415 kB (tripwire, not budget: a little above what was measured, as before; the budget is F2-02's).

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

1. **A text is drawn where the machine that last changed it broke its lines**, in every browser and in the app, also where that browser would break it elsewhere.
2. **Editing a text in another browser breaks it as that browser does.** The editing element is the browser's own, so when editing starts, a line may move to where this browser breaks it (in Firefox, a URL after "/"); the first change stores this browser's lines. Ending without a change keeps the stored lines.
3. **The height of a text box always follows its text**, also after a resize or a scale: dragging a text box's height alone does not last.
4. **Changing the alignment** stores the lines anew (it is an undo step as before).
5. **A text box made by another program or an import, or changed by two people at once,** is shown as this browser breaks it until it is next changed.

## Known limitations

- **After two users change the same text at once** the text has no lines for it until it is next changed; each engine lays it out itself meanwhile, and the box may not fit in all of them. Fitting it when the merge arrives (as 0023 does for a change of a style) was left out: it is writing on receiving, which the plan keeps for the work on synchronisation.
- **Characters no bundled font has** (emoji, scripts Noto Sans does not cover) are drawn with a fallback font of each system, at the widths of the writing machine's fallback, stretched (by at most a factor of 2, as the drawing already limits it). Not measured.
- **Safari on macOS** was not measured itself; Playwright's WebKit on GitHub's macOS runner was (0 cases broken elsewhere). The users are asked to open an exported file in Safari after the HTML export (F2-03), which will show it.
- **A new layout version or new fonts** (raising `LAYOUT_VERSION`) make every stored layout not for its text: texts are then laid out in each engine until they are changed. Nothing upgrades them on opening, since opening never writes.
- **A file changed by hand** with lines that still match the text in their structure (a line start moved within its paragraph) is drawn by them: the reader checks that the lines fit the text, not that they are where a browser would put them.
- **Typing lays the text out once more per key**: the stored lines come from the renderer's hidden element, beside the editing element the browser lays out anyway. Measured on this machine, headless (Chromium 158 / Firefox 159), laying out and storing a new text of 200 characters at 400 units: 0.6–1.1 / 0.6–1.0 ms; 2,000 characters: 3.8 / 1.7–1.9 ms; 20,000 characters: 48–80 / 8–17 ms, on top of 0011's 27 / 17 ms per key for a text of 22,820. Presentations rarely have such texts. Reading the lines from the editing element itself, which is laid out already, would take most of it away; left until it is needed.
- **Rounding**: positions are kept to a hundredth of a reference pixel (10⁻⁵ em); the machine that stores them draws the rounded ones too, so all draw the same.
- **The edited text's stand-in** while it is edited is its last drawn layout, now possibly a stored one, as before.

## Tests

- `packages/renderer/src/stored-layout.test.ts`: stored and read back gives the same lines, fragments, markers and height; plain JSON in reference pixels, the same at any font size; not for another text, family, weight, slant, line height, alignment, font size or width, nor after a character is made bold or a paragraph a list; kept for another colour and for a text scaled as a whole; the key; nineteen malformed values not used; read once per stored object; empty text and empty paragraphs.
- `packages/renderer/src/fonts.test.ts`: a face of the text's script that has not loaded makes it wait, whatever `check` says; faces of another weight, slant or family do not.
- `packages/editor/src/stored-layout.test.ts`: stored with a new text, with its height; stored anew by bold and the alignment in their step, given back by undo; kept for a colour; a resize and a scale fit the height and the lines in their step; not used after a change made straight to the shared text; two users who change the same text at once leave lines for neither version, and the next change stores lines for it.
- `packages/format/src/stored-layout.test.ts`: save and open give the same document with a text's stored lines, saved again the same, kept in a file for sharing; a text without them reads without them.
- `packages/extensions/text/src/styles.test.ts` (adapted): a colour lays nothing out, the alignment and the italic do; `text.test.ts`: the model's `layout`; `packages/editor/src/text-styles.test.ts` (adapted): a layout measured before its fonts loaded stores nothing, and is fitted again.
- `tests/e2e/text-engines.spec.ts` (in the "chromium" project, starting Firefox, and WebKit where Playwright's WebKit runs, itself): the 540 cases made in Chromium with the commands, saved, opened in the other engines: every text drawn by its stored lines, at the same first characters and the same height, every box as tall as its text; opening and drawing wrote nothing; without the stored lines Firefox breaks some texts elsewhere (the control); a text edited there stores that engine's lines, and the file saved there gives Chromium those lines.
- The measurement: `tests/e2e/text-layout-measure.spec.ts` (with `TEXT_LAYOUT_MEASURE=1`), `tests/e2e/webkitgtk/text_layout_measure.py`, `bench/src/text-compare.ts`, `.github/workflows/text-layout.yml`.
- **The benchmark of [0004](0004-rendering-engine.md)** (`bench-renderer.spec.ts`, 2,000 elements, 600 of them text of the bench's own type, which has no stored lines) meets every target, two timing runs each, this machine, headless: Chromium `render()` p50 1.05–1.09 ms, p95 9.5–9.7 ms, load 81 ms, frames over 16.7 ms 0.3–0.9 %; Firefox p50 5.4–5.7 ms, p95 12.5 ms, load 72–84 ms, frames over 16.7 ms 1.0–1.2 %. The draw path for text without stored lines gained one lookup.
- Unchanged and passing: `drawn-text-visual.spec.ts` (the stored pictures of drawn text in Chromium and Firefox), `text-visual.spec.ts` (the same look while editing), `text-edit*.spec.ts`, `text-styles.spec.ts`, `main-flow.spec.ts`, the two-user test of the basics (`concurrent.test.ts`).

## Alternatives considered

- **A text layout of our own, the same everywhere** (HarfBuzz as WebAssembly, or the simple layout with the bundled fonts): not needed, since the measurement shows the glyphs agree; and large (above), and we would own line breaking, rich text and bidirectional text.
- **Fitting the height to the text wherever it is laid out**: rejected in 0011 and still: it writes while drawing, and two engines would rewrite each other's height.
- **Storing only the line starts** and taking the fragments' places from the local engine: smaller, but each engine would place runs within a line itself, and drawing would still need the browser's layout; storing the places costs two numbers per fragment and lets every engine draw without laying anything out.
- **Storing the fragments' texts and fonts too**: they follow from the text; storing them would only add ways for the two to disagree.
- **A key over the whole data** (colour included): a change of colour would make the lines not for the text, and every engine would lay it out again.
