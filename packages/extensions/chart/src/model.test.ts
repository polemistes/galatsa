// SPDX-License-Identifier: GPL-3.0-or-later

// The chart's reader and its marks (docs/adr/0050-charts.md): every key
// read, categories and series in order, values of categories that are gone
// left out, total on random JSON; numbers written and read in a format;
// the value axis; and the marks of empty charts, negative values, one
// category, 200 categories and a pie.

import type { ElementData } from "@galatsa/core";
import { NO_SETTINGS, paletteSetting } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_NUMBER_FORMAT,
  MAX_VALUE,
  autoColor,
  chartMarks,
  formatNumber,
  niceStep,
  numberFormatFor,
  parseNumber,
  readChart,
  valueRange,
  type ChartModel,
  type Mark,
} from "./view.ts";

const map = (entries: Record<string, unknown>) => ({ $y: "map", entries });

function chart(extra: Record<string, unknown> = {}): ElementData {
  return {
    kind: "bar",
    categories: map({
      b: { label: "Feb", order: "a1" },
      a: { label: "Jan", order: "a0" },
    }),
    series: map({
      s2: map({
        name: "Oslo",
        order: "a1",
        color: "#FF0000",
        values: map({ a: 3, b: null }),
      }),
      s1: map({
        name: "Bergen",
        order: "a0",
        color: null,
        values: map({ a: 1, b: 2, gone: 9 }),
      }),
    }),
    title: "Regn",
    legend: false,
    stacked: true,
    axisMin: -1,
    axisMax: null,
    gridlines: false,
    valueLabels: true,
    numberFormat: { decimal: ",", group: " ", decimals: 1 },
    style: "subtitle",
    scale: 2,
    ...extra,
  } as unknown as ElementData;
}

function read(
  data: ElementData,
  settings = NO_SETTINGS,
): { model: ChartModel; reports: string[] } {
  const reports: string[] = [];
  const model = readChart(data, (k, m) => reports.push(`${k}: ${m}`), settings);
  return { model, reports };
}

describe("reading a chart", () => {
  it("reads every key, categories and series in order, without reports", () => {
    const { model, reports } = read(chart());
    expect(reports).toEqual([]);
    expect(model.categories.map((c) => c.label)).toEqual(["Jan", "Feb"]);
    expect(model.series.map((s) => s.name)).toEqual(["Bergen", "Oslo"]);
    expect([...model.series[0]!.values]).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
    // None is no value; the colour is kept in lower case.
    expect([...model.series[1]!.values]).toEqual([["a", 3]]);
    expect(model.series[1]!.color).toBe("#ff0000");
    expect(model).toMatchObject({
      title: "Regn",
      legend: false,
      stacked: true,
      axisMin: -1,
      axisMax: null,
      gridlines: false,
      valueLabels: true,
      numberFormat: { decimal: ",", group: " ", decimals: 1 },
      style: "subtitle",
      scale: 2,
    });
    expect(model.look.fontSize).toBe(80);
  });

  it("reads missing keys as their defaults, without reports", () => {
    const { model, reports } = read({});
    expect(reports).toEqual([]);
    expect(model).toMatchObject({
      kind: "bar",
      categories: [],
      series: [],
      title: "",
      legend: true,
      stacked: false,
      axisMin: null,
      axisMax: null,
      gridlines: true,
      valueLabels: false,
      numberFormat: DEFAULT_NUMBER_FORMAT,
      style: "body",
      scale: 1,
    });
  });

  it("keeps a kind it does not know, and draws it as bars", () => {
    const { model, reports } = read(chart({ kind: "radar" }));
    expect(reports).toEqual([]);
    expect(model.kind).toBe("radar");
    expect(chartMarks(model, 600, 400).marks.some((m) => m.kind === "clip")).toBe(true);
  });

  it("reports what does not fit, and reads it as the default", () => {
    const { model, reports } = read(
      chart({
        kind: 3,
        legend: "yes",
        axisMax: Infinity,
        numberFormat: { decimal: ",", group: ",", decimals: 1 },
        series: map({
          s1: map({
            name: 4,
            order: "a0",
            color: "red",
            values: map({ a: "1", b: MAX_VALUE * 4 }),
          }),
          s2: map({ order: "!" }),
          "bad id": map({ order: "a0" }),
        }),
      }),
    );
    expect(reports.sort()).toEqual(
      [
        "axisMax: must be a number or null, read as automatic",
        "kind: must be a kind's name, read as bar",
        "legend: must be true or false, read as true",
        "numberFormat: must be {decimal, group, decimals}, read as the default",
        "series.bad id: is not an id, left out",
        "series.s1.color: must be a colour or null, read as automatic",
        "series.s1.name: must be text, read as empty",
        "series.s1.values.a: must be a number or null, read as none",
        "series.s1.values.b: must be a number or null, read as none",
        "series.s2.order: must be an order key, left out",
      ].sort(),
    );
    expect(model.series).toHaveLength(1);
    expect(model.series[0]!.values.size).toBe(0);
    expect(model.numberFormat).toEqual(DEFAULT_NUMBER_FORMAT);
  });

  it("takes the automatic colours from the document's palette, past white", () => {
    const settings = (key: string) => (key === paletteSetting(2) ? "#ABCDEF" : undefined);
    const { model } = read(chart(), settings);
    expect(autoColor(model, 0)).toBe("#abcdef");
    expect(autoColor(model, 1)).toBe(model.palette[3]);
    expect(Array.from({ length: 7 }, (_, i) => autoColor(model, i))).not.toContain(
      "#ffffff",
    );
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

/** Random JSON, with the chart's own shapes now and then. */
function junk(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * (depth > 3 ? 6 : 11));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return next() < 0.5;
    case 2:
      return [0, -1, 1e308, -0, 0.5, Number.MAX_SAFE_INTEGER, -3.25][
        Math.floor(next() * 7)
      ];
    case 3:
      return ["", "a0", "c1", "s1", "#ffffff", "pie", "line", ",", ".", " ", "__proto__"][
        Math.floor(next() * 11)
      ];
    case 4:
      return next() < 0.5
        ? { label: junk(next, depth + 1), order: junk(next, depth + 1) }
        : {
            decimal: junk(next, depth + 1),
            group: junk(next, depth + 1),
            decimals: junk(next, depth + 1),
          };
    case 5:
      return { $y: "text", delta: [{ insert: String(next()) }] };
    case 6:
    case 7: {
      const entries: Record<string, unknown> = {};
      const n = Math.floor(next() * 5);
      for (let i = 0; i < n; i++)
        entries[
          ["c1", "c2", "s1", "s2", "name", "order", "color", "values", "bad key", "a"][
            Math.floor(next() * 10)
          ]!
        ] = junk(next, depth + 1);
      return map(entries);
    }
    case 8:
      return [junk(next, depth + 1), junk(next, depth + 1)];
    case 9:
      return { $y: "map", entries: junk(next, depth + 1) };
    default:
      return { order: "a" + String(Math.floor(next() * 10)), label: String(next()) };
  }
}

describe("the reader is total", () => {
  it("never throws on random data, and gives a chart it can draw", () => {
    const next = random(50);
    const keys = [
      "kind",
      "categories",
      "series",
      "title",
      "legend",
      "stacked",
      "axisMin",
      "axisMax",
      "gridlines",
      "valueLabels",
      "numberFormat",
      "style",
      "scale",
      "other",
    ];
    for (let i = 0; i < 3000; i++) {
      const data: Record<string, unknown> = {};
      for (const key of keys) if (next() < 0.6) data[key] = junk(next);
      const model = readChart(data as ElementData, () => {}, NO_SETTINGS);
      for (const s of model.series)
        for (const v of s.values.values()) expect(Number.isFinite(v)).toBe(true);
      expect(model.scale).toBeGreaterThan(0);
      // Every mark of it has finite coordinates.
      for (const kind of ["bar", "line", "pie"])
        for (const stacked of [false, true]) {
          const marks = chartMarks({ ...model, kind, stacked }, 500, 300);
          expect(finite(marks.marks)).toBe(true);
        }
    }
  });
});

function finite(marks: readonly Mark[]): boolean {
  return marks.every((m) => {
    if (m.kind === "clip") return finite(m.marks);
    if (m.kind === "line")
      return m.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    return Object.values(m).every((v) => typeof v !== "number" || Number.isFinite(v));
  });
}

describe("numbers as text", () => {
  const nb = numberFormatFor("nb");
  const en = numberFormatFor("en");

  it("are written with the format's signs, the thousands from four digits on", () => {
    expect(formatNumber(1234567.5, nb)).toBe("1 234 567,5");
    expect(formatNumber(1234567.5, en)).toBe("1,234,567.5");
    expect(formatNumber(999, nb)).toBe("999");
    expect(formatNumber(-1234, en)).toBe("-1,234");
    expect(formatNumber(0.1 + 0.2, en)).toBe("0.3");
    expect(formatNumber(2, { ...en, decimals: 2 })).toBe("2.00");
    expect(formatNumber(-0.001, { ...en, decimals: 1 })).toBe("0.0");
    expect(formatNumber(1 / 3, en)).toBe("0.333333");
  });

  it("are read as users and spreadsheets write them", () => {
    expect(parseNumber("1 234,5", ",")).toBe(1234.5);
    expect(parseNumber("1.234,5", ",")).toBe(1234.5);
    expect(parseNumber(" 1 234 ", ",")).toBe(1234);
    expect(parseNumber("−12,5", ",")).toBe(-12.5);
    expect(parseNumber("1,234.5", ".")).toBe(1234.5);
    expect(parseNumber("1e3", ".")).toBe(1000);
    expect(parseNumber("-0", ".")).toBe(0);
    expect(Object.is(parseNumber("-0", "."), -0)).toBe(false);
    for (const t of ["", "abc", "1,2,3", "12%", "1e400", "--1"])
      expect(parseNumber(t, ",")).toBeNull();
  });

  it("a new chart's format follows the language", () => {
    expect(numberFormatFor("nb")).toEqual({ decimal: ",", group: " ", decimals: null });
    expect(numberFormatFor("nn-NO")).toEqual({
      decimal: ",",
      group: " ",
      decimals: null,
    });
    expect(numberFormatFor("en")).toEqual({ decimal: ".", group: ",", decimals: null });
  });
});

describe("the value axis", () => {
  const model = (
    values: (number | null)[][],
    extra: Partial<ChartModel> = {},
  ): ChartModel => {
    const base = read({}).model;
    const categories = values[0]!.map((_, i) => ({
      id: `c${i}`,
      label: `C${i}`,
      order: `a${i}`,
    }));
    const series = values.map((vs, j) => ({
      id: `s${j}`,
      name: `S${j}`,
      order: `a${j}`,
      color: null,
      values: new Map(
        vs.flatMap((v, i) => (v === null ? [] : [[`c${i}`, v] as [string, number]])),
      ),
    }));
    return { ...base, categories, series, ...extra };
  };

  it("steps by 1, 2 or 5 times a power of ten", () => {
    expect(niceStep(0.3)).toBe(0.5);
    expect(niceStep(7)).toBe(10);
    expect(niceStep(1.5)).toBe(2);
    expect(niceStep(1)).toBe(1);
    expect(niceStep(0)).toBe(1);
  });

  it("reaches from 0 to the highest value, rounded out to a step", () => {
    const r = valueRange(model([[3, 7, 12]]), 5);
    expect(r).toMatchObject({ lo: 0, hi: 15, step: 5 });
    expect(r.ticks).toEqual([0, 5, 10, 15]);
  });

  it("takes in negative values, and stacked sums of each sign", () => {
    expect(valueRange(model([[-4, 2]]), 5)).toMatchObject({ lo: -4, hi: 2 });
    const stacked = valueRange(
      model(
        [
          [3, -2],
          [4, -5],
        ],
        { stacked: true },
      ),
      5,
    );
    expect(stacked.hi).toBeGreaterThanOrEqual(7);
    expect(stacked.lo).toBeLessThanOrEqual(-7);
  });

  it("is 0 to 1 with no values or all zero, and keeps ends that are set", () => {
    expect(valueRange(model([[null, null]]), 5)).toMatchObject({ lo: 0, hi: 1 });
    expect(valueRange(model([[0, 0]]), 5)).toMatchObject({ lo: 0, hi: 1 });
    const set = valueRange(model([[3, 7]], { axisMin: 2, axisMax: 8.5 }), 4);
    expect(set).toMatchObject({ lo: 2, hi: 8.5 });
    expect(set.ticks[0]).toBeGreaterThanOrEqual(2);
    // Ends that cross are not used.
    expect(valueRange(model([[3, 7]], { axisMin: 9, axisMax: 1 }), 5)).toMatchObject({
      lo: 0,
      hi: 8,
    });
  });

  it("has steps without the error of adding tenths", () => {
    const r = valueRange(model([[0.3, 0.7]]), 7);
    expect(r.ticks).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
  });
});

describe("the marks", () => {
  const base = read(
    chart({
      stacked: false,
      axisMin: null,
      title: "",
      legend: true,
      valueLabels: false,
      style: "body",
      scale: 1,
    }),
  ).model;
  const texts = (marks: readonly Mark[]): string[] =>
    marks.flatMap((m) =>
      m.kind === "text" ? [m.text] : m.kind === "clip" ? texts(m.marks) : [],
    );
  const inside = (marks: readonly Mark[]): Mark[] =>
    marks.flatMap((m) => (m.kind === "clip" ? [...m.marks] : []));

  it("of an empty chart: the axis from 0 to 1, and no bars", () => {
    const empty = { ...base, categories: [], series: [] };
    const marks = chartMarks(empty, 600, 400);
    expect(marks.ticks[0]).toBe(0);
    expect(marks.ticks[marks.ticks.length - 1]).toBe(1);
    expect(inside(marks.marks)).toEqual([]);
    // A pie with nothing above 0: a ring.
    expect(
      chartMarks({ ...empty, kind: "pie" }, 600, 400).marks.some(
        (m) => m.kind === "ring",
      ),
    ).toBe(true);
  });

  it("of negative values: bars below the zero line", () => {
    const negative = {
      ...base,
      series: [
        {
          ...base.series[0]!,
          values: new Map([
            ["a", -2],
            ["b", 3],
          ]),
        },
      ],
    };
    const marks = chartMarks(negative, 600, 400);
    const bars = inside(marks.marks).filter((m) => m.kind === "rect");
    const zero = marks.marks.find((m) => m.kind === "line" && m.opacity === 0.6);
    expect(bars).toHaveLength(2);
    expect(zero?.kind).toBe("line");
    if (zero?.kind !== "line" || bars[0]!.kind !== "rect" || bars[1]!.kind !== "rect")
      return;
    expect(bars[0]!.y).toBeCloseTo(zero.points[0]!.y);
    expect(bars[1]!.y + bars[1]!.h).toBeCloseTo(zero.points[0]!.y);
  });

  it("of one category: one group, its label in the middle", () => {
    const one = { ...base, categories: [base.categories[0]!] };
    const marks = chartMarks(one, 600, 400);
    const label = marks.marks.find((m) => m.kind === "text" && m.text === "Jan");
    expect(label?.kind === "text" && label.x).toBeCloseTo(
      marks.plot.x + marks.plot.w / 2,
    );
  });

  it("of 200 categories: every few labelled, each in the room of its few", () => {
    const categories = Array.from({ length: 200 }, (_, i) => ({
      id: `c${i}`,
      label: `Kategori ${i + 1}`,
      order: `a${String(i).padStart(3, "0")}`,
    }));
    const many = {
      ...base,
      kind: "line",
      categories,
      series: [
        {
          ...base.series[0]!,
          values: new Map(categories.map((c, i) => [c.id, Math.sin(i)])),
        },
      ],
    };
    const marks = chartMarks(many, 1200, 600);
    expect(marks.labelEvery).toBeGreaterThan(1);
    const labels = marks.marks.filter(
      (m) => m.kind === "text" && m.part.startsWith("cat:"),
    );
    expect(labels.length).toBe(Math.ceil(200 / marks.labelEvery));
    // The clips of two labels next to each other do not overlap.
    const [a, b] = labels;
    if (a?.kind === "text" && b?.kind === "text" && a.clip && b.clip)
      expect(a.clip.x + a.clip.w).toBeLessThanOrEqual(b.clip.x + 1e-9);
    // One line through every point, no dots past DOTS_UP_TO.
    expect(inside(marks.marks).filter((m) => m.kind === "line")).toHaveLength(1);
    expect(inside(marks.marks).some((m) => m.kind === "dot")).toBe(false);
  });

  it("of a pie: a slice for each value above 0, round to a whole turn", () => {
    const pie = {
      ...base,
      kind: "pie",
      series: [
        {
          ...base.series[0]!,
          values: new Map([
            ["a", 1],
            ["b", 3],
          ]),
        },
      ],
    };
    const slices = chartMarks(pie, 600, 400).marks.filter((m) => m.kind === "slice");
    expect(slices).toHaveLength(2);
    if (slices[0]!.kind !== "slice" || slices[1]!.kind !== "slice") return;
    expect(slices[0]!.from).toBeCloseTo(-Math.PI / 2);
    expect(slices[0]!.to - slices[0]!.from).toBeCloseTo(Math.PI / 2);
    expect(slices[1]!.to).toBeCloseTo((3 * Math.PI) / 2);
    // The legend names the categories.
    expect(texts(chartMarks(pie, 600, 400).marks)).toEqual(
      expect.arrayContaining(["Jan", "Feb"]),
    );
  });

  it("write the values over the bars, with the chart's format", () => {
    const labelled = { ...base, valueLabels: true, numberFormat: numberFormatFor("nb") };
    const big = {
      ...labelled,
      series: [{ ...base.series[0]!, values: new Map([["a", 1500.5]]) }],
    };
    const marks = chartMarks(big, 600, 400).marks;
    const value = marks.findIndex((m) => m.kind === "text" && m.text === "1 500,5");
    const bars = marks.findIndex((m) => m.kind === "clip");
    expect(value).toBeGreaterThan(bars);
  });

  it("place no text by its measured width: texts are anchored, and the legend's columns are by length", () => {
    const marks = chartMarks(base, 600, 400).marks;
    for (const m of marks)
      if (m.kind === "text") expect(["left", "center", "right"]).toContain(m.anchor);
    const legend = marks.filter((m) => m.kind === "text" && m.part.startsWith("legend:"));
    expect(legend).toHaveLength(2);
    // Each legend text is clipped to its column.
    for (const m of legend) expect(m.kind === "text" && m.clip !== null).toBe(true);
  });

  it("leave out the legend's entries that do not fit, and say how many show", () => {
    const series = Array.from({ length: 60 }, (_, i) => ({
      ...base.series[0]!,
      id: `s${i}`,
      name: `En lang serie ${i}`,
      order: `a${String(i).padStart(2, "0")}`,
    }));
    const marks = chartMarks({ ...base, series }, 600, 300);
    expect(marks.legendShown).toBeGreaterThan(0);
    expect(marks.legendShown).toBeLessThan(60);
  });
});
