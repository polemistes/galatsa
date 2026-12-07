# 0061 Text sizes on the screen

- Status: proposed
- Date: 2026-12-07
- Code: in `packages/extensions/routes`: the sizes (`text-sizes.ts`), what the panels show (`text-sizes-panel.ts`), the panel "Text sizes" (`TextSizesPanel.svelte`), the size of the selected text (`ScreenSizePanel.svelte`), the commands `toggle-text-sizes` and `equalize-text-sizes` and `routeTextSizes` (`commands.ts`), the button in the path panel's more options (`RoutesPanel.svelte`); in `packages/extensions/export-pdf`: the screen format read from the right setting (`aspectOf`).
- Tests: `packages/extensions/routes/src/text-sizes.test.ts`; `packages/extensions/export-pdf/src/aspect.test.ts`; `tests/e2e/text-sizes.spec.ts` (Chromium, Firefox, and WebKit in GitHub).

## Context

Package F3-17 of the plan comes from the users' note: indicators that show that boxes or fonts have the same size. Boxes of the same size in one frame are shown by the guides ([0025](0025-guides-and-snapping.md)). Text across slides is not: on an infinite canvas a slide can be any size, so the font size in the properties does not say how large a text is on the screen. The package asked for the size on the screen in a text's properties, a panel "Text sizes" in advanced mode that lists, for the path shown, the sizes each style gets and marks styles shown at different sizes, and "Make equal", which mends the marked ones in one undo step. Opening the panel writes nothing to the document, and it is all rules (R1).

## Decision

### The number

A slide shows its region fitted to a screen of the presentation's format, keeping its proportions (`fitToAspect`, as the player and the thumbnails do). A text of font size f in a slide whose screen is h high takes f / h of the screen's height. Spaces of frames and groups differ only by an offset, never a scale, so f and h are in the same units wherever the text is.

The size is shown as points in PowerPoint, the measure the users know: f / h × 540. A PowerPoint slide is 7.5 inches high in its default 16:9 size and in 4:3 ([Microsoft: Change the size of your slides](https://support.microsoft.com/en-us/office/change-the-size-of-your-slides-040a811c-be43-40b9-8d04-0de5ed79987e): 13.333 × 7.5 inches and 10 × 7.5 inches), which is 540 points. The same 540 is used for 16:10 (Claude's choice: PowerPoint's 16:10 is lower, but what matters is that the sizes can be compared). A text imported from PowerPoint into a frame that a slide shows ([0055](0055-import-powerpoint.md)) is therefore shown at the size it had there. Sizes are shown to one decimal.

### Which texts a slide shows

A text whose box overlaps what the slide shows on such a screen and that the path has not hidden there (`hiddenAt`, with the elements it shows one at a time shown). Every text box is read once with the document's styles; its offset to the slide's space is worked out once per parent and slide, through the common ancestor, so it is exact far from the root.

Each style in a text counts on its own: the box's style for the paragraphs that name none, and each paragraph's own style ([0057](0057-text-styles-and-links.md)). Paragraphs without characters are left out. A style the document does not have counts as body text, as it is drawn.

### Usual sizes and marks

A text shown in several slides is listed once per slide, and **compared where it is largest**: the slide made for it. Otherwise an overview, which shows every text small, would mark every style. A style's usual size is, of its texts' largest sizes, the one most of the others are within 5 % of (the first on a tie). A text whose largest size is more than 5 % from it is marked. 5 % is a tripwire, the plan's choice, to be set by what the users say: a size typed in the properties is a whole number, and 5 % is one point at 20.

### Make equal

`equalize-text-sizes` gives each marked text the usual size of its style where it is largest, as one undo step, and fits the box's height to the text. A text that sets its own font size gets a new one. Any other text gets a new `scale`, the factor its style's size is multiplied by ([0023](0023-text-styles.md)), so it goes on following its style. A text whose styles need different factors (one marked and one not) is left as it is, and the panel says how many were left. The command is in advanced mode, refused when it would change nothing, and reached from the panel's button and the command search.

### The panels

- **On the screen** (`galatsa.routes/screen-size`), in both modes, under the properties while one text is selected: each slide of the path shown that shows it, with the size, per style where it has several; "The text is not shown in any slide of the path" otherwise; and, for a style of it that is marked, the size the style's other texts have.
- **Text sizes** (`galatsa.routes/text-sizes`), in advanced mode, in the properties column while it is open: opened by "Text sizes" in the path panel's more options (`toggle-text-sizes`). Per style, in the order first seen: its name, the usual size and how many texts differ, folded where none do; under it a row per slide and text, with the slide's number, the text's name or beginning and the size, marked where it differs, greyed where the text is larger in another slide. A row goes to its slide and selects the text. "Make equal" under the list.

Both write nothing. They read the sizes again when the path shown changes, when the selection changes, and 200 ms after the document last changed, so not with every key typed into a text; the two share what was read (`panelTextSizes`) while the document, the path and the screen format are as they were.

### Why in the routes extension

The sizes depend on the path shown and the screen format, which are the routes extension's. The text extension cannot depend on it: the editor depends on the text extension, and the routes extension on the editor. The routes extension now depends on the text extension (its model, through `@galatsa/extension-text/view`, and the styles' names) instead of only in its tests. The extension interface is unchanged (1.36).

### The PDF's screen format

The PDF export read the screen format from `galatsa.routes/screen-format`, a key nothing writes, so its pages were always 16:9 ([0038](0038-pdf-export.md)). It now reads `galatsa.routes.screenFormat`, which the routes extension writes.

## User behaviour (Claude's choices)

1. The size is shown as points in PowerPoint, with 540 points as the screen's height in every format.
2. A text is compared where it is largest; its smaller appearances are listed, greyed, and never marked.
3. A style's usual size is the one most of its texts have; on a tie, the first in the path.
4. "Make equal" changes a text's scale, so it keeps following its style, unless the text sets its own size.
5. A text whose styles need different changes is not changed.
6. "On the screen" is in quick mode too; "Text sizes" and "Make equal" are in advanced mode.
7. A row of "Text sizes" goes to its slide and selects the text.

## Known limitations

- A frame that clips its contents ([0022](0022-frame-styles.md)) is not taken into account: a text cut away by such a frame still counts as shown.
- A text is counted as shown when its box overlaps the slide, however little of it is in sight.
- Every text of the document is looked at for every slide of the path when the sizes are read; for a presentation with very many texts and slides the time this takes has not been measured.
- Tables and charts have text styles too, but only text boxes are listed.
- "Make equal" mends only the texts of the path shown.

## Alternatives considered

- **Comparing every appearance.** Simpler, but an overview or a zoomed-out slide would mark every style, and "Make equal" would make overview texts large.
- **Changing the font size, also for texts that follow their style.** The text would stop following its style's size, and a text with paragraphs of several styles would get one size for all.
- **The panel in the text extension.** It would need the path shown from the routes extension, which would make a cycle of packages, or a new service in the extension interface.
