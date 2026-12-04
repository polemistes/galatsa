// SPDX-License-Identifier: GPL-3.0-or-later

// The chart extension against the real document model (docs/adr/0050-charts.md):
// inserting with the language's number format and names, the chart's keys,
// the data sheet's changes as one undo step each, pasting cells that grow
// the chart, a CSV file's numbers, a chart of a table, two users editing at
// once, and a copy to share that holds nothing deleted inside a chart.

import type { ElementId } from "@galatsa/core";
import {
  createUndoManager,
  forkDoc,
  independentCopy,
  initDocument,
  syncDocs,
  toSnapshot,
} from "@galatsa/core/ydoc";
import { EditorHost, type CommandEnvironment } from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { TABLE_COMMANDS, tableExtension } from "@galatsa/extension-table";
import { textExtension } from "@galatsa/extension-text";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fieldChange, sheetRows } from "./sheet-panel.ts";
import {
  CHART_COMMANDS,
  CHART_TYPE,
  MAX_VALUES,
  chartExtension,
  chartView,
  sheetFromGrid,
  type ChartModel,
} from "./index.ts";

function setup(doc = new Y.Doc(), init = true, locale = "en") {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  const problems = host.load([textExtension, tableExtension, chartExtension]);
  const services = createTestServices(doc, { mode: "advanced", locale });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = <R = unknown>(id: string, args?: unknown) =>
    host.commands.execute<R>(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = run<R>(id, args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const model = (id: ElementId): ChartModel =>
    chartView.read(toSnapshot(doc).elements[id]!.data as never, 1, () => {});
  /** The chart's numbers as the data sheet shows them, names and labels first. */
  const sheet = (id: ElementId): string[][] => {
    const m = model(id);
    return [
      ["", ...m.series.map((s) => s.name)],
      ...sheetRows(m).map((r) => [r.label, ...r.values]),
    ];
  };
  return { doc, undo, host, problems, services, run, must, model, sheet };
}

const SAMPLE = [
  ["", 'galatsa.chart:default.series {"n":1}', 'galatsa.chart:default.series {"n":2}'],
  ['galatsa.chart:default.category {"n":1}', "4", "2.4"],
  ['galatsa.chart:default.category {"n":2}', "2.5", "4.4"],
  ['galatsa.chart:default.category {"n":3}', "3.5", "1.8"],
];

describe("loading", () => {
  it("loads without problems", () => {
    expect(setup().problems).toEqual([]);
  });
});

describe("inserting", () => {
  it("makes a bar chart of sample numbers with the language's names and format, as one undo step", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert, { x: 10, y: 20 });
    expect(toSnapshot(t.doc).elements[id]!.type).toBe(CHART_TYPE);
    expect(t.sheet(id)).toEqual(SAMPLE);
    expect(t.model(id).numberFormat).toEqual({
      decimal: ".",
      group: ",",
      decimals: null,
    });
    expect(t.model(id).kind).toBe("bar");
    expect(t.undo.undoStack).toHaveLength(1);
    t.undo.undo();
    // Softly removed: the record stays, deleted.
    expect(t.services.scene.placement(id)).toBeNull();
  });

  it("writes numbers the Norwegian way in a chart made in Norwegian", () => {
    const t = setup(new Y.Doc(), true, "nb");
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    expect(t.model(id).numberFormat).toEqual({
      decimal: ",",
      group: " ",
      decimals: null,
    });
    expect(t.sheet(id)[2]![1]).toBe("2,5");
  });

  it("refuses arguments of the wrong kind", () => {
    const t = setup();
    for (const args of [
      { x: "1" },
      { w: -1 },
      { kind: "radar" },
      { sheet: { categories: [1] } },
      4,
    ])
      expect(t.run(CHART_COMMANDS.insert, args).ok).toBe(false);
  });
});

describe("the chart's keys", () => {
  it("sets the kind, the title, the axis and the number format, one step each", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    const set = (key: string, value: unknown) =>
      t.must(CHART_COMMANDS.set, { ids: [id], key, value });
    set("kind", "pie");
    set("title", "Salg");
    set("axisMin", "-2.5");
    set("axisMax", 10);
    set("valueLabels", true);
    expect(t.model(id)).toMatchObject({
      kind: "pie",
      title: "Salg",
      axisMin: -2.5,
      axisMax: 10,
      valueLabels: true,
    });
    set("axisMin", "");
    expect(t.model(id).axisMin).toBeNull();
    // The decimal sign takes the thousands separator's place: it gives way.
    set("decimal", ",");
    expect(t.model(id).numberFormat).toEqual({
      decimal: ",",
      group: " ",
      decimals: null,
    });
    set("decimals", 2);
    set("decimals", "auto");
    expect(t.model(id).numberFormat.decimals).toBeNull();
    expect(t.run(CHART_COMMANDS.set, { ids: [id], key: "group", value: "," }).ok).toBe(
      false,
    );
    expect(
      t.run(CHART_COMMANDS.set, { ids: [id], key: "axisMin", value: "abc" }).ok,
    ).toBe(false);
    expect(t.run(CHART_COMMANDS.set, { ids: [id], key: "kind", value: "radar" }).ok).toBe(
      false,
    );
    t.undo.undo();
    expect(t.model(id).numberFormat.decimals).toBe(2);
  });

  it("gives a series a colour of its own from its colour field", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    t.must(CHART_COMMANDS.set, { ids: [id], key: "color.2", value: "#00FF00" });
    expect(t.model(id).series.map((s) => s.color)).toEqual([null, "#00ff00"]);
    expect(
      t.run(CHART_COMMANDS.set, { ids: [id], key: "color.3", value: "#00ff00" }).ok,
    ).toBe(false);
  });
});

describe("the data sheet", () => {
  it("changes a value, a label and a name, one undo step each; an empty value is none", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    const m = t.model(id);
    const change = (row: number, col: number, text: string) => {
      const c = fieldChange(t.model(id), id, row, col, text);
      if (c === null || c === "invalid") throw new Error(String(c));
      t.must(c.command, c.args);
    };
    change(1, 1, "12.5");
    change(2, 0, "Feb");
    change(0, 2, "Oslo");
    change(3, 2, "");
    expect(t.sheet(id)[1]![1]).toBe("12.5");
    expect(t.sheet(id)[2]![0]).toBe("Feb");
    expect(t.sheet(id)[0]![2]).toBe("Oslo");
    expect(t.sheet(id)[3]![2]).toBe("");
    // None is no entry in the data.
    const series = toSnapshot(t.doc).elements[id]!.data["series"] as {
      entries: Record<string, { entries: { values: { entries: object } } }>;
    };
    expect(
      Object.keys(series.entries[m.series[1]!.id]!.entries.values.entries),
    ).toHaveLength(2);
    t.undo.undo();
    expect(t.sheet(id)[3]![2]).toBe("1.8");
    // Text that is not a number changes nothing; the same text, nothing either.
    expect(fieldChange(t.model(id), id, 1, 1, "mange")).toBe("invalid");
    expect(fieldChange(t.model(id), id, 1, 1, "12.5")).toBeNull();
  });

  it("adds, removes and moves categories and series; a removed category's values go with it", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    const m = t.model(id);
    const cat = t.must<string>(CHART_COMMANDS.addCategory, {
      id,
      after: m.categories[0]!.id,
      label: "Ny",
    });
    expect(t.sheet(id).map((r) => r[0])[2]).toBe("Ny");
    t.must(CHART_COMMANDS.setValue, {
      id,
      series: m.series[0]!.id,
      category: cat,
      value: 7,
    });
    t.must(CHART_COMMANDS.addSeries, { id });
    expect(t.model(id).series).toHaveLength(3);
    t.must(CHART_COMMANDS.moveCategory, { id, category: cat, to: 0 });
    expect(t.sheet(id)[1]![0]).toBe("Ny");
    t.must(CHART_COMMANDS.moveSeries, { id, series: m.series[0]!.id, to: 2 });
    expect(t.model(id).series[2]!.id).toBe(m.series[0]!.id);
    t.must(CHART_COMMANDS.removeCategory, { id, category: cat });
    expect(JSON.stringify(toSnapshot(t.doc).elements[id]!.data)).not.toContain(cat);
    t.must(CHART_COMMANDS.removeSeries, { id, series: m.series[1]!.id });
    expect(t.model(id).series).toHaveLength(2);
    t.undo.undo();
    t.undo.undo();
    expect(t.sheet(id)[1]![0]).toBe("Ny");
    expect(t.model(id).series).toHaveLength(3);
  });

  it("pastes cells from a field on, growing the chart, as one step", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    t.must(CHART_COMMANDS.paste, {
      id,
      row: 3,
      col: 1,
      cells: [
        ["10", "20", "30"],
        ["11", "x", "31"],
        ["12", "", "32"],
      ],
    });
    const s = t.sheet(id);
    expect(s.map((r) => r.length)).toEqual([4, 4, 4, 4, 4, 4]);
    expect(s[3]!.slice(1)).toEqual(["10", "20", "30"]);
    expect(s[4]!.slice(1)).toEqual(["11", "", "31"]);
    expect(s[5]!.slice(1)).toEqual(["12", "", "32"]);
    expect(s[0]![3]).toBe('galatsa.chart:default.series {"n":3}');
    t.undo.undo();
    expect(t.sheet(id)).toEqual(SAMPLE);
    // Names and labels in the first row and column.
    t.must(CHART_COMMANDS.paste, {
      id,
      row: 0,
      col: 0,
      cells: [
        ["", "A", "B"],
        ["Jan", "1", "2"],
      ],
    });
    expect(t.sheet(id).slice(0, 2)).toEqual([
      ["", "A", "B"],
      ["Jan", "1", "2"],
    ]);
  });

  it("refuses a paste past its limits", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    const tall = Array.from({ length: MAX_VALUES }, () => ["1"]);
    expect(t.run(CHART_COMMANDS.paste, { id, row: 1, col: 1, cells: tall }).ok).toBe(
      false,
    );
    expect(t.run(CHART_COMMANDS.paste, { id, row: 9, col: 1, cells: [["1"]] }).ok).toBe(
      false,
    );
  });

  it("puts a CSV file's numbers in place of the chart's", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    const old = t.model(id);
    t.must(CHART_COMMANDS.replace, {
      id,
      cells: [
        ["Måned", "Oslo", "Bergen"],
        ["Jan", "49.1", "190"],
        ["Feb", "36", "152.2"],
      ],
    });
    expect(t.sheet(id)).toEqual([
      ["", "Oslo", "Bergen"],
      ["Jan", "49.1", "190"],
      ["Feb", "36", "152.2"],
    ]);
    // Nothing of the old numbers is kept.
    const data = JSON.stringify(toSnapshot(t.doc).elements[id]!.data);
    for (const c of old.categories) expect(data).not.toContain(c.id);
    // A file with no numbers changes nothing, and says so.
    t.must(CHART_COMMANDS.replace, { id, cells: [[""]] });
    expect(t.services.state.notices.at(-1)?.message).toBe("galatsa.chart:csv.empty");
    expect(t.sheet(id)[0]).toEqual(["", "Oslo", "Bergen"]);
  });
});

describe("a chart of a table", () => {
  it("is made beside the selected table with its numbers, and selected", () => {
    const t = setup();
    const table = t.must<ElementId>(TABLE_COMMANDS.insert, {
      x: 0,
      y: 0,
      cells: [
        ["", "2025", "2026"],
        ["Epler", "12", "14,5"],
        ["Pærer", "7", ""],
      ],
    });
    t.services.selection.set([table]);
    const chart = t.must<ElementId>(CHART_COMMANDS.fromTable);
    expect(t.services.selection.get()).toEqual([chart]);
    expect(t.sheet(chart)).toEqual([
      ["", "2025", "2026"],
      ["Epler", "12", "145"],
      ["Pærer", "7", ""],
    ]);
    const snapshot = toSnapshot(t.doc).elements as unknown as Record<
      string,
      { pos: { x: number }; size: { w: number } }
    >;
    expect(snapshot[chart]!.pos.x).toBeGreaterThan(
      snapshot[table]!.pos.x + snapshot[table]!.size.w,
    );
    // In Norwegian, the decimal comma is read as one.
    const nb = setup(new Y.Doc(), true, "nb");
    const t2 = nb.must<ElementId>(TABLE_COMMANDS.insert, { cells: [["Epler", "14,5"]] });
    nb.services.selection.set([t2]);
    const c2 = nb.must<ElementId>(CHART_COMMANDS.fromTable);
    expect(nb.sheet(c2)[1]).toEqual(["Epler", "14,5"]);
    expect(nb.run(CHART_COMMANDS.fromTable, { ids: [c2] }).ok).toBe(false);
  });
});

describe("reading a grid", () => {
  const names = { category: (n: number) => `K${n}`, series: (n: number) => `S${n}` };

  it("finds the series' names and the categories' labels where they are words", () => {
    expect(
      sheetFromGrid(
        [
          ["a", "b"],
          ["1", "2"],
          ["3", "4"],
        ],
        ".",
        names,
      ),
    ).toEqual({
      categories: ["K1", "K2"],
      series: [
        { name: "a", values: [1, 3] },
        { name: "b", values: [2, 4] },
      ],
      truncated: false,
    });
    expect(
      sheetFromGrid(
        [
          ["1", "2"],
          ["3", "4"],
        ],
        ".",
        names,
      ).series.map((s) => s.name),
    ).toEqual(["S1", "S2"]);
    expect(
      sheetFromGrid(
        [
          [" ", ""],
          ["x", "1"],
          ["", ""],
        ],
        ".",
        names,
      ),
    ).toEqual({
      categories: ["x"],
      series: [{ name: "S1", values: [1] }],
      truncated: false,
    });
  });

  it("keeps the first categories of a grid with too many values", () => {
    const grid = Array.from({ length: 2000 }, (_, i) => [`r${i}`, "1", "2"]);
    const sheet = sheetFromGrid(grid, ".", names);
    expect(sheet.truncated).toBe(true);
    expect(sheet.categories.length * sheet.series.length).toBeLessThanOrEqual(MAX_VALUES);
  });
});

describe("two users at once", () => {
  function replicas() {
    const a = setup();
    const id = a.must<ElementId>(CHART_COMMANDS.insert);
    const b = setup(forkDoc(a.doc, 2), false);
    const merge = () => {
      syncDocs(a.doc, b.doc);
      expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    };
    return { a, b, id, merge };
  }

  it("keeps a category, a series and a value each added or changed", () => {
    const { a, b, id, merge } = replicas();
    const m = a.model(id);
    a.must(CHART_COMMANDS.addCategory, { id, label: "A" });
    b.must(CHART_COMMANDS.addCategory, { id, label: "B" });
    b.must(CHART_COMMANDS.addSeries, { id, label: "Ny" });
    a.must(CHART_COMMANDS.setValue, {
      id,
      series: m.series[0]!.id,
      category: m.categories[0]!.id,
      value: 100,
    });
    b.must(CHART_COMMANDS.setValue, {
      id,
      series: m.series[1]!.id,
      category: m.categories[0]!.id,
      value: 200,
    });
    b.must(CHART_COMMANDS.setName, { id, series: m.series[0]!.id, name: "Navn" });
    merge();
    const s = a.sheet(id);
    expect(
      s
        .map((r) => r[0])
        .slice(-2)
        .sort(),
    ).toEqual(["A", "B"]);
    expect(s[0]).toEqual(["", "Navn", 'galatsa.chart:default.series {"n":2}', "Ny"]);
    expect(s[1]!.slice(1, 3)).toEqual(["100", "200"]);
  });

  it("drops a value typed in a category the other removed, and tidies it at the next change", () => {
    const { a, b, id, merge } = replicas();
    const m = a.model(id);
    const cat = m.categories[1]!.id;
    a.must(CHART_COMMANDS.removeCategory, { id, category: cat });
    b.must(CHART_COMMANDS.setValue, {
      id,
      series: m.series[0]!.id,
      category: cat,
      value: 9,
    });
    merge();
    expect(a.model(id).categories).toHaveLength(2);
    // The value is in the data but not read, until the next change of categories.
    expect(JSON.stringify(toSnapshot(a.doc).elements[id]!.data)).toContain(cat);
    a.must(CHART_COMMANDS.addCategory, { id });
    expect(JSON.stringify(toSnapshot(a.doc).elements[id]!.data)).not.toContain(cat);
  });

  it("keeps a series removed by one and a move by the other", () => {
    const { a, b, id, merge } = replicas();
    const m = a.model(id);
    a.must(CHART_COMMANDS.removeSeries, { id, series: m.series[0]!.id });
    b.must(CHART_COMMANDS.moveCategory, { id, category: m.categories[2]!.id, to: 0 });
    b.must(CHART_COMMANDS.set, { ids: [id], key: "kind", value: "line" });
    merge();
    const now = a.model(id);
    expect(now.series.map((s) => s.id)).toEqual([m.series[1]!.id]);
    expect(now.categories[0]!.id).toBe(m.categories[2]!.id);
    expect(now.kind).toBe("line");
  });
});

describe("a copy to share", () => {
  it("holds nothing of a category, a series or a value deleted inside a chart", () => {
    const t = setup();
    const id = t.must<ElementId>(CHART_COMMANDS.insert);
    const m = t.model(id);
    t.must(CHART_COMMANDS.setLabel, {
      id,
      category: m.categories[0]!.id,
      label: "secret category",
    });
    t.must(CHART_COMMANDS.setName, {
      id,
      series: m.series[1]!.id,
      name: "secret series",
    });
    t.must(CHART_COMMANDS.setValue, {
      id,
      series: m.series[0]!.id,
      category: m.categories[2]!.id,
      value: 271828,
    });
    t.must(CHART_COMMANDS.removeCategory, { id, category: m.categories[0]!.id });
    t.must(CHART_COMMANDS.removeSeries, { id, series: m.series[1]!.id });
    t.must(CHART_COMMANDS.setValue, {
      id,
      series: m.series[0]!.id,
      category: m.categories[2]!.id,
      value: null,
    });
    const json = JSON.stringify(toSnapshot(t.doc));
    for (const s of ["secret", "271828"]) expect(json).not.toContain(s);
    const copy = independentCopy(t.doc, { purge: true });
    const bytes = String.fromCharCode(...Y.encodeStateAsUpdate(copy));
    expect(bytes).not.toContain("secret");
    // The number was stored as a float: its bytes are not in the copy either.
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, 271828);
    expect(bytes).not.toContain(String.fromCharCode(...new Uint8Array(view.buffer)));
  });
});
