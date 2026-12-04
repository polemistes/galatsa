# 0049 Pasting tables, CSV and merged cells

- Status: proposed
- Date: 2026-12-04
- Code: `packages/extensions/table` (`tabular.ts`: reading CSV, TSV and HTML tables, also `@galatsa/extension-table/tabular` for the graph; `cells.ts`: merging, splitting, emptying and pasting cells; `importer.ts`: CSV files and pasted tables as new tables; `data.ts`: the shared data as commands write it; merges in `model.ts`, `view.ts`, `index.ts`, `tool.ts`); in `packages/extension-api` (interface 1.27): `PartSelection` and `services.parts` (`services.ts`), `ElementTypeEditing.partPaste` with `picked` (`element-editing.ts`), `PastedContent`, `ImporterDefinition.readPaste` and `ImportContext.zoom` (`transfer.ts`); in `packages/renderer`: `TextEditOptions.onPaste` (`text-edit.ts`); in `packages/editor`: the clipboard's HTML (`clipboard.ts`), a paste from another program into picked parts or through the importers (`editor.ts`), into the part being edited (`text-edit.ts`), the picked parts kept and forgotten (`services.ts`); tests in `tabular.test.ts`, `model.test.ts`, `table.test.ts`, `packages/format/src/tables.test.ts`, `tests/e2e/table-paste.spec.ts`, `tests/e2e/export-svg.spec.ts`, `tests/e2e/webkitgtk/table_check.py`

## Context

Phase 3 plan, F3-06b: cells copied in a spreadsheet are pasted into a table from the cell being edited, and the table grows; pasted with nothing picked, they make a new table; CSV and TSV files are imported as new tables; several cells can be picked, merged and split. The data of merges was fixed by the plan: a shared map from an id to the ids of two corners' rows and columns. Builds on [0048](0048-tables.md).

## Decision

### Reading tables from elsewhere

`tabular.ts` touches no document, so the graph (F3-07) reads its data with it.

- **CSV and TSV** as RFC 4180: fields in double quotes may hold the separator and line breaks, two quotes stand for one. The separator is guessed from the first 50 records: the one of tab, semicolon and comma that most often splits them into the same number of fields, more than one. Excel uses Windows' list separator, which is a semicolon where the decimal sign is a comma, as in Norway ([Microsoft: Import or export text files](https://support.microsoft.com/en-us/office/import-or-export-text-txt-or-csv-files-5250ac4c-663c-47ce-937b-339e391393ba)); a first line `sep=;` names it, as Excel reads it.
- **Bytes of a file:** UTF-8 with or without its mark, UTF-16 with a mark, and Windows-1252 where the bytes are not UTF-8.
- **HTML tables** are foreign content and never reach the browser's parser: a tokenizer of our own reads the first table's rows and cells, colspan and rowspan (as merges), line breaks, bold and italic (`b`, `strong`, `i`, `em`, `th`, and a style's `font-weight` and `font-style`), and the text with its character references. Comments, scripts, styles, `svg`, `iframe` and the like are skipped to their end tag; every other tag and attribute is dropped. What comes out is runs of text with two flags. Fixtures: LibreOffice Calc 26.8's HTML (the export it also puts on the clipboard; kept as `.html.txt`, as LibreOffice wrote it), its CSV with semicolons and its tab-separated text. Excel's clipboard HTML in the tests is written from memory, not checked against Excel; the users paste from Excel on Windows before the gate.

### Merged cells

`merges` as the plan fixed it. What it left open (Claude's choices):

- A merge covers the rows and columns between its corners in their order now, whichever corner comes first; so a row inserted inside grows it, and a row moved out of the middle leaves it.
- The reader leaves out a merge whose corner is gone, one that covers one cell, and of two that overlap, the one with the larger id. `tidy`, called by every command that changes rows, columns or merges, removes what the reader leaves out.
- Removing a row or column that is a corner moves that corner one line inward, in the same command; a merge of only that line goes.
- **No hidden text.** Merging moves the text of every cell but the top left one into it, as paragraphs, in reading order, and leaves those cells empty. A cell typed into by one user while another merged it is not shown, and the next change of rows, columns or merges moves its text in the same way. Splitting leaves the text in the top left cell.
- The geometry: a merged cell's text is as wide as its columns; where it is taller than its rows, the last of them grows. Lines between cells of one merge are not drawn. A covered cell's stored lines are removed (`fitSize`).
- Editing: a click, a double click and the arrow keys reach the merged cell; Tab passes over covered cells.

### Picking cells

Interface 1.27 adds `services.parts`: parts of one element picked from an `anchor` to a `focus` (what lies between is the type's to say). Picking parts selects that one element and ends any text being edited; the editor forgets the parts when the selection or the tool changes, and when a text is edited.

In the table tool: a drag from one cell to another picks the cells between, and so does a click with Shift from the cell picked first or last edited. Delete empties them, the arrow keys move the pick (with Shift its far corner), Enter edits the first, Escape lets them go. A range always takes in the whole of a merged cell it reaches into. "Merge cells", "Split cells" and "Clear cells" are in the selection's menu and the properties panel act on the picked cells, or on the cell being edited.

### Pasting

- **Into a table:** the renderer offers a paste's text and HTML to `onPaste` (from a paste event, or a paste that comes only as input); the editor asks the edited type's `partPaste`, and with parts picked, asks it for the anchor. The table pastes from that cell (from the top left cell of its merge) when the HTML holds a table or the text holds a tab, one undo step: each cell's text replaced, rows and columns added where the cells reach past the table, merges in the way split, the pasted ones made, and the pasted cells picked when no text is being edited. Into a cell being edited, one cell and text without tabs are pasted as text; with cells picked, they replace the first cell's text (`partPaste`'s `picked`), and a paste the type does not take there is not put on the canvas instead.
- **On the canvas:** the editor asks the importers' `readPaste` in activation order, before importing files on the clipboard (a spreadsheet puts a picture of the cells there too), and pastes the first result as an import's, where the menu was opened or in the middle of the view, the new table selected.
- **CSV and TSV files** go the importers' way as any file. A new table's text is body text at the view's zoom (`ImportContext.zoom`), its width eight font sizes per column, 24 at least.

### Limits

A table gets at most `MAX_CELLS` = 3000 cells from a paste or an import; the rest is left out and a notice says so. Measured with `tests/e2e/table-measure.spec.ts` at 300 rows of 10 (headless, this machine): a frame of the whole table 13 ms in Chromium and 14 ms in Firefox, panning 11 and 13 ms, under the frame target of 16.7 ms. So the tab does not freeze. A file of 100 000 rows is read only as far as the limit (under a second in the tests).

### Valg om brukeratferd (Claude's)

- In quick mode: pasting cells, picking and emptying cells, importing. Merging and splitting are advanced.
- Merging keeps every cell's text (moved into the merged cell), where Excel keeps only the top left one.
- A paste from another program with cells picked goes into the cells, not onto the canvas.
- Header cells (`th`) of a page's table are pasted bold.

### Kjente begrensninger

- Typing in a table of 3000 cells is slow: a key took 176 ms in Chromium and 203 ms in Firefox (a table of 300 cells: 22 and 31 ms). The table's data is read again whole by each part of the editor that follows a change ([0048](0048-tables.md), "later" list): a cache of the read table per element and version is what would shorten it.
- Copying picked cells (Ctrl+C as tab-separated text and HTML) is not in this package.
- Bold set by a class in Excel's HTML (`.xl65 {font-weight:700}`) is not read; only tags and inline styles are.
- Excel's clipboard is checked from memory only; the users try it on Windows.
- Firefox empties the data of a paste event a page makes, so the browser tests there give the paste as the input event a paste also comes as (a cell) or to the editor directly (the canvas). A real paste carries the data; in WebKitGTK the script pastes from the real clipboard.

## Consequences

- The interface is 1.27. Any element type can have parts picked and take pastes into them; any importer can read a paste from another program.
- `tabular.ts` is ready for the graph's data sheet (F3-07).
- The standalone player grows by 3.7 kB minified with the reading and drawing of merges (238 419 bytes, from 234 727); its trip wire of 270 000 bytes holds.
