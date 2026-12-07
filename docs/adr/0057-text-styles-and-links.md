# 0057 Styles of the user's own, several styles in one box, underline, and links

- Status: proposed
- Date: 2026-12-07
- Code: in `packages/core`: `model/link.ts` (`Link`, `LINK_SLOT`, `readLink`, `isLinkUrl`, `linkUrlOf`, `followableUrl`) and `remapStrings` in `model/walk.ts`; in `packages/extension-api` (interface 1.33): `CommandDefinition.textShortcuts` (`command.ts`), `TextStyle.paragraphs` (`draw.ts`), `elementLink` and `setElementLink` and the stops of `core.link` in `refs` (`element-ops.ts`), `SelectOption.text`, `SelectOption.hidden`, `FieldDefinition.textValue` and `FieldDefinition.options` (`fields.ts`), `actions` of a panel of fields (`panel.ts`); in `packages/extensions/text`: the styles in `styles.ts`, the data and paragraphs in `model.ts`, underline in `format.ts`, the commands, the panels and `references` in `index.ts`; in `packages/extensions/table` and `chart`: the style fields with the document's styles; in `packages/renderer`: paragraphs with their own style in `rich-text.ts`, `text.ts`, `text-dom.ts` and `stored-layout.ts`, underline and the linked fragments in `draw-context.ts`, `linkAt` in `renderer.ts`, the right click in `text-edit.ts`; in `packages/player`: following links (`player.ts`), `Presentation.goToStop` (`presentation.ts`), `PresentationSource.linkOf` (`model.ts`); in `packages/editor`: the text's own shortcuts (`text-edit.ts`, `dom.ts`, `shortcut-check.ts`), the panel of fields with buttons (`ui/FieldsPanel.svelte`, `ui/panel-fields.ts`), the menu of a text being edited (`context-menu.ts`, `ui/ContextMenu.svelte`); in `apps/desktop`: addresses opened in the system's browser (`src-tauri/src/lib.rs`).
- Tests: `packages/core/src/model/link.test.ts`, `packages/core/src/ydoc/regressions.test.ts`; `packages/extensions/text/src/custom-styles.test.ts`, `paragraph-styles.test.ts`, `links.test.ts`, `styles.test.ts`, `text.test.ts`; `packages/renderer/src/paragraph-styles.test.ts`, `links.test.ts`, `rich-text.test.ts`; `packages/player/src/presentation.test.ts`; `packages/editor/src/ui/text-toolbar.test.ts`, `ui/properties.test.ts`; `packages/format/src/text-formats.test.ts`; `tests/e2e/text-styles.spec.ts`, `text-toolbar.spec.ts`, `links.spec.ts`, `export-html.spec.ts`, `command-search.spec.ts`.

## Context

Package F3-08 of the plan asked for five things: styles beyond the three of [0023](0023-text-styles.md), added, named, duplicated and removed by the user, and offered by tables and charts too; links on characters to an address or to a slide, made with Ctrl+K, followed with a click in a presentation, and also on a whole element (a shape or an image as a button); underline; several styles in one text box, chosen per paragraph; and the text's format in the right-click menu while a text is edited. The last two are findings from a user who tried the program (F3-19). Columns were left out (T31, Claude's choice: two boxes side by side do the same).

## Decision

### The data

| Where                         | Key                               | Value                                     | Missing or wrong        |
| ----------------------------- | --------------------------------- | ----------------------------------------- | ----------------------- |
| A character                   | `underline`                       | `true`                                    | not underlined          |
| A character                   | `link`                            | `{ url }` or `{ stop }`                   | no link                 |
| A paragraph (its `\n`)        | `style`                           | a style id                                | the box's `style`       |
| A document setting, per style | `galatsa.text.style.<id>.name`    | the name the user gave                    | the program's name      |
|                               | `galatsa.text.style.<id>.order`   | a number; styles are offered in its order | after the built-in ones |
|                               | `galatsa.text.style.<id>.removed` | `true`                                    | not removed             |
| Any element, `ext`            | `core.link`                       | `{ url }` or `{ stop }`                   | no link                 |

A style the user adds gets a random id, `s` and ten letters or digits, and the six keys of 0023 as settings, as the built-in ones have. A removed style keeps its settings: the texts that use it look as before; it is no longer offered, and is shown only where it is the value. A text with a style the document does not have (pasted from another presentation before its settings came) is drawn as body text, and follows the style when it comes.

The paragraph's `style` is an attribute of the line break, as the list is ([0011](0011-text.md)), so Enter gives both halves the style. A box with no paragraph styles is read, laid out and stored as before.

The stops a text's characters or an element's `core.link` link to are listed in the element's `refs` (`references` of the text type; `updateElementData` and `setElementLink` keep `core.link`'s stop there), so that a copy keeps them and a deleted slide is seen.

**A paste keeps the links.** A paste gives new ids to what it brings ([0001](0001-document-model.md), section 3.5), and changed ids in `data` and `ext` but not in the attributes of shared text. `remapStrings` now changes them there too, so a link to a slide follows when the text and the slide are copied together. The text itself is never changed. This is a change in the core, made after asking (A25, the user's approval).

### Addresses

Only `http:`, `https:` and `mailto:` are accepted (`isLinkUrl`): when the user writes a link, when a file or the clipboard is read (`readLink` takes anything else as no link), and again when a link is followed (`followableUrl`, which also parses it with the browser's `URL`). No spaces, control characters, quotes or angle brackets. What the user writes is made into an address the way they mean it (`linkUrlOf`): `example.com` becomes `https://example.com`, and an e-mail address `mailto:`. An address is opened with `window.open(url, "_blank", "noopener,noreferrer")`, so the opened page cannot reach the presentation. A link is never written into the exported HTML as markup: the player follows it from the data, so a hostile address in a file cannot run script there.

The app opens an address the user clicked in the system's browser or mail program (`on_new_window`: `xdg-open`, `open`, or `rundll32 url.dll,FileProtocolHandler`), and not in a window of its own. The app makes no request by itself (T17); this is the user's click.

### Styles

One panel, "Text styles" (`galatsa.text/styles`), takes the place of the three panels of 0023: which style it changes, and that style's six keys; in advanced mode also its name, and the buttons "New style", "Duplicate the style" and "Remove the style". A new style looks as body text does; a duplicate as the style it copies, named "… (copy)". The built-in three cannot be removed. Each button is one undo step and changes no text. Which style the panel shows is kept per editor. "Change the style …" opens it at the text's style, or, while a text is edited, at the style of the paragraph the caret is in.

The panel of fields got buttons for that (`actions`, 1.33), and reads its fields again after a button or a field. A select's options can be read from the document (`FieldDefinition.options`), may carry text the user wrote, shown as it is (`SelectOption.text`), and may be hidden unless they are the value (`SelectOption.hidden`). Tables and charts offer the same styles with the same fields.

### Several styles in one box

While a text is edited, the style field (in the toolbar over the text and in the properties) is that of the paragraphs the selection touches: it sets their `style`. When the selection touches every paragraph (always so in a box of one paragraph), it sets the box's style and takes the paragraphs' own off. The field shows the caret's paragraph's style (`FieldDefinition.textValue`). What the box sets itself (a font, a size) wins over every paragraph's style, as it wins over the box's.

The three ways of laying text out (the simple one, the browser's, and the stored line breaks of [0032](0032-same-text-everywhere.md)) lay out each paragraph in its style: `TextStyle.paragraphs` (1.33) gives the engine the styles the paragraphs name, and a line has its own size and colour. The box's height is the sum. The key of the stored line breaks is as before for a text without paragraph styles, so no stored layout is made stale; with them, the paragraphs' styles are part of the key. The editing element shows each paragraph in its size, and list indents and bullets are measured in em, so they follow it.

### Underline

`galatsa.text/underline`, Mod+U, a button over the text. Drawn with `fillRect` under the baseline in `drawText`, so it is in PNG, PDF and SVG too. Copied HTML has `<u>`, and the browser's own underline command goes to ours. "Reset to the style" takes it off. Ctrl+U is taken from the browser (listed in `OVERRIDES`).

### Links

"Link …" (`galatsa.text/link`) opens the panel "Link": an address, or a slide of the path (listed as "1 · Name", or "2.3" with several paths), and the button "Remove the link". While a text is edited it is for the selected characters, else for the link the caret is in, else for the word at the caret; otherwise for the selected elements as wholes (`core.link`). Characters that become a link are underlined, and the underline goes with the link when it is removed. An address that is not accepted gives a message and changes nothing.

Ctrl+K makes a link while a text is edited, and is the command search elsewhere. For that a command can have shortcuts that hold only while a text of its own extension is edited (`CommandDefinition.textShortcuts`, 1.33); the editor gives them precedence over its own keys there, and the shortcut check counts them in the text's context.

**Following.** In a presentation (the editor's and the exported HTML file's) a click or tap on a link goes there instead of to the next slide: the characters' link where there is one, else the element's. The renderer notes the linked fragments of what it drew last, and `renderer.linkAt(x, y)` gives the element on top there and the link of the characters there. A link to a slide goes to its step in the route being played (the first, where it comes more than once), shown as the route arrives there; a slide the route does not visit is flown to as a detour (`Presentation.goToStop`). A link to a slide that is gone, or to an address that is not accepted, is no link: the click goes on as usual. The click is spent, so a second one does not zoom as a double click would. Not with the laser pointer out, and not behind a black screen. The pointer is a hand over a link.

### The menu of a text being edited

A right click in a text being edited opens the program's menu in place of the browser's: Cut, Copy and Paste; the styles the style field offers, the paragraph's checked; and the buttons over the text (bold, italic, underline, the two lists, link), each checked where it holds. They act on the text's selection, as the toolbar over the text does, and the text gets the keyboard back when the menu closes. Cut and copy use the browser's own commands on the text; Paste reads plain text where the browser lets the page read the clipboard, and is not offered where it cannot. Shift and a right click give the browser's menu. The menu stands over the text being edited.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

1. One panel for all styles, with a choice of which, instead of one panel per style.
2. Adding, naming, duplicating and removing styles is in advanced mode; changing a style's look is in both modes.
3. A new style looks as body text does.
4. A removed style keeps how the texts that use it look; there is no "replace with".
5. The style field while editing sets the box's style when the selection touches every paragraph, so a box of one paragraph behaves as before.
6. Characters made into a link are underlined.
7. With nothing selected, a link goes on the word at the caret, or changes the link the caret is in.
8. A link to a slide on the route goes along the route to it; one off the route is a detour.
9. Shift+F10 and the menu key in a text being edited still end the editing and open the element's menu ([0026](0026-command-search-shortcuts-and-placement.md)); the text's menu is for the mouse, and everything in it is also in the toolbar over the text.
10. Paste in the text's menu pastes plain text.

## Known limitations

- **The app's browser** was not tried in the built app: that a click on a link opens the system's browser on Linux, Windows and macOS is untested.
- **Paste in the text's menu** is plain text; formatting from other programs is later work (it waits until the users ask, F3-19). A browser may ask the user before the page reads the clipboard.
- **Lists in several levels** wait until the users ask.
- **A link to a slide** goes to the first step of the route that shows it; there is no way to choose another.
- **The exported SVG and PDF** do not carry the user's links. The PDF already links its overview to its pages (`PageLink`), which links to slides could use.

### Sizes

The JavaScript loaded with the start page grew from 1 285 051 to 1 308 360 bytes (+1.8 %), or 424 575 to 431 312 bytes gzipped (+1.6 %): the new commands, panels and texts in two languages. The standalone player grew by 6 864 bytes minified, to 283 310: the links, following them, and paragraphs with their own style.

## Alternatives considered

- **A style per paragraph only, with no box style.** Every old text would have needed its paragraphs rewritten; the box's style as the default keeps old texts as they are.
- **Links written as `<a>` in the exported HTML.** Simpler to follow, but then a hostile address would be markup; the player follows links from the data.
- **The text's menu also from Shift+F10.** It would change what 0026 settled for the keyboard, and the toolbar over the text already gives everything in it to the keyboard.
