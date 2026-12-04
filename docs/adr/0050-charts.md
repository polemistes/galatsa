# 0050 Charts

- Status: proposed
- Date: 2026-12-04
- Code: `packages/extensions/chart` (`model.ts`: the data and how it is read, numbers as text; `view.ts`: the marks and the drawing; `sheet.ts`: a chart's numbers from a grid of text; `data.ts`: the shared data as commands write it; `commands.ts`: the commands; `sheet-panel.ts` and `DataSheet.svelte`: the data sheet; `tool.ts`: the chart tool; `index.ts`: the properties and the extension); in `packages/extension-api` (interface 1.28): the `language` service (`services.ts`, `testing-services.ts`); in `packages/editor`: the service (`services.ts`, `editor.ts`) and the chart icon; the player's element types (`packages/player/src/standalone/views.ts`); tests in `model.test.ts`, `chart.test.ts`, `packages/format/src/charts.test.ts`, `tests/e2e/chart.spec.ts`, `tests/e2e/chart-visual.spec.ts`, `tests/e2e/export-svg.spec.ts`, `tests/e2e/webkitgtk/chart_check.py`

## Context

Phase 3 plan, F3-07: charts with bars, lines and a pie; several series, axes, a legend, a title; a data sheet in a panel where the numbers are typed, pasted from a spreadsheet or taken from a CSV file; "Make a chart of the table". No chart library (T25): everything is drawn through the drawing context, which gives the player, every export and precision at deep zoom. The data was fixed by the plan. The users have not answered S2 (a chart following a table, or numbers of its own); this follows the proposal: numbers of its own, and "Make a chart of the table" copies them.

## Decision

### The data

As the plan fixed it; the reader is `readChart` (`model.ts`), and every key is optional:

| Key                  | Value                                                                     | Missing or wrong |
| -------------------- | ------------------------------------------------------------------------- | ---------------- |
| `kind`               | `bar`, `line` or `pie`; a kind not known is kept and drawn as bars        | `"bar"`          |
| `categories`         | Shared map: id → `{label, order}`                                         | none             |
| `series`             | Shared map: id → shared map of `name`, `order`, `color`, `values`         | none             |
| `title`              | One line over the chart                                                   | none             |
| `legend`             | true or false                                                             | true             |
| `stacked`            | true or false                                                             | false            |
| `axisMin`, `axisMax` | The value axis's ends, or null for automatic                              | null             |
| `gridlines`          | true or false                                                             | true             |
| `valueLabels`        | true or false                                                             | false            |
| `numberFormat`       | `{decimal, group, decimals}`                                              | `.`, none, null  |
| `style`, `scale`     | A text style and its scale, as a text box's ([0023](0023-text-styles.md)) | body text, 1     |

What the plan left open (Claude's choices):

- **A series' values:** a shared map from category id to a number; a value set to none is removed, not stored as null. Numbers past 2^53, where a double no longer keeps every whole number, read as none.
- **The number format:** the decimal sign `.` or `,`; the thousands separator none, space, `.` or `,`, never the decimal sign (choosing the decimal sign makes a clashing separator give way); decimals 0 to 6 or as needed. A new chart gets the format of the user's language: Norwegian `1 234,5`, English `1,234.5`. Since it is stored, a chart looks the same for a reader in another language.
- **Automatic colours** follow the presentation's palette through the document's settings (`core.palette.*`), in the order blue, green, orange, red, purple, yellow, dark; white is passed over. A pie takes them by category.
- **Labels, names and the title** are kept up to 1000 characters.

### Drawing: same everywhere

The chart is worked out as marks (rectangles, lines, dots, slices, texts) by a pure function of the model and the box (`chartMarks`), then drawn. To keep every browser engine placing everything alike ([0032](0032-same-text-everywhere.md)) without storing the line breaking of every label:

- Every text is one line, laid out wider than any label can be and placed by the point it is anchored at: its start, its middle or its end. No position depends on a measured width.
- Where texts share room (the categories' labels, the legend's columns, the room for the value axis's numbers), it is shared by the number of characters, taken at 0.6 of the text size each, and each text is clipped to its share. With many categories, every k-th is labelled, k from the longest label.
- Pictures of every kind and option are the same in Chromium and Firefox (`chart-visual.spec.ts`).

Choices of how it looks (Claude's): labels at 0.8 of the style's size and the title at 1.2, bold; the legend at the bottom; a group of bars takes 0.7 of its category's room; the value axis from 0 (or below, with negative values) to the highest value or stacked sum, in steps of 1, 2 or 5 times a power of ten, about two lines apart, at most ten; the numbers on the axis have the decimals the steps need, the format's decimals are for the values; lines break where a value is missing, with dots up to 50 categories; a pie draws the first series, a slice for each value above 0, from the top, clockwise; a value written on a fill is white or in the text's colour, whichever stands out more. An empty chart draws the axis from 0 to 1, an empty pie a ring.

### Concurrent edits and deleted content

Two users who add categories or series, change values, names, labels and the chart's keys at once all keep theirs (`chart.test.ts`). A value typed into a category another user removed is not read, and the next command that changes categories removes it (`tidy`), as a table's cells ([0048](0048-tables.md)). Removing a category removes its values from every series in the same command, and a series goes with its values, so a copy to share holds nothing deleted inside a chart (a test).

### The data sheet

A panel of the editor's Svelte binding under the properties while one chart is selected: a row per category, a column per series, the names over and the labels before. A field's change is saved when it is left or Enter is pressed, one undo step; Enter goes on to the field under it, Escape puts the value back, and text that is not a number is refused and said so. Numbers are read with the chart's decimal sign; spaces and the other sign are thousands separators. Buttons add a category or a series at the end and delete one; Alt and an arrow key move the category or series of the field. Cells pasted from a spreadsheet into a field go in from it (the first row's are names, the first column's labels), the chart growing; one value is pasted as text. "Take values from a CSV file" puts a file's numbers in place of the chart's, read by the table's code ([0049](0049-table-paste.md)).

**A grid of text as a chart** (a CSV file, a table): a first row with words in it names the series and a first column with words in it labels the categories; an empty top left cell over a column of words makes the first row the names even when they are numbers, such as years, as Excel reads a range ([Peltier Tech: Prepare your data](https://peltiertech.com/prepare-your-data/)). Unlike Excel, which makes the rows the series when there are more columns than rows, each column is always a series. Limits: 1000 categories (as many rows as a table command makes), 100 series, and 3000 values (a table's cells, [0049](0049-table-paste.md): the sheet shows a field for each); a grid with more keeps its first categories, and says so.

**"Make a chart of the table"** is in the selection's menu of a selected table: a chart beside it, in its frame and at its scale, with the table's numbers read in the user's language's format, selected.

**The package does not depend on the editor.** The player draws charts, and the editor depends on the player; a dependency on the editor would make a cycle. So the data sheet's props (`context`, `i18n`, `focusCanvas`) are written out in the package (`SheetProps`), and the panel's content is given without the editor's binding type.

### The tool, the properties

The chart tool is in the Insert menu ([0047](0047-advanced-mode.md)): a drag draws the box, a click makes a chart 24 by 15 font sizes, with three categories and two series of sample numbers named in the user's language; the chart is selected. **Quick:** kind, title, legend, style, the data sheet. **Advanced:** stacked, the axis's ends (empty is automatic) and gridlines under "Axes"; values on the chart, decimal sign, thousands separator and decimals under "Numbers"; a colour for each of the first eight series under "Colours".

### The language service

A command writes into the document the first names of a new chart's categories and series, and the number format of the user's language; commands had no way to know it. Interface 1.28 adds `services.language`: `locale()` and `t()`.

### Size

The standalone player grows by 15 583 bytes minified (254 002), its texts in two languages about 4 500 of it; its limit is set again to that plus 15 % (`scripts/lib/viewer-bundle.test.ts`).

## Known limitations

- The title and every label are one line; a long one is clipped or runs past the box.
- Legend entries that do not fit in about a third of the chart's height are left out.
- A series past the eighth has no colour field; it takes the palette's colours in turn.
- Categories and series are moved with Alt and the arrow keys in the data sheet only, not by dragging.
- A chart made from a table does not follow the table afterwards (S2's proposal).
- A colour once set cannot be set back to automatic. A pie's slices take the palette's colours in turn and have no colour fields.
