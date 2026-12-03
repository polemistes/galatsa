# 0048 Tables

- Status: proposed
- Date: 2026-12-03
- Code: `packages/extensions/table` (`model.ts`: the data and how it is read; `view.ts`: the geometry and the drawing; `index.ts`: the commands and the editing part; `tool.ts`: the table tool); in `packages/extension-api` (interface 1.26): `TextLayoutOptions.part` (`draw.ts`), `TextEditingService.layout` with `TextLayoutRequest`, `TextEditingState.part` (`services.ts`), `TextEditTarget.path` and `.part`, `textEditing` with a part and the services, `textPartAt`, `textMove` (`TextMove`, `TextMoveResult`) and `FittedSize.entries` (`element-editing.ts`), `fitElementSize` writing entries (`element-ops.ts`), `ToolSession.editText` with a part (`tool.ts`); in `packages/renderer`: layouts kept per part (`partOwner`) and only the edited part left out (`draw-context.ts`, `renderer.ts`), `storedHeight` and `StoredLayouts.peek` (`stored-layout.ts`), Tab and the arrow keys at the edge handed to `onMove` (`text-edit.ts`); in `packages/editor`: text reached through a path, a cell's text made when it has none, moving between parts (`text-edit.ts`), the part under a double click (`editor.ts`), the table icon; `packages/extensions/table/src/*.test.ts`, `packages/format/src/tables.test.ts`, `tests/e2e/table.spec.ts`, `tests/e2e/table-measure.spec.ts`, `tests/e2e/webkitgtk/table_check.py`

## Context

The users asked for tables (phase 3, F3-06a and F3-06b). The plan fixed the data before the work began (`plan/fase-3.md`, F3-06a, from the provisional layout of [0001](0001-document-model-and-file-format.md), section 3.4): rows and columns as shared maps of `{order, size}`, cells as shared rich text keyed by row and column, a format map with one flat key per property, the stored line breaking per cell ([0032](0032-same-text-everywhere.md)), and the text style and scale of a text box ([0023](0023-text-styles.md)). This package makes the element and its editing; pasting from spreadsheets, CSV and merged cells are F3-06b.

## Decision

### The data

As the plan fixed it; the reader is `readTable` (`model.ts`), and every key is optional:

| Key              | Value                                                                              | Missing or wrong                    |
| ---------------- | ---------------------------------------------------------------------------------- | ----------------------------------- |
| `rows`           | Shared map: row id → `{order, size}`; `size` a least height, world units           | no rows                             |
| `cols`           | Shared map: column id → `{order, size}`; `size` a share of the width               | no columns                          |
| `cells`          | Shared map: `"<row>:<col>"` → shared rich text, with a text box's attributes       | empty                               |
| `format`         | Shared map: `"<row>:<col>/<prop>"`, `"r:<row>/<prop>"`, `"c:<col>/<prop>"` → value | nothing set                         |
| `layout`         | Shared map: `"<row>:<col>"` → the cell's stored line breaking                      | laid out where drawn                |
| `style`, `scale` | A text style and its scale, as a text box's                                        | body text, 1                        |
| `headerRow`      | true or false                                                                      | false                               |
| `border`         | `{color, width}`, or null for none                                                 | a grey line a twentieth of the text |
| `fill`           | The table's background colour, or null                                             | none                                |

What the plan left open, decided here (Claude's choices):

- **Ids.** Row and column ids are what `newId` gives (letters, digits, `_` and `-`); the reader leaves out any other key of `rows` and `cols`, so a cell key splits at its one `:`.
- **Format properties:** `fill` (a colour), `align` (`left`, `center`, `right`) and `valign` (`top`, `middle`, `bottom`). A cell's own value wins over its row's, which wins over its column's. A property this version does not know is kept and not read.
- **Padding** is not stored: four tenths of the text's size around each cell's text.
- **The header row** draws its text bold and its cells shaded where they set no fill.
- **A row's height** is its tallest cell's text with the padding, at least one line, and at least its `size`. The box's height follows (`fitSize`). The box's width is shared among the columns by their shares, so a resized box writes nothing in the columns.
- **Cells are made with their row or column** (pattern 8 of [0001](0001-document-model-and-file-format.md)): every command that adds a row makes a shared text for each of its cells, and every new cell holds one empty paragraph, as a new text box does.

### Concurrent edits

The four fixed tests of `plan/fase-3.md` (section "Felles for alle pakker", 3) are in `model.test.ts` (the reader is total, also on 3000 random datasets), `packages/format/src/tables.test.ts` (save and open), and `table.test.ts` (two users at once; a copy to share). Two users who add rows, add a column, type in a cell, change a width, a format or the header row at once all keep theirs.

**Known limitation:** a row added by one user while another adds a column leaves the cell where they cross without a shared text. It reads as empty, and the editor makes its text when someone starts typing there (not an undo step). Two users who type the first character there at the same time make two texts, and one of them is lost. This is noted for the work on syncing (`plan/fase-4.md`).

Cells, formats and layouts whose row or column is gone (removed by one user while another added the other) are not read, and the next command that changes rows or columns removes them (`tidy`). So no table holds text the user cannot see for longer than until its next change of rows or columns, and a removal of a row or column removes its cells, formats and layouts in the same command: a copy to share holds nothing deleted inside a table (a test).

### Editing text in a cell

A table is the first element with more than one text, so the text editing of [0011](0011-text.md) is extended with a path, not rebuilt (all tests of `text-edit*.spec.ts` pass unchanged):

- `TextEditTarget.path` names entries of nested shared maps from the data key to the text (`key: "cells"`, `path: ["<row>:<col>"]`), and `part` names the text for drawing. The controller follows the path; where the last map has no text there, it makes an empty one when editing begins (origin `TEXT_MAKE_ORIGIN`, not an undo step). Text reached through a path is never removed when it is left empty.
- `textEditing(model, box, part, services)` gives the target of a part; without a part, the first cell. `textPartAt` gives the part under a point, so a double click edits the cell clicked. `textMove(model, box, part, move)` says where Tab, Shift+Tab and an arrow key at the edge of the text go: another part, or a command to run first whose value is the part (Tab in the last cell: a new row). The editing element hands those keys to `onMove`: Tab and Shift+Tab always (by its code too: WebKitGTK may give Shift+Tab the key of GTK's ISO_Left_Tab), an arrow key only with the caret, and no selection, at the start, the end, or on the first or last line as laid out.
- The renderer leaves out only the part being edited (`TextLayoutOptions.part`, `TextEditOptions.part`), and keeps each part's layouts apart in its cache (`partOwner`: the element's id and the part), so typing in one cell does not push the other cells' layouts out.
- Bold and italic in a cell are the table's own commands (`bold`, `italic`), run the way the browser asks for them (its own Ctrl+B in the editing element), on the cell's characters; a header cell's characters say where they are not bold. The text extension's commands act on text boxes only.

### Each cell's lines stored, one entry each

`fitSize` lays out each cell and gives its stored lines as entries of the `layout` map (`FittedSize.entries`, interface 1.26), and `fitElementSize` writes only the entries that differ. Writing the whole map on each key would put every cell's lines into the document's history for each key typed. A cell whose stored lines are for its text, style and width keeps them and is not laid out again (`TextLayoutRequest.stored`), so a key typed in one cell lays out that cell. Reading a stored layout for its height only does not ask the browser about fonts (`StoredLayouts.peek`), and fonts asked for once are not asked for again: a table is read again whole after each change, and asking for every cell each time was most of a key's work.

### Rows, columns and the tool

Commands, each one undo step: `insert` (three rows and three columns, or the cells given: the building block for F3-06b), `add-row`, `add-col`, `remove-row`, `remove-col` (a table keeps one row and one column; the whole table is the editor's Delete), `move-row`, `move-col`, `set-widths`, `distribute`, `set` (the header row, the style, the fill, the border's colour and width), `format`. For the panel and the selection's menu: "Insert row above/below", "Insert column to the left/right", "Delete row", "Delete column", on the cell being edited, or on the last row or column when none is.

The table tool is in the Insert menu ([0047](0047-advanced-mode.md)). With no table open, a drag draws a table's box and a click makes one 24 font sizes wide; the new table is opened and its first cell edited. "Edit table" over a selected table opens it in the tool. An open table has a tab over each column and beside each row: a drag moves the row or column, a click picks it and Delete removes it. A drag of a line between two columns shares their width differently. A click in a cell edits it; a click outside ends the tool.

**Quick and advanced.** Quick: inserting, typing, rows and columns, the header row, the style. Advanced: the fill and the border, under a heading of their own.

### Performance

A table of 30 rows and 10 columns with text in every cell (`tests/e2e/table-measure.spec.ts`, headless, this machine): a frame of the whole table in view 1.4 ms in Chromium and 3 ms in Firefox, a frame while panning 0.8 and 1 ms, against the frame target of 16.7 ms. The work of a key typed in a cell, its drawing included, 20 ms in Chromium and 27 ms in Firefox, against 15 and 7 ms in a text box: the rest is the table's data read again, whole, by each part of the editor that follows a change (the fitting, the panel, the drawing). On GitHub's machines a key took 36 ms in Firefox. The test holds a frame to 16.7 ms and a key to three frames. The standalone player grows by 8 kB minified (234 727 bytes; its limit is set again to that plus 15 %, `scripts/lib/viewer-bundle.test.ts`).

## Consequences

- The interface is 1.26. Any element type can now have several texts edited in place, and store the lines of each.
- Every export draws tables, through the drawing context like every element type; the SVG export's test picture has one.
- **Not in this package** (deviations, to the users at the gate): numbers for column widths in the panel, and the format of a single cell (its fill and alignment) in the panel: the properties panel shows the fields of a whole element, and has no way yet to show the value of the cell being edited; the `format` command is there for them. Lists in cells (Ctrl+Shift+7 and 8 are the text extension's). Snapping the table tool's box to guides.
