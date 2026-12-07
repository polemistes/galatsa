# 0023 Text styles

- Status: proposed
- Date: 2026-11-30
- Code: `packages/extensions/text` (`model.ts`: the data, the styles and how both are read; `index.ts`: the fields, the commands and the styles' panels; `format.ts`: bold and italic over a bold or italic text); in `packages/extension-api`: `DocumentSettings`, `NO_SETTINGS`, `readsSetting` and the `settings` argument and member of `ElementTypeView` (`element-type.ts`), the settings of `ViewHost.read` and `drawElement` (`host.ts`), `documentSettings` (`element-ops.ts`), `TextEditingService.height` (`services.ts`), `ElementTypeEditing.actions` (`element-editing.ts`); in `packages/renderer`: `SceneSource.setting` and `sceneFromSnapshot` with settings (`scene.ts`), the settings handed to the element types and `CanvasRenderer.textHeight` (`renderer.ts`), `bold` and `italic` false on characters (`rich-text.ts`, the copied HTML in `text-edit.ts`), the thumbnails' scene (`thumbnails.ts`); in `packages/editor`: `EditorScene.setting` and `elementsReading` (`scene-source.ts`), the settings' observer in `editor.ts` and `thumbnails.ts`, the settings in `text-edit.ts` and `ui/properties.ts`, the buttons of a type's commands (`ui/properties.ts`, `ui/Properties.svelte`), the panels of fields (`ui/panel-fields.ts`, `ui/FieldsPanel.svelte`, `ui/Panels.svelte`); in `packages/player`: the stage's scene (`stage.ts`); `packages/format/src/text-styles.test.ts`, `tests/e2e/text-styles.spec.ts`

## Context

Users asked for text styles: Title, Subtitle and Body text, chosen at the top of a text's properties and defined once for the presentation; when a style changes, every text that uses it changes. The plan asked for each style to have a font, a size, bold, italic, a colour and an alignment; for new text to be body text; for a change of a style to be one undo step that breaks the lines anew; for what the user set on a text to win over its style until it is reset ("Reset to the style"); for the style to be changed with "Change the style …" and with "Update the style from this text"; and for new presentations to have sensible styles.

Text boxes ([0011](0011-text.md)) stored their font, size, colour and alignment themselves. The renderer, the player and the thumbnails read an element's data and nothing else, so nothing defined once for the document could reach how an element is drawn. The canvas's background and the palette ([0021](0021-colours-and-the-canvas-background.md)) are document settings, but the renderer is given the background by the editor; that does not reach an element type.

## Decision

### The data

A text box uses one style and stores only what the user set over it:

| Key          | Value                                               | Missing or null       |
| ------------ | --------------------------------------------------- | --------------------- |
| `text`       | Shared rich text (`Y.Text`), as in 0011             | empty                 |
| `style`      | `title`, `subtitle`, `body` or one of the user's    | `"body"`              |
| `scale`      | The style's size is multiplied by it; above 0       | `1`                   |
| `fontFamily` | `sans`, `serif`, `mono`                             | the style's           |
| `fontSize`   | Font size in world units, above 0, at most 2⁴⁶      | the style's × `scale` |
| `bold`       | true or false, for the whole text                   | the style's           |
| `italic`     | true or false, for the whole text                   | the style's           |
| `color`      | `"#rrggbb"` or `"#rrggbbaa"`, written in lower case | the style's           |
| `align`      | `left`, `center` or `right`                         | the style's           |

A key that follows the style is null (or missing): the commands write null to take a key off, since the operations of `@galatsa/core/ydoc` have no removal of a data key, and null is plain JSON. A style, family or alignment of a later version is kept and read without a report and drawn as body text, sans serif or left (0005, section 3.2). There are no older files to read (the users decided), so the keys of 0011 are not upgraded: a `fontSize` in a text box now means a size the user set over the style.

**Scale.** Text is made at any zoom on an infinite canvas: 0011 gave a new text 24 screen pixels at the zoom it was made at. A style's size is one number, so a text keeps the zoom it was made at as `scale`, a power of two (the nearest to 1 / zoom: a text made at zoom 4 is a quarter of the style's size, one made at zoom 1.3 the style's own), and is drawn at the style's size times its scale. A change of the style's size changes it in proportion. Powers of two make texts made at about the same zoom exactly the same size.

### The styles

The styles are document settings, one per style and key: `galatsa.text.style.<style>.<key>`, for example `galatsa.text.style.title.fontSize`. One setting per key, as the palette has one per colour (0021): two users who change two keys of a style at once both keep their change, and undo takes back one. A setting that is missing, or holds what this version does not read for its key, is the default's. The text extension owns them, since text is the only thing that uses them.

| Style     | Font       | Size | Bold | Italic | Colour    | Alignment |
| --------- | ---------- | ---- | ---- | ------ | --------- | --------- |
| Title     | sans serif | 64   | yes  | no     | `#1e293b` | left      |
| Subtitle  | sans serif | 40   | no   | no     | `#475569` | left      |
| Body text | sans serif | 24   | no   | no     | `#1e293b` | left      |

Sizes are world units at scale 1, so screen pixels at zoom 1. Body text is 24, the size of new text before.

**Merging.** A style's key and a text's own key are different values in the document (a setting and an element's data), so a change of a style and a change of a text made at once by two users are both kept. A text changed to a style while another user changes that style gets the style as changed. Bold and italic on characters stay in the shared text, as in 0011.

### Element types that read the document's settings

`ElementTypeView.read(data, typeVersion, report, settings?)` gets the document's settings as a function, `DocumentSettings`: a key's JSON value, or undefined. A type that reads them lists the keys, or prefixes ending in ".", in its new member `settings` (the text type: `["galatsa.text.style."]`). Settings are not reported as problems of the data: a reader reports only what is wrong with `data`, so a command's check of data before it writes stays as it was. A type gets only the keys it lists (`typeSettings`; any other key reads as undefined), so it cannot depend on what it would not be drawn again for, and it gets copies (`settingValue`), so no reader changes the document through a value. `settingsOf(model)` says which of them one element reads now: a text reads its own style's keys only.

- The renderer reads them from its scene: `SceneSource.setting(key)`, optional. The editor's scene reads the document's settings; `sceneFromSnapshot` reads a snapshot's; the scenes that hide elements (the thumbnails', the player's stage) pass it on. The renderer hands them to `ViewHost.read` and `drawElement`, which pass them to `read`.
- The editor observes the document's settings. When keys change, the elements that read them (by their type's `settings` and their own `settingsOf`: the texts of the style that changed) are read again, as if their data had changed: the renderer's `applyChanges`, the text being edited (its editing element takes the new style, also when another user changed it), and the thumbnails. The player draws everything again after every change of the document already.
- **Fitting.** An element whose look the document defines can be fitted to it: `ElementTypeEditing.fitSize(model, box, services)` gives the size it takes now (a text: its height for its lines), and `fitElementSize(ctx, id)` applies it. A paste and a duplicate fit what they made, in their undo step (a text pasted from a presentation with other styles takes this one's). When another user's change of a setting arrives, the editor fits the elements here that it reaches, the deleted ones too (an undo may bring them back), with an origin its undo manager does not track (`FIT_ORIGIN`): so a text made, or moved to a style, here while the style was changed there gets that style's height, and that is no step of this user's. The fitting reacts only to settings, never to others' heights, so two users cannot fit back and forth.
- The editor's properties panel and in-place editing read the model with the document's settings (`documentSettings(ctx)`), so a field shows what the text looks like.

### Commands and fields

| Command          | Does                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set-style`      | The fields' command: a text's style, or a key set over it. A value that is what the style gives takes the key off, so the text follows its style again. A change that changes nothing is not offered.                                       |
| `change-style`   | A style panel's field: `{ key: "<style>.<key>", value }`. Every text of the style changes, except where it sets the key itself.                                                                                                             |
| `reset-to-style` | "Reset to the style": takes off every key the texts set, and the bold, italic and colour of their characters. Lists stay: they are the text's structure. Offered when there is something to reset.                                          |
| `update-style`   | "Update the style from this text": the style takes each key the text sets (the size divided by the text's scale), and the text follows its style again. For several texts only when they are of one style and look the same.                |
| `edit-style`     | "Change the style …": opens the panel of the texts' style (and closes the other two). Offered when the texts have one style. Not an undo step.                                                                                              |
| `bold`, `italic` | While editing: the selected characters; a character in a bold text is made regular with `bold: false` (and upright with `italic: false`), which the renderer reads. On whole texts: the text's own key, and its characters follow it again. |
| `insert`         | Body text unless a style is given, its scale from the zoom unless given; `firstLineY` puts the middle of the first line there (the tool, the canvas's menu, a double click).                                                                |

Every command is one undo step. The height of each text it changes follows the text in the same step: line breaks change with the size, the font, bold and italic, so a command that changes how text looks without editing it asks the editor how tall the text is laid out now (`ctx.services.text.height`, the renderer's `textHeight`, the same layout as drawing) and resizes the box. A colour or an alignment does not change the lines, and lays nothing out. The renderer keeps what `textHeight` laid out, and its layout cache finds a text by its value too, not only by the object that holds it, so the drawing that follows draws that layout and does not lay the text out again; layouts are kept without their colour (a run without a colour of its own takes the layout's), so a change of colour lays nothing out either. A height measured before the fonts it needs had loaded is a guess: the renderer says so, and the editor fits that element again (not as an undo step) once they have (`onFontsLoaded`). A change of a style fits every text of the style, deleted ones and locked ones too: the style changes how they look whatever the lock, and the box should fit what is drawn. A new text with text in it is fitted too, so text that wraps is as tall as its lines.

The properties of a text: Style first, then Font, Size, Bold, Italic, Colour and Alignment, each showing what the text looks like (its own value or its style's). Under them, buttons: "Reset to the style", "Change the style …", "Update the style from this text", greyed out where they would be refused. These come from `ElementTypeEditing.actions`, a list of commands the properties panel shows as buttons, run with `{ ids }`, which any element type can use.

**The style's panel.** "Change the style …" opens "Text style: Title" (and so on), a panel of fields (0005, section 8) with the style's six keys, read from the document. Panels of fields had no view yet; the editor now draws them in their column (a panel without `side` under the properties while it is open), with the panel's label as heading and a button that closes it, and runs each field's command with `{ ids: [], key, value }`. Colours use the program's picker with the palette; a colour is written when it is chosen or let go.

### Changes to the extension interface

All additive: `DocumentSettings`, `NO_SETTINGS`, `readsSetting`, `typeSettings` and `settingValue`; the optional fourth argument of `ElementTypeView.read`, and the members `settings` and `settingsOf`; the optional `settings` of `ViewHost.read` and `drawElement`; `documentSettings` and `fitElementSize` in the editing entry; `TextEditingService.height` (with an optional element id); `ElementTypeEditing.actions` and `fitSize`. In the renderer, `SceneSource.setting` is optional, `textHeight` gives the height and whether it is provisional, and `RendererOptions.onFontsLoaded` is new; a layout fragment's colour may be null (the layout's). The interface's minor version is raised when this is merged.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

1. The styles of a new presentation (the table above): sans serif throughout, sizes 64, 40 and 24, the title bold, the subtitle a lighter slate, everything left-aligned.
2. A text keeps the zoom it was made at as a scale, rounded to a power of two, so text is readable wherever it is made and still follows its style's size.
3. A value set to what the style gives takes the key off: the text follows the style again.
4. "Reset to the style" also takes away bold, italic and colour on characters, not only what was set on the whole text; lists stay.
5. "Update the style from this text" takes only what the text sets itself, and leaves what other texts of the style set themselves.
6. Choosing another style for a text keeps what the text sets itself.
7. The style's panel stands under the properties, not in a dialog, so the canvas can be seen while the style changes.
8. A change of a style fits the height of locked texts too.
9. Ctrl+B and Ctrl+I on selected texts (not edited) set the whole text's own bold and italic, so that "Update the style from this text" can take them.

## Known limitations

- **Others' changes.** Texts are fitted to another user's change of a style by the editor that receives it. Where nobody has the document open with an editor when two changes meet (a server merging two offline copies), the heights are fitted when an editor next receives a change of that style, or when the text is changed. When two users' browsers break lines differently, the last fit written wins, as with a document opened in another browser engine (0011).
- **Fits that are not undo steps.** What the editor fits after another user's change, or once fonts have loaded, is not in this user's undo history: an undo of this user's own step does not take it back.
- **The style's panel** writes a colour once it is let go; it shows no preview while a colour is dragged in the picker, as the properties of elements do.
- **Sizes in the panel** are the style's at scale 1; a text made zoomed in shows a smaller size in its own properties.
- **A change of a style lays out every text of the style** in the command, to fit their heights; the drawing after it uses those layouts. Measured with 500 texts, 250 of them titles, on a machine with other work (headless, the development page): a change of the title's size took 74–76 ms in Chromium and 99–110 ms in Firefox, and the two frames after it 14–17 ms (Chromium) and 22–23 ms (Firefox; 120 ms the first time); a change of its colour 6–10 ms with frames of 23–27 ms; of its alignment 6–8 ms, with frames of 59–78 ms, since the lines stand elsewhere and are laid out again when drawn. Two frames with no change took 15–32 ms.
- **Styles of the user's own**, a style per paragraph, and links came in [0057](0057-text-styles-and-links.md), which also put the three style panels into one. Columns were left out.

## Tests

- `packages/extensions/text/src/styles.test.ts`: new text is body text; the style field as one step with the height; refused styles; a style of a later version; drawn with the document's styles by the viewing part alone; scale from the zoom and following the style's size; a change of a style as one step with heights, what a text sets winning; each key of a style, and refusals; settings that do not fit; the style's panel and "Change the style …"; a key set to the style's value taken off; reset as one step, lists kept; update from a text as one step, at scale 1; regular characters in a bold style; two users: a style and a text, two keys of a style (undone one by one), a style changed while a text is moved to it.
- `packages/extensions/text/src/text.test.ts` (adapted): defaults, reports, insert with a scale, whole texts bold on the box.
- `packages/renderer/src/settings.test.ts`: a type reads the scene's settings; the height of laid out text. `rich-text.test.ts`: false on characters in a bold or italic style.
- `packages/editor/src/text-edit.test.ts`: the text being edited follows a change of its style, also by another user, and not a setting no type reads. `ui/properties.test.ts`: the style first, the commands as buttons with their state, a panel's fields read and changed as one step.
- `packages/format/src/text-styles.test.ts`: save and open give the same document with styles, a scale, keys of a text's own, null keys and characters not bold.
- `packages/extension-api/src/settings.test.ts`: the keys a type gets, copies of values. `packages/editor/src/text-styles.test.ts`: a text pasted into a presentation with other styles fitted in the paste's step, a duplicate kept; another user's change of a style fitting a text made here meanwhile and a deleted text brought back by undo, not as a step; only the texts of a changed style drawn again; a height measured before the fonts loaded fitted again when they have. `packages/renderer/src/settings.test.ts` also: layouts found by value and served in another colour without a new layout. `styles.test.ts` also: a size held by the style when updated from a text made far zoomed in; choosing the text's own style (also where the key is missing) no step; no layout for a colour or an alignment; locked texts and texts in frames and groups fitted.
- `tests/e2e/text-styles.spec.ts` (Chromium, Firefox; WebKit where Playwright's WebKit runs): the style first in the properties; "Change the style …" and the size changed in the panel: every title changes, with more lines and heights that follow, one undo step, undone with Ctrl+Z; a size set on a text winning, "Update the style from this text" and "Reset to the style" reached with Tab and Enter; after a change of the style (colour, italic, size, serif, centred), the same lines and shape drawn, edited and presented.
