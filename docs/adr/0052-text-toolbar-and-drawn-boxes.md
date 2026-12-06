# 0052 A toolbar over the text, and text boxes drawn with a height

- Status: proposed
- Date: 2026-12-06
- Code: in `packages/extension-api` (interface 1.30): `FitCause` and the fourth argument of `fitSize`, `TextEditTarget.fill` (`element-editing.ts`), `fitElementSize` with a cause (`element-ops.ts`), `FieldDefinition.textToolbar` (`fields.ts`), `CommandDefinition.textToolbar` (`command.ts`); in `packages/extensions/text`: `minHeight` in `model.ts`, `leastHeight`, the fit, the insert command and the commands' buttons in `index.ts`, the tool in `tool.ts`, `allColored` in `format.ts`; in `packages/extensions/basics`: the resize command gives the cause (`transform.ts`); in `packages/renderer`: `TextEditOptions.fill` (`text-edit.ts`); in `packages/editor`: `ui/text-toolbar.ts`, `ui/TextToolbar.svelte`, the icons, and the press that makes a box on release (`editor.ts`).
- Tests: `packages/extensions/text/src/drawn-box.test.ts` and `text.test.ts`, `packages/editor/src/text-edit.test.ts` and `stored-layout.test.ts`, `packages/format/src/text-min-height.test.ts`, `tests/e2e/text-toolbar.spec.ts`, `tests/e2e/webkitgtk/text_check.py`.

## Context

Two findings from a user who tried the program (F3-19): while typing there should be a toolbar over the text field for the kind of text (the style), the font and other properties; and a text field should keep the size it is drawn with, and grow downwards when more is typed than fits.

Before this, the text tool made a box of a fixed width at a click, a text box was always exactly as tall as its text ([0011](0011-text.md), [0023](0023-text-styles.md)), and the small toolbar over the selection was hidden while a text was edited ([0019](0019-around-the-selection.md)); the text's properties were in the properties panel only.

## Decision

### A least height in the data

One new optional key in `galatsa.text/text`, read by `readText`:

| Key         | Value                                    | Missing, null or wrong |
| ----------- | ---------------------------------------- | ---------------------- |
| `minHeight` | The least height of the box, world units | the text's height      |

The box is `max(minHeight, the height of its lines)` tall; the text is drawn from the top. No new type version: the key is optional and a missing one means what texts meant before ([0005](0005-extension-interface.md), section 3.8). It is a plain value: two users who set it at once keep one of the two, as with any key. There is nothing inside it to delete.

### Who sets it

`fitSize` is what makes a text's height follow its lines, and it is called after a resize too, where it could not tell the size the user gave from a size that was merely stale. It now gets a cause where the user set the size (`FitCause`, 1.30):

- `{ kind: "resize", from }` from the resize command, with the size before. Where the height changed, the new height is the least height, or none where the text is as tall (the box follows its text again). Where only the width changed, the least height stays as it was, so widening a box that follows its text does not freeze its old height.
- `{ kind: "scale", factor }` from `applyScale`: the least height is scaled with the box, and a box without one gets none.
- No cause (typing, a style, a paste, a setting, fonts loaded): the least height stays, and the box is as tall as it or its text.

`leastHeight` in the text extension is that rule, alone and tested.

### The tool

The text tool now makes the box when the button is let go. A click (under 3 screen pixels) is as before: the usual width, the first line centred on the pointer, as tall as its text. A drag draws the box, shown dashed: its width, and its height as the least height where that is more than a line. A box drawn narrower than two font sizes gets the usual width (a drag straight down says how tall). The box goes into the frame on top under the press (`drawingParent`), in that frame's space, as shapes and tables do. The insert command takes `h`.

Because the box is made on release, the editor counts what a tool makes while it handles the release as made by that press: a box left empty is taken back as if never made, as before. A press that turns out to be a pinch makes nothing.

### The editing element fills the box

With `TextEditTarget.fill` (1.30) the editing element is at least as tall as the box, so a press in the empty part of a tall box is a press in the text and does not end the editing. Text boxes ask for it; a table's cells do not, since a press in an empty part of a cell is the table tool's (it starts a pick of cells). Its measured content height is still the text's.

### The toolbar

While a text is edited, a toolbar stands over the element (`TextToolbar.svelte`): above it, else below it, else at the top of the canvas, placed as the toolbar over the selection is. It holds what the element type's extension asks for, so that it is not the editor's knowledge of text boxes:

- **Fields** of the type marked `textToolbar` (1.30): a text box's style, font, size, colour and alignment. They run the field's command with the element, as the properties panel does. Choices, numbers and colours are shown; other controls are not.
- **Buttons** for commands of the type's extension marked `textToolbar` (1.30): bold, italic, bulleted and numbered list. A button runs its command as its shortcut does, is greyed out where the command would be refused, and with `active` is pressed while that holds for the selection.

A choice gives the keyboard back to the text with its selection (the editor keeps the selection while the focus is elsewhere, as it did for the properties panel); a button never takes it. Escape in the toolbar goes back to the text.

### Choices about user behaviour (Claude's)

- **A click still makes a box that follows its text.** Only a drag gives a height. The handles give one too: dragging a box taller keeps that height; dragging it up into its text makes it follow the text again.
- **The height is a least height, not a fixed one.** Text never overflows its box or is cut: the box grows, and comes back to the height given when the text is shorter.
- **The style, font, size and alignment are the whole box's**, as in the properties panel: the data has them per box ([0023](0023-text-styles.md)). Styles per paragraph are F3-08.
- **A colour chosen while characters are selected is theirs alone**; with only a caret it is the box's. The box's own colour chosen for characters takes their colour off, so they follow the box.
- **Bold and italic in a box with no characters yet are the box's**, so that what is typed next is bold; the button would otherwise be greyed out in a new box. With text, they act on the selection or the word at the caret, as Ctrl+B does.
- **No preview while a colour is dragged** in this toolbar: the editing element shows the text, not the canvas.

## Known limitations

- The toolbar is reached with the mouse. With the keyboard the same things are in the properties panel and on the shortcuts; there is no key that moves from the text to the toolbar.
- A table's cells have no toolbar yet: the table tool's tabs stand where it would. Bold and italic there are on their shortcuts as before.
- The colour swatch shows the box's colour also when the selected characters have another.
- Bold or italic with the caret between words in a text that has characters does nothing, as before (no pending format for the next character typed).
- The text tool does not snap to guides while a box is drawn.
- A box wider than the canvas is taller than the toolbar's room only in small windows: where the toolbar does not fit the canvas, it is not shown.
