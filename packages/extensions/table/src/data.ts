// SPDX-License-Identifier: GPL-3.0-or-later

// The table's shared data as the commands write it (docs/adr/0048-tables.md,
// docs/adr/0049-table-paste.md): reading a table for a command, its shared
// maps, a new cell's text, and tidying what belongs to rows, columns and
// merges that are gone.

import { keyAt, newId, type ElementData, type ElementId, type Json } from "@galatsa/core";
import { dataMap } from "@galatsa/core/ydoc";
import {
  capabilitiesOf,
  documentSettings,
  elementFacts,
  fitElementSize,
  readData,
  typeSettings,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import * as Y from "yjs";
import { TABLE_TYPE, cellKey, readTable, tableView, type TableModel } from "./view.ts";
import type { TabularMerge, TabularRun } from "./tabular.ts";

export function modelOf(ctx: Pick<CommandContext, "doc">, id: ElementId): TableModel {
  return tableView.read(
    readData(ctx, id),
    tableView.typeVersion,
    () => {},
    typeSettings(tableView, documentSettings(ctx)),
  );
}

/** True if `id` is a table whose content may be edited. */
export function editableTable(ctx: CommandContext, id: unknown): id is ElementId {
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

export interface Maps {
  readonly data: Y.Map<unknown>;
  readonly rows: Y.Map<unknown>;
  readonly cols: Y.Map<unknown>;
  readonly cells: Y.Map<unknown>;
  readonly format: Y.Map<unknown>;
  readonly layout: Y.Map<unknown>;
  /** Null in a table made before merges were stored: `mergesMap` makes it. */
  merges: Y.Map<unknown> | null;
}

/** The table's shared maps; null where one is missing or not a map (it was made wrong). */
export function mapsOf(ctx: CommandContext, id: ElementId): Maps | null {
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
  return { data, rows, cols, cells, format, layout, merges: get("merges") };
}

/** The merges' shared map, made where there is none. Only inside an edit. */
export function mergesMap(maps: Maps): Y.Map<unknown> {
  if (maps.merges !== null) return maps.merges;
  const made = new Y.Map<unknown>();
  maps.data.set("merges", made);
  maps.merges = made;
  return made;
}

function plain(map: Y.Map<unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of map.entries())
    if (!(value instanceof Y.AbstractType)) out[key] = value;
  return out;
}

/**
 * The rows, columns and merges as the reader reads them, without the cells:
 * a model with no cells, formats or layouts, for commands that change only
 * rows, columns and merges.
 */
export function linesOf(maps: Maps): TableModel {
  const map = (m: Y.Map<unknown> | null) => ({ $y: "map", entries: m ? plain(m) : {} });
  return readTable(
    { rows: map(maps.rows), cols: map(maps.cols), merges: map(maps.merges) } as never,
    () => {},
  );
}

/** A new cell's text: one empty paragraph, as a new text box's. */
export function newCell(): Y.Text {
  const text = new Y.Text();
  text.insert(0, "\n");
  return text;
}

/** Whether a cell's text holds nothing but its last line break. */
export function isEmptyText(text: Y.Text): boolean {
  return text.length <= 1 && text.toString().replace(/\n$/, "") === "";
}

/**
 * Moves the text of `from` to the end of `to`, as paragraphs of its own (in
 * place of it where `to` is empty), and leaves `from` one empty paragraph.
 */
export function moveText(from: Y.Text, to: Y.Text): void {
  if (isEmptyText(from)) return;
  const delta = from.toDelta() as { insert: unknown; attributes?: object }[];
  if (isEmptyText(to)) to.delete(0, to.length);
  to.applyDelta([...(to.length > 0 ? [{ retain: to.length }] : []), ...delta]);
  from.delete(0, from.length);
  from.insert(0, "\n");
}

/**
 * Removes what belongs to rows or columns that are gone: cells, formats and
 * layouts (a row removed by one user while another added a column leaves a
 * cell of both), and merges the reader does not read (a corner gone, one
 * cell, or overlapping one with a smaller id). The text of a cell merged into
 * another (typed there by another user at the same time as the merge) is
 * moved into the merged cell, so nothing is kept that is not shown. Every
 * command that changes rows, columns or merges calls it.
 */
export function tidy(maps: Maps): void {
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
  const merges = maps.merges;
  if (merges === null || merges.size === 0) return;
  const model = linesOf(maps);
  const kept = new Set(model.merges.map((m) => m.id));
  for (const key of [...merges.keys()]) if (!kept.has(key)) merges.delete(key);
  for (const m of model.merges) {
    const anchorKey = cellKey(model.rows[m.r0]!.id, model.cols[m.c0]!.id);
    let anchor = maps.cells.get(anchorKey);
    for (let r = m.r0; r <= m.r1; r++)
      for (let c = m.c0; c <= m.c1; c++) {
        if (r === m.r0 && c === m.c0) continue;
        const text = maps.cells.get(cellKey(model.rows[r]!.id, model.cols[c]!.id));
        if (!(text instanceof Y.Text) || isEmptyText(text)) continue;
        if (!(anchor instanceof Y.Text)) {
          anchor = newCell();
          maps.cells.set(anchorKey, anchor);
        }
        moveText(text, anchor as Y.Text);
      }
  }
}

/** The merges after removing a row or column: one with it as a corner gets the next inside it. */
export function shrinkMerges(
  maps: Maps,
  model: TableModel,
  kind: "rows" | "cols",
  line: string,
): void {
  const merges = maps.merges;
  if (merges === null) return;
  const lines = kind === "rows" ? model.rows : model.cols;
  const at = lines.findIndex((l) => l.id === line);
  if (at < 0) return;
  for (const m of model.merges) {
    const [first, last] = kind === "rows" ? [m.r0, m.r1] : [m.c0, m.c1];
    if (at < first || at > last) continue;
    const raw = merges.get(m.id) as Record<string, string> | undefined;
    if (raw === undefined) continue;
    if (first === last) {
      merges.delete(m.id);
      continue;
    }
    const next = { ...raw };
    const keys = kind === "rows" ? (["r0", "r1"] as const) : (["c0", "c1"] as const);
    // The corner on the removed line moves one line inward.
    for (const k of keys)
      if (next[k] === line) next[k] = lines[at === first ? first + 1 : last - 1]!.id;
    merges.set(m.id, next);
  }
}

/** The table's height and stored lines follow its text, in the command's step. */
export function fit(ctx: CommandContext, id: ElementId): void {
  fitElementSize(ctx, id);
}

/** A cell given to a command: plain text, or runs of text with bold and italic. */
export type GivenCell = string | readonly TabularRun[];

/** Whether a value is a cell a command takes. */
export function isGivenCell(value: unknown): value is GivenCell {
  if (typeof value === "string") return true;
  if (!Array.isArray(value) || value.length > 10_000) return false;
  return value.every(
    (run: unknown) =>
      run !== null &&
      typeof run === "object" &&
      typeof (run as TabularRun).text === "string" &&
      ((run as TabularRun).bold === undefined || (run as TabularRun).bold === true) &&
      ((run as TabularRun).italic === undefined || (run as TabularRun).italic === true),
  );
}

/**
 * A cell's text as the operations of a shared text: as a text box's, tabs as
 * spaces, one kind of line break, a final one without formatting, and runs of
 * the same formatting as one (the document's grammar asks for that).
 */
export function cellOps(
  cell: GivenCell,
): { insert: string; attributes?: { bold?: true; italic?: true } }[] {
  const runs = typeof cell === "string" ? [{ text: cell }] : cell;
  const ops: { insert: string; attributes?: { bold?: true; italic?: true } }[] = [];
  const add = (text: string, bold: boolean, italic: boolean): void => {
    if (text === "") return;
    const last = ops[ops.length - 1];
    if (
      last !== undefined &&
      (last.attributes?.bold === true) === bold &&
      (last.attributes?.italic === true) === italic
    ) {
      last.insert += text;
      return;
    }
    const attributes = {
      ...(bold ? { bold: true as const } : {}),
      ...(italic ? { italic: true as const } : {}),
    };
    ops.push(bold || italic ? { insert: text, attributes } : { insert: text });
  };
  for (const run of runs)
    add(
      run.text.replace(/\r\n?/g, "\n").replace(/\t/g, " "),
      run.bold === true,
      run.italic === true,
    );
  const last = ops[ops.length - 1];
  if (!(
    last !== undefined &&
    last.attributes === undefined &&
    last.insert.endsWith("\n")
  ))
    add("\n", false, false);
  return ops;
}

/** Rows and columns of a new table. */
export const NEW_ROWS = 3;
export const NEW_COLS = 3;
/** Width of a new table made with a click, in font sizes of its text. */
export const NEW_TABLE_WIDTH = 24;
/** Width of a column of a new table with many columns, in font sizes of its text. */
export const COLUMN_WIDTH = 8;
/** A new row's height before it is fitted, in font sizes: a line and its padding. */
const NEW_ROW_HEIGHT = 2;

/** `n` ids and order keys for new rows or columns. */
function newLines(n: number): { id: string; order: string }[] {
  const out: { id: string; order: string }[] = [];
  for (let i = 0; i < n; i++) out.push({ id: newId(), order: keyAt(out, out.length) });
  return out;
}

/**
 * The data of a new table, and its box before it is fitted: as many rows as
 * the cells given (or `rows`), as many columns as the widest row (or `cols`),
 * three by three without cells; the merges given by index, cut to the table.
 * A table of many columns is wider (an imported one).
 */
export function newTableData(options: {
  readonly fontSize: number;
  readonly cells: readonly (readonly GivenCell[])[];
  readonly merges: readonly TabularMerge[];
  readonly rows?: number;
  readonly cols?: number;
  readonly w?: number;
  readonly style: string;
  readonly scale: number;
  readonly headerRow: boolean;
}): { readonly data: ElementData; readonly w: number; readonly h: number } {
  const given = options.cells;
  const widest = given.reduce((n, row) => Math.max(n, row.length), 0);
  const rows = newLines(
    Math.max(options.rows ?? (given.length > 0 ? 1 : NEW_ROWS), given.length),
  );
  const cols = newLines(Math.max(options.cols ?? (widest > 0 ? 1 : NEW_COLS), widest));
  const w =
    options.w ?? options.fontSize * Math.max(NEW_TABLE_WIDTH, cols.length * COLUMN_WIDTH);
  const h = rows.length * options.fontSize * NEW_ROW_HEIGHT;
  const cells: Record<string, Json> = {};
  rows.forEach((row, r) =>
    cols.forEach((col, c) => {
      cells[cellKey(row.id, col.id)] = {
        $y: "text",
        delta: cellOps(given[r]?.[c] ?? ""),
      };
    }),
  );
  const merges: Record<string, Json> = {};
  for (const m of options.merges) {
    const r1 = Math.min(m.row + m.rows, rows.length) - 1;
    const c1 = Math.min(m.col + m.cols, cols.length) - 1;
    if (m.row > r1 || m.col > c1 || (m.row === r1 && m.col === c1)) continue;
    merges[newId()] = {
      r0: rows[m.row]!.id,
      c0: cols[m.col]!.id,
      r1: rows[r1]!.id,
      c1: cols[c1]!.id,
    };
  }
  const map = (entries: Record<string, Json>) => ({ $y: "map", entries });
  return {
    w,
    h,
    data: {
      rows: map(Object.fromEntries(rows.map((r) => [r.id, { order: r.order, size: 0 }]))),
      cols: map(Object.fromEntries(cols.map((c) => [c.id, { order: c.order, size: 1 }]))),
      cells: map(cells),
      format: map({}),
      layout: map({}),
      merges: map(merges),
      style: options.style,
      scale: options.scale,
      headerRow: options.headerRow,
    } as ElementData,
  };
}
