// SPDX-License-Identifier: GPL-3.0-or-later

// Tables from elsewhere as new tables (docs/adr/0049-table-paste.md): a CSV
// or TSV file dropped, picked or pasted, and cells copied in a spreadsheet or
// a page's table pasted on the canvas. Both go the importers' way: a
// fragment with one table, pasted in one undo step. A table larger than
// MAX_CELLS keeps its first rows, and a notice says so.

import { NO_SETTINGS } from "@galatsa/extension-api";
import {
  buildFragment,
  type FileType,
  throwIfCancelled,
  type ImportContext,
  type ImporterDefinition,
  type ImportResult,
  type Notice,
} from "@galatsa/extension-api/editing";
import { scaleAt } from "@galatsa/extension-text";
import { MAX_CELLS } from "./cells.ts";
import { newTableData, type GivenCell } from "./data.ts";
import { decodeText, parseDelimited, pastedTable, type Tabular } from "./tabular.ts";
import { TABLE_TYPE, readTable, tableLabel, tableView } from "./view.ts";

export const CSV_FILE_TYPE: FileType = {
  label: tableLabel("import.csv.type"),
  mediaTypes: ["text/csv", "text/tab-separated-values"],
  extensions: ["csv", "tsv", "tab"],
};

/** The import of a table read from elsewhere: one table, its text at the view's size. */
function tableResult(table: Tabular, context: ImportContext): ImportResult {
  const scale = scaleAt(context.zoom ?? 1);
  const look = readTable({ scale }, () => {}, NO_SETTINGS).look;
  const built = newTableData({
    fontSize: look.fontSize,
    cells: table.cells as unknown as readonly (readonly GivenCell[])[],
    merges: table.merges,
    style: "body",
    scale,
    headerRow: false,
  });
  const notices: Notice[] = table.truncated
    ? [
        {
          message: tableLabel("import.cut"),
          values: { count: MAX_CELLS, rows: table.cells.length },
        },
      ]
    : [];
  return {
    fragment: buildFragment([
      {
        type: TABLE_TYPE,
        view: tableView,
        x: 0,
        y: 0,
        w: built.w,
        h: built.h,
        data: built.data,
      },
    ]),
    notices,
  };
}

export const tableImporter: ImporterDefinition = {
  name: "csv",
  label: tableLabel("import.csv"),
  icon: "table",
  quick: true,
  fileTypes: [CSV_FILE_TYPE],
  async read(source, context) {
    const bytes = await source.bytes();
    throwIfCancelled(context.cancellation);
    const text = decodeText(bytes);
    const tab =
      /\.(tsv|tab)$/i.test(source.name) ||
      source.mediaType === "text/tab-separated-values";
    const table = parseDelimited(text, {
      maxCells: MAX_CELLS,
      ...(tab ? { delimiter: "\t" } : {}),
    });
    if (table.cells.length === 0) return { fragment: buildFragment([]), notices: [] };
    return tableResult(table, context);
  },
  // Cells copied in a spreadsheet, or a page's table, pasted on the canvas.
  readPaste(paste, context) {
    const table = pastedTable(paste, { maxCells: MAX_CELLS });
    return table === null ? null : tableResult(table, context);
  },
};
