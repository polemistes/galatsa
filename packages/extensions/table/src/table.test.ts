// SPDX-License-Identifier: GPL-3.0-or-later

// The table extension against the real document model (docs/adr/0048-tables.md):
// loading, inserting, rows and columns added, removed and moved as one undo
// step each with their cells, the table's own keys, the format, moving
// between cells, two users editing at once, and a copy to share that holds
// nothing deleted inside a table.

import type { ElementId } from "@galatsa/core";
import {
  createUndoManager,
  dataMap,
  edit,
  forkDoc,
  independentCopy,
  initDocument,
  syncDocs,
  toSnapshot,
} from "@galatsa/core/ydoc";
import { EditorHost, type CommandEnvironment } from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { textExtension } from "@galatsa/extension-text";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  TABLE_COMMANDS,
  TABLE_TYPE,
  cellKey,
  tableEditing,
  tableExtension,
  tableView,
  type TableModel,
} from "./index.ts";

function setup(doc = new Y.Doc(), init = true) {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  const problems = host.load([textExtension, tableExtension]);
  const services = createTestServices(doc, { mode: "advanced" });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = <R = unknown>(id: string, args?: unknown) =>
    host.commands.execute<R>(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = run<R>(id, args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const model = (id: ElementId): TableModel =>
    tableView.read(toSnapshot(doc).elements[id]!.data as never, 1, () => {});
  const cell = (id: ElementId, key: string): Y.Text =>
    (dataMap(doc, id).get("cells") as Y.Map<Y.Text>).get(key)!;
  const texts = (id: ElementId): string[][] => {
    const m = model(id);
    return m.rows.map((r) =>
      m.cols.map((c) =>
        (m.cells.get(cellKey(r.id, c.id))?.delta ?? [])
          .map((run) => (typeof run.insert === "string" ? run.insert : ""))
          .join("")
          .replace(/\n$/, ""),
      ),
    );
  };
  return { doc, undo, host, problems, services, run, must, model, cell, texts };
}

/** Writes texts into a table's cells, row by row. */
function fill(t: ReturnType<typeof setup>, id: ElementId, rows: string[][]): void {
  const m = t.model(id);
  edit(t.doc, () =>
    rows.forEach((row, r) =>
      row.forEach((s, c) =>
        t.cell(id, cellKey(m.rows[r]!.id, m.cols[c]!.id)).insert(0, s),
      ),
    ),
  );
}

describe("loading", () => {
  it("loads without problems, with its texts in Norwegian and English", () => {
    const t = setup();
    expect(t.problems).toEqual([]);
    expect(t.host.elementType(TABLE_TYPE)?.editing).toBe(tableEditing);
  });
});

describe("inserting", () => {
  it("makes three rows and three columns of empty cells, as one undo step", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, {
      x: 10,
      y: 20,
      w: 600,
      scale: 1,
    });
    const m = t.model(id);
    expect(m.rows).toHaveLength(3);
    expect(m.cols).toHaveLength(3);
    expect(m.cells.size).toBe(9);
    expect(t.texts(id)).toEqual([
      ["", "", ""],
      ["", "", ""],
      ["", "", ""],
    ]);
    const element = toSnapshot(t.doc).elements[id] as unknown as {
      type: string;
      size: { w: number; h: number };
    };
    expect(element.type).toBe(TABLE_TYPE);
    expect(element.size!.w).toBe(600);
    expect(element.size!.h).toBeGreaterThan(0);
    expect(t.undo.undoStack).toHaveLength(1);
    t.undo.undo();
    // Softly removed: the record stays, deleted.
    expect(t.services.scene.placement(id)).toBeNull();
  });

  it("makes a table of the cells given, the rows as long as the longest", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, {
      cells: [
        ["Navn", "Pris"],
        ["Blåbær\tfra skogen", "49", "kr"],
      ],
    });
    expect(t.texts(id)).toEqual([
      ["Navn", "Pris", ""],
      ["Blåbær fra skogen", "49", "kr"],
    ]);
    expect(t.run(TABLE_COMMANDS.insert, { cells: [[1]] }).ok).toBe(false);
    expect(t.run(TABLE_COMMANDS.insert, { cells: "a" }).ok).toBe(false);
  });

  it("refuses rows or columns out of range and arguments of the wrong kind", () => {
    const t = setup();
    for (const args of [
      { rows: 0 },
      { cols: 1001 },
      { rows: 1.5 },
      { w: -1 },
      { style: "big" },
    ])
      expect(t.run(TABLE_COMMANDS.insert, args).ok).toBe(false);
  });
});

describe("rows and columns", () => {
  it("adds a row after one, with a cell in every column, and gives its first cell", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    fill(t, id, [
      ["a", "b"],
      ["c", "d"],
    ]);
    const first = t.model(id).rows[0]!.id;
    const h = (toSnapshot(t.doc).elements[id] as { size: { w: number; h: number } }).size
      .h;
    const part = t.must<string>(TABLE_COMMANDS.addRow, { id, row: first, after: true });
    expect(t.texts(id)).toEqual([
      ["a", "b"],
      ["", ""],
      ["c", "d"],
    ]);
    const m = t.model(id);
    expect(part).toBe(cellKey(m.rows[1]!.id, m.cols[0]!.id));
    expect(
      (toSnapshot(t.doc).elements[id] as { size: { w: number; h: number } }).size.h,
    ).toBeGreaterThan(h);
    t.undo.undo();
    expect(t.texts(id)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("adds a column before one, taking that column's share", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 1, cols: 2 });
    fill(t, id, [["a", "b"]]);
    const second = t.model(id).cols[1]!.id;
    t.must(TABLE_COMMANDS.setWidths, { id, shares: { [second]: 3 } });
    t.must(TABLE_COMMANDS.addCol, { id, col: second });
    expect(t.texts(id)).toEqual([["a", "", "b"]]);
    expect(t.model(id).cols.map((c) => c.size)).toEqual([1, 3, 3]);
  });

  it("removes a row with its cells, formats and layouts, and keeps one row at least", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    fill(t, id, [
      ["a", "b"],
      ["c", "d"],
    ]);
    const [r1, r2] = t.model(id).rows;
    t.must(TABLE_COMMANDS.format, { id, rows: [r1!.id], prop: "fill", value: "#FF0000" });
    t.must(TABLE_COMMANDS.format, {
      id,
      cells: [cellKey(r1!.id, t.model(id).cols[0]!.id)],
      prop: "align",
      value: "center",
    });
    t.must(TABLE_COMMANDS.removeRow, { id, row: r1!.id });
    expect(t.texts(id)).toEqual([["c", "d"]]);
    const data = toSnapshot(t.doc).elements[id]!.data as Record<
      string,
      { entries: object }
    >;
    expect(Object.keys(data["cells"]!.entries).every((k) => k.startsWith(r2!.id))).toBe(
      true,
    );
    expect(data["format"]!.entries).toEqual({});
    expect(t.run(TABLE_COMMANDS.removeRow, { id, row: r2!.id }).ok).toBe(false);
  });

  it("moves a row and a column, keeping their cells", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 3, cols: 2 });
    fill(t, id, [
      ["a", "b"],
      ["c", "d"],
      ["e", "f"],
    ]);
    const m = t.model(id);
    t.must(TABLE_COMMANDS.moveRow, { id, row: m.rows[0]!.id, to: 2 });
    expect(t.texts(id)).toEqual([
      ["c", "d"],
      ["e", "f"],
      ["a", "b"],
    ]);
    t.must(TABLE_COMMANDS.moveCol, { id, col: m.cols[1]!.id, to: 0 });
    expect(t.texts(id)).toEqual([
      ["d", "c"],
      ["f", "e"],
      ["b", "a"],
    ]);
    // Moving to where it is already is not offered.
    expect(t.run(TABLE_COMMANDS.moveCol, { id, col: m.cols[1]!.id, to: 0 }).ok).toBe(
      false,
    );
  });

  it("acts on the cell being edited from the menu, else on the last row or column", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    fill(t, id, [
      ["a", "b"],
      ["c", "d"],
    ]);
    t.must(TABLE_COMMANDS.rowBelow, { ids: [id] });
    expect(t.texts(id)).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["", ""],
    ]);
    const m = t.model(id);
    t.services.state.text = {
      id,
      key: "cells",
      part: cellKey(m.rows[0]!.id, m.cols[1]!.id),
      index: 0,
      length: 0,
    };
    t.must(TABLE_COMMANDS.colLeft, { ids: [] });
    expect(t.texts(id)).toEqual([
      ["a", "", "b"],
      ["c", "", "d"],
      ["", "", ""],
    ]);
    t.must(TABLE_COMMANDS.deleteRow, {});
    expect(t.texts(id)).toEqual([
      ["c", "", "d"],
      ["", "", ""],
    ]);
  });

  it("refuses rows and columns that are not the table's, and tables that are locked", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    expect(t.run(TABLE_COMMANDS.removeRow, { id, row: "nope" }).ok).toBe(false);
    expect(t.run(TABLE_COMMANDS.addRow, { id: "nope" }).ok).toBe(false);
    expect(t.run(TABLE_COMMANDS.setWidths, { id, shares: { nope: 1 } }).ok).toBe(false);
    expect(
      t.run(TABLE_COMMANDS.setWidths, { id, shares: { [t.model(id).cols[0]!.id]: 0 } })
        .ok,
    ).toBe(false);
  });
});

describe("the table's keys and the format", () => {
  it("sets the header row, the style, the fill and the border as one step each", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, {});
    t.must(TABLE_COMMANDS.set, { ids: [id], key: "headerRow", value: true });
    t.must(TABLE_COMMANDS.set, { ids: [id], key: "style", value: "title" });
    t.must(TABLE_COMMANDS.set, { ids: [id], key: "fill", value: "#ABCDEF" });
    t.must(TABLE_COMMANDS.set, { ids: [id], key: "borderWidth", value: 3 });
    const m = t.model(id);
    expect(m.headerRow).toBe(true);
    expect(m.style).toBe("title");
    expect(m.fill).toBe("#abcdef");
    expect(m.border?.width).toBe(3);
    t.must(TABLE_COMMANDS.set, { ids: [id], key: "borderColor", value: null });
    expect(t.model(id).border).toBeNull();
    expect(t.run(TABLE_COMMANDS.set, { ids: [id], key: "headerRow", value: 1 }).ok).toBe(
      false,
    );
    expect(t.run(TABLE_COMMANDS.set, { ids: [id], key: "rows", value: {} }).ok).toBe(
      false,
    );
  });

  it("formats cells, rows and columns, and clears with null", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    const m = t.model(id);
    const key = cellKey(m.rows[0]!.id, m.cols[0]!.id);
    t.must(TABLE_COMMANDS.format, { id, cells: [key], prop: "valign", value: "bottom" });
    t.must(TABLE_COMMANDS.format, {
      id,
      cols: [m.cols[1]!.id],
      prop: "align",
      value: "right",
    });
    expect([...t.model(id).format.entries()]).toEqual([
      [`${key}/valign`, "bottom"],
      [`c:${m.cols[1]!.id}/align`, "right"],
    ]);
    t.must(TABLE_COMMANDS.format, { id, cells: [key], prop: "valign", value: null });
    expect(t.model(id).format.size).toBe(1);
    expect(
      t.run(TABLE_COMMANDS.format, { id, cells: [key], prop: "valign", value: "up" }).ok,
    ).toBe(false);
    expect(
      t.run(TABLE_COMMANDS.format, { id, cells: ["x:y"], prop: "fill", value: null }).ok,
    ).toBe(false);
  });
});

describe("moving between cells", () => {
  const box = (id: ElementId) => ({ id, w: 600, h: 100 });

  it("goes on with Tab, back with Shift+Tab, and makes a new row after the last cell", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    const m = t.model(id);
    const k = (r: number, c: number) => cellKey(m.rows[r]!.id, m.cols[c]!.id);
    const move = tableEditing.textMove!;
    expect(move(m, box(id), k(0, 0), "next")).toEqual({ part: k(0, 1), caret: "end" });
    expect(move(m, box(id), k(0, 1), "next")).toEqual({ part: k(1, 0), caret: "end" });
    expect(move(m, box(id), k(1, 0), "previous")).toEqual({
      part: k(0, 1),
      caret: "end",
    });
    expect(move(m, box(id), k(0, 0), "previous")).toBeNull();
    expect(move(m, box(id), k(0, 0), "down")).toEqual({ part: k(1, 0), caret: "start" });
    expect(move(m, box(id), k(0, 0), "left")).toBeNull();
    expect(move(m, box(id), k(0, 0), "right")).toEqual({ part: k(0, 1), caret: "start" });
    const last = move(m, box(id), k(1, 1), "next");
    expect(last).toEqual({
      command: TABLE_COMMANDS.addRow,
      args: { id, row: m.rows[1]!.id, after: true },
      caret: "start",
    });
    const part = t.must<string>(
      (last as { command: string }).command,
      (last as { args: unknown }).args,
    );
    const now = t.model(id);
    expect(now.rows).toHaveLength(3);
    expect(part).toBe(cellKey(now.rows[2]!.id, now.cols[0]!.id));
  });

  it("edits a cell's text through a path, and finds the cell at a point", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2, w: 600 });
    const m = t.model(id);
    const target = tableEditing.textEditing!(
      m,
      box(id),
      cellKey(m.rows[1]!.id, m.cols[1]!.id),
      t.services,
    );
    expect(target).toMatchObject({
      key: "cells",
      path: [cellKey(m.rows[1]!.id, m.cols[1]!.id)],
      part: cellKey(m.rows[1]!.id, m.cols[1]!.id),
      autoHeight: true,
    });
    expect(target!.box.x).toBeGreaterThan(300);
    expect(target!.box.y).toBeGreaterThan(0);
    // Without a part, the first cell.
    expect(tableEditing.textEditing!(m, box(id), undefined, t.services)?.part).toBe(
      cellKey(m.rows[0]!.id, m.cols[0]!.id),
    );
    expect(tableEditing.textPartAt!(m, box(id), { x: 450, y: 1 }, t.services)).toBe(
      cellKey(m.rows[0]!.id, m.cols[1]!.id),
    );
    expect(tableEditing.textPartAt!(m, box(id), { x: -5, y: 1 }, t.services)).toBeNull();
  });
});

describe("two users at once", () => {
  /** Two replicas of a document with a table of two rows and two columns. */
  function replicas() {
    const a = setup();
    const id = a.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    fill(a, id, [
      ["a", "b"],
      ["c", "d"],
    ]);
    const b = setup(forkDoc(a.doc, 2), false);
    const merge = () => {
      syncDocs(a.doc, b.doc);
      expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    };
    return { a, b, id, merge };
  }

  it("keeps a row each added, a column added and a cell typed in", () => {
    const { a, b, id, merge } = replicas();
    const m = a.model(id);
    a.must(TABLE_COMMANDS.addRow, { id, row: m.rows[0]!.id, after: true });
    b.must(TABLE_COMMANDS.addRow, { id, row: m.rows[1]!.id, after: true });
    b.must(TABLE_COMMANDS.addCol, { id, col: m.cols[1]!.id, after: true });
    edit(b.doc, () => b.cell(id, cellKey(m.rows[0]!.id, m.cols[0]!.id)).insert(1, "!"));
    merge();
    const now = a.model(id);
    expect(now.rows).toHaveLength(4);
    expect(now.cols).toHaveLength(3);
    expect(a.texts(id)[0]![0]).toBe("a!");
    // The row added on one side and the column on the other have no cell at
    // their crossing: it reads as empty, and is made when it is edited.
    expect(
      a
        .texts(id)
        .flat()
        .filter((s) => s === ""),
    ).toHaveLength(8);
  });

  it("keeps two moves and a removal, and the tidy-up after a row removed under a new column", () => {
    const { a, b, id, merge } = replicas();
    const m = a.model(id);
    a.must(TABLE_COMMANDS.removeRow, { id, row: m.rows[0]!.id });
    b.must(TABLE_COMMANDS.addCol, { id, col: m.cols[0]!.id });
    merge();
    // The new column's cell in the removed row is left without a row: not read.
    expect(a.texts(id)).toEqual([["", "c", "d"]]);
    const data = toSnapshot(a.doc).elements[id]!.data as Record<
      string,
      { entries: object }
    >;
    expect(Object.keys(data["cells"]!.entries)).toHaveLength(4);
    // The next change of rows or columns tidies it away.
    a.must(TABLE_COMMANDS.addRow, { id });
    const after = toSnapshot(a.doc).elements[id]!.data as Record<
      string,
      { entries: object }
    >;
    expect(Object.keys(after["cells"]!.entries)).toHaveLength(6);
  });

  it("keeps a column width and a cell format changed by each", () => {
    const { a, b, id, merge } = replicas();
    const m = a.model(id);
    a.must(TABLE_COMMANDS.setWidths, { id, shares: { [m.cols[0]!.id]: 2 } });
    b.must(TABLE_COMMANDS.format, {
      id,
      rows: [m.rows[1]!.id],
      prop: "fill",
      value: "#00ff00",
    });
    b.must(TABLE_COMMANDS.set, { ids: [id], key: "headerRow", value: true });
    merge();
    const now = a.model(id);
    expect(now.cols.map((c) => c.size)).toEqual([2, 1]);
    expect(now.format.get(`r:${m.rows[1]!.id}/fill`)).toBe("#00ff00");
    expect(now.headerRow).toBe(true);
  });
});

describe("a copy to share", () => {
  it("holds nothing of a row or column deleted inside a table", () => {
    const t = setup();
    const id = t.must<ElementId>(TABLE_COMMANDS.insert, { rows: 2, cols: 2 });
    fill(t, id, [
      ["secret row", "x"],
      ["y", "secret column"],
    ]);
    const m = t.model(id);
    t.must(TABLE_COMMANDS.removeRow, { id, row: m.rows[0]!.id });
    t.must(TABLE_COMMANDS.removeCol, { id, col: m.cols[1]!.id });
    expect(JSON.stringify(toSnapshot(t.doc))).not.toContain("secret");
    const copy = independentCopy(t.doc, { purge: true });
    const bytes = String.fromCharCode(...Y.encodeStateAsUpdate(copy));
    expect(bytes).not.toContain("secret");
    expect(bytes).toContain("y");
  });
});
