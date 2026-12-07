// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The chart's data and how it is read (docs/adr/0050-charts.md). This is
// part of the file format.
//
// | Key            | Value                                                                  | Missing or wrong     |
// | -------------- | ---------------------------------------------------------------------- | -------------------- |
// | `kind`         | `bar`, `line` or `pie`; a kind this version does not know reads as bar | `"bar"`              |
// | `categories`   | Shared map: category id -> `{label, order}`                            | no categories        |
// | `series`       | Shared map: series id -> shared map of `name`, `order`, `color`, `values` | no series         |
// | `title`        | Text over the chart, one line                                          | `""` (none)          |
// | `legend`       | true or false                                                          | true                 |
// | `stacked`      | true or false: bars and lines stand on each other                      | false                |
// | `axisMin`, `axisMax` | The value axis's ends, or null for automatic                     | null                 |
// | `gridlines`    | true or false: lines across at the value axis's steps                  | true                 |
// | `valueLabels`  | true or false: each value written at its bar, point or slice           | false                |
// | `numberFormat` | `{decimal, group, decimals}`: the decimal sign (`.` or `,`), the thousands separator (`""`, `" "`, `.`, `,`) and how many decimals (null: as needed) | `.`, none, null |
// | `style`, `scale` | A text style and its scale, as a text box's (docs/adr/0023)          | body text, 1         |
//
// A series' map: `name` (text), `order` (an order key), `color` (a colour, or
// null for the palette's colour for its place), `values` (shared map:
// category id -> a number, or null for none).
//
// Values of a category that is gone are not read, and every command that
// changes categories removes them. A number too large to keep exactly reads
// as none.
//
// Growth (docs/adr/0005, section 3.2): a kind or a style this version does
// not know is kept and read without a report.

import {
  isValidOrderKey,
  sortOrdered,
  type DataValue,
  type ElementData,
} from "@galatsa/core";
import {
  NO_SETTINGS,
  isColorValue,
  paletteColor,
  resolveColor,
  readPalette,
  type DataReport,
  type DocumentSettings,
  type FillColor,
} from "@galatsa/extension-api";
import {
  isScale,
  readStyle,
  scaledLook,
  styleIdOf,
  type TextLook,
} from "@galatsa/extension-text/view";

export const CHART_EXTENSION = "galatsa.chart";
export const CHART_TYPE = `${CHART_EXTENSION}/chart`;

/** The kinds of chart this version draws. */
export const KINDS = ["bar", "line", "pie"] as const;
export type ChartKind = (typeof KINDS)[number];

/** The decimal signs and thousands separators a number format may have. */
export const DECIMALS = [".", ","] as const;
export const GROUPS = ["", " ", ".", ","] as const;
export type DecimalSign = (typeof DECIMALS)[number];
export type GroupSign = (typeof GROUPS)[number];

/** The most decimals a number format shows: as far as a double's digits are exact for values up to MAX_VALUE. */
export const MAX_DECIMALS = 6;

/**
 * The largest value read: 2^53, past which a double no longer keeps every
 * whole number, so a value typed would not be the value shown.
 */
export const MAX_VALUE = 2 ** 53;

/** The longest label, name or title kept (characters); one line is drawn. */
export const MAX_LABEL = 1000;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export interface NumberFormat {
  readonly decimal: DecimalSign;
  readonly group: GroupSign;
  /** Decimals shown; null: as many as the value needs, up to MAX_DECIMALS. */
  readonly decimals: number | null;
}

export const DEFAULT_NUMBER_FORMAT: NumberFormat = {
  decimal: ".",
  group: "",
  decimals: null,
};

export interface ChartCategory {
  readonly id: string;
  readonly order: string;
  readonly label: string;
}

export interface ChartSeries {
  readonly id: string;
  readonly order: string;
  readonly name: string;
  /** As stored: null for the palette's colour for its place. */
  readonly color: string | null;
  /** The values read, by category id: categories without a number have none. */
  readonly values: ReadonlyMap<string, number>;
}

export interface ChartModel {
  /** As stored (a kind this version does not know is drawn as bars). */
  readonly kind: string;
  readonly categories: readonly ChartCategory[];
  readonly series: readonly ChartSeries[];
  readonly title: string;
  readonly legend: boolean;
  readonly stacked: boolean;
  readonly axisMin: number | null;
  readonly axisMax: number | null;
  readonly gridlines: boolean;
  readonly valueLabels: boolean;
  readonly numberFormat: NumberFormat;
  /** As stored: a style this version does not know reads as body text. */
  readonly style: string;
  readonly scale: number;
  /** The style's look at the scale. */
  readonly look: TextLook;
  /** The document's palette, for the automatic colours. */
  readonly palette: readonly FillColor[];
}

/**
 * The palette's places the automatic colours take, in turn: blue, green,
 * orange, red, purple, yellow, then the dark one. White (place 1) is left
 * out, since it would not show on a white canvas.
 */
export const AUTO_COLORS = [2, 3, 5, 6, 7, 4, 0] as const;

/** The colour of the n-th series (or of a pie's n-th slice) where it sets none. */
export function autoColor(model: Pick<ChartModel, "palette">, n: number): string {
  const place =
    AUTO_COLORS[((n % AUTO_COLORS.length) + AUTO_COLORS.length) % AUTO_COLORS.length]!;
  return model.palette[place] ?? "#2563eb";
}

/**
 * The colour a series is drawn in: its own (a colour of the palette looked
 * up, docs/adr/0059), or the automatic one.
 */
export function seriesColor(model: ChartModel, index: number): string {
  const own = model.series[index]?.color;
  return own == null ? autoColor(model, index) : resolveColor(own, model.palette);
}

/**
 * A series' colour as its field shows it: its own as stored, or the
 * automatic one as the colour of the palette it follows.
 */
export function seriesColorValue(model: ChartModel, index: number): string {
  const own = model.series[index]?.color;
  if (own != null) return own;
  const place =
    AUTO_COLORS[
      ((index % AUTO_COLORS.length) + AUTO_COLORS.length) % AUTO_COLORS.length
    ]!;
  return paletteColor(place);
}

/** The kind the chart is drawn as. */
export function drawnKind(model: Pick<ChartModel, "kind">): ChartKind {
  return (KINDS as readonly string[]).includes(model.kind)
    ? (model.kind as ChartKind)
    : "bar";
}

/** Whether a value can be stored as a chart's number. */
export function isValue(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_VALUE
  );
}

/** Whether a value is a number format as stored. */
export function isNumberFormat(value: unknown): value is NumberFormat {
  if (!isObject(value)) return false;
  const { decimal, group, decimals } = value;
  return (
    (DECIMALS as readonly unknown[]).includes(decimal) &&
    (GROUPS as readonly unknown[]).includes(group) &&
    group !== decimal &&
    (decimals === null ||
      (Number.isInteger(decimals) &&
        (decimals as number) >= 0 &&
        (decimals as number) <= MAX_DECIMALS))
  );
}

/** Whether a string is an id of a category or a series. */
export function isLineId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function own(data: Record<string, unknown>, key: string): DataValue | undefined {
  return Object.hasOwn(data, key) ? (data[key] as DataValue) : undefined;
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

/** A shared map's entries, {} where missing; reported where it is something else. */
function mapAt(
  data: Record<string, unknown>,
  key: string,
  path: string,
  report: DataReport,
): Record<string, unknown> {
  const value = own(data, key);
  if (value === undefined || value === null) return {};
  const entries = mapEntries(value);
  if (entries === null) {
    report(path, "must be a shared map, read as empty");
    return {};
  }
  return entries;
}

function readLabel(value: unknown, path: string, report: DataReport): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") {
    report(path, "must be text, read as empty");
    return "";
  }
  return value.length > MAX_LABEL ? value.slice(0, MAX_LABEL) : value;
}

function readFlag(
  data: Record<string, unknown>,
  key: string,
  fallback: boolean,
  report: DataReport,
): boolean {
  const value = own(data, key);
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  report(key, `must be true or false, read as ${String(fallback)}`);
  return fallback;
}

function readCategories(
  data: Record<string, unknown>,
  report: DataReport,
): ChartCategory[] {
  const out: ChartCategory[] = [];
  for (const [id, value] of Object.entries(
    mapAt(data, "categories", "categories", report),
  )) {
    if (!ID_PATTERN.test(id)) {
      report(`categories.${id}`, "is not an id, left out");
      continue;
    }
    if (
      !isObject(value) ||
      typeof value["order"] !== "string" ||
      !isValidOrderKey(value["order"])
    ) {
      report(`categories.${id}`, "must be {label, order} with an order key, left out");
      continue;
    }
    out.push({
      id,
      order: value["order"],
      label: readLabel(value["label"], `categories.${id}.label`, report),
    });
  }
  return sortOrdered(out);
}

function readSeries(
  data: Record<string, unknown>,
  categories: ReadonlySet<string>,
  report: DataReport,
): ChartSeries[] {
  const out: ChartSeries[] = [];
  for (const [id, value] of Object.entries(mapAt(data, "series", "series", report))) {
    const path = `series.${id}`;
    if (!ID_PATTERN.test(id)) {
      report(path, "is not an id, left out");
      continue;
    }
    const entries = mapEntries(value);
    if (entries === null) {
      report(path, "must be a shared map, left out");
      continue;
    }
    const order = own(entries, "order");
    if (typeof order !== "string" || !isValidOrderKey(order)) {
      report(`${path}.order`, "must be an order key, left out");
      continue;
    }
    const color = own(entries, "color");
    const colorFits = color === undefined || color === null || isColorValue(color);
    if (!colorFits)
      report(`${path}.color`, "must be a colour or null, read as automatic");
    const values = new Map<string, number>();
    for (const [cat, v] of Object.entries(
      mapAt(entries, "values", `${path}.values`, report),
    )) {
      if (!categories.has(cat)) continue;
      if (v === null) continue;
      if (isValue(v)) values.set(cat, v === 0 ? 0 : v);
      else report(`${path}.values.${cat}`, "must be a number or null, read as none");
    }
    out.push({
      id,
      order,
      name: readLabel(own(entries, "name"), `${path}.name`, report),
      color: colorFits && typeof color === "string" ? color.toLowerCase() : null,
      values,
    });
  }
  return sortOrdered(out);
}

function readBound(
  data: Record<string, unknown>,
  key: string,
  report: DataReport,
): number | null {
  const value = own(data, key);
  if (value === undefined || value === null) return null;
  if (isValue(value)) return value;
  report(key, "must be a number or null, read as automatic");
  return null;
}

export function readChart(
  data: ElementData,
  report: DataReport,
  settings: DocumentSettings = NO_SETTINGS,
): ChartModel {
  const d = data as Record<string, unknown>;
  const kind = own(d, "kind");
  const kindFits =
    kind === undefined ||
    kind === null ||
    (typeof kind === "string" && NAME_PATTERN.test(kind));
  if (!kindFits) report("kind", "must be a kind's name, read as bar");
  const categories = readCategories(d, report);
  const series = readSeries(d, new Set(categories.map((c) => c.id)), report);

  const format = own(d, "numberFormat");
  if (format !== undefined && format !== null && !isNumberFormat(format))
    report("numberFormat", "must be {decimal, group, decimals}, read as the default");

  const style = own(d, "style");
  const styleFits =
    style === undefined ||
    style === null ||
    (typeof style === "string" && NAME_PATTERN.test(style));
  if (!styleFits) report("style", "must be a style name, read as body text");
  const styleName = typeof style === "string" && styleFits ? style : "body";
  const scale = own(d, "scale");
  if (scale !== undefined && scale !== null && !isScale(scale))
    report("scale", "must be a number above 0, read as 1");
  const scaleValue = isScale(scale) ? scale : 1;

  return {
    kind: typeof kind === "string" && kindFits ? kind : "bar",
    categories,
    series,
    title: readLabel(own(d, "title"), "title", report),
    legend: readFlag(d, "legend", true, report),
    stacked: readFlag(d, "stacked", false, report),
    axisMin: readBound(d, "axisMin", report),
    axisMax: readBound(d, "axisMax", report),
    gridlines: readFlag(d, "gridlines", true, report),
    valueLabels: readFlag(d, "valueLabels", false, report),
    numberFormat: isNumberFormat(format)
      ? { decimal: format.decimal, group: format.group, decimals: format.decimals }
      : DEFAULT_NUMBER_FORMAT,
    style: styleName,
    scale: scaleValue,
    look: scaledLook(
      readStyle(settings, styleIdOf({ style: styleName }, settings)),
      scaleValue,
    ),
    palette: readPalette((key) => {
      try {
        return settings(key);
      } catch {
        return undefined;
      }
    }),
  };
}

// ---------------------------------------------------------------------------
// Numbers as text
// ---------------------------------------------------------------------------

/** The number format a new chart gets in a language: Norwegian writes 1 234,5, English 1,234.5. */
export function numberFormatFor(locale: string): NumberFormat {
  return /^(nb|nn|no)\b/i.test(locale)
    ? { decimal: ",", group: " ", decimals: null }
    : { decimal: ".", group: ",", decimals: null };
}

/** The decimals a value needs, up to MAX_DECIMALS. */
function neededDecimals(value: number): number {
  for (let n = 0; n < MAX_DECIMALS; n++) {
    const scaled = Math.abs(value) * 10 ** n;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-9 * Math.max(1, scaled)) return n;
  }
  return MAX_DECIMALS;
}

/**
 * A value as the format writes it: the thousands separated from four digits
 * on, the decimal sign, and the decimals given (or the format's, or as many
 * as the value needs).
 */
export function formatNumber(
  value: number,
  format: NumberFormat,
  decimals?: number,
): string {
  if (!Number.isFinite(value)) return "";
  const n = decimals ?? format.decimals ?? neededDecimals(value);
  const fixed = Math.abs(value).toFixed(n);
  const [whole = "0", part] = fixed.split(".");
  let grouped = whole;
  if (format.group !== "" && whole.length > 3) {
    grouped = "";
    for (let i = 0; i < whole.length; i++) {
      if (i > 0 && (whole.length - i) % 3 === 0) grouped += format.group;
      grouped += whole[i];
    }
  }
  const negative = value < 0 && /[1-9]/.test(fixed);
  return `${negative ? "-" : ""}${grouped}${part !== undefined ? format.decimal + part : ""}`;
}

/**
 * A number read from text as a user or a spreadsheet writes it, with the
 * decimal sign given: spaces and the other sign are thousands separators, a
 * minus may be "-" or "−". Null when the text is not a number (empty, words,
 * too large).
 */
export function parseNumber(text: string, decimal: DecimalSign): number | null {
  let s = text.trim().replace(/[\s']/g, "").replace(/−/g, "-");
  if (s === "") return null;
  if (decimal === ",") s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const value = Number(s);
  return isValue(value) ? (value === 0 ? 0 : value) : null;
}
