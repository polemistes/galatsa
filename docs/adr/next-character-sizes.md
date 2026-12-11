# next Characters with a size of their own

- Status: proposed
- Date: 2026-12-11
- Code: in `packages/extension-api` (interface next): `TextEditingState.pending` and `TextEditingService.pend` (`services.ts`, and `testing-services.ts`), `FieldDefinition.textMixed` and `FieldDefinition.whileEditing` (`fields.ts`); in `packages/renderer`: the attribute read in `rich-text.ts` (`TextRun.size`, `MIN_SIZE_FACTOR`, `MAX_SIZE_FACTOR`, `isSizeFactor`, `hasSizedRuns`, `runSize`, `lineSize`), the simple engine (`text.ts`, `LayoutFragment.fontSize`), the browser's engine and the scale of its elements (`text-dom.ts`: `#sizedLines`, `domScale`), the editing element (`text-edit.ts`), stored lines (`stored-layout.ts`), drawing each fragment at its size (`draw-context.ts`), `drawnText` for the tests (`renderer.ts`); in `packages/editor`: the size for what is typed next (`text-edit.ts`: `pend`, `applyTextEdit`), the field only while editing and mixed sizes (`ui/properties.ts`, `ui/Properties.svelte`, `ui/TextToolbar.svelte`), the guide's text (`messages/nb.ts`, `en.ts`); in `packages/extensions/text`: the sizes shown and written (`sizes.ts`), the size field and `set-style` (`index.ts`), Reset; in `packages/extensions/pptx`: run sizes read as factors (`read.ts`).
- Tests: `packages/format/src/character-sizes.test.ts` (saved and opened the same, the same bytes again, a file for sharing without deleted sized characters); `packages/renderer/src/character-sizes.test.ts` (read leniently, laid out and stored at their sizes, the key, drawn per size, the browser's scale); `packages/extensions/text/src/character-sizes.test.ts` (a total reader on random data, only while editing, exact per paragraph in one undo step, the size for what is typed next writes nothing, Reset, two users converge); `packages/editor/src/text-edit.test.ts`, `ui/text-toolbar.test.ts`, `ui/properties.test.ts`; `packages/extensions/pptx/src/pptx.test.ts`; `tests/e2e/text-character-sizes.spec.ts` (edited and drawn the same, saved and opened, undo, the size for what is typed next; Chromium and Firefox), and a word given its own size in the scenes of `export-svg.spec.ts` (its size checked in the file), `export-images.spec.ts` (PNG and JPG, in one piece and in bands, against the presentation's picture), `export-pdf.spec.ts` and `export-html.spec.ts`.

## Context

The users found (2026-12-11) that the size field set the size of all the text in a box at once. They want to select some text and change the size of only that. Two decisions of theirs, the same day, settle how:

- In the text with no selection, changing the size affects only what is typed next: "It is confusing if everything changes to different sizes when you have chosen one size."
- "It shall not be possible to set a text size from outside the box": no size field for text boxes selected as elements, in the properties, the menus or the command search.

A box's size was until now its style's size times its `scale` ([0023](0023-text-styles.md)), or its own `fontSize`, and each paragraph its style's ([0057](0057-text-styles-and-links.md)).

## Decision

### The data

A character's size is the rich text attribute `size` on characters other than `"\n"`: a factor of its paragraph's size, a number from 2⁻²⁰ to 2²⁰. Anything else (a string, 0, a negative number, out of range) is read as no size, and a factor equal to 1 to ten significant digits is written as no attribute. A factor, not a size in pixels, because the paragraph's size follows its style, the box's `scale` and handles, "Make equal" ([0061](0061-text-sizes-on-the-screen.md)) and a change of the style in the styles panel: the characters keep their proportion to their paragraph through all of them. The attribute is read for every element type that lays out rich text; tables and shapes have no way to set it.

### Layout

Every engine gives a character its paragraph's size times its factor, and a line the height of its largest characters (their size times the paragraph's line height per size); a line of smaller characters only is shorter. The engines agree so that text does not move when editing starts or ends:

- the simple engine (`text.ts`) measures each run at its size;
- the browser's engine (`text-dom.ts`) gives a paragraph with sized characters no line height and the font size of its smallest run, and each run its size and line height. Its lines are found by the characters' baselines (a box's top plus its font's ascent), and placed one after the other;
- stored lines ([0032](0032-same-text-everywhere.md)) have the factors in their key, so a text without them keeps its key, and are read back at their sizes;
- the editing element is built by the same function as the browser's engine.

Firefox draws no text larger than 2000 CSS pixels, though its layout keeps the size it was given (measured 2026-12-11). The browser's elements were at 1000 pixels to the box's size, so a heading or a word more than twice the box's size was shown and measured too small there. That applied to a large heading in a box of body text before this package too. Now the scale is per text (`domScale`): 1000 pixels to the box's size, less where the largest size would pass 2000. Texts where nothing is larger than twice the box's size are laid out exactly as before.

### Drawing and export

Each fragment carries its size (`LayoutFragment.fontSize`), and the canvas draws it at that size; a fragment too small to read is drawn as a faint bar, as a line is. PNG, SVG, PDF and the HTML player draw through the same canvas and stored lines, so they draw the sizes alike. The PDF's invisible text for searching stays one run per line ([0038](0038-pdf-export.md)), as tall as the line.

### Changing a size

The size field is offered only while a text is edited in place (`FieldDefinition.whileEditing`). For a box or several selected as elements there is no size field, and `set-style` with `fontSize` is refused without an edited text.

- **A selection:** every selected character gets exactly the typed size; the factor is worked out per paragraph. One undo step, with the box's height fitted.
- **Only a caret:** the size is kept for what is typed next (`TextEditingService.pend`, shown in `TextEditingState.pending`). Nothing is written; the characters typed there get it, in the typing's own undo step. It is dropped when the caret moves or editing ends.
- **The field shows** the size of the first selected character, the size waiting at the caret, or the size of the character before the caret; it is empty, with "Mixed" as its placeholder, where the selection has several sizes (`FieldDefinition.textMixed`). After a size typed in the properties panel, the text gets the keyboard back.
- **Reset** removes the characters' sizes with the rest of the text's own formatting.

### PowerPoint

A run whose size (`sz`) differs from its paragraph's gets that difference as a factor. Before, the import used the paragraph's size and said so; the notice about sizes now speaks only of tables, whose cells still take one size.

## User behaviour

Decided by the users (fixed):

1. With only a caret, the size is for what is typed next; nothing that is there changes.
2. A text's size is not set from outside the box: the size field is there only while the text is edited.

Claude's choices, to be changed when the users have tried them:

3. The size is stored as a factor of the paragraph's size, so it follows the style, the box's scale and "Make equal".
4. A selection gets exactly the typed size in every paragraph it touches, whatever their styles.
5. A size chosen at the caret writes nothing: the characters typed next carry it, in the typing's undo step. Choosing a size and typing nothing leaves no step.
6. That size is dropped when the caret moves or editing ends.
7. Reset removes characters' sizes too.
8. A line is as tall as its largest characters; a line of small characters only is shorter than the paragraph's usual line.
9. Tables and shapes draw sizes they find (from another program or another version) but offer no way to set them; they have no text size field to take away.
10. After a size in the properties panel, the keyboard goes back to the text.
11. The orchestrator's first choice for a caret, to change the size of the whole box through its `scale`, was replaced by decision 1 and never built.

Kept, as the users asked: scaling a box with its handles, a style's size in the styles panel, and "Make equal" ([0061](0061-text-sizes-on-the-screen.md)). "Make equal" still gives a text that sets its own font size (one imported from PowerPoint) a new one; it is reached from the path panel, not from a box.

## Known limitations

- **A list marker** in the editing element stands at the paragraph's size at the top of its first line; where that line has larger characters, it is higher than the canvas draws it while the text is edited.
- **"Text sizes" and "On the screen"** ([0061](0061-text-sizes-on-the-screen.md)) show the paragraphs' sizes and do not count characters' own.
- **Copy** from a text gives plain HTML without sizes, as before without colours.
- **A size chosen at the caret** is also dropped when another user's change moves the caret.
- **A box's own font size**, from an import, still sets every paragraph's size, as in [0057](0057-text-styles-and-links.md); characters' sizes are factors of it.
- **Sizes far apart** in one text (more than about a hundred times) make the browser lay the smallest out at a few pixels, where its rounding shows.
- **Firefox's limit** of 2000 pixels was measured, not found documented; another browser with a lower one would show large text too small while editing.

## Alternatives considered

- **A size in pixels on characters.** It would not follow the style, the scale or "Make equal", and would make the size field's meaning depend on how the box was scaled.
- **Proportional sizing of the whole box from a caret.** Replaced by the users' decision 1.
- **Writing the caret's size as an empty formatted position.** Y.Text has no attribute without a character; a hidden character would be text.
