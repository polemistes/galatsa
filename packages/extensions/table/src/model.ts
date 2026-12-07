// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The table's data and how it is read (docs/adr/0048-tables.md). This is
// part of the file format.
//
// | Key         | Value                                                                  | Missing or wrong       |
// | ----------- | ---------------------------------------------------------------------- | ---------------------- |
// | `rows`      | Shared map: row id -> `{order, size}`; `size` a least height, world units | no rows             |
// | `cols`      | Shared map: column id -> `{order, size}`; `size` a share of the width   | no columns             |
// | `cells`     | Shared map: `"<row>:<col>"` -> shared rich text (as a text box's)        | empty cells            |
// | `format`    | Shared map: `"<row>:<col>/<prop>"`, `"r:<row>/<prop>"`, `"c:<col>/<prop>"` -> value | nothing set |
// | `layout`    | Shared map: `"<row>:<col>"` -> the cell's stored line breaking (0032)    | laid out where drawn   |
// | `style`     | A text style: `title`, `subtitle` or `body`                             | `"body"`               |
// | `scale`     | The style's size is multiplied by it; above 0                          | `1`                    |
// | `headerRow` | true or false: the first row is a header (bold, shaded)                | false                  |
// | `border`    | `{color, width}` (width in world units, 0 or more), or null for none    | a thin grey line       |
// | `fill`      | The table's background colour, or null for none                        | none                   |
// | `merges`    | Shared map: merge id -> `{r0, c0, r1, c1}`, the ids of two corners' rows and columns | none   |
//
// A column's width is the box's width times its share divided by the sum of
// the shares, so a box can be resized without writing the columns. A row's
// height is not stored: it is its tallest cell's text with the padding, at
// least its `size`, and the box's height follows (fitSize).
//
// The format properties: `fill` (a colour), `align` (`left`, `center`,
// `right`) and `valign` (`top`, `middle`, `bottom`). A cell's own value wins
// over its row's, which wins over its column's.
//
// Cells, formats and layouts of a row or column that is gone are not read
// (and every command that changes rows or columns removes them). A cell
// without its shared text (its row and column were added at the same time by
// two users) is read as empty.
//
// A merge covers the rows and columns from its corners' to the others',
// whichever way they are ordered now, so a row inserted inside it makes it
// taller. One whose corner is gone, or that covers one cell, is not read; of
// two that overlap (made at once by two users), the one with the smaller id
// is read. Every command that changes rows, columns or merges removes the
// others (docs/adr/0049-table-paste.md). The text of a merged cell is its top
// left cell's; the others' is not drawn, and is moved into it.
//
// Growth (docs/adr/0005, section 3.2): a style, alignment or property this
// version does not know is kept and read without a report.

import {
  DEFAULT_ORDER_KEY,
  isValidOrderKey,
  sortOrdered,
  type DataValue,
  type ElementData,
  type Json,
  type YTextValue,
} from "@galatsa/core";
import {
  NO_SETTINGS,
  type Color,
  type DataReport,
  type DocumentSettings,
} from "@galatsa/extension-api";
import {
  ALIGNS,
  EMPTY_TEXT,
  isScale,
  isTextColor,
  readStyle,
  scaledLook,
  styleIdOf,
  type Align,
  type TextLook,
} from "@galatsa/extension-text/view";

export const TABLE_EXTENSION = "galatsa.table";
export const TABLE_TYPE = `${TABLE_EXTENSION}/table`;

/** Row and column ids: what `newId` gives, and nothing with a ":" or a "/". */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** The largest share of a column, and the largest least height of a row. */
export const MAX_SIZE = 2 ** 46;
/** A column's share where it is missing or wrong. */
export const DEFAULT_SHARE = 1;

export const VALIGNS = ["top", "middle", "bottom"] as const;
export type VAlign = (typeof VALIGNS)[number];
export const FORMAT_PROPS = ["fill", "align", "valign"] as const;
export type FormatProp = (typeof FORMAT_PROPS)[number];

/** The table's border where `border` is missing: a thin grey line, a twentieth of the text. */
export const DEFAULT_BORDER_COLOR = "#94a3b8";
export const DEFAULT_BORDER_SHARE = 1 / 20;
/** A header row's shade, where the row sets no fill of its own. */
export const HEADER_FILL = "#e2e8f0";
/** The padding around a cell's text, as a share of the text's size. */
export const PADDING = 0.4;

/** A row or a column. */
export interface TableLine {
  readonly id: string;
  readonly order: string;
  /** A row: its least height in world units (0 for none). A column: its share. */
  readonly size: number;
}

export interface TableBorder {
  readonly color: Color;
  readonly width: number;
}

/** Cells merged into one, by the indices of its rows and columns (first and last, inclusive). */
export interface TableMerge {
  readonly id: string;
  readonly r0: number;
  readonly c0: number;
  readonly r1: number;
  readonly c1: number;
}

export interface TableModel {
  /** In order, top to bottom. */
  readonly rows: readonly TableLine[];
  /** In order, left to right. */
  readonly cols: readonly TableLine[];
  /** The text of each cell there is, by `"<row>:<col>"`. */
  readonly cells: ReadonlyMap<string, YTextValue>;
  /** The format values, by their key, of rows and columns there are. */
  readonly format: ReadonlyMap<string, Json>;
  /** The stored line breaking of each cell, as stored. */
  readonly layouts: ReadonlyMap<string, DataValue>;
  /** As stored: may be a style this version does not know (drawn as body text). */
  readonly style: string;
  readonly scale: number;
  /** The look of the cells' text: the style's, at the scale. */
  readonly look: TextLook;
  readonly headerRow: boolean;
  readonly border: TableBorder | null;
  readonly fill: Color | null;
  /** The merges read, by id: none overlap, each covers two cells or more. */
  readonly merges: readonly TableMerge[];
  /** The merge each merged cell is in, by `"<row>:<col>"`. */
  readonly merged: ReadonlyMap<string, TableMerge>;
}

/** The key of a cell. */
export function cellKey(row: string, col: string): string {
  return `${row}:${col}`;
}

/** The key of a format value: of a cell, a row (`r:`) or a column (`c:`). */
export function formatKey(
  target:
    | { readonly row: string; readonly col: string }
    | { readonly row: string }
    | { readonly col: string },
  prop: string,
): string {
  if ("row" in target && "col" in target) return `${target.row}:${target.col}/${prop}`;
  if ("row" in target) return `r:${target.row}/${prop}`;
  return `c:${target.col}/${prop}`;
}

/** Whether a string is a row or column id this version writes and reads. */
export function isLineId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

function own(data: ElementData, key: string): DataValue | undefined {
  return Object.hasOwn(data, key) ? data[key] : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The entries of a shared map in its JSON form, or null. */
function mapEntries(value: unknown): Record<string, unknown> | null {
  if (!isObject(value) || value["$y"] !== "map") return null;
  const entries = value["entries"];
  return isObject(entries) ? entries : null;
}

function isText(value: unknown): value is YTextValue {
  return isObject(value) && value["$y"] === "text" && Array.isArray(value["delta"]);
}

function isSize(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_SIZE
  );
}

/** Reads a map of rows or columns, in order; what cannot be read is reported and left out. */
function readLines(
  value: unknown,
  key: "rows" | "cols",
  report: DataReport,
): TableLine[] {
  if (value === undefined || value === null) return [];
  const entries = mapEntries(value);
  if (entries === null) {
    report(key, "must be a shared map, read as none");
    return [];
  }
  const lines: TableLine[] = [];
  for (const [id, line] of Object.entries(entries)) {
    if (!ID_PATTERN.test(id)) {
      report(`${key}.${id}`, "is not an id, left out");
      continue;
    }
    if (!isObject(line)) {
      report(`${key}.${id}`, "must be {order, size}, left out");
      continue;
    }
    const order = line["order"];
    const orderFits = typeof order === "string" && isValidOrderKey(order);
    if (!orderFits)
      report(`${key}.${id}.order`, "must be an order key, read as the first");
    const size = line["size"];
    // A column's share must be above 0 to take room; a row may set no least height.
    const sizeFits = isSize(size) && (key === "rows" || size > 0);
    if (size !== undefined && !sizeFits)
      report(`${key}.${id}.size`, "must be a number of 0 or more, read as the default");
    lines.push({
      id,
      order: orderFits ? order : DEFAULT_ORDER_KEY,
      size: sizeFits ? size : key === "rows" ? 0 : DEFAULT_SHARE,
    });
  }
  return sortOrdered(lines);
}

function readBorder(value: unknown, report: DataReport): TableBorder | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (isObject(value) && isTextColor(value["color"]) && isSize(value["width"]))
    return {
      color: (value["color"] as string).toLowerCase(),
      width: value["width"] as number,
    };
  report("border", "must be {color, width} or null, read as the default");
  return undefined;
}

/** Whether a value is one that is read for a format property (leniently: names of later versions too). */
export function readsAsFormat(prop: string, value: unknown): boolean {
  switch (prop) {
    case "fill":
      return value === null || isTextColor(value);
    case "align":
    case "valign":
      return typeof value === "string" && NAME_PATTERN.test(value);
    default:
      // A property of a later version: kept, not read.
      return false;
  }
}

/** Whether a value is one this version writes for a format property. */
export function isFormatValue(prop: string, value: unknown): boolean {
  switch (prop) {
    case "fill":
      return value === null || isTextColor(value);
    case "align":
      return (ALIGNS as readonly unknown[]).includes(value);
    case "valign":
      return (VALIGNS as readonly unknown[]).includes(value);
    default:
      return false;
  }
}

/** A merge's value: the ids of its corners' rows and columns. */
export interface MergeValue {
  readonly r0: string;
  readonly c0: string;
  readonly r1: string;
  readonly c1: string;
}

/** A merge's value as stored, or null where it is not one. */
export function readMergeValue(value: unknown): MergeValue | null {
  if (!isObject(value)) return null;
  const { r0, c0, r1, c1 } = value;
  return isLineId(r0) && isLineId(c0) && isLineId(r1) && isLineId(c1)
    ? { r0, c0, r1, c1 }
    : null;
}

/**
 * The merges of a table's rows and columns, as the reader takes them: those
 * whose corners are there and that cover two cells or more, in the order of
 * their ids, each one left out where it overlaps one taken before it.
 */
export function resolveMerges(
  entries: Iterable<readonly [string, unknown]>,
  rows: readonly { readonly id: string }[],
  cols: readonly { readonly id: string }[],
): TableMerge[] {
  const rowAt = new Map(rows.map((r, i) => [r.id, i]));
  const colAt = new Map(cols.map((c, i) => [c.id, i]));
  const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const taken: TableMerge[] = [];
  for (const [id, raw] of sorted) {
    if (!ID_PATTERN.test(id)) continue;
    const value = readMergeValue(raw);
    if (value === null) continue;
    const a = rowAt.get(value.r0);
    const b = rowAt.get(value.r1);
    const c = colAt.get(value.c0);
    const d = colAt.get(value.c1);
    if (a === undefined || b === undefined || c === undefined || d === undefined)
      continue;
    const merge = {
      id,
      r0: Math.min(a, b),
      r1: Math.max(a, b),
      c0: Math.min(c, d),
      c1: Math.max(c, d),
    };
    if (merge.r0 === merge.r1 && merge.c0 === merge.c1) continue;
    if (taken.some((t) => overlaps(t, merge))) continue;
    taken.push(merge);
  }
  return taken;
}

/** Whether two ranges of cells share a cell. */
export function overlaps(
  a: Pick<TableMerge, "r0" | "c0" | "r1" | "c1">,
  b: Pick<TableMerge, "r0" | "c0" | "r1" | "c1">,
): boolean {
  return a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;
}

/**
 * Reads a table's data, with the document's text styles; total, as an
 * element type's reader must be. Only the data is reported.
 */
export function readTable(
  data: ElementData,
  report: DataReport,
  settings: DocumentSettings = NO_SETTINGS,
): TableModel {
  const rows = readLines(own(data, "rows"), "rows", report);
  const cols = readLines(own(data, "cols"), "cols", report);
  const rowIds = new Set(rows.map((r) => r.id));
  const colIds = new Set(cols.map((c) => c.id));
  const there = (row: string, col: string): boolean => rowIds.has(row) && colIds.has(col);

  const cells = new Map<string, YTextValue>();
  const cellValue = own(data, "cells");
  const cellEntries =
    cellValue === undefined || cellValue === null ? {} : mapEntries(cellValue);
  if (cellEntries === null) report("cells", "must be a shared map, read as empty");
  for (const [key, value] of Object.entries(cellEntries ?? {})) {
    const [row, col, more] = key.split(":");
    if (row === undefined || col === undefined || more !== undefined || !there(row, col))
      continue;
    if (isText(value)) cells.set(key, value);
    else report(`cells.${key}`, "must be shared text, read as empty");
  }

  const format = new Map<string, Json>();
  const formatValue = own(data, "format");
  const formatEntries =
    formatValue === undefined || formatValue === null ? {} : mapEntries(formatValue);
  if (formatEntries === null) report("format", "must be a shared map, read as none");
  for (const [key, value] of Object.entries(formatEntries ?? {})) {
    const slash = key.lastIndexOf("/");
    if (slash < 0) continue;
    const target = key.slice(0, slash);
    const prop = key.slice(slash + 1);
    const [a, b, more] = target.split(":");
    if (a === undefined || b === undefined || more !== undefined) continue;
    const fits = a === "r" ? rowIds.has(b) : a === "c" ? colIds.has(b) : there(a, b);
    if (!fits) continue;
    if (readsAsFormat(prop, value))
      format.set(
        key,
        prop === "fill" && typeof value === "string"
          ? value.toLowerCase()
          : (value as Json),
      );
    else if ((FORMAT_PROPS as readonly string[]).includes(prop))
      report(`format.${key}`, "is not a value for the property, read as unset");
  }

  const layouts = new Map<string, DataValue>();
  const layoutEntries = mapEntries(own(data, "layout"));
  for (const [key, value] of Object.entries(layoutEntries ?? {})) {
    const [row, col] = key.split(":");
    if (row !== undefined && col !== undefined && there(row, col))
      layouts.set(key, value as DataValue);
  }

  const style = own(data, "style");
  const styleFits =
    style === undefined ||
    style === null ||
    (typeof style === "string" && NAME_PATTERN.test(style));
  if (!styleFits) report("style", "must be a style name, read as body text");
  const styleName = typeof style === "string" && styleFits ? style : "body";
  const scale = own(data, "scale");
  if (scale !== undefined && scale !== null && !isScale(scale))
    report("scale", "must be a number above 0, read as 1");
  const scaleValue = isScale(scale) ? scale : 1;
  const look = scaledLook(
    readStyle(settings, styleIdOf({ style: styleName }, settings)),
    scaleValue,
  );

  const header = own(data, "headerRow");
  if (header !== undefined && header !== null && typeof header !== "boolean")
    report("headerRow", "must be true or false, read as false");
  const border = readBorder(own(data, "border"), report);
  const fill = own(data, "fill");
  const fillFits = fill === undefined || fill === null || isTextColor(fill);
  if (!fillFits) report("fill", "must be a colour or null, read as none");

  const mergeValue = own(data, "merges");
  const mergeEntries =
    mergeValue === undefined || mergeValue === null ? {} : mapEntries(mergeValue);
  if (mergeEntries === null) report("merges", "must be a shared map, read as none");
  const merges = resolveMerges(Object.entries(mergeEntries ?? {}), rows, cols);
  const merged = new Map<string, TableMerge>();
  for (const m of merges)
    for (let r = m.r0; r <= m.r1; r++)
      for (let c = m.c0; c <= m.c1; c++) merged.set(cellKey(rows[r]!.id, cols[c]!.id), m);

  return {
    rows,
    cols,
    cells,
    format,
    layouts,
    style: styleName,
    scale: scaleValue,
    look,
    headerRow: header === true,
    border:
      border === undefined
        ? { color: DEFAULT_BORDER_COLOR, width: look.fontSize * DEFAULT_BORDER_SHARE }
        : border,
    fill: typeof fill === "string" && fillFits ? fill.toLowerCase() : null,
    merges,
    merged,
  };
}

/** The merge a cell is in, or null. */
export function mergeOf(
  model: Pick<TableModel, "merged">,
  row: string,
  col: string,
): TableMerge | null {
  return model.merged.get(cellKey(row, col)) ?? null;
}

/**
 * The cell that stands for a cell: the top left cell of the merge it is in,
 * or itself. Its row and column ids.
 */
export function anchorOf(
  model: Pick<TableModel, "merged" | "rows" | "cols">,
  row: string,
  col: string,
): { readonly row: string; readonly col: string } {
  const m = mergeOf(model, row, col);
  return m === null
    ? { row, col }
    : { row: model.rows[m.r0]!.id, col: model.cols[m.c0]!.id };
}

/** Whether a cell is merged into another one (in a merge, and not its top left cell). */
export function isCovered(
  model: Pick<TableModel, "merged" | "rows" | "cols">,
  row: string,
  col: string,
): boolean {
  const a = anchorOf(model, row, col);
  return a.row !== row || a.col !== col;
}

/** A cell's text, empty where it has none or is merged into another. */
export function cellText(model: TableModel, row: string, col: string): YTextValue {
  if (isCovered(model, row, col)) return EMPTY_TEXT;
  return model.cells.get(cellKey(row, col)) ?? EMPTY_TEXT;
}

/** A format property of a cell: its own, its row's, its column's, or undefined. */
export function formatOf(
  model: TableModel,
  row: string,
  col: string,
  prop: FormatProp,
): Json | undefined {
  return (
    model.format.get(formatKey({ row, col }, prop)) ??
    model.format.get(formatKey({ row }, prop)) ??
    model.format.get(formatKey({ col }, prop))
  );
}

/** The alignment a cell's text is drawn with: its own, else the style's; an unknown one as left. */
export function cellAlign(model: TableModel, row: string, col: string): Align {
  const value = formatOf(model, row, col, "align") ?? model.look.align;
  return (ALIGNS as readonly unknown[]).includes(value) ? (value as Align) : "left";
}

/** Where a cell's text stands in its height; an unknown value as top. */
export function cellVAlign(model: TableModel, row: string, col: string): VAlign {
  const value = formatOf(model, row, col, "valign");
  return (VALIGNS as readonly unknown[]).includes(value) ? (value as VAlign) : "top";
}

/** The columns' widths for a box's width: in proportion to their shares. */
export function columnWidths(model: Pick<TableModel, "cols">, width: number): number[] {
  const total = model.cols.reduce((sum, c) => sum + c.size, 0);
  if (!(total > 0) || !(width > 0)) return model.cols.map(() => 0);
  return model.cols.map((c) => (width * c.size) / total);
}

/** The padding around a cell's text, in world units. */
export function paddingOf(model: Pick<TableModel, "look">): number {
  return model.look.fontSize * PADDING;
}
