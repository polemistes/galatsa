// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-table: tables, with their editing part
// (docs/adr/0048-tables.md). A table is rows and columns in a box; its cells
// hold rich text in the presentation's text styles, edited in place one cell
// at a time (Tab goes on to the next, and makes a new row after the last).
// Rows and columns are added, removed and moved with commands, from the
// properties panel, the selection's menu and the table tool, which also
// drags the columns' widths. A viewer imports "@galatsa/extension-table/view".

import { keyAt, newId, type ElementId, type Json } from "@galatsa/core";
import { dataMap, edit } from "@galatsa/core/ydoc";
import {
  capabilitiesOf,
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  documentSettings,
  elementFacts,
  fitElementSize,
  insertElement,
  readData,
  typeSettings,
  updateElementData,
  type CommandContext,
  type EditExtension,
  type FieldDefinition,
  type TextMoveResult,
} from "@galatsa/extension-api/editing";
import {
  LINE_HEIGHT,
  STYLES,
  TEXT_EXTENSION,
  allHave,
  formatChars,
  isStyleId,
  isTextColor,
  scaleAt,
  textLabel,
  wordAt,
  type StyleId,
} from "@galatsa/extension-text";
import * as Y from "yjs";
import { geometryOf, tableTool } from "./tool.ts";
import {
  MAX_SIZE,
  TABLE_EXTENSION,
  TABLE_TYPE,
  cellAt,
  cellKey,
  cellStyle,
  cellText,
  cellVAlign,
  formatKey,
  isFormatValue,
  isLineId,
  readTable,
  tableGeometry,
  tableLabel,
  tableView,
  tableViewExtension,
  type TableModel,
} from "./view.ts";

export * from "./view.ts";
export { tableTool } from "./tool.ts";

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

/** Rows and columns of a new table. */
export const NEW_ROWS = 3;
export const NEW_COLS = 3;
/** Width of a new table made with a click, in font sizes of its text. */
export const NEW_TABLE_WIDTH = 24;
/** The most rows or columns one command makes. */
export const MAX_LINES = 1000;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function modelOf(ctx: Pick<CommandContext, "doc">, id: ElementId): TableModel {
  return tableView.read(
    readData(ctx, id),
    tableView.typeVersion,
    () => {},
    typeSettings(tableView, documentSettings(ctx)),
  );
}

/** True if `id` is a table whose content may be edited. */
function editableTable(ctx: CommandContext, id: unknown): id is ElementId {
  if (typeof id !== "string") return false;
  try {
    const facts = elementFacts(ctx, id);
    return (
      facts.type === TABLE_TYPE &&
      facts.typeVersion <= tableView.typeVersion &&
      capabilitiesOf(ctx, id).editContent
    );
  } catch {
    return false;
  }
}

interface Maps {
  readonly rows: Y.Map<unknown>;
  readonly cols: Y.Map<unknown>;
  readonly cells: Y.Map<unknown>;
  readonly format: Y.Map<unknown>;
  readonly layout: Y.Map<unknown>;
}

/** The table's shared maps; null where one is missing or not a map (it was made wrong). */
function mapsOf(ctx: CommandContext, id: ElementId): Maps | null {
  let data: Y.Map<unknown>;
  try {
    data = dataMap(ctx.doc, id);
  } catch {
    return null;
  }
  const get = (key: string): Y.Map<unknown> | null => {
    const value = data.get(key);
    return value instanceof Y.Map ? value : null;
  };
  const rows = get("rows");
  const cols = get("cols");
  const cells = get("cells");
  const format = get("format");
  const layout = get("layout");
  if (!rows || !cols || !cells || !format || !layout) return null;
  return { rows, cols, cells, format, layout };
}

/**
 * The rows and columns as the reader reads them, without the cells: a model
 * with no cells, formats or layouts, for commands that change only rows and
 * columns.
 */
function linesOf(maps: Maps): TableModel {
  const entries = (map: Y.Map<unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of map.entries())
      if (!(value instanceof Y.AbstractType)) out[key] = value;
    return { $y: "map", entries: out };
  };
  return readTable(
    { rows: entries(maps.rows), cols: entries(maps.cols) } as never,
    () => {},
  );
}

/** A new cell's text: one empty paragraph, as a new text box's. */
function newCell(): Y.Text {
  const text = new Y.Text();
  text.insert(0, "\n");
  return text;
}

/**
 * Removes what belongs to rows or columns that are gone: cells, formats and
 * layouts (a row removed by one user while another added a column leaves a
 * cell of both). Every command that changes rows or columns calls it.
 */
function tidy(maps: Maps): void {
  const rows = new Set(maps.rows.keys());
  const cols = new Set(maps.cols.keys());
  const there = (row: string, col: string): boolean => rows.has(row) && cols.has(col);
  for (const key of [...maps.cells.keys()]) {
    const [row, col] = key.split(":");
    if (row === undefined || col === undefined || !there(row, col))
      maps.cells.delete(key);
  }
  for (const key of [...maps.layout.keys()]) {
    const [row, col] = key.split(":");
    if (row === undefined || col === undefined || !there(row, col))
      maps.layout.delete(key);
  }
  for (const key of [...maps.format.keys()]) {
    const target = key.slice(0, Math.max(0, key.lastIndexOf("/")));
    const [a, b] = target.split(":");
    const fits =
      a === "r"
        ? rows.has(b ?? "")
        : a === "c"
          ? cols.has(b ?? "")
          : there(a ?? "", b ?? "");
    if (!fits) maps.format.delete(key);
  }
}

/** The table's height and stored lines follow its text, in the command's step. */
function fit(ctx: CommandContext, id: ElementId): void {
  fitElementSize(ctx, id);
}

// ---------------------------------------------------------------------------
// The editing part
// ---------------------------------------------------------------------------

/** A part's row and column indices, or null. */
function indicesOf(model: TableModel, part: string): { r: number; c: number } | null {
  const [row, col, more] = part.split(":");
  if (more !== undefined) return null;
  const r = model.rows.findIndex((x) => x.id === row);
  const c = model.cols.findIndex((x) => x.id === col);
  return r < 0 || c < 0 ? null : { r, c };
}

function partAt(model: TableModel, r: number, c: number): string | null {
  const row = model.rows[r];
  const col = model.cols[c];
  return row && col ? cellKey(row.id, col.id) : null;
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
    const x = geometry.xs[at.c]!;
    const y = geometry.ys[at.r]!;
    const w = Math.max(0, geometry.xs[at.c + 1]! - x - 2 * pad);
    const h = Math.max(0, geometry.ys[at.r + 1]! - y - 2 * pad);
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
      box: { x: x + pad, y: y + pad + dy, w, h: h - dy },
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
    const to = (r: number, c: number, caret: "start" | "end"): TextMoveResult | null => {
      const next = partAt(model, r, c);
      return next === null ? null : { part: next, caret };
    };
    switch (move) {
      case "next":
        if (at.c + 1 < cols) return to(at.r, at.c + 1, "end");
        if (at.r + 1 < rows) return to(at.r + 1, 0, "end");
        // Tab in the last cell: a new row, and on in its first cell.
        return {
          command: TABLE_COMMANDS.addRow,
          args: { id: box.id, row: model.rows[at.r]!.id, after: true },
          caret: "start",
        };
      case "previous":
        if (at.c > 0) return to(at.r, at.c - 1, "end");
        return at.r > 0 ? to(at.r - 1, cols - 1, "end") : null;
      case "left":
        return at.c > 0 ? to(at.r, at.c - 1, "end") : null;
      case "right":
        return at.c + 1 < cols ? to(at.r, at.c + 1, "start") : null;
      case "up":
        return at.r > 0 ? to(at.r - 1, at.c, "end") : null;
      case "down":
        return at.r + 1 < rows ? to(at.r + 1, at.c, "start") : null;
    }
  },
  properties: SHOWN_FIELDS,
  actions: [
    TABLE_COMMANDS.rowBelow,
    TABLE_COMMANDS.colRight,
    TABLE_COMMANDS.deleteRow,
    TABLE_COMMANDS.deleteCol,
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
   * The cells' text, row by row: the table has as many rows as given and as
   * many columns as the longest row (unless `rows` and `cols` say more).
   */
  readonly cells?: readonly (readonly string[])[];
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
  if (a["style"] !== undefined && !isStyleId(a["style"])) return null;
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
    for (const row of cells)
      if (
        !Array.isArray(row) ||
        row.length > MAX_LINES ||
        !row.every((cell) => typeof cell === "string")
      )
        return null;
  }
  return a as InsertTableArgs;
}

/** `n` ids and order keys for new rows or columns. */
function newLines(n: number): { id: string; order: string }[] {
  const out: { id: string; order: string }[] = [];
  for (let i = 0; i < n; i++) out.push({ id: newId(), order: keyAt(out, out.length) });
  return out;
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
  enabled: (_ctx, args) => readInsert(args) !== null,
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
    const w = a.w ?? look.fontSize * NEW_TABLE_WIDTH;
    const given = a.cells ?? [];
    const widest = given.reduce((n, row) => Math.max(n, row.length), 0);
    const rows = newLines(
      Math.max(a.rows ?? (given.length > 0 ? 1 : NEW_ROWS), given.length),
    );
    const cols = newLines(Math.max(a.cols ?? (widest > 0 ? 1 : NEW_COLS), widest));
    const line = look.fontSize * (LINE_HEIGHT + 0.8);
    const h = rows.length * line;
    const view = ctx.services.camera.viewport();
    const cells: Record<string, Json> = {};
    rows.forEach((row, r) =>
      cols.forEach((col, c) => {
        // As a text box's: tabs as spaces, one kind of line break, a final one.
        const text = (given[r]?.[c] ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, " ");
        cells[cellKey(row.id, col.id)] = {
          $y: "text",
          delta: [{ insert: text.endsWith("\n") ? text : `${text}\n` }],
        };
      }),
    );
    const id = insertElement(ctx, {
      type: TABLE_TYPE,
      parent: a.parent ?? null,
      x: a.x ?? view.x + view.w / 2 - w / 2,
      y: a.y ?? view.y + view.h / 2 - h / 2,
      size: { w, h },
      data: {
        rows: {
          $y: "map",
          entries: Object.fromEntries(
            rows.map((r) => [r.id, { order: r.order, size: 0 }]),
          ),
        },
        cols: {
          $y: "map",
          entries: Object.fromEntries(
            cols.map((c) => [c.id, { order: c.order, size: 1 }]),
          ),
        },
        cells: { $y: "map", entries: cells },
        format: { $y: "map", entries: {} },
        layout: { $y: "map", entries: {} },
        style: a.style ?? "body",
        scale,
        headerRow: a.headerRow ?? false,
      },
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
      return isStyleId(value) ? { style: value } : null;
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
    ],
    tools: [tableTool(TABLE_COMMANDS.insert, TABLE_COMMANDS)],
  },
});
