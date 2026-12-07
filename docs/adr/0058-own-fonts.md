# 0058 The presentation's own fonts

- Status: proposed
- Date: 2026-12-07
- Code: in `packages/extension-api` (interface 1.34): the settings of a font and how they are read (`document-fonts.ts`), the reader of font files (`font-file.ts`), `ImportResult.additions`, `ImportAddition` and `ImportAdditionArgs` (`transfer.ts`), `ImportService.chooseFiles` (`services.ts`); in `packages/extensions/text`: the importer, the font field's options and the commands (`fonts.ts`, `index.ts`), `fontFamily` as `font:<id>` (`model.ts`); in `packages/renderer`: the faces in the page (`document-fonts.ts`), the family a font is drawn in and the font waiter (`renderer.ts`, `fonts.ts`), the keys of the layout cache and the stored line breaks (`text.ts`, `rich-text.ts`, `stored-layout.ts`); in `packages/player`: the font files in the exported HTML file (`standalone/data.ts`, `standalone/app.ts`) and which elements draw in which families (`standalone/fonts-used.ts`); in `packages/extensions/export-html`: the files and the notice (`html.ts`, `notice.ts`); in `packages/editor`: running the additions of an import (`import.ts`, `editor.ts`), missing fonts told and marked (`missing-fonts.ts`, `editor.ts`), the file chooser (`dom.ts`), the fonts in the list of files (`assets-panel.ts`, `ui/AssetsDialog.svelte`), the fonts of an SVG export (`export-render.ts`).
- Tests: `packages/extension-api/src/document-fonts.test.ts`; `packages/extensions/text/src/font-file.test.ts`, `own-fonts.test.ts`; `packages/format/src/own-fonts.test.ts`; `packages/renderer/src/document-fonts.test.ts`; `packages/extensions/export-html/src/html.test.ts`; `tests/e2e/own-fonts.spec.ts` (Chromium, Firefox, and WebKit in GitHub). The test fonts are made by `tests/e2e/fixtures/fonts/make_fonts.py`.

## Context

Package F3-15 of the plan asked that a user can add a font of their own, as TTF, OTF or WOFF; that it travels in the file and in the exports; that it comes first where a font is chosen; that a font whose file says it must not be embedded is warned of, and its licence shown; that a missing font is told and its texts marked, never silently swapped; and that the list of the presentation's files shows the fonts with their size and where they are used.

## Decision

### The data

| Key                                  | Value                                                    |
| ------------------------------------ | -------------------------------------------------------- |
| `galatsa.text.font.<id>.name`        | the name the file gives (name ID 1), at most 100 letters |
| `galatsa.text.font.<id>.face.<face>` | the asset id of the face's file                          |

`<face>` is `400`, `700`, `400-italic` or `700-italic`. A font the user adds gets a random id, `f` and ten letters or digits. A text or a text style (and so a table or chart in that style) names it as its `fontFamily`: `font:<id>`, beside `sans`, `serif` and `mono`. One setting per key, so two users adding faces to one font at once keep both. The files are assets ([0001](0001-document-model.md), section 8), referenced from the settings, so they travel in the file, as images do, and a file with no use for them carries none: removing a font sets its keys to null, and nothing then refers to its files. Reading is total: a name that is not one is no name, a face that is not an asset id is no face, and a font with no face is no font.

The page knows a font by a family named after its files (`galatsa-font-` and a hash of the faces' asset ids), so two presentations with the same files share the faces, and a font whose files changed is a new family. The stored line breaks ([0032](0032-same-text-everywhere.md)) and the layout cache are keyed by that family, so nothing laid out with the old files is used with the new.

### Adding a font

Font files are imported as other files are: dropped on the canvas, chosen with "Insert from a file…", or with "Add a font …" in the text styles' panel (advanced mode), which chooses only font files. The importer reads each file (`readFontFile`) and checks that the browser can load it too; then the face is added to the font of the same name (case ignored), or to a new one. A face the font had is replaced. That is done by a command the importer names (`ImportResult.additions`, 1.34), run after the import as one undo step, since a font is not content placed on the canvas. The texts in the font are fitted to it.

The import's report tells which face was added, the font's licence (name ID 13) and the address of its licence (name ID 14), or its copyright (name ID 0) where it gives no licence. The font field offers the presentation's fonts first, by their names, then sans, serif and mono.

### What the file says about embedding

The `fsType` field of the OS/2 table ([OpenType spec](https://learn.microsoft.com/en-us/typography/opentype/spec/os2#fstype)) is read as the spec says: 0 installable; bit 1 (2) restricted, "must not be modified, embedded or exchanged in any manner without first obtaining explicit permission of the legal owner"; bit 2 (4) preview and print; bit 3 (8) editable; where several bits are set, the least restrictive holds. Bit 9 (bitmap only) is warned of as restricted, since the outlines may not be embedded. A restricted font and a preview-and-print font are added, with a warning in the report: the user may have the owner's permission, and the program does not decide that for them. Which font is which, and the licence text, the user also sees in the list of files.

### WOFF2 is refused

WOFF2 tables are compressed with Brotli. The browser cannot decompress Brotli for us in all three engines: `DecompressionStream` with "brotli" is in Firefox 147 and Safari 18.4, but not in Chrome ([MDN browser-compat-data](https://github.com/mdn/browser-compat-data/blob/main/api/DecompressionStream.json)). Reading it ourselves would mean a Brotli decoder of our own or bundled, for a format every font is also given out in as TTF or OTF. A WOFF2 file is refused with that reason in the report. WOFF 1.0 ([W3C](https://www.w3.org/TR/WOFF/)) is read, its zlib tables with `DecompressionStream("deflate")`; the file is kept as it was given.

### Drawing, and waiting for the fonts

The renderer reads a font's files from the presentation's assets and makes them faces of the page (`FontFace`, `document.fonts`). Until they have loaded, the renderer's font waiter is not ready, so that no image export, thumbnail or stored line break is made in a fallback font. The editor, the player, thumbnails, the presentation window and the export renderer all read the files the same way.

**Imitated bold and italic.** A font with no bold or italic file is made bold or slanted by the browser, and each engine does it a little differently. The report says so when a regular face is added without the others, and asks for the files if the font has them. The line breaks are the same anyway, since they are stored.

### A missing font

A text whose font the presentation does not have (it was removed, or the text came from another presentation), or whose file is missing or could not be loaded, is drawn in the program's sans serif. The editor then says so once, by the font's name where it is known, and marks each such text with a red dashed outline until the font is back. A font still loading is not missing.

### The exports

The exported HTML file carries the font files as parts after the images, and the player makes them faces as the editor does; it works with no network. Its notice names the presentation's own fonts and says that they are there as their files are, with their copyright and licence in the files. The exported SVG carries them as `@font-face` rules with the files as data addresses. PNG and the pages of a PDF are drawn with them.

### The list of files

"Files in the presentation" (formerly the list of image files, [0037](0037-file-size.md)) has a section for fonts: each font's name, faces, size, and how many texts use it, with "Licence" (its licence text, or that it has none) and "Remove the font". A font's files count as used while a text is in the font. Quick mode has the list too.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when they have tried them:

1. Fonts can be dropped and chosen in quick mode; "Add a font …" is in advanced mode.
2. A face goes to the font of the same name, so dropping the four files of a font gives one font with four faces.
3. A font that says it must not be embedded is added with a warning, not refused.
4. WOFF2 is refused, with the reason.
5. A missing font is drawn in sans serif, told once and outlined in red; there is no "replace with".
6. Removing a font leaves its texts naming it, so undo, or adding the files again, brings it back.

## Known limitations

- **Copying between presentations** does not bring the font: a copied or pasted text, a fragment and "Get from another presentation" keep `font:<id>`, and the other presentation shows the font as missing until its files are added there.
- **Tables and charts** are not fitted again when a font's faces change; texts are.
- **Faces stay in the page** once loaded, until the page is closed. A font with new files is a new family, so this costs memory, not correctness.
- **The PDF's invisible text layer** (for search and copy) is in its own font as before; the pages are drawn in the presentation's fonts.
- **With two users**, a text that another user's change of a font refits is fitted when it is next laid out, not at once: the refitting of a collaborator's changes does not follow font settings.
- **WebKit** was tested in GitHub only; WebKitGTK and the desktop app were not tried.

### Sizes

The JavaScript loaded with the start page grew from 1 308 379 to 1 333 580 bytes (+1.9 %), or 431 305 to 440 188 bytes gzipped (+2.1 %): the font reader, the importer, the commands, and the texts in two languages. The standalone player grew by 8 060 bytes minified, to 291 370: the faces of the presentation's fonts.

## Alternatives considered

- **Fonts as elements, or as a list in one setting.** One key per value merges two users' changes; a list would lose one of them.
- **A family named after the font's id.** A font whose files changed would keep its name, and stored line breaks made with the old files would be used with the new.
- **Reading WOFF2 with a bundled Brotli decoder.** More code in the player and the editor for a format the same fonts are also given in as TTF or OTF.
- **Refusing restricted fonts.** The program cannot know whether the user has the owner's permission; the warning gives them what they need to decide.
