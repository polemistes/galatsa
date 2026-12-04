// SPDX-License-Identifier: GPL-3.0-or-later

// Commands on several cells at once (docs/adr/0049-table-paste.md): merging
// a range of cells into one and splitting it again, emptying cells, and
// pasting cells copied in a spreadsheet from a cell on, the table growing to
// take them. A range is the parts picked in the table (`services.parts`:
// from one cell to another), or given; it always takes in the whole of a
// merged cell it reaches into.

import { keyAt, newId, type ElementId } from "@galatsa/core";
import { edit } from "@galatsa/core/ydoc";
import {
  defineCommand,
  type CommandContext,
  type PastedContent,
} from "@galatsa/extension-api/editing";
import * as Y from "yjs";
import {
  cellOps,
  editableTable,
  fit,
  isGivenCell,
  linesOf,
  mapsOf,
  mergesMap,
  moveText,
  newCell,
  tidy,
  type GivenCell,
  type Maps,
} from "./data.ts";
import { pastedTable, type Tabular, type TabularMerge } from "./tabular.ts";
import {
  TABLE_EXTENSION,
  cellKey,
  mergeOf,
  overlaps,
  tableLabel,
  type TableModel,
} from "./view.ts";

/**
 * The most cells a table gets from a paste or an import. A frame of the table
 * of 300 cells measured in F3-06a took 3 ms in Firefox and a key typed in it
 * 27 ms; ten times as many cells still draws in two frames, and a key is slow
 * but the page does not freeze. A trip wire, measured again in F3-06b.
 */
export const MAX_CELLS = 3000;

/** The most rows and columns of a table (as the row and column commands keep to). */
const MAX_ROWS = 10_000;
const MAX_COLS = 1000;

export const CELL_COMMANDS = {
  merge: `${TABLE_EXTENSION}/merge`,
  split: `${TABLE_EXTENSION}/split`,
  clear: `${TABLE_EXTENSION}/clear`,
  pasteCells: `${TABLE_EXTENSION}/paste-cells`,
} as const;

/** A range of cells, by row and column index, first and last inclusive. */
export interface CellRange {
  readonly r0: number;
  readonly c0: number;
  readonly r1: number;
  readonly c1: number;
}

/** A part's row and column indices (the cell itself, not its merge), or null. */
function indexOfPart(model: TableModel, part: string): { r: number; c: number } | null {
  const [row, col, more] = part.split(":");
  if (more !== undefined) return null;
  const r = model.rows.findIndex((x) => x.id === row);
  const c = model.cols.findIndex((x) => x.id === col);
  return r < 0 || c < 0 ? null : { r, c };
}

/** A range grown to take in the whole of every merged cell it reaches into. */
export function wholeRange(model: TableModel, range: CellRange): CellRange {
  let out = range;
  for (let changed = true; changed;) {
    changed = false;
    for (const m of model.merges) {
      if (!overlaps(m, out)) continue;
      const grown = {
        r0: Math.min(out.r0, m.r0),
        c0: Math.min(out.c0, m.c0),
        r1: Math.max(out.r1, m.r1),
        c1: Math.max(out.c1, m.c1),
      };
      if (
        grown.r0 !== out.r0 ||
        grown.c0 !== out.c0 ||
        grown.r1 !== out.r1 ||
        grown.c1 !== out.c1
      ) {
        out = grown;
        changed = true;
      }
    }
  }
  return out;
}

/** The range from one part to another, whole merged cells taken in; null where a part is not there. */
export function rangeBetween(
  model: TableModel,
  anchor: string,
  focus: string,
): CellRange | null {
  const a = indexOfPart(model, anchor);
  const b = indexOfPart(model, focus);
  if (a === null || b === null) return null;
  return wholeRange(model, {
    r0: Math.min(a.r, b.r),
    c0: Math.min(a.c, b.c),
    r1: Math.max(a.r, b.r),
    c1: Math.max(a.c, b.c),
  });
}

/** The part of the top left cell of a range. */
function cornerPart(model: TableModel, range: CellRange): string {
  return cellKey(model.rows[range.r0]!.id, model.cols[range.c0]!.id);
}

interface Target {
  readonly id: ElementId;
  readonly maps: Maps;
  /** Rows, columns and merges; no cells. */
  readonly model: TableModel;
  readonly range: CellRange;
}

/**
 * The table and range a command acts on: given (`{ id, anchor, focus }`), or
 * the parts picked (run with `{ ids }` of that table, or with nothing), or
 * else the cell being edited.
 */
function targetOf(ctx: CommandContext, args: unknown): Target | null {
  const a = (args !== null && typeof args === "object" ? args : {}) as Record<
    string,
    unknown
  >;
  let id: unknown;
  let anchor: unknown;
  let focus: unknown;
  if (a["id"] !== undefined) {
    ({ id, anchor, focus } = a);
    focus ??= anchor;
  } else {
    const ids = a["ids"];
    const one = Array.isArray(ids) && ids.length === 1 ? ids[0] : undefined;
    if (Array.isArray(ids) && ids.length > 1) return null;
    const picked = ctx.services.parts.get();
    const editing = ctx.services.text.current();
    if (picked !== null && (one === undefined || one === picked.id)) {
      ({ id, anchor, focus } = picked);
    } else if (
      editing !== null &&
      editing.part !== undefined &&
      (one === undefined || one === editing.id)
    ) {
      id = editing.id;
      anchor = focus = editing.part;
    } else return null;
  }
  if (typeof anchor !== "string" || typeof focus !== "string") return null;
  if (!editableTable(ctx, id)) return null;
  const maps = mapsOf(ctx, id);
  if (maps === null) return null;
  const model = linesOf(maps);
  const range = rangeBetween(model, anchor, focus);
  return range === null ? null : { id, maps, model, range };
}

/** The merges a range shares a cell with. */
function mergesIn(model: TableModel, range: CellRange): TableModel["merges"] {
  return model.merges.filter((m) => overlaps(m, range));
}

/**
 * Merges the range into one cell: the merges inside it go, and the text of
 * every cell but the top left one is moved into it, in reading order. The
 * picked parts become that one cell.
 */
const merge = defineCommand<unknown, void>({
  name: "merge",
  label: tableLabel("merge"),
  undoLabel: tableLabel("merge.step"),
  selectionMenu: { group: "table" },
  enabled(ctx, args) {
    const t = targetOf(ctx, args);
    if (t === null) return false;
    const { range } = t;
    if (range.r0 === range.r1 && range.c0 === range.c1) return false;
    // A range that is one merged cell already.
    const inside = mergesIn(t.model, range);
    return !(
      inside.length === 1 &&
      inside[0]!.r0 === range.r0 &&
      inside[0]!.c0 === range.c0 &&
      inside[0]!.r1 === range.r1 &&
      inside[0]!.c1 === range.c1
    );
  },
  execute(ctx, args) {
    const { id, maps, model, range } = targetOf(ctx, args)!;
    const corner = cornerPart(model, range);
    edit(ctx.doc, () => {
      const merges = mergesMap(maps);
      for (const m of mergesIn(model, range)) merges.delete(m.id);
      merges.set(newId(), {
        r0: model.rows[range.r0]!.id,
        c0: model.cols[range.c0]!.id,
        r1: model.rows[range.r1]!.id,
        c1: model.cols[range.c1]!.id,
      });
      let anchor = maps.cells.get(corner);
      if (!(anchor instanceof Y.Text)) {
        anchor = newCell();
        maps.cells.set(corner, anchor);
      }
      for (let r = range.r0; r <= range.r1; r++)
        for (let c = range.c0; c <= range.c1; c++) {
          const key = cellKey(model.rows[r]!.id, model.cols[c]!.id);
          if (key === corner) continue;
          const text = maps.cells.get(key);
          if (text instanceof Y.Text) moveText(text, anchor as Y.Text);
        }
      tidy(maps);
      fit(ctx, id);
    });
    if (ctx.services.text.current() === null)
      ctx.services.parts.set({ id, anchor: corner, focus: corner });
  },
});

/** Splits the merged cells the range reaches into back into their cells. */
const split = defineCommand<unknown, void>({
  name: "split",
  label: tableLabel("split"),
  undoLabel: tableLabel("split.step"),
  selectionMenu: { group: "table" },
  enabled(ctx, args) {
    const t = targetOf(ctx, args);
    return t !== null && mergesIn(t.model, t.range).length > 0;
  },
  execute(ctx, args) {
    const { id, maps, model, range } = targetOf(ctx, args)!;
    edit(ctx.doc, () => {
      const merges = mergesMap(maps);
      for (const m of mergesIn(model, range)) merges.delete(m.id);
      tidy(maps);
      fit(ctx, id);
    });
  },
});

/** Empties the cells of the range (Delete with cells picked). */
const clear = defineCommand<unknown, void>({
  name: "clear",
  label: tableLabel("clear"),
  undoLabel: tableLabel("clear.step"),
  quick: true,
  selectionMenu: { group: "table" },
  enabled(ctx, args) {
    const t = targetOf(ctx, args);
    if (t === null || ctx.services.parts.get() === null) return false;
    for (let r = t.range.r0; r <= t.range.r1; r++)
      for (let c = t.range.c0; c <= t.range.c1; c++) {
        const text = t.maps.cells.get(cellKey(t.model.rows[r]!.id, t.model.cols[c]!.id));
        if (text instanceof Y.Text && text.toString() !== "\n") return true;
      }
    return false;
  },
  execute(ctx, args) {
    const { id, maps, model, range } = targetOf(ctx, args)!;
    edit(ctx.doc, () => {
      for (let r = range.r0; r <= range.r1; r++)
        for (let c = range.c0; c <= range.c1; c++) {
          const text = maps.cells.get(cellKey(model.rows[r]!.id, model.cols[c]!.id));
          if (!(text instanceof Y.Text) || text.toString() === "\n") continue;
          text.delete(0, text.length);
          text.insert(0, "\n");
        }
      fit(ctx, id);
    });
  },
});

/** Arguments of the paste command: the cells, from the cell `at` on. */
export interface PasteCellsArgs {
  readonly id: ElementId;
  readonly at: string;
  readonly cells: readonly (readonly GivenCell[])[];
  readonly merges?: readonly TabularMerge[];
}

function readPaste(
  ctx: CommandContext,
  args: unknown,
): (PasteCellsArgs & { maps: Maps; model: TableModel; r: number; c: number }) | null {
  if (args === null || typeof args !== "object") return null;
  const a = args as Partial<PasteCellsArgs>;
  if (!editableTable(ctx, a.id) || typeof a.at !== "string") return null;
  const cells = a.cells;
  if (!Array.isArray(cells) || cells.length === 0 || cells.length > MAX_ROWS) return null;
  for (const row of cells)
    if (!Array.isArray(row) || row.length > MAX_COLS || !row.every(isGivenCell))
      return null;
  const merges = a.merges ?? [];
  if (
    !Array.isArray(merges) ||
    !merges.every(
      (m) =>
        m !== null &&
        typeof m === "object" &&
        [m.row, m.col].every((v) => Number.isInteger(v) && v >= 0) &&
        [m.rows, m.cols].every((v) => Number.isInteger(v) && v >= 1),
    )
  )
    return null;
  const maps = mapsOf(ctx, a.id);
  if (maps === null) return null;
  const model = linesOf(maps);
  const at = indexOfPart(model, a.at);
  if (at === null) return null;
  // From the merged cell's top left cell, where `at` is merged.
  const m = mergeOf(model, model.rows[at.r]!.id, model.cols[at.c]!.id);
  return {
    ...(a as PasteCellsArgs),
    maps,
    model,
    r: m?.r0 ?? at.r,
    c: m?.c0 ?? at.c,
  };
}

/** New rows or columns after the last: their ids and order keys. */
function appendLines(
  lines: readonly { readonly id: string; readonly order: string }[],
  n: number,
): { id: string; order: string }[] {
  const all = [...lines];
  const out: { id: string; order: string }[] = [];
  for (let i = 0; i < n; i++) {
    const line = { id: newId(), order: keyAt(all, all.length) };
    all.push(line);
    out.push(line);
  }
  return out;
}

/**
 * Pastes cells from a cell on (the top left cell of its merge, where it is
 * merged): each cell's text replaced, rows and columns added where the
 * cells reach past the table, merged cells in their way split, and those of
 * the cells pasted made. What would make the table larger than MAX_CELLS is
 * left out, and said.
 */
const pasteCells = defineCommand<unknown, void>({
  name: "paste-cells",
  label: tableLabel("paste"),
  undoLabel: tableLabel("paste.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => readPaste(ctx, args) !== null,
  execute(ctx, args) {
    const a = readPaste(ctx, args)!;
    const { maps, model, r, c } = a;
    const width = a.cells.reduce((n, row) => Math.max(n, row.length), 0);
    const cols = Math.min(Math.max(model.cols.length, c + width), MAX_COLS);
    // The rows that fit: the table no larger than MAX_CELLS.
    const fitRows = Math.min(
      MAX_ROWS,
      Math.max(model.rows.length, Math.floor(MAX_CELLS / cols)),
    );
    const rows = Math.min(Math.max(model.rows.length, r + a.cells.length), fitRows);
    const cut = rows < r + a.cells.length || cols < c + width;
    edit(ctx.doc, () => {
      const lastShare = model.cols[model.cols.length - 1]?.size ?? 1;
      const newRows = appendLines(model.rows, rows - model.rows.length);
      const newCols = appendLines(model.cols, cols - model.cols.length);
      for (const row of newRows) maps.rows.set(row.id, { order: row.order, size: 0 });
      for (const col of newCols)
        maps.cols.set(col.id, { order: col.order, size: lastShare });
      const allRows = [...model.rows, ...newRows];
      const allCols = [...model.cols, ...newCols];
      // Every new cell's shared text is made with its row or column (docs/adr/0001, pattern 8).
      for (const row of allRows)
        for (const col of allCols) {
          const key = cellKey(row.id, col.id);
          if (!(maps.cells.get(key) instanceof Y.Text)) maps.cells.set(key, newCell());
        }
      const range: CellRange = {
        r0: r,
        c0: c,
        r1: Math.min(rows, r + a.cells.length) - 1,
        c1: Math.min(cols, c + width) - 1,
      };
      const merges = mergesMap(maps);
      for (const m of mergesIn(model, range)) merges.delete(m.id);
      for (let i = 0; r + i <= range.r1; i++)
        for (let j = 0; c + j <= range.c1; j++) {
          const text = maps.cells.get(cellKey(allRows[r + i]!.id, allCols[c + j]!.id));
          if (!(text instanceof Y.Text)) continue;
          text.delete(0, text.length);
          text.applyDelta(cellOps(a.cells[i]?.[j] ?? ""));
        }
      for (const m of a.merges ?? []) {
        const r0 = r + m.row;
        const c0 = c + m.col;
        const r1 = Math.min(range.r1, r0 + m.rows - 1);
        const c1 = Math.min(range.c1, c0 + m.cols - 1);
        if (r0 > r1 || c0 > c1 || (r0 === r1 && c0 === c1)) continue;
        merges.set(newId(), {
          r0: allRows[r0]!.id,
          c0: allCols[c0]!.id,
          r1: allRows[r1]!.id,
          c1: allCols[c1]!.id,
        });
      }
      tidy(maps);
      fit(ctx, a.id);
    });
    if (cut) ctx.services.notices.show(tableLabel("paste.cut"), { count: MAX_CELLS });
    if (ctx.services.text.current() === null) {
      const after = linesOf(maps);
      const last = (i: number, lines: readonly { id: string }[]) =>
        lines[Math.min(i, lines.length - 1)]!.id;
      ctx.services.parts.set({
        id: a.id,
        anchor: cellKey(after.rows[r]!.id, after.cols[c]!.id),
        focus: cellKey(
          last(r + a.cells.length - 1, after.rows),
          last(c + width - 1, after.cols),
        ),
      });
    }
  },
});

/**
 * The paste command for a paste from another program at a part: cells
 * copied in a spreadsheet or a page's table, from that cell on. Into the
 * text being edited, null for plain text and for one cell, whose text is
 * pasted as text; with cells picked (`picked`), those go into the first
 * cell too.
 */
export function pasteAt(
  id: ElementId,
  part: string,
  paste: PastedContent,
  picked = false,
): { readonly command: string; readonly args: PasteCellsArgs } | null {
  let table: Tabular | null = pastedTable(paste, { maxCells: MAX_CELLS });
  if (table === null && picked && paste.text !== null && paste.text !== "")
    table = {
      cells: [[[{ text: paste.text.replace(/\r?\n$/, "") }]]],
      merges: [],
      truncated: false,
    };
  if (table === null) return null;
  if (!picked && table.cells.length === 1 && (table.cells[0]?.length ?? 0) <= 1)
    return null;
  return {
    command: CELL_COMMANDS.pasteCells,
    args: {
      id,
      at: part,
      cells: table.cells as unknown as readonly (readonly GivenCell[])[],
      merges: table.merges,
    },
  };
}

export const cellCommands = [merge, split, clear, pasteCells];
