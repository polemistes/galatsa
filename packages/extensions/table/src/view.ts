// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// @galatsa/extension-table/view: the viewing part of the table extension,
// what the renderer and the player need to draw tables. Nothing reachable from
// here imports editing code, Yjs or the document's operations.

import {
  EXTENSION_API_VERSION,
  defineElementView,
  defineViewExtension,
  messageKey,
  type DrawContext,
  type Label,
  type TextContent,
  type TextStyle,
} from "@galatsa/extension-api";
import type { BundleKey } from "@galatsa/i18n";
import {
  LINE_HEIGHT,
  STYLE_SETTING_PREFIX,
  styleIdOf,
  styleOf,
} from "@galatsa/extension-text/view";
import { tableMessages } from "./messages/index.ts";
import {
  HEADER_FILL,
  anchorOf,
  cellAlign,
  cellKey,
  cellText,
  cellVAlign,
  columnWidths,
  formatOf,
  mergeOf,
  paddingOf,
  readTable,
  type TableMerge,
  type TableModel,
} from "./model.ts";

export * from "./model.ts";
export { tableMessages } from "./messages/index.ts";

export function tableLabel(key: BundleKey<typeof tableMessages>): Label {
  return messageKey(tableMessages, key);
}

/** The style a cell's text is laid out with: the table's, bold in a header row, aligned as the cell is. */
export function cellStyle(model: TableModel, row: string, col: string): TextStyle {
  const header = model.headerRow && model.rows[0]?.id === row;
  return {
    ...styleOf(model.look),
    align: cellAlign(model, row, col),
    ...(header ? { bold: true } : {}),
  };
}

/** How one cell's text is laid out: its height (world units). */
export type MeasureCell = (
  key: string,
  content: TextContent,
  style: TextStyle,
  width: number,
) => number;

/** Where the rows and columns of a table are, in its local box. */
export interface TableGeometry {
  /** Left edge of each column, and the right edge of the last: cols + 1 values. */
  readonly xs: readonly number[];
  /** Top edge of each row, and the bottom edge of the last: rows + 1 values. */
  readonly ys: readonly number[];
  /** The height the rows take. */
  readonly height: number;
  readonly padding: number;
}

/**
 * The geometry of a table at a width: each row as tall as its tallest
 * cell's text with the padding, at least one line, and at least its own
 * least height. A merged cell's text has the width of its columns; where it
 * is taller than its rows, the last of them grows. `measure` lays a cell's
 * text out.
 */
export function tableGeometry(
  model: TableModel,
  width: number,
  measure: MeasureCell,
): TableGeometry {
  const widths = columnWidths(model, width);
  const padding = paddingOf(model);
  const xs = [0];
  for (const w of widths) xs.push(xs[xs.length - 1]! + w);
  const line = model.look.fontSize * LINE_HEIGHT;
  const heights: number[] = [];
  const tall: { readonly merge: TableMerge; readonly need: number }[] = [];
  model.rows.forEach((row, r) => {
    let h = line;
    model.cols.forEach((col, c) => {
      const merge = mergeOf(model, row.id, col.id);
      if (merge !== null && (merge.r0 !== r || merge.c0 !== c)) return;
      const c1 = merge?.c1 ?? c;
      const textWidth = Math.max(0, xs[c1 + 1]! - xs[c]! - 2 * padding);
      const height = measure(
        cellKey(row.id, col.id),
        cellText(model, row.id, col.id),
        cellStyle(model, row.id, col.id),
        textWidth,
      );
      if (!Number.isFinite(height)) return;
      if (merge !== null && merge.r1 > merge.r0)
        tall.push({ merge, need: Math.max(line, height) + 2 * padding });
      else if (height > h) h = height;
    });
    heights.push(Math.max(h + 2 * padding, row.size));
  });
  // Merged cells over several rows, the ones ending higher up first.
  tall.sort((a, b) => a.merge.r1 - b.merge.r1);
  for (const { merge, need } of tall) {
    let have = 0;
    for (let r = merge.r0; r <= merge.r1; r++) have += heights[r]!;
    if (need > have) heights[merge.r1] = heights[merge.r1]! + need - have;
  }
  const ys = [0];
  for (const h of heights) ys.push(ys[ys.length - 1]! + h);
  return { xs, ys, height: ys[ys.length - 1]!, padding };
}

/** The box of a cell in the table's local box: of its merge where it is merged. */
export function cellBox(
  model: TableModel,
  geometry: TableGeometry,
  r: number,
  c: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const row = model.rows[r];
  const col = model.cols[c];
  const merge = row && col ? mergeOf(model, row.id, col.id) : null;
  const r0 = merge?.r0 ?? r;
  const c0 = merge?.c0 ?? c;
  const r1 = merge?.r1 ?? r;
  const c1 = merge?.c1 ?? c;
  const x = geometry.xs[c0] ?? 0;
  const y = geometry.ys[r0] ?? 0;
  return {
    x,
    y,
    w: (geometry.xs[c1 + 1] ?? x) - x,
    h: (geometry.ys[r1 + 1] ?? y) - y,
  };
}

/** The row and column indices of the cell at a point of the table's local box, or null outside. */
export function indexAt(
  geometry: TableGeometry,
  x: number,
  y: number,
): { readonly r: number; readonly c: number } | null {
  const find = (edges: readonly number[], v: number): number => {
    for (let i = 0; i + 1 < edges.length; i++)
      if (v >= edges[i]! && v < edges[i + 1]!) return i;
    return v >= edges[edges.length - 1]! && edges.length > 1 ? edges.length - 2 : -1;
  };
  const r = find(geometry.ys, y);
  const c = find(geometry.xs, x);
  return r < 0 || c < 0 || x < 0 || y < 0 ? null : { r, c };
}

/**
 * The cell at a point of the table's local box, or null outside the rows and
 * columns. In a merged cell, its top left cell, whose text it shows.
 */
export function cellAt(
  model: TableModel,
  geometry: TableGeometry,
  x: number,
  y: number,
): { readonly row: string; readonly col: string } | null {
  const at = indexAt(geometry, x, y);
  const row = at === null ? undefined : model.rows[at.r];
  const col = at === null ? undefined : model.cols[at.c];
  return row && col ? anchorOf(model, row.id, col.id) : null;
}

function drawTable(model: TableModel, ctx: DrawContext, w: number, h: number): void {
  const rect = (x: number, y: number, rw: number, rh: number) => {
    const p = ctx.createPath();
    p.rect(x, y, rw, rh);
    return p;
  };
  if (model.fill !== null) ctx.fill(rect(0, 0, w, h), model.fill);
  if (model.rows.length === 0 || model.cols.length === 0) return;
  if (ctx.detail === "box") {
    // A few pixels across: the outline stands in for the table.
    if (model.border !== null && model.border.width > 0)
      ctx.stroke(rect(0, 0, w, h), {
        color: model.border.color,
        width: model.border.width,
      });
    return;
  }
  const padding = paddingOf(model);
  const layouts = new Map<string, ReturnType<DrawContext["layoutText"]>>();
  const geometry = tableGeometry(model, w, (key, content, style, width) => {
    const layout = ctx.layoutText(content, style, width, {
      stored: model.layouts.get(key) ?? null,
      part: key,
    });
    layouts.set(key, layout);
    return layout.height;
  });
  const { xs, ys } = geometry;
  model.rows.forEach((row, r) => {
    model.cols.forEach((col, c) => {
      const merge = mergeOf(model, row.id, col.id);
      if (merge !== null && (merge.r0 !== r || merge.c0 !== c)) return;
      const box = cellBox(model, geometry, r, c);
      const header = model.headerRow && r === 0;
      const fill = formatOf(model, row.id, col.id, "fill");
      const shade = typeof fill === "string" ? fill : header ? HEADER_FILL : null;
      if (shade !== null) ctx.fill(rect(box.x, box.y, box.w, box.h), shade);
      const key = cellKey(row.id, col.id);
      const layout = layouts.get(key);
      if (layout === undefined || layout.lineCount === 0) return;
      const room = box.h - 2 * padding - layout.height;
      const valign = cellVAlign(model, row.id, col.id);
      const dy = valign === "middle" ? room / 2 : valign === "bottom" ? room : 0;
      ctx.drawText(layout, box.x + padding, box.y + padding + Math.max(0, dy));
    });
  });
  if (model.border !== null && model.border.width > 0) {
    ctx.stroke(gridLines(model, xs, ys, ctx.createPath()), {
      color: model.border.color,
      width: model.border.width,
      cap: "square",
    });
  }
}

/**
 * The lines between the cells and around the table: a line between two
 * cells of one merge is left out, and the pieces of a line that remain are
 * drawn as few strokes.
 */
function gridLines(
  model: TableModel,
  xs: readonly number[],
  ys: readonly number[],
  lines: ReturnType<DrawContext["createPath"]>,
): ReturnType<DrawContext["createPath"]> {
  const rows = model.rows.length;
  const cols = model.cols.length;
  const same = (r1: number, c1: number, r2: number, c2: number): boolean => {
    if (model.merges.length === 0) return false;
    const a = mergeOf(model, model.rows[r1]!.id, model.cols[c1]!.id);
    return a !== null && a === mergeOf(model, model.rows[r2]!.id, model.cols[c2]!.id);
  };
  // Vertical lines: at each column edge, the runs of rows where it is drawn.
  for (let c = 0; c <= cols; c++) {
    let from: number | null = null;
    for (let r = 0; r <= rows; r++) {
      const drawn = r < rows && (c === 0 || c === cols || !same(r, c - 1, r, c));
      if (drawn && from === null) from = r;
      if (!drawn && from !== null) {
        lines.moveTo(xs[c]!, ys[from]!);
        lines.lineTo(xs[c]!, ys[r]!);
        from = null;
      }
    }
  }
  for (let r = 0; r <= rows; r++) {
    let from: number | null = null;
    for (let c = 0; c <= cols; c++) {
      const drawn = c < cols && (r === 0 || r === rows || !same(r - 1, c, r, c));
      if (drawn && from === null) from = c;
      if (!drawn && from !== null) {
        lines.moveTo(xs[from]!, ys[r]!);
        lines.lineTo(xs[c]!, ys[r]!);
        from = null;
      }
    }
  }
  return lines;
}

export const tableView = defineElementView<TableModel>({
  name: "table",
  label: tableLabel("name"),
  typeVersion: 1,
  // The cells use the presentation's text styles (docs/adr/0023).
  settings: [STYLE_SETTING_PREFIX],
  settingsOf: (model) => [`${STYLE_SETTING_PREFIX}${styleIdOf(model)}.`],
  read: (data, _typeVersion, report, settings) => readTable(data, report, settings),
  draw(model, ctx, box) {
    drawTable(model, ctx, box.w, box.h);
  },
  // For a screen reader: the cells' text, row by row, in reading order.
  text(model) {
    const rows: string[] = [];
    for (const row of model.rows) {
      const cells: string[] = [];
      for (const col of model.cols) {
        let out = "";
        for (const run of cellText(model, row.id, col.id).delta)
          if (typeof run.insert === "string") out += run.insert;
        cells.push(out.replace(/\n$/, "").replace(/\n/g, " "));
      }
      rows.push(cells.join("\t"));
    }
    return rows.join("\n");
  },
});

export const tableViewExtension = defineViewExtension({
  id: "galatsa.table",
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [tableMessages],
  elementTypes: [tableView],
});
