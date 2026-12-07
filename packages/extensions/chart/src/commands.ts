// SPDX-License-Identifier: GPL-3.0-or-later

// The chart's commands (docs/adr/0050-charts.md), one undo step each:
// inserting, the chart's own keys, and the data sheet's changes (a value, a
// label, a name, a colour, a category or a series added, removed or moved,
// cells pasted, the numbers of a CSV file), and a chart made of a table.

import { keyAt, keysBetween, newId, type ElementId, type Json } from "@galatsa/core";
import { edit } from "@galatsa/core/ydoc";
import {
  defineCommand,
  documentSettings,
  elementFacts,
  insertElement,
  isColorValue,
  readData,
  typeSettings,
  updateElementData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import {
  isChoosableStyle,
  isStyleName,
  scaleAt,
  type StyleId,
} from "@galatsa/extension-text";
import {
  TABLE_TYPE,
  cellText,
  tableView,
  type TableModel,
} from "@galatsa/extension-table/view";
import {
  editableChart,
  mapsOf,
  modelOf,
  newChartData,
  newSeries,
  seriesAt,
  tidy,
  valuesOf,
  writeSheet,
  type ChartMaps,
} from "./data.ts";
import {
  MAX_CATEGORIES,
  MAX_SERIES,
  MAX_VALUES,
  sheetFromGrid,
  type Sheet,
  type SheetNames,
} from "./sheet.ts";
import {
  CHART_EXTENSION,
  CHART_TYPE,
  DECIMALS,
  GROUPS,
  KINDS,
  MAX_DECIMALS,
  MAX_LABEL,
  chartLabel,
  chartView,
  isValue,
  numberFormatFor,
  parseNumber,
  type ChartModel,
  type NumberFormat,
} from "./view.ts";

export const CHART_COMMANDS = {
  insert: `${CHART_EXTENSION}/insert`,
  set: `${CHART_EXTENSION}/set`,
  setValue: `${CHART_EXTENSION}/set-value`,
  setLabel: `${CHART_EXTENSION}/set-label`,
  setName: `${CHART_EXTENSION}/set-name`,
  addCategory: `${CHART_EXTENSION}/add-category`,
  addSeries: `${CHART_EXTENSION}/add-series`,
  removeCategory: `${CHART_EXTENSION}/remove-category`,
  removeSeries: `${CHART_EXTENSION}/remove-series`,
  moveCategory: `${CHART_EXTENSION}/move-category`,
  moveSeries: `${CHART_EXTENSION}/move-series`,
  paste: `${CHART_EXTENSION}/paste`,
  replace: `${CHART_EXTENSION}/replace`,
  fromTable: `${CHART_EXTENSION}/from-table`,
} as const;

/** Width and height of a new chart, in font sizes of its text. */
export const NEW_CHART_WIDTH = 24;
export const NEW_CHART_HEIGHT = 15;

/** The most series that have a colour field of their own in the properties panel. */
export const COLOR_FIELDS = 8;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Default names in the user's language. */
export function sheetNames(ctx: CommandContext): SheetNames {
  const t = ctx.services.language;
  return {
    category: (n) => t.t(chartLabel("default.category"), { n }),
    series: (n) => t.t(chartLabel("default.series"), { n }),
  };
}

/** The numbers of a new chart: three categories and two series, as a spreadsheet's first chart has. */
export function sampleSheet(names: SheetNames): Sheet {
  return {
    categories: [names.category(1), names.category(2), names.category(3)],
    series: [
      { name: names.series(1), values: [4, 2.5, 3.5] },
      { name: names.series(2), values: [2.4, 4.4, 1.8] },
    ],
    truncated: false,
  };
}

function isGrid(value: unknown): value is readonly (readonly string[])[] {
  if (!Array.isArray(value) || value.length > MAX_CATEGORIES * 10) return false;
  let count = 0;
  for (const row of value) {
    if (!Array.isArray(row) || !row.every((c) => typeof c === "string")) return false;
    count += row.length;
    if (count > MAX_VALUES * 10) return false;
  }
  return true;
}

function isSheet(value: unknown): value is Sheet {
  if (!isRecord(value)) return false;
  const { categories, series } = value;
  if (!Array.isArray(categories) || !Array.isArray(series)) return false;
  if (categories.length > MAX_CATEGORIES || series.length > MAX_SERIES) return false;
  if (categories.length * series.length > MAX_VALUES) return false;
  if (!categories.every((c) => typeof c === "string" && c.length <= MAX_LABEL))
    return false;
  return series.every(
    (s: unknown) =>
      isRecord(s) &&
      typeof s["name"] === "string" &&
      s["name"].length <= MAX_LABEL &&
      Array.isArray(s["values"]) &&
      s["values"].length <= categories.length &&
      s["values"].every((v: unknown) => v === null || isValue(v)),
  );
}

/** A chart given by `id` in the arguments, with its model; null when it cannot be edited. */
function target(
  ctx: CommandContext,
  args: unknown,
): { id: ElementId; a: Record<string, unknown>; model: ChartModel } | null {
  if (!isRecord(args) || !editableChart(ctx, args["id"])) return null;
  const id = args["id"];
  return { id, a: args, model: modelOf(ctx, id) };
}

/** Runs a write on the chart's shared maps, in one transaction. */
function write(ctx: CommandContext, id: ElementId, f: (maps: ChartMaps) => void): void {
  edit(ctx.doc, () => {
    const maps = mapsOf(ctx, id);
    if (maps === null) throw new Error(`Chart ${id} has data that is not shared maps`);
    f(maps);
  });
}

function hasCategory(model: ChartModel, id: unknown): id is string {
  return typeof id === "string" && model.categories.some((c) => c.id === id);
}

function hasSeries(model: ChartModel, id: unknown): id is string {
  return typeof id === "string" && model.series.some((s) => s.id === id);
}

function isLabel(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_LABEL;
}

// ---------------------------------------------------------------------------
// Inserting
// ---------------------------------------------------------------------------

export interface InsertChartArgs {
  /** Top-left corner of the box, in the parent's space (default: the middle of the view). */
  readonly x?: number;
  readonly y?: number;
  /** Size of the box; default NEW_CHART_WIDTH by NEW_CHART_HEIGHT font sizes. */
  readonly w?: number;
  readonly h?: number;
  readonly kind?: string;
  /** Default body text. */
  readonly style?: StyleId;
  /** Default from the zoom (`scaleAt`). */
  readonly scale?: number;
  readonly parent?: ElementId | null;
  /** The numbers; default three categories and two series of sample values. */
  readonly sheet?: Sheet;
  readonly title?: string;
}

function readInsert(args: unknown): InsertChartArgs | null {
  if (args === undefined) return {};
  if (!isRecord(args)) return null;
  const finite = (v: unknown): boolean =>
    v === undefined || (typeof v === "number" && Number.isFinite(v));
  if (!finite(args["x"]) || !finite(args["y"])) return null;
  const positive = (v: unknown): boolean =>
    v === undefined || (typeof v === "number" && Number.isFinite(v) && v > 0);
  if (!positive(args["w"]) || !positive(args["h"]) || !positive(args["scale"]))
    return null;
  if (args["kind"] !== undefined && !(KINDS as readonly unknown[]).includes(args["kind"]))
    return null;
  if (args["style"] !== undefined && !isStyleName(args["style"])) return null;
  const parent = args["parent"];
  if (parent !== undefined && parent !== null && typeof parent !== "string") return null;
  if (args["sheet"] !== undefined && !isSheet(args["sheet"])) return null;
  if (args["title"] !== undefined && !isLabel(args["title"])) return null;
  return args as InsertChartArgs;
}

function insertChart(ctx: CommandContext, a: InsertChartArgs): ElementId {
  const scale = a.scale ?? scaleAt(ctx.services.camera.get().zoom);
  const style = a.style ?? "body";
  const look = chartView.read(
    { style, scale },
    chartView.typeVersion,
    () => {},
    typeSettings(chartView, documentSettings(ctx)),
  ).look;
  const w = a.w ?? look.fontSize * NEW_CHART_WIDTH;
  const h = a.h ?? look.fontSize * NEW_CHART_HEIGHT;
  const view = ctx.services.camera.viewport();
  return insertElement(ctx, {
    type: CHART_TYPE,
    parent: a.parent ?? null,
    x: a.x ?? view.x + view.w / 2 - w / 2,
    y: a.y ?? view.y + view.h / 2 - h / 2,
    size: { w, h },
    data: newChartData(a.sheet ?? sampleSheet(sheetNames(ctx)), {
      kind: a.kind ?? "bar",
      style,
      scale,
      numberFormat: numberFormatFor(ctx.services.language.locale()),
      ...(a.title !== undefined ? { title: a.title } : {}),
    }),
  });
}

const insert = defineCommand<unknown, ElementId>({
  name: "insert",
  label: chartLabel("insert"),
  undoLabel: chartLabel("insert.step"),
  quick: true,
  canvas: {
    group: "insert",
    args(place): InsertChartArgs {
      return {
        x: place.local.x,
        y: place.local.y,
        scale: scaleAt(place.zoom),
        parent: place.frame,
      };
    },
  },
  enabled(ctx, args) {
    const a = readInsert(args);
    return (
      a !== null &&
      (a.style === undefined || isChoosableStyle(documentSettings(ctx), a.style))
    );
  },
  execute: (ctx, args) => insertChart(ctx, readInsert(args)!),
});

// ---------------------------------------------------------------------------
// The chart's own keys (the properties panel's fields)
// ---------------------------------------------------------------------------

/** A number from a field: a number, or text in the chart's format; "" and null for automatic. */
function boundOf(value: unknown, format: NumberFormat): number | null | undefined {
  if (value === null || value === "") return null;
  if (typeof value === "number") return isValue(value) ? value : undefined;
  if (typeof value === "string") {
    if (value.trim() === "") return null;
    return parseNumber(value, format.decimal) ?? undefined;
  }
  return undefined;
}

/** The series a colour field is for (`color.1` is the first), or null. */
function colorIndex(key: string): number | null {
  const m = /^color\.([1-9][0-9]*)$/.exec(key);
  if (m === null) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= COLOR_FIELDS ? n - 1 : null;
}

/** What a field's change writes into a chart's data: plain keys, or null when it does not fit. */
function fieldWrite(
  model: ChartModel,
  key: string,
  value: unknown,
): { readonly [key: string]: Json } | null {
  const nf = model.numberFormat;
  switch (key) {
    case "kind":
      return (KINDS as readonly unknown[]).includes(value)
        ? { kind: value as string }
        : null;
    case "title":
      return isLabel(value) ? { title: value } : null;
    case "legend":
    case "stacked":
    case "gridlines":
    case "valueLabels":
      return typeof value === "boolean" ? { [key]: value } : null;
    case "axisMin":
    case "axisMax": {
      const v = boundOf(value, nf);
      return v === undefined ? null : { [key]: v };
    }
    case "style":
      // Whether the document has the style is asked by the command (readSet).
      return isStyleName(value) ? { style: value } : null;
    case "decimal": {
      if (!(DECIMALS as readonly unknown[]).includes(value)) return null;
      const decimal = value as NumberFormat["decimal"];
      // The thousands separator cannot be the decimal sign: it gives way.
      const group = nf.group === decimal ? (decimal === "," ? " " : ",") : nf.group;
      return { numberFormat: { decimal, group, decimals: nf.decimals } };
    }
    case "group":
      return (GROUPS as readonly unknown[]).includes(value) && value !== nf.decimal
        ? {
            numberFormat: {
              decimal: nf.decimal,
              group: value as string,
              decimals: nf.decimals,
            },
          }
        : null;
    case "decimals": {
      const decimals =
        value === "auto"
          ? null
          : Number.isInteger(value) &&
              (value as number) >= 0 &&
              (value as number) <= MAX_DECIMALS
            ? (value as number)
            : undefined;
      return decimals === undefined
        ? null
        : { numberFormat: { decimal: nf.decimal, group: nf.group, decimals } };
    }
    default:
      return null;
  }
}

function readSet(
  ctx: CommandContext,
  args: unknown,
): { ids: ElementId[]; key: string; value: unknown } | null {
  if (!isRecord(args) || typeof args["key"] !== "string" || !Array.isArray(args["ids"]))
    return null;
  const ids = args["ids"] as unknown[];
  if (ids.length === 0 || !ids.every((id) => editableChart(ctx, id))) return null;
  const key = args["key"];
  const value = args["value"];
  if (key === "style" && !isChoosableStyle(documentSettings(ctx), value)) return null;
  for (const id of ids as ElementId[]) {
    const model = modelOf(ctx, id);
    const color = colorIndex(key);
    if (color !== null) {
      if (!isColorValue(value) || model.series[color] === undefined) return null;
    } else if (fieldWrite(model, key, value) === null) return null;
  }
  return { ids: ids as ElementId[], key, value };
}

const set = defineCommand<unknown, void>({
  name: "set",
  label: chartLabel("set"),
  undoLabel: chartLabel("set.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => readSet(ctx, args) !== null,
  execute(ctx, args) {
    const { ids, key, value } = readSet(ctx, args)!;
    const color = colorIndex(key);
    for (const id of ids) {
      const model = modelOf(ctx, id);
      if (color !== null) {
        const sid = model.series[color]!.id;
        write(ctx, id, (maps) =>
          seriesAt(maps, sid)?.set("color", (value as string).toLowerCase()),
        );
      } else updateElementData(ctx, id, fieldWrite(model, key, value)!);
    }
  },
});

// ---------------------------------------------------------------------------
// The data sheet
// ---------------------------------------------------------------------------

/** Arguments of set-value: a series, a category, and a number or null for none. */
export interface SetValueArgs {
  readonly id: ElementId;
  readonly series: string;
  readonly category: string;
  readonly value: number | null;
}

const setValue = defineCommand<unknown, void>({
  name: "set-value",
  label: chartLabel("set-value"),
  undoLabel: chartLabel("set-value.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    if (t === null) return false;
    const { a, model } = t;
    return (
      hasSeries(model, a["series"]) &&
      hasCategory(model, a["category"]) &&
      (a["value"] === null || isValue(a["value"]))
    );
  },
  execute(ctx, args) {
    const { id, a } = target(ctx, args)!;
    const value = a["value"] as number | null;
    write(ctx, id, (maps) => {
      const values = valuesOf(seriesAt(maps, a["series"] as string)!);
      // None is no entry: nothing is kept that is not shown.
      if (value === null) values.delete(a["category"] as string);
      else values.set(a["category"] as string, value === 0 ? 0 : value);
    });
  },
});

const setLabel = defineCommand<unknown, void>({
  name: "set-label",
  label: chartLabel("set-label"),
  undoLabel: chartLabel("set-label.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    return t !== null && hasCategory(t.model, t.a["category"]) && isLabel(t.a["label"]);
  },
  execute(ctx, args) {
    const { id, a, model } = target(ctx, args)!;
    const cat = model.categories.find((c) => c.id === a["category"])!;
    write(ctx, id, (maps) =>
      maps.categories.set(cat.id, { label: a["label"] as string, order: cat.order }),
    );
  },
});

const setName = defineCommand<unknown, void>({
  name: "set-name",
  label: chartLabel("set-name"),
  undoLabel: chartLabel("set-name.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    return t !== null && hasSeries(t.model, t.a["series"]) && isLabel(t.a["name"]);
  },
  execute(ctx, args) {
    const { id, a } = target(ctx, args)!;
    write(ctx, id, (maps) =>
      seriesAt(maps, a["series"] as string)!.set("name", a["name"]),
    );
  },
});

/** Where a category or series is added: after one (null: first), or at the end. */
function addIndex(lines: readonly { id: string }[], after: unknown): number | null {
  if (after === undefined) return lines.length;
  if (after === null) return 0;
  const i = lines.findIndex((l) => l.id === after);
  return i < 0 ? null : i + 1;
}

/** Arguments of add-category and add-series: after which (null: first; default: last), and a label. */
export interface AddArgs {
  readonly id: ElementId;
  readonly after?: string | null;
  readonly label?: string;
}

const addCategory = defineCommand<unknown, string>({
  name: "add-category",
  label: chartLabel("add-category"),
  undoLabel: chartLabel("add-category.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    if (t === null) return false;
    const { a, model } = t;
    return (
      addIndex(model.categories, a["after"]) !== null &&
      (a["label"] === undefined || isLabel(a["label"])) &&
      model.categories.length < MAX_CATEGORIES &&
      (model.categories.length + 1) * Math.max(1, model.series.length) <= MAX_VALUES
    );
  },
  execute(ctx, args) {
    const { id, a, model } = target(ctx, args)!;
    const index = addIndex(model.categories, a["after"])!;
    const cat = newId();
    const label =
      (a["label"] as string | undefined) ??
      sheetNames(ctx).category(model.categories.length + 1);
    write(ctx, id, (maps) => {
      maps.categories.set(cat, { label, order: keyAt(model.categories, index) });
      tidy(maps);
    });
    return cat;
  },
});

const addSeries = defineCommand<unknown, string>({
  name: "add-series",
  label: chartLabel("add-series"),
  undoLabel: chartLabel("add-series.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    if (t === null) return false;
    const { a, model } = t;
    return (
      addIndex(model.series, a["after"]) !== null &&
      (a["label"] === undefined || isLabel(a["label"])) &&
      model.series.length < MAX_SERIES &&
      Math.max(1, model.categories.length) * (model.series.length + 1) <= MAX_VALUES
    );
  },
  execute(ctx, args) {
    const { id, a, model } = target(ctx, args)!;
    const index = addIndex(model.series, a["after"])!;
    const sid = newId();
    const name =
      (a["label"] as string | undefined) ??
      sheetNames(ctx).series(model.series.length + 1);
    write(ctx, id, (maps) =>
      maps.series.set(sid, newSeries(name, keyAt(model.series, index), {})),
    );
    return sid;
  },
});

const removeCategory = defineCommand<unknown, void>({
  name: "remove-category",
  label: chartLabel("remove-category"),
  undoLabel: chartLabel("remove-category.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    return t !== null && hasCategory(t.model, t.a["category"]);
  },
  execute(ctx, args) {
    const { id, a } = target(ctx, args)!;
    write(ctx, id, (maps) => {
      maps.categories.delete(a["category"] as string);
      // Its values go with it, in the same step (no hidden content).
      tidy(maps);
    });
  },
});

const removeSeries = defineCommand<unknown, void>({
  name: "remove-series",
  label: chartLabel("remove-series"),
  undoLabel: chartLabel("remove-series.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    return t !== null && hasSeries(t.model, t.a["series"]);
  },
  execute(ctx, args) {
    const { id, a } = target(ctx, args)!;
    write(ctx, id, (maps) => maps.series.delete(a["series"] as string));
  },
});

/** Arguments of move-category and move-series: which, and its index after the move. */
export interface MoveArgs {
  readonly id: ElementId;
  readonly category?: string;
  readonly series?: string;
  readonly to: number;
}

function moveCommand(kind: "category" | "series") {
  const lines = (m: ChartModel) => (kind === "category" ? m.categories : m.series);
  return defineCommand<unknown, void>({
    name: `move-${kind}`,
    label: chartLabel(`move-${kind}`),
    undoLabel: chartLabel(`move-${kind}.step`),
    quick: true,
    internal: true,
    enabled(ctx, args) {
      const t = target(ctx, args);
      if (t === null) return false;
      const all = lines(t.model);
      const from = all.findIndex((l) => l.id === t.a[kind]);
      const to = t.a["to"];
      return (
        from >= 0 &&
        Number.isInteger(to) &&
        (to as number) >= 0 &&
        Math.min(to as number, all.length - 1) !== from
      );
    },
    execute(ctx, args) {
      const { id, a, model } = target(ctx, args)!;
      const which = a[kind] as string;
      const others = lines(model).filter((l) => l.id !== which);
      const order = keyAt(others, Math.min(a["to"] as number, others.length));
      write(ctx, id, (maps) => {
        if (kind === "category") {
          const cat = model.categories.find((c) => c.id === which)!;
          maps.categories.set(which, { label: cat.label, order });
        } else seriesAt(maps, which)!.set("order", order);
      });
    },
  });
}

/**
 * Arguments of paste: cells copied in a spreadsheet, put in the data sheet
 * from a cell on. The sheet's row 0 is the series' names and its column 0
 * the categories' labels; the values are from row 1 and column 1. The
 * chart grows by categories and series where the cells reach past it.
 */
export interface PasteArgs {
  readonly id: ElementId;
  readonly row: number;
  readonly col: number;
  readonly cells: readonly (readonly string[])[];
}

function pasteSize(model: ChartModel, a: Record<string, unknown>) {
  const cells = a["cells"] as readonly (readonly string[])[];
  const width = cells.reduce((n, row) => Math.max(n, row.length), 0);
  const row = a["row"] as number;
  const col = a["col"] as number;
  const cats = Math.max(model.categories.length, row - 1 + cells.length);
  const series = Math.max(model.series.length, col - 1 + width);
  return { cells, row, col, cats, series };
}

const paste = defineCommand<unknown, void>({
  name: "paste",
  label: chartLabel("paste"),
  undoLabel: chartLabel("paste.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    if (t === null) return false;
    const { a, model } = t;
    const index = (v: unknown, max: number) =>
      Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
    if (
      !index(a["row"], model.categories.length) ||
      !index(a["col"], model.series.length)
    )
      return false;
    if (!isGrid(a["cells"]) || a["cells"].length === 0) return false;
    const { cats, series } = pasteSize(model, a);
    return cats <= MAX_CATEGORIES && series <= MAX_SERIES && cats * series <= MAX_VALUES;
  },
  execute(ctx, args) {
    const { id, a, model } = target(ctx, args)!;
    const { cells, row, col, cats, series } = pasteSize(model, a);
    const names = sheetNames(ctx);
    const decimal = model.numberFormat.decimal;
    write(ctx, id, (maps) => {
      // The categories and series the cells reach past the chart's, at the end.
      const catIds = model.categories.map((c) => c.id);
      const catOrders = keysBetween(
        model.categories[model.categories.length - 1]?.order ?? null,
        null,
        Math.max(0, cats - catIds.length),
      );
      const orders = new Map(model.categories.map((c) => [c.id, c.order]));
      for (const order of catOrders) {
        const cid = newId();
        maps.categories.set(cid, { label: names.category(catIds.length + 1), order });
        orders.set(cid, order);
        catIds.push(cid);
      }
      const seriesIds = model.series.map((s) => s.id);
      const seriesOrders = keysBetween(
        model.series[model.series.length - 1]?.order ?? null,
        null,
        Math.max(0, series - seriesIds.length),
      );
      for (const order of seriesOrders) {
        const sid = newId();
        maps.series.set(sid, newSeries(names.series(seriesIds.length + 1), order, {}));
        seriesIds.push(sid);
      }
      cells.forEach((cellsRow, i) => {
        const r = row + i;
        cellsRow.forEach((text, j) => {
          const c = col + j;
          const value = text.trim();
          if (r === 0 && c === 0) return;
          if (r === 0) {
            seriesAt(maps, seriesIds[c - 1]!)?.set("name", value.slice(0, MAX_LABEL));
            return;
          }
          const cat = catIds[r - 1]!;
          if (c === 0) {
            maps.categories.set(cat, {
              label: value.slice(0, MAX_LABEL),
              order: orders.get(cat)!,
            });
            return;
          }
          const s = seriesAt(maps, seriesIds[c - 1]!);
          if (s === null) return;
          const v = parseNumber(value, decimal);
          if (v === null) valuesOf(s).delete(cat);
          else valuesOf(s).set(cat, v);
        });
      });
      tidy(maps);
    });
  },
});

/** Arguments of replace: a grid of text, read as `sheetFromGrid` reads it (a CSV file). */
export interface ReplaceArgs {
  readonly id: ElementId;
  readonly cells: readonly (readonly string[])[];
}

const replace = defineCommand<unknown, void>({
  name: "replace",
  label: chartLabel("replace"),
  undoLabel: chartLabel("replace.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const t = target(ctx, args);
    return t !== null && isGrid(t.a["cells"]);
  },
  execute(ctx, args) {
    const { id, a, model } = target(ctx, args)!;
    const sheet = sheetFromGrid(
      a["cells"] as readonly (readonly string[])[],
      model.numberFormat.decimal,
      sheetNames(ctx),
    );
    if (sheet.series.length === 0 || sheet.categories.length === 0) {
      ctx.services.notices.show(chartLabel("csv.empty"));
      return;
    }
    if (sheet.truncated)
      ctx.services.notices.show(chartLabel("cut"), { count: MAX_VALUES });
    write(ctx, id, (maps) => writeSheet(maps, sheet, true));
  },
});

// ---------------------------------------------------------------------------
// A chart of a table
// ---------------------------------------------------------------------------

/** The plain text of a table's cells, row by row. */
export function tableStrings(model: TableModel): string[][] {
  return model.rows.map((row) =>
    model.cols.map((col) => {
      let out = "";
      for (const run of cellText(model, row.id, col.id).delta)
        if (typeof run.insert === "string") out += run.insert;
      return out.replace(/\n$/, "").replace(/\n/g, " ");
    }),
  );
}

/** The one table selected (or given), or null. */
function oneTable(ctx: CommandContext, args: unknown): ElementId | null {
  const given =
    isRecord(args) && Array.isArray(args["ids"]) ? (args["ids"] as unknown[]) : null;
  const ids = given ?? ctx.services.selection.get();
  const id = ids[0];
  if (ids.length !== 1 || typeof id !== "string") return null;
  try {
    return elementFacts(ctx, id).type === TABLE_TYPE &&
      ctx.extensions.elementType(TABLE_TYPE)
      ? id
      : null;
  } catch {
    return null;
  }
}

const fromTable = defineCommand<{ readonly ids?: readonly ElementId[] }, ElementId>({
  name: "from-table",
  label: chartLabel("from-table"),
  undoLabel: chartLabel("from-table.step"),
  icon: "chart",
  quick: true,
  selectionMenu: { group: "table" },
  visible: (ctx) => oneTable(ctx, undefined) !== null,
  enabled: (ctx, args) => oneTable(ctx, args) !== null,
  execute(ctx, args) {
    const id = oneTable(ctx, args)!;
    const table = tableView.read(
      readData(ctx, id),
      tableView.typeVersion,
      () => {},
      typeSettings(tableView, documentSettings(ctx)),
    );
    const decimal = numberFormatFor(ctx.services.language.locale()).decimal;
    const sheet = sheetFromGrid(tableStrings(table), decimal, sheetNames(ctx));
    if (sheet.truncated)
      ctx.services.notices.show(chartLabel("cut"), { count: MAX_VALUES });
    const place = ctx.services.scene.placement(id)!;
    const scale = table.scale;
    const look = chartView.read(
      { style: "body", scale },
      chartView.typeVersion,
      () => {},
      typeSettings(chartView, documentSettings(ctx)),
    ).look;
    // Beside the table, as tall as a new chart, in the same frame.
    const chart = insertChart(ctx, {
      x: place.x + place.w + look.fontSize * 2,
      y: place.y,
      scale,
      parent: place.parent,
      sheet,
    });
    ctx.services.selection.set([chart]);
    return chart;
  },
});

export const chartCommands = [
  insert,
  set,
  setValue,
  setLabel,
  setName,
  addCategory,
  addSeries,
  removeCategory,
  removeSeries,
  moveCommand("category"),
  moveCommand("series"),
  paste,
  replace,
  fromTable,
];
