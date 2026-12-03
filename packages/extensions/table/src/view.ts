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
  cellAlign,
  cellKey,
  cellText,
  cellVAlign,
  columnWidths,
  formatOf,
  paddingOf,
  readTable,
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
 * least height. `measure` lays a cell's text out.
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
  const ys = [0];
  for (const row of model.rows) {
    let h = line;
    model.cols.forEach((col, i) => {
      const textWidth = Math.max(0, widths[i]! - 2 * padding);
      const height = measure(
        cellKey(row.id, col.id),
        cellText(model, row.id, col.id),
        cellStyle(model, row.id, col.id),
        textWidth,
      );
      if (Number.isFinite(height) && height > h) h = height;
    });
    ys.push(ys[ys.length - 1]! + Math.max(h + 2 * padding, row.size));
  }
  return { xs, ys, height: ys[ys.length - 1]!, padding };
}

/** The cell at a point of the table's local box, or null outside the rows and columns. */
export function cellAt(
  model: TableModel,
  geometry: TableGeometry,
  x: number,
  y: number,
): { readonly row: string; readonly col: string } | null {
  const find = (edges: readonly number[], v: number): number => {
    for (let i = 0; i + 1 < edges.length; i++)
      if (v >= edges[i]! && v < edges[i + 1]!) return i;
    return v >= edges[edges.length - 1]! && edges.length > 1 ? edges.length - 2 : -1;
  };
  const r = find(geometry.ys, y);
  const c = find(geometry.xs, x);
  const row = model.rows[r];
  const col = model.cols[c];
  return row && col && x >= 0 && y >= 0 ? { row: row.id, col: col.id } : null;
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
  const widths = columnWidths(model, w);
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
    const header = model.headerRow && r === 0;
    model.cols.forEach((col, c) => {
      const x = xs[c]!;
      const y = ys[r]!;
      const cw = widths[c]!;
      const ch = ys[r + 1]! - y;
      const fill = formatOf(model, row.id, col.id, "fill");
      const shade = typeof fill === "string" ? fill : header ? HEADER_FILL : null;
      if (shade !== null) ctx.fill(rect(x, y, cw, ch), shade);
      const key = cellKey(row.id, col.id);
      const layout = layouts.get(key);
      if (layout === undefined || layout.lineCount === 0) return;
      const room = ch - 2 * padding - layout.height;
      const valign = cellVAlign(model, row.id, col.id);
      const dy = valign === "middle" ? room / 2 : valign === "bottom" ? room : 0;
      ctx.drawText(layout, x + padding, y + padding + Math.max(0, dy));
    });
  });
  if (model.border !== null && model.border.width > 0) {
    const lines = ctx.createPath();
    const bottom = ys[ys.length - 1]!;
    const right = xs[xs.length - 1]!;
    for (const x of xs) {
      lines.moveTo(x, 0);
      lines.lineTo(x, bottom);
    }
    for (const y of ys) {
      lines.moveTo(0, y);
      lines.lineTo(right, y);
    }
    ctx.stroke(lines, {
      color: model.border.color,
      width: model.border.width,
      cap: "square",
    });
  }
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
