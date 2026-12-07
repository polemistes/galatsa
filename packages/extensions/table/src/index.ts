// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-table: tables, with their editing part
// (docs/adr/0048-tables.md). A table is rows and columns in a box; its cells
// hold rich text in the presentation's text styles, edited in place one cell
// at a time (Tab goes on to the next, and makes a new row after the last).
// Rows and columns are added, removed and moved with commands, from the
// properties panel, the selection's menu and the table tool, which also
// drags the columns' widths. A viewer imports "@galatsa/extension-table/view".

import { keyAt, newId, type ElementId, type Json } from "@galatsa/core";
import { edit } from "@galatsa/core/ydoc";
import {
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  documentSettings,
  insertElement,
  typeSettings,
  updateElementData,
  type CommandContext,
  type EditExtension,
  type FieldDefinition,
  type TextMoveResult,
} from "@galatsa/extension-api/editing";
import {
  STYLES,
  TEXT_EXTENSION,
  allHave,
  formatChars,
  isChoosableStyle,
  isStyleName,
  isTextColor,
  scaleAt,
  styleOptions,
  textLabel,
  wordAt,
  type StyleId,
} from "@galatsa/extension-text";
import * as Y from "yjs";
import {
  editableTable,
  fit,
  isGivenCell,
  linesOf,
  mapsOf,
  modelOf,
  newCell,
  newTableData,
  shrinkMerges,
  tidy,
  type GivenCell,
  type Maps,
} from "./data.ts";
import { CELL_COMMANDS, MAX_CELLS, cellCommands, pasteAt } from "./cells.ts";
import { tableImporter } from "./importer.ts";
import type { TabularMerge } from "./tabular.ts";
import { geometryOf, tableTool } from "./tool.ts";
import {
  MAX_SIZE,
  TABLE_EXTENSION,
  TABLE_TYPE,
  anchorOf,
  cellAt,
  cellBox,
  cellKey,
  cellStyle,
  cellText,
  cellVAlign,
  formatKey,
  isFormatValue,
  isCovered,
  isLineId,
  mergeOf,
  tableGeometry,
  tableLabel,
  tableView,
  tableViewExtension,
  type TableModel,
} from "./view.ts";

export * from "./view.ts";
export { tableTool } from "./tool.ts";
export { CELL_COMMANDS, MAX_CELLS, rangeBetween, type CellRange } from "./cells.ts";
export { tableImporter, CSV_FILE_TYPE } from "./importer.ts";
export { newTableData } from "./data.ts";

export const TABLE_COMMANDS = {
  insert: `${TABLE_EXTENSION}/insert`,
  addRow: `${TABLE_EXTENSION}/add-row`,
  addCol: `${TABLE_EXTENSION}/add-col`,
  removeRow: `${TABLE_EXTENSION}/remove-row`,
  removeCol: `${TABLE_EXTENSION}/remove-col`,
  moveRow: `${TABLE_EXTENSION}/move-row`,
  moveCol: `${TABLE_EXTENSION}/move-col`,
  setWidths: `${TABLE_EXTENSION}/set-widths`,
  distribute: `${TABLE_EXTENSION}/distribute`,
  set: `${TABLE_EXTENSION}/set`,
  format: `${TABLE_EXTENSION}/format`,
  bold: `${TABLE_EXTENSION}/bold`,
  italic: `${TABLE_EXTENSION}/italic`,
  rowAbove: `${TABLE_EXTENSION}/row-above`,
  rowBelow: `${TABLE_EXTENSION}/row-below`,
  colLeft: `${TABLE_EXTENSION}/col-left`,
  colRight: `${TABLE_EXTENSION}/col-right`,
  deleteRow: `${TABLE_EXTENSION}/delete-row`,
  deleteCol: `${TABLE_EXTENSION}/delete-col`,
  open: `${TABLE_EXTENSION}/open`,
} as const;

export const TABLE_TOOL = `${TABLE_EXTENSION}/table`;

/** The most rows or columns one command makes. */
export const MAX_LINES = 1000;

// ---------------------------------------------------------------------------
// The editing part
// ---------------------------------------------------------------------------

/** A part's row and column indices, or null. In a merged cell, its top left cell's. */
function indicesOf(model: TableModel, part: string): { r: number; c: number } | null {
  const [row, col, more] = part.split(":");
  if (more !== undefined) return null;
  const r = model.rows.findIndex((x) => x.id === row);
  const c = model.cols.findIndex((x) => x.id === col);
  if (r < 0 || c < 0) return null;
  const merge = mergeOf(model, row!, col!);
  return merge === null ? { r, c } : { r: merge.r0, c: merge.c0 };
}

/** The part of the cell at row and column indices: the merged cell's where it is merged. */
function partAt(model: TableModel, r: number, c: number): string | null {
  const row = model.rows[r];
  const col = model.cols[c];
  if (!row || !col) return null;
  const a = anchorOf(model, row.id, col.id);
  return cellKey(a.row, a.col);
}

/** The last row and column a cell covers (its merge's, where it is merged). */
function extentOf(model: TableModel, r: number, c: number): { r1: number; c1: number } {
  const merge = mergeOf(model, model.rows[r]!.id, model.cols[c]!.id);
  return { r1: merge?.r1 ?? r, c1: merge?.c1 ?? c };
}

/**
 * The next cell that shows text after (step 1) or before (step -1) the cell
 * at r, c, in reading order: merged cells are passed over where they are not
 * the top left cell.
 */
function stepCell(
  model: TableModel,
  r: number,
  c: number,
  step: 1 | -1,
): { r: number; c: number } | null {
  const cols = model.cols.length;
  const here = partAt(model, r, c);
  for (let i = r * cols + c + step; i >= 0 && i < model.rows.length * cols; i += step) {
    const nr = Math.floor(i / cols);
    const nc = i % cols;
    const part = partAt(model, nr, nc);
    if (part === here) continue;
    if (part === cellKey(model.rows[nr]!.id, model.cols[nc]!.id)) return { r: nr, c: nc };
  }
  return null;
}

const SHOWN_FIELDS: readonly FieldDefinition<TableModel>[] = [
  {
    key: "headerRow",
    label: tableLabel("header-row"),
    quick: true,
    control: { kind: "toggle" },
    get: (m) => m.headerRow,
    command: TABLE_COMMANDS.set,
  },
  {
    key: "style",
    label: textLabel("style"),
    quick: true,
    control: {
      kind: "select",
      options: STYLES.map((value) => ({ value, label: textLabel(`style.${value}`) })),
    },
    // The presentation's styles, those the user added too (docs/adr/0057).
    options: styleOptions,
    get: (m) => m.style,
    command: TABLE_COMMANDS.set,
  },
  {
    key: "fill",
    label: tableLabel("fill"),
    section: tableLabel("section.look"),
    control: { kind: "color", allowNone: true },
    get: (m) => m.fill,
    command: TABLE_COMMANDS.set,
  },
  {
    key: "borderColor",
    label: tableLabel("border-color"),
    section: tableLabel("section.look"),
    control: { kind: "color", allowNone: true },
    get: (m) => m.border?.color ?? null,
    command: TABLE_COMMANDS.set,
  },
  {
    key: "borderWidth",
    label: tableLabel("border-width"),
    section: tableLabel("section.look"),
    control: { kind: "number", min: 0, step: 0.5 },
    get: (m) => m.border?.width ?? 0,
    command: TABLE_COMMANDS.set,
  },
];

export const tableEditing = defineElementEditing(tableView, {
  textEditing(model, box, part, services) {
    const at = indicesOf(model, part ?? partAt(model, 0, 0) ?? "");
    if (at === null) return null;
    const row = model.rows[at.r]!;
    const col = model.cols[at.c]!;
    const key = cellKey(row.id, col.id);
    const geometry = geometryOf(model, box, services);
    const pad = geometry.padding;
    const cell = cellBox(model, geometry, at.r, at.c);
    const w = Math.max(0, cell.w - 2 * pad);
    const h = Math.max(0, cell.h - 2 * pad);
    // Where the drawn text stands in its row (docs/adr/0048), so it does not move.
    const style = cellStyle(model, row.id, col.id);
    const valign = cellVAlign(model, row.id, col.id);
    let dy = 0;
    if (valign !== "top" && services) {
      const text = services.text.layout(
        cellText(model, row.id, col.id),
        style,
        w,
        box.id,
        { part: key, stored: model.layouts.get(key) ?? null },
      );
      const room = Math.max(0, h - text.height);
      dy = valign === "middle" ? room / 2 : room;
    }
    return {
      key: "cells",
      path: [key],
      part: key,
      style,
      box: { x: cell.x + pad, y: cell.y + pad + dy, w, h: h - dy },
      autoHeight: true,
    };
  },
  textPartAt(model, box, point, services) {
    const at = cellAt(model, geometryOf(model, box, services), point.x, point.y);
    return at === null ? null : cellKey(at.row, at.col);
  },
  textMove(model, box, part, move): TextMoveResult | null {
    const at = indicesOf(model, part);
    if (at === null) return null;
    const rows = model.rows.length;
    const cols = model.cols.length;
    const { r1, c1 } = extentOf(model, at.r, at.c);
    const to = (
      cell: { r: number; c: number } | null,
      caret: "start" | "end",
    ): TextMoveResult | null => {
      const next = cell === null ? null : partAt(model, cell.r, cell.c);
      return next === null || next === part ? null : { part: next, caret };
    };
    switch (move) {
      case "next": {
        const next = stepCell(model, at.r, at.c, 1);
        if (next !== null) return to(next, "end");
        // Tab in the last cell: a new row, and on in its first cell.
        return {
          command: TABLE_COMMANDS.addRow,
          args: { id: box.id, row: model.rows[rows - 1]!.id, after: true },
          caret: "start",
        };
      }
      case "previous":
        return to(stepCell(model, at.r, at.c, -1), "end");
      case "left":
        return at.c > 0 ? to({ r: at.r, c: at.c - 1 }, "end") : null;
      case "right":
        return c1 + 1 < cols ? to({ r: at.r, c: c1 + 1 }, "start") : null;
      case "up":
        return at.r > 0 ? to({ r: at.r - 1, c: at.c }, "end") : null;
      case "down":
        return r1 + 1 < rows ? to({ r: r1 + 1, c: at.c }, "start") : null;
    }
  },
  // Cells copied in a spreadsheet, pasted from the cell being edited or the
  // first cell picked (docs/adr/0049-table-paste.md).
  partPaste: (_model, box, part, paste, picked) => pasteAt(box.id, part, paste, picked),
  properties: SHOWN_FIELDS,
  actions: [
    TABLE_COMMANDS.rowBelow,
    TABLE_COMMANDS.colRight,
    TABLE_COMMANDS.deleteRow,
    TABLE_COMMANDS.deleteCol,
    CELL_COMMANDS.merge,
    CELL_COMMANDS.split,
  ],
  // The rows are as tall as their text, and the box as tall as the rows; the
  // lines of each cell are stored with it, one entry each, so a change in
  // one cell writes one entry (docs/adr/0032, docs/adr/0048).
  fitSize(model, box, services) {
    const stored: Record<string, Json | null> = {};
    const geometry = tableGeometry(model, box.w, (key, content, style, width) => {
      // A cell whose stored lines are for its text as it is keeps them, and
      // is not laid out again: typing in one cell lays out that one.
      const laid = services.text.layout(content, style, width, box.id, {
        part: key,
        stored: model.layouts.get(key) ?? null,
      });
      if (laid.stored !== null) stored[key] = laid.stored;
      return laid.height;
    });
    // A cell merged into another shows no text: its stored lines go.
    for (const key of model.layouts.keys())
      if (model.merged.has(key) && !(key in stored)) {
        const [row, col] = key.split(":");
        if (isCovered(model, row!, col!)) stored[key] = null;
      }
    const h = geometry.height;
    if (!(h > 0) || !Number.isFinite(h)) return undefined;
    return { w: box.w, h, entries: { layout: stored } };
  },
});

// ---------------------------------------------------------------------------
// Inserting
// ---------------------------------------------------------------------------

export interface InsertTableArgs {
  /** Top-left corner of the box, in the parent's space (default: the middle of the view). */
  readonly x?: number;
  readonly y?: number;
  /** Width of the box; default NEW_TABLE_WIDTH font sizes. */
  readonly w?: number;
  readonly rows?: number;
  readonly cols?: number;
  /** Default body text. */
  readonly style?: StyleId;
  /** Default from the zoom (`scaleAt`). */
  readonly scale?: number;
  readonly headerRow?: boolean;
  readonly parent?: ElementId | null;
  /**
   * The cells' text, row by row, plain or as runs with bold and italic: the
   * table has as many rows as given and as many columns as the longest row
   * (unless `rows` and `cols` say more).
   */
  readonly cells?: readonly (readonly GivenCell[])[];
  /** Cells merged, by row and column index (since F3-06b). */
  readonly merges?: readonly TabularMerge[];
}

/** Whether a value is a list of merges by index. */
function isMergeList(value: unknown): value is readonly TabularMerge[] {
  const count = (v: unknown, min: number): boolean =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= MAX_LINES * 10;
  return (
    Array.isArray(value) &&
    value.length <= MAX_CELLS &&
    value.every(
      (m: unknown) =>
        m !== null &&
        typeof m === "object" &&
        count((m as TabularMerge).row, 0) &&
        count((m as TabularMerge).col, 0) &&
        count((m as TabularMerge).rows, 1) &&
        count((m as TabularMerge).cols, 1),
    )
  );
}

function readInsert(args: unknown): InsertTableArgs | null {
  if (args === undefined) return {};
  if (args === null || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  const finite = (v: unknown): boolean =>
    v === undefined || (typeof v === "number" && Number.isFinite(v));
  if (!finite(a["x"]) || !finite(a["y"])) return null;
  const positive = (v: unknown): boolean =>
    v === undefined || (typeof v === "number" && Number.isFinite(v) && v > 0);
  if (!positive(a["w"]) || !positive(a["scale"])) return null;
  const count = (v: unknown): boolean =>
    v === undefined ||
    (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_LINES);
  if (!count(a["rows"]) || !count(a["cols"])) return null;
  if (a["style"] !== undefined && !isStyleName(a["style"])) return null;
  if (a["headerRow"] !== undefined && typeof a["headerRow"] !== "boolean") return null;
  if (
    a["parent"] !== undefined &&
    a["parent"] !== null &&
    typeof a["parent"] !== "string"
  )
    return null;
  const cells = a["cells"];
  if (cells !== undefined) {
    if (!Array.isArray(cells) || cells.length > MAX_LINES * 10) return null;
    let count = 0;
    for (const row of cells) {
      if (!Array.isArray(row) || row.length > MAX_LINES || !row.every(isGivenCell))
        return null;
      count += row.length;
    }
    if (count > MAX_CELLS) return null;
  }
  if (a["merges"] !== undefined && !isMergeList(a["merges"])) return null;
  return a as InsertTableArgs;
}

const insertTable = defineCommand<unknown, ElementId>({
  name: "insert",
  label: tableLabel("insert"),
  undoLabel: tableLabel("insert.step"),
  quick: true,
  canvas: {
    group: "insert",
    args(place): InsertTableArgs {
      return {
        x: place.local.x,
        y: place.local.y,
        scale: scaleAt(place.zoom),
        parent: place.frame,
      };
    },
  },
  enabled(ctx, args) {
    const a = readInsert(args);
    return (
      a !== null &&
      (a.style === undefined || isChoosableStyle(documentSettings(ctx), a.style))
    );
  },
  execute(ctx, args) {
    const a = readInsert(args)!;
    const scale = a.scale ?? scaleAt(ctx.services.camera.get().zoom);
    const model = (style: StyleId) =>
      tableView.read(
        { style, scale },
        tableView.typeVersion,
        () => {},
        typeSettings(tableView, documentSettings(ctx)),
      );
    const look = model(a.style ?? "body").look;
    const built = newTableData({
      fontSize: look.fontSize,
      cells: a.cells ?? [],
      merges: a.merges ?? [],
      ...(a.rows !== undefined ? { rows: a.rows } : {}),
      ...(a.cols !== undefined ? { cols: a.cols } : {}),
      ...(a.w !== undefined ? { w: a.w } : {}),
      style: a.style ?? "body",
      scale,
      headerRow: a.headerRow ?? false,
    });
    const { w, h } = built;
    const view = ctx.services.camera.viewport();
    const id = insertElement(ctx, {
      type: TABLE_TYPE,
      parent: a.parent ?? null,
      x: a.x ?? view.x + view.w / 2 - w / 2,
      y: a.y ?? view.y + view.h / 2 - h / 2,
      size: { w, h },
      data: built.data,
    });
    fit(ctx, id);
    return id;
  },
});

// ---------------------------------------------------------------------------
// Rows and columns
// ---------------------------------------------------------------------------

/** Arguments of the commands on a row or a column. */
export interface LineArgs {
  readonly id: ElementId;
  readonly row?: string;
  readonly col?: string;
  /** Adding: after the row or column given (default before). */
  readonly after?: boolean;
  /** Moving: the index it goes to, among the others. */
  readonly to?: number;
}

function readLine(
  ctx: CommandContext,
  args: unknown,
): (LineArgs & { model: TableModel; maps: Maps }) | null {
  if (args === null || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  if (!editableTable(ctx, a["id"])) return null;
  if (a["row"] !== undefined && !isLineId(a["row"])) return null;
  if (a["col"] !== undefined && !isLineId(a["col"])) return null;
  if (a["after"] !== undefined && typeof a["after"] !== "boolean") return null;
  if (a["to"] !== undefined && !(Number.isInteger(a["to"]) && (a["to"] as number) >= 0))
    return null;
  const maps = mapsOf(ctx, a["id"]);
  if (maps === null) return null;
  const model = modelOf(ctx, a["id"]);
  if (a["row"] !== undefined && !model.rows.some((r) => r.id === a["row"])) return null;
  if (a["col"] !== undefined && !model.cols.some((c) => c.id === a["col"])) return null;
  return { ...(a as unknown as LineArgs), model, maps };
}

/** Adds a row (`kind` "rows") or a column next to the one given; its first cell's part. */
function addLine(
  ctx: CommandContext,
  a: LineArgs & { model: TableModel; maps: Maps },
  kind: "rows" | "cols",
): string {
  const lines = kind === "rows" ? a.model.rows : a.model.cols;
  const others = kind === "rows" ? a.model.cols : a.model.rows;
  const given = kind === "rows" ? a.row : a.col;
  const at =
    given === undefined
      ? lines.length
      : lines.findIndex((l) => l.id === given) + (a.after ? 1 : 0);
  const id = newId();
  const order = keyAt(lines, at);
  const neighbour =
    lines[Math.min(Math.max(at - (a.after ? 1 : 0), 0), lines.length - 1)];
  edit(ctx.doc, () => {
    const maps = a.maps;
    // A column takes the share of the one next to it, so the others keep theirs.
    const size = kind === "rows" ? 0 : (neighbour?.size ?? 1);
    (kind === "rows" ? maps.rows : maps.cols).set(id, { order, size });
    // Every cell's shared text is made with its row or column (docs/adr/0001, pattern 8).
    for (const other of others) {
      const key = kind === "rows" ? cellKey(id, other.id) : cellKey(other.id, id);
      maps.cells.set(key, newCell());
    }
    tidy(maps);
    fit(ctx, a.id);
  });
  const first = others[0];
  return first === undefined
    ? ""
    : kind === "rows"
      ? cellKey(id, first.id)
      : cellKey(first.id, id);
}

/** Removes a row or a column, with its cells, formats and layouts. */
function removeLine(
  ctx: CommandContext,
  a: LineArgs & { model: TableModel; maps: Maps },
  kind: "rows" | "cols",
  line: string,
): void {
  edit(ctx.doc, () => {
    shrinkMerges(a.maps, a.model, kind, line);
    (kind === "rows" ? a.maps.rows : a.maps.cols).delete(line);
    tidy(a.maps);
    fit(ctx, a.id);
  });
}

function moveLine(
  ctx: CommandContext,
  a: LineArgs & { model: TableModel; maps: Maps },
  kind: "rows" | "cols",
  line: string,
  to: number,
): void {
  const lines = kind === "rows" ? a.model.rows : a.model.cols;
  const now = lines.find((l) => l.id === line)!;
  const others = lines.filter((l) => l.id !== line);
  const order = keyAt(others, Math.min(to, others.length));
  edit(ctx.doc, () => {
    (kind === "rows" ? a.maps.rows : a.maps.cols).set(line, { order, size: now.size });
    tidy(a.maps);
    fit(ctx, a.id);
  });
}

const addRow = defineCommand<unknown, string>({
  name: "add-row",
  label: tableLabel("add-row"),
  undoLabel: tableLabel("add-row.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => {
    const a = readLine(ctx, args);
    return a !== null && a.model.rows.length < MAX_LINES * 10;
  },
  execute: (ctx, args) => addLine(ctx, readLine(ctx, args)!, "rows"),
});

const addCol = defineCommand<unknown, string>({
  name: "add-col",
  label: tableLabel("add-col"),
  undoLabel: tableLabel("add-col.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => {
    const a = readLine(ctx, args);
    return a !== null && a.model.cols.length < MAX_LINES;
  },
  execute: (ctx, args) => addLine(ctx, readLine(ctx, args)!, "cols"),
});

const removeRow = defineCommand<unknown, void>({
  name: "remove-row",
  label: tableLabel("delete-row"),
  undoLabel: tableLabel("delete-row.step"),
  quick: true,
  internal: true,
  // A table keeps one row at least: deleting the whole table is the editor's Delete.
  enabled: (ctx, args) => {
    const a = readLine(ctx, args);
    return a !== null && a.row !== undefined && a.model.rows.length > 1;
  },
  execute(ctx, args) {
    const a = readLine(ctx, args)!;
    removeLine(ctx, a, "rows", a.row!);
  },
});

const removeCol = defineCommand<unknown, void>({
  name: "remove-col",
  label: tableLabel("delete-col"),
  undoLabel: tableLabel("delete-col.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => {
    const a = readLine(ctx, args);
    return a !== null && a.col !== undefined && a.model.cols.length > 1;
  },
  execute(ctx, args) {
    const a = readLine(ctx, args)!;
    removeLine(ctx, a, "cols", a.col!);
  },
});

const moveRow = defineCommand<unknown, void>({
  name: "move-row",
  label: tableLabel("move-row"),
  undoLabel: tableLabel("move-row.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => {
    const a = readLine(ctx, args);
    if (a === null || a.row === undefined || a.to === undefined) return false;
    return (
      a.model.rows.findIndex((r) => r.id === a.row) !==
      Math.min(a.to, a.model.rows.length - 1)
    );
  },
  execute(ctx, args) {
    const a = readLine(ctx, args)!;
    moveLine(ctx, a, "rows", a.row!, a.to!);
  },
});

const moveCol = defineCommand<unknown, void>({
  name: "move-col",
  label: tableLabel("move-col"),
  undoLabel: tableLabel("move-col.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => {
    const a = readLine(ctx, args);
    if (a === null || a.col === undefined || a.to === undefined) return false;
    return (
      a.model.cols.findIndex((c) => c.id === a.col) !==
      Math.min(a.to, a.model.cols.length - 1)
    );
  },
  execute(ctx, args) {
    const a = readLine(ctx, args)!;
    moveLine(ctx, a, "cols", a.col!, a.to!);
  },
});

// The menu's and the panel's commands, on the cell being edited in the
// table, or on the last row or column: run with `{ ids }` as a shortcut runs
// them (one table).

/** The table of `{ ids }`, or of the text being edited, and its current cell. */
function currentCell(
  ctx: CommandContext,
  args: unknown,
): { id: ElementId; model: TableModel; maps: Maps; row: string; col: string } | null {
  const editing = ctx.services.text.current();
  let id: unknown;
  const ids =
    args !== null && typeof args === "object"
      ? (args as { ids?: unknown }).ids
      : undefined;
  if (Array.isArray(ids) && ids.length === 1) id = ids[0];
  else if (
    (ids === undefined || (Array.isArray(ids) && ids.length === 0)) &&
    editing !== null
  )
    id = editing.id;
  if (!editableTable(ctx, id)) return null;
  const maps = mapsOf(ctx, id);
  if (maps === null) return null;
  // Only the rows and columns: the panel asks each time the text changes
  // whether these commands can run, and a table's cells are many.
  const model = linesOf(maps);
  const last = (lines: readonly { id: string }[]) => lines[lines.length - 1]?.id;
  let row = last(model.rows);
  let col = last(model.cols);
  if (editing !== null && editing.id === id && editing.part !== undefined) {
    const at = indicesOf(model, editing.part);
    if (at !== null) {
      row = model.rows[at.r]!.id;
      col = model.cols[at.c]!.id;
    }
  }
  if (row === undefined || col === undefined) return null;
  return { id, model, maps, row, col };
}

function lineCommand(
  name:
    "row-above" | "row-below" | "col-left" | "col-right" | "delete-row" | "delete-col",
) {
  const kind = name.startsWith("row") || name === "delete-row" ? "rows" : "cols";
  const remove = name.startsWith("delete");
  return defineCommand<unknown, void>({
    name,
    label: tableLabel(name),
    undoLabel: tableLabel(
      remove ? `${name}.step` : kind === "rows" ? "add-row.step" : "add-col.step",
    ),
    quick: true,
    selectionMenu: { group: "table" },
    enabled(ctx, args) {
      const at = currentCell(ctx, args);
      if (at === null) return false;
      const count = kind === "rows" ? at.model.rows.length : at.model.cols.length;
      return remove ? count > 1 : count < (kind === "rows" ? MAX_LINES * 10 : MAX_LINES);
    },
    execute(ctx, args) {
      const at = currentCell(ctx, args)!;
      const a = { id: at.id, model: at.model, maps: at.maps, row: at.row, col: at.col };
      if (remove) removeLine(ctx, a, kind, kind === "rows" ? at.row : at.col);
      else
        addLine(ctx, { ...a, after: name === "row-below" || name === "col-right" }, kind);
    },
  });
}

/** Arguments of the widths command: each column's share, by its id. */
export interface WidthsArgs {
  readonly id: ElementId;
  readonly shares: { readonly [col: string]: number };
}

const setWidths = defineCommand<unknown, void>({
  name: "set-widths",
  label: tableLabel("set-widths"),
  undoLabel: tableLabel("set-widths.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const a = readLine(ctx, args);
    const shares = (args as { shares?: unknown } | null)?.shares;
    if (a === null || shares === null || typeof shares !== "object") return false;
    const entries = Object.entries(shares as Record<string, unknown>);
    return (
      entries.length > 0 &&
      entries.every(
        ([col, share]) =>
          a.model.cols.some((c) => c.id === col) &&
          typeof share === "number" &&
          Number.isFinite(share) &&
          share > 0 &&
          share <= MAX_SIZE,
      )
    );
  },
  execute(ctx, args) {
    const a = readLine(ctx, args)!;
    const shares = (args as unknown as WidthsArgs).shares;
    edit(ctx.doc, () => {
      for (const col of a.model.cols) {
        const share = shares[col.id];
        if (share !== undefined && share !== col.size)
          a.maps.cols.set(col.id, { order: col.order, size: share });
      }
      tidy(a.maps);
      fit(ctx, a.id);
    });
  },
});

const distribute = defineCommand<{ readonly ids: readonly ElementId[] }, void>({
  name: "distribute",
  label: tableLabel("distribute"),
  undoLabel: tableLabel("set-widths.step"),
  selectionMenu: { group: "table" },
  enabled(ctx, args) {
    const at = currentCell(ctx, args);
    return at !== null && new Set(at.model.cols.map((c) => c.size)).size > 1;
  },
  execute(ctx, args) {
    const at = currentCell(ctx, args)!;
    edit(ctx.doc, () => {
      for (const col of at.model.cols)
        at.maps.cols.set(col.id, { order: col.order, size: 1 });
      tidy(at.maps);
      fit(ctx, at.id);
    });
  },
});

// ---------------------------------------------------------------------------
// The table's own keys and the cells' format
// ---------------------------------------------------------------------------

interface FieldChange {
  readonly ids: readonly ElementId[];
  readonly key: string;
  readonly value: Json;
}

/** The data writes of a field's change for one table, or null if the value does not fit. */
function fieldWrites(
  model: TableModel,
  key: string,
  value: unknown,
): Record<string, Json> | null {
  switch (key) {
    case "headerRow":
      return typeof value === "boolean" ? { headerRow: value } : null;
    case "style":
      // Whether the document has the style is asked by the command.
      return isStyleName(value) ? { style: value } : null;
    case "fill":
      return value === null || isTextColor(value)
        ? { fill: value === null ? null : (value as string).toLowerCase() }
        : null;
    case "borderColor":
      if (value === null) return { border: null };
      return isTextColor(value)
        ? {
            border: {
              color: (value as string).toLowerCase(),
              width: model.border?.width ?? model.look.fontSize / 20,
            },
          }
        : null;
    case "borderWidth":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= MAX_SIZE
        ? { border: { color: model.border?.color ?? "#94a3b8", width: value } }
        : null;
    default:
      return null;
  }
}

function readFieldChange(ctx: CommandContext, args: unknown): FieldChange | null {
  if (args === null || typeof args !== "object") return null;
  const { ids, key, value } = args as Partial<FieldChange>;
  if (!Array.isArray(ids) || ids.length === 0 || typeof key !== "string") return null;
  if (!ids.every((id) => editableTable(ctx, id))) return null;
  return { ids, key, value: value as Json };
}

const setField = defineCommand<unknown, void>({
  name: "set",
  label: tableLabel("set"),
  undoLabel: tableLabel("set.step"),
  quick: true,
  enabled(ctx, args) {
    const change = readFieldChange(ctx, args);
    return (
      change !== null &&
      (change.key !== "style" || isChoosableStyle(documentSettings(ctx), change.value)) &&
      change.ids.every(
        (id) => fieldWrites(modelOf(ctx, id), change.key, change.value) !== null,
      )
    );
  },
  execute(ctx, args) {
    const change = readFieldChange(ctx, args)!;
    edit(ctx.doc, () => {
      for (const id of change.ids) {
        updateElementData(
          ctx,
          id,
          fieldWrites(modelOf(ctx, id), change.key, change.value)!,
        );
        // A style or a header row (bold) changes the lines.
        if (change.key === "style" || change.key === "headerRow") fit(ctx, id);
      }
    });
  },
});

/** Arguments of the format command: cells, rows or columns, and a property's value (null to clear). */
export interface FormatArgs {
  readonly id: ElementId;
  readonly cells?: readonly string[];
  readonly rows?: readonly string[];
  readonly cols?: readonly string[];
  readonly prop: string;
  readonly value: Json;
}

function formatTargets(
  ctx: CommandContext,
  args: unknown,
): { a: FormatArgs; keys: string[]; maps: Maps } | null {
  if (args === null || typeof args !== "object") return null;
  const a = args as FormatArgs;
  if (!editableTable(ctx, a.id)) return null;
  if (a.value !== null && !isFormatValue(a.prop, a.value)) return null;
  const maps = mapsOf(ctx, a.id);
  if (maps === null) return null;
  const model = modelOf(ctx, a.id);
  const keys: string[] = [];
  const rows = new Set(model.rows.map((r) => r.id));
  const cols = new Set(model.cols.map((c) => c.id));
  for (const cell of a.cells ?? []) {
    const [row, col, more] = String(cell).split(":");
    if (more !== undefined || !rows.has(row ?? "") || !cols.has(col ?? "")) return null;
    keys.push(formatKey({ row: row!, col: col! }, a.prop));
  }
  for (const row of a.rows ?? []) {
    if (!rows.has(row)) return null;
    keys.push(formatKey({ row }, a.prop));
  }
  for (const col of a.cols ?? []) {
    if (!cols.has(col)) return null;
    keys.push(formatKey({ col }, a.prop));
  }
  return keys.length === 0 ? null : { a, keys, maps };
}

const format = defineCommand<unknown, void>({
  name: "format",
  label: tableLabel("format"),
  undoLabel: tableLabel("format.step"),
  internal: true,
  enabled: (ctx, args) => formatTargets(ctx, args) !== null,
  execute(ctx, args) {
    const { a, keys, maps } = formatTargets(ctx, args)!;
    edit(ctx.doc, () => {
      for (const key of keys) {
        if (a.value === null) maps.format.delete(key);
        else
          maps.format.set(
            key,
            a.prop === "fill" ? (a.value as string).toLowerCase() : a.value,
          );
      }
      // The alignment moves the lines, which are stored with the cell.
      if (a.prop === "align") fit(ctx, a.id);
    });
  },
});

/**
 * Bold and italic for the characters of the cell being edited, the way the
 * browser asks for them (its own Ctrl+B in the editing element). A header
 * cell is bold already: its characters say where they are not.
 */
function charToggle(name: "bold" | "italic") {
  const target = (ctx: CommandContext) => {
    const editing = ctx.services.text.current();
    if (editing === null || editing.part === undefined || !editableTable(ctx, editing.id))
      return null;
    const maps = mapsOf(ctx, editing.id);
    const text = maps?.cells.get(editing.part);
    if (!(text instanceof Y.Text)) return null;
    let { index, length } = editing;
    if (length === 0) {
      const word = wordAt(text.toString(), index);
      if (word === null) return null;
      ({ index, length } = word);
    }
    const model = modelOf(ctx, editing.id);
    const [row, col] = editing.part.split(":");
    const base = cellStyle(model, row!, col!)[name] === true;
    return { id: editing.id, text, index, length, base };
  };
  return defineCommand<unknown, void>({
    name,
    label: textLabel(name),
    undoLabel: textLabel(`${name}.step`),
    quick: true,
    internal: true,
    enabled: (ctx) => target(ctx) !== null,
    execute(ctx) {
      const t = target(ctx)!;
      const on = !allHave(t.text, t.index, t.length, name, t.base);
      edit(ctx.doc, () => {
        formatChars(t.text, t.index, t.length, {
          [name]: on ? (t.base ? null : true) : t.base ? false : null,
        });
        fit(ctx, t.id);
      });
    },
  });
}

/**
 * Opens the selected table in the table tool, whose tabs and lines move,
 * remove and size its rows and columns. Not an undo step.
 */
const openTable = defineCommand<{ readonly ids: readonly ElementId[] }, void>({
  name: "open",
  label: tableLabel("open"),
  icon: "table",
  quick: true,
  undoable: false,
  selectionToolbar: {},
  selectionMenu: { group: "table" },
  visible: (ctx) => {
    const ids = ctx.services.selection.get();
    return ids.length === 1 && editableTable(ctx, ids[0]);
  },
  enabled: (ctx, args) => {
    const ids = args?.ids ?? ctx.services.selection.get();
    return ids.length === 1 && editableTable(ctx, ids[0]);
  },
  active: (ctx) => ctx.services.tools.current() === TABLE_TOOL,
  execute(ctx, args) {
    const ids = args?.ids ?? ctx.services.selection.get();
    ctx.services.selection.set([ids[0]!]);
    ctx.services.tools.pick(TABLE_TOOL);
  },
});

export const tableExtension: EditExtension = defineEditExtension({
  view: tableViewExtension,
  // The text styles' names, and bold and italic, are the text extension's words.
  dependencies: [{ id: TEXT_EXTENSION }],
  contributes: {
    elementTypes: [tableEditing],
    commands: [
      insertTable,
      addRow,
      addCol,
      removeRow,
      removeCol,
      moveRow,
      moveCol,
      lineCommand("row-above"),
      lineCommand("row-below"),
      lineCommand("col-left"),
      lineCommand("col-right"),
      lineCommand("delete-row"),
      lineCommand("delete-col"),
      setWidths,
      distribute,
      setField,
      format,
      charToggle("bold"),
      charToggle("italic"),
      openTable,
      ...cellCommands,
    ],
    tools: [tableTool(TABLE_COMMANDS.insert, { ...TABLE_COMMANDS, ...CELL_COMMANDS })],
    importers: [tableImporter],
  },
});
