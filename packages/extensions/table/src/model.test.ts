// SPDX-License-Identifier: GPL-3.0-or-later

// The table's reader (docs/adr/0048-tables.md): every key read, rows and
// columns in order, cells and formats of rows and columns that are gone left
// out, and total: random JSON as data never throws.

import { describe, expect, it } from "vitest";
import type { ElementData } from "@galatsa/core";
import { NO_SETTINGS } from "@galatsa/extension-api";
import {
  DEFAULT_BORDER_COLOR,
  anchorOf,
  cellAlign,
  cellText,
  cellVAlign,
  columnWidths,
  formatOf,
  isCovered,
  mergeOf,
  overlaps,
  readTable,
} from "./model.ts";

const map = (entries: Record<string, unknown>) => ({ $y: "map", entries });
const text = (s: string) => ({ $y: "text", delta: [{ insert: s }] });

function table(): ElementData {
  return {
    rows: map({ r2: { order: "a1", size: 0 }, r1: { order: "a0", size: 40 } }),
    cols: map({ c1: { order: "a0", size: 1 }, c2: { order: "a1", size: 3 } }),
    cells: map({
      "r1:c1": text("A\n"),
      "r1:c2": text("B\n"),
      "r2:c1": text("C\n"),
      "gone:c1": text("left out\n"),
    }),
    format: map({
      "r1:c1/fill": "#FF0000",
      "r:r1/align": "center",
      "c:c2/valign": "middle",
      "r1:c2/align": "right",
      "gone:c1/fill": "#00ff00",
      "r1:c1/later": 7,
    }),
    layout: map({ "r1:c1": { any: "thing" }, "gone:c2": 1 }),
    style: "title",
    scale: 0.5,
    headerRow: true,
    border: { color: "#000000", width: 2 },
    fill: "#FFFFFF",
  } as unknown as ElementData;
}

describe("reading a table", () => {
  it("reads every key, rows and columns in order, without reports", () => {
    const reports: string[] = [];
    const model = readTable(table(), (key, message) =>
      reports.push(`${key}: ${message}`),
    );
    expect(reports).toEqual([]);
    expect(model.rows.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(model.cols.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(model.rows[0]!.size).toBe(40);
    expect(columnWidths(model, 400)).toEqual([100, 300]);
    expect([...model.cells.keys()].sort()).toEqual(["r1:c1", "r1:c2", "r2:c1"]);
    expect(cellText(model, "r2", "c2").delta).toEqual([]);
    expect(formatOf(model, "r1", "c1", "fill")).toBe("#ff0000");
    expect(model.format.has("gone:c1/fill")).toBe(false);
    expect(cellAlign(model, "r1", "c1")).toBe("center");
    expect(cellAlign(model, "r1", "c2")).toBe("right");
    expect(cellAlign(model, "r2", "c1")).toBe("left");
    expect(cellVAlign(model, "r2", "c2")).toBe("middle");
    expect([...model.layouts.keys()]).toEqual(["r1:c1"]);
    expect(model.style).toBe("title");
    expect(model.scale).toBe(0.5);
    expect(model.look.fontSize).toBe(32);
    expect(model.headerRow).toBe(true);
    expect(model.border).toEqual({ color: "#000000", width: 2 });
    expect(model.fill).toBe("#ffffff");
  });

  it("reads missing keys as an empty table with a thin border", () => {
    const reports: string[] = [];
    const model = readTable({}, (key) => reports.push(key));
    expect(reports).toEqual([]);
    expect(model.rows).toEqual([]);
    expect(model.cols).toEqual([]);
    expect(model.headerRow).toBe(false);
    expect(model.fill).toBeNull();
    expect(model.border?.color).toBe(DEFAULT_BORDER_COLOR);
    expect(model.border!.width).toBeGreaterThan(0);
    expect(columnWidths(model, 100)).toEqual([]);
  });

  it("reads values of the wrong form as the default, and reports them", () => {
    const reports: string[] = [];
    const model = readTable(
      {
        rows: map({ r1: { order: "!", size: -1 }, "bad:id": { order: "a0" }, r2: 5 }),
        cols: map({ c1: { order: "a0", size: 0 } }),
        cells: map({ "r1:c1": 7 }),
        format: map({ "r1:c1/fill": "red" }),
        style: "Not a name",
        scale: -2,
        headerRow: "yes",
        border: { color: "blue" },
        fill: 3,
      } as unknown as ElementData,
      (key) => reports.push(key),
    );
    expect(reports.sort()).toEqual(
      [
        "rows.r1.order",
        "rows.r1.size",
        "rows.bad:id",
        "rows.r2",
        "cols.c1.size",
        "cells.r1:c1",
        "format.r1:c1/fill",
        "style",
        "scale",
        "headerRow",
        "border",
        "fill",
      ].sort(),
    );
    expect(model.rows.map((r) => [r.id, r.order, r.size])).toEqual([["r1", "a0", 0]]);
    expect(model.cols.map((c) => c.size)).toEqual([1]);
    expect(model.cells.size).toBe(0);
    expect(model.style).toBe("body");
    expect(model.scale).toBe(1);
    expect(model.headerRow).toBe(false);
    expect(model.fill).toBeNull();
  });

  it("keeps a style and an alignment of a later version, drawn as body text and left", () => {
    const reports: string[] = [];
    const data = table() as Record<string, unknown>;
    data["style"] = "caption";
    data["format"] = map({ "r1:c1/align": "justify", "r1:c1/valign": "baseline" });
    const model = readTable(data as ElementData, (key) => reports.push(key));
    expect(reports).toEqual([]);
    expect(model.style).toBe("caption");
    expect(model.look.fontSize).toBe(12);
    expect(cellAlign(model, "r1", "c1")).toBe("left");
    expect(cellVAlign(model, "r1", "c1")).toBe("top");
  });
});

/** A small seeded random source (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random JSON, with the table's own shapes now and then. */
function junk(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * (depth > 3 ? 6 : 11));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return next() < 0.5;
    case 2:
      return [0, -1, 1e308, -0, 0.5, Number.MAX_SAFE_INTEGER][Math.floor(next() * 6)];
    case 3:
      return ["", "a0", "r1", "r1:c1", "#ffffff", "title", "x:y:z", "__proto__"][
        Math.floor(next() * 8)
      ];
    case 4:
      return next() < 0.5
        ? { order: junk(next, depth + 1), size: junk(next, depth + 1) }
        : {
            r0: ["r1", "r2", "x"][Math.floor(next() * 3)],
            c0: ["c1", "c2", 3][Math.floor(next() * 3)],
            r1: ["r1", "r2"][Math.floor(next() * 2)],
            c1: junk(next, depth + 1),
          };
    case 5:
      return text(String(next()));
    case 6:
    case 7: {
      const entries: Record<string, unknown> = {};
      const n = Math.floor(next() * 4);
      for (let i = 0; i < n; i++)
        entries[
          [
            "r1",
            "c1",
            "r1:c1",
            "r:r1/fill",
            "c:c1/align",
            "r1:c1/valign",
            "bad key",
            "a:b/c",
            "m1",
            "m2",
          ][Math.floor(next() * 10)]!
        ] = junk(next, depth + 1);
      return map(entries);
    }
    case 8:
      return [junk(next, depth + 1), junk(next, depth + 1)];
    case 9:
      return { $y: "map", entries: junk(next, depth + 1) };
    default: {
      const out: Record<string, unknown> = {};
      out["color"] = junk(next, depth + 1);
      out["width"] = junk(next, depth + 1);
      return out;
    }
  }
}

describe("the reader is total", () => {
  it("never throws on random data, and gives rows, columns and cells it can draw", () => {
    const next = random(48);
    const keys = [
      "rows",
      "cols",
      "cells",
      "format",
      "layout",
      "style",
      "scale",
      "headerRow",
      "border",
      "fill",
      "merges",
      "other",
    ];
    for (let i = 0; i < 3000; i++) {
      const data: Record<string, unknown> = {};
      for (const key of keys) if (next() < 0.6) data[key] = junk(next);
      const model = readTable(data as ElementData, () => {}, NO_SETTINGS);
      for (const line of [...model.rows, ...model.cols]) {
        expect(Number.isFinite(line.size)).toBe(true);
        expect(line.size).toBeGreaterThanOrEqual(0);
      }
      for (const w of columnWidths(model, 100)) expect(Number.isFinite(w)).toBe(true);
      expect(model.scale).toBeGreaterThan(0);
      if (model.border !== null) expect(Number.isFinite(model.border.width)).toBe(true);
      // Merges cover cells there are, two or more, and never overlap.
      model.merges.forEach((m, i) => {
        expect(m.r1 < model.rows.length && m.c1 < model.cols.length).toBe(true);
        expect(m.r1 > m.r0 || m.c1 > m.c0).toBe(true);
        for (const other of model.merges.slice(i + 1))
          expect(overlaps(m, other)).toBe(false);
      });
    }
  });
});

describe("merged cells", () => {
  const lines = (prefix: string, n: number) =>
    map(
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [
          `${prefix}${i}`,
          { order: `a${i}`, size: 1 },
        ]),
      ),
    );

  it("reads a merge between its corners whichever way they are ordered, its cells covered", () => {
    const model = readTable(
      {
        rows: lines("r", 3),
        cols: lines("c", 3),
        cells: map({ "r0:c0": text("top\n"), "r1:c1": text("hidden\n") }),
        merges: map({ m1: { r0: "r1", c0: "c1", r1: "r0", c1: "c0" } }),
      } as ElementData,
      () => {},
    );
    expect(model.merges).toEqual([{ id: "m1", r0: 0, c0: 0, r1: 1, c1: 1 }]);
    expect(isCovered(model, "r1", "c1")).toBe(true);
    expect(isCovered(model, "r0", "c0")).toBe(false);
    expect(anchorOf(model, "r1", "c0")).toEqual({ row: "r0", col: "c0" });
    // The text of a covered cell is not read as its own.
    expect(cellText(model, "r1", "c1").delta).toEqual([]);
    expect(mergeOf(model, "r2", "c2")).toBeNull();
  });

  it("leaves out a merge with a corner gone, one of one cell, and the later of two overlapping", () => {
    const model = readTable(
      {
        rows: lines("r", 3),
        cols: lines("c", 3),
        merges: map({
          m2: { r0: "r0", c0: "c1", r1: "r1", c1: "c2" },
          m1: { r0: "r0", c0: "c0", r1: "r0", c1: "c1" },
          m3: { r0: "gone", c0: "c0", r1: "r2", c1: "c0" },
          m4: { r0: "r2", c0: "c2", r1: "r2", c1: "c2" },
          bad: { r0: "r0" },
        }),
      } as ElementData,
      () => {},
    );
    expect(model.merges.map((m) => m.id)).toEqual(["m1"]);
  });
});
