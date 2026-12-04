// SPDX-License-Identifier: GPL-3.0-or-later

// The chart's shared data as the commands write it (docs/adr/0050-charts.md):
// reading a chart for a command, its shared maps, a new chart's data, and
// tidying the values of categories that are gone.

import {
  keysBetween,
  newId,
  type ElementData,
  type ElementId,
  type Json,
} from "@galatsa/core";
import { dataMap } from "@galatsa/core/ydoc";
import {
  capabilitiesOf,
  documentSettings,
  elementFacts,
  readData,
  typeSettings,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import * as Y from "yjs";
import type { Sheet } from "./sheet.ts";
import { CHART_TYPE, chartView, type ChartModel, type NumberFormat } from "./view.ts";

export function modelOf(ctx: Pick<CommandContext, "doc">, id: ElementId): ChartModel {
  return chartView.read(
    readData(ctx, id),
    chartView.typeVersion,
    () => {},
    typeSettings(chartView, documentSettings(ctx)),
  );
}

/** True if `id` is a chart whose content may be edited. */
export function editableChart(ctx: CommandContext, id: unknown): id is ElementId {
  if (typeof id !== "string") return false;
  try {
    const facts = elementFacts(ctx, id);
    return (
      facts.type === CHART_TYPE &&
      facts.typeVersion <= chartView.typeVersion &&
      capabilitiesOf(ctx, id).editContent
    );
  } catch {
    return false;
  }
}

export interface ChartMaps {
  readonly data: Y.Map<unknown>;
  readonly categories: Y.Map<unknown>;
  readonly series: Y.Map<unknown>;
}

/**
 * The chart's shared maps, made where one is missing (a chart made with
 * keys left out: every key is optional). Only inside an edit, since it may
 * write; null when a key holds something that is not a map.
 */
export function mapsOf(ctx: CommandContext, id: ElementId): ChartMaps | null {
  let data: Y.Map<unknown>;
  try {
    data = dataMap(ctx.doc, id);
  } catch {
    return null;
  }
  const get = (key: string): Y.Map<unknown> | null => {
    const value = data.get(key);
    if (value === undefined || value === null) {
      const made = new Y.Map<unknown>();
      data.set(key, made);
      return made;
    }
    return value instanceof Y.Map ? value : null;
  };
  const categories = get("categories");
  const series = get("series");
  if (!categories || !series) return null;
  return { data, categories, series };
}

/** A series' values map, made where it is missing. Only inside an edit. */
export function valuesOf(series: Y.Map<unknown>): Y.Map<unknown> {
  const value = series.get("values");
  if (value instanceof Y.Map) return value;
  const made = new Y.Map<unknown>();
  series.set("values", made);
  return made;
}

/** A series' shared map, or null. */
export function seriesAt(maps: ChartMaps, id: string): Y.Map<unknown> | null {
  const value = maps.series.get(id);
  return value instanceof Y.Map ? value : null;
}

/** A new series' shared map. */
export function newSeries(
  name: string,
  order: string,
  values: { readonly [category: string]: number },
): Y.Map<unknown> {
  const map = new Y.Map<unknown>();
  map.set("name", name);
  map.set("order", order);
  map.set("color", null);
  const v = new Y.Map<unknown>();
  for (const [cat, value] of Object.entries(values)) v.set(cat, value);
  map.set("values", v);
  return map;
}

/**
 * Removes the values of categories that are gone from every series (a
 * category removed by one user while another typed a value in it). Every
 * command that changes categories calls it, so a chart holds no value it
 * does not show for longer than until its next change of categories.
 */
export function tidy(maps: ChartMaps): void {
  const cats = new Set(maps.categories.keys());
  for (const value of maps.series.values()) {
    if (!(value instanceof Y.Map)) continue;
    const values = value.get("values");
    if (!(values instanceof Y.Map)) continue;
    for (const key of [...values.keys()]) if (!cats.has(key)) values.delete(key);
  }
}

/**
 * Writes a sheet's categories and series into the maps after those there
 * (all of them, where `replace`: the old ones are removed first, with their
 * values). Only inside an edit.
 */
export function writeSheet(maps: ChartMaps, sheet: Sheet, replace: boolean): void {
  if (replace) {
    for (const key of [...maps.categories.keys()]) maps.categories.delete(key);
    for (const key of [...maps.series.keys()]) maps.series.delete(key);
  }
  const last = (map: Y.Map<unknown>): string | null => {
    let top: string | null = null;
    for (const value of map.values()) {
      const order =
        value instanceof Y.Map
          ? value.get("order")
          : value !== null && typeof value === "object"
            ? (value as { order?: unknown }).order
            : undefined;
      if (typeof order === "string" && (top === null || order > top)) top = order;
    }
    return top;
  };
  const catOrders = keysBetween(last(maps.categories), null, sheet.categories.length);
  const catIds = sheet.categories.map((label, i) => {
    const id = newId();
    maps.categories.set(id, { label, order: catOrders[i]! });
    return id;
  });
  const seriesOrders = keysBetween(last(maps.series), null, sheet.series.length);
  sheet.series.forEach((s, j) => {
    const values: Record<string, number> = {};
    s.values.forEach((v, i) => {
      if (v !== null && catIds[i] !== undefined) values[catIds[i]!] = v;
    });
    maps.series.set(newId(), newSeries(s.name, seriesOrders[j]!, values));
  });
}

export interface NewChartOptions {
  readonly kind: string;
  readonly style: string;
  readonly scale: number;
  readonly numberFormat: NumberFormat;
  readonly title?: string;
}

/** A new chart's data, with the sheet's numbers. */
export function newChartData(sheet: Sheet, options: NewChartOptions): ElementData {
  const catOrders = keysBetween(null, null, sheet.categories.length);
  const catIds = sheet.categories.map(() => newId());
  const seriesOrders = keysBetween(null, null, sheet.series.length);
  const map = (entries: Record<string, Json>) => ({ $y: "map", entries });
  const series: Record<string, Json> = {};
  sheet.series.forEach((s, j) => {
    const values: Record<string, Json> = {};
    s.values.forEach((v, i) => {
      if (v !== null) values[catIds[i]!] = v;
    });
    series[newId()] = map({
      name: s.name,
      order: seriesOrders[j]!,
      color: null,
      values: map(values),
    }) as unknown as Json;
  });
  return {
    kind: options.kind,
    categories: map(
      Object.fromEntries(
        sheet.categories.map((label, i) => [catIds[i]!, { label, order: catOrders[i]! }]),
      ),
    ),
    series: map(series),
    title: options.title ?? "",
    legend: true,
    numberFormat: { ...options.numberFormat } as unknown as Json,
    style: options.style,
    scale: options.scale,
  } as ElementData;
}
