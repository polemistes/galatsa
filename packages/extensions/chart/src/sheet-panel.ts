// SPDX-License-Identifier: GPL-3.0-or-later

// What the data sheet shows and does, without Svelte (docs/adr/0050-charts.md),
// so it can be tested in Node: the chart's numbers as the sheet's text, and
// what a field's text changes.

import type { I18n, MessageValues } from "@galatsa/i18n";
import { createSubscriber } from "svelte/reactivity";
import type { ElementId } from "@galatsa/core";
import type { CommandContext } from "@galatsa/extension-api/editing";
import { CHART_COMMANDS } from "./commands.ts";
import { chartLabel, formatNumber, parseNumber, type ChartModel } from "./view.ts";

/**
 * What the editor gives a Svelte panel (`PanelProps` of @galatsa/editor),
 * written out here: this package cannot depend on the editor, since the
 * player draws charts and the editor depends on the player. The editor
 * passes these three to every panel of the Svelte binding.
 */
export interface SheetProps {
  readonly context: CommandContext;
  readonly i18n: I18n;
  focusCanvas(): void;
}

/** A translation that follows the user's choice of language in a Svelte component. */
export function translator(i18n: I18n): (key: string, values?: MessageValues) => string {
  const subscribe = createSubscriber((update) => i18n.subscribe(() => update()));
  return (key, values) => {
    subscribe();
    return i18n.t(key, values);
  };
}

/** A value as the sheet writes it: the chart's decimal sign, no thousands separator, every decimal. */
export function valueText(model: ChartModel, value: number | undefined): string {
  if (value === undefined) return "";
  return formatNumber(value, {
    decimal: model.numberFormat.decimal,
    group: "",
    decimals: null,
  });
}

export interface SheetRow {
  readonly id: string;
  readonly label: string;
  readonly values: readonly string[];
}

/** The chart's numbers as the sheet shows them: a row per category, a column per series. */
export function sheetRows(model: ChartModel): SheetRow[] {
  return model.categories.map((c) => ({
    id: c.id,
    label: c.label,
    values: model.series.map((s) => valueText(model, s.values.get(c.id))),
  }));
}

/**
 * The command a field of the sheet runs for its text, or null when nothing
 * changes; "invalid" when a value's text is not a number. Row 0 is the
 * series' names and column 0 the categories' labels.
 */
export function fieldChange(
  model: ChartModel,
  id: ElementId,
  row: number,
  col: number,
  text: string,
): { readonly command: string; readonly args: unknown } | "invalid" | null {
  if (row === 0 && col === 0) return null;
  if (row === 0) {
    const s = model.series[col - 1];
    if (s === undefined || s.name === text) return null;
    return { command: CHART_COMMANDS.setName, args: { id, series: s.id, name: text } };
  }
  const c = model.categories[row - 1];
  if (c === undefined) return null;
  if (col === 0) {
    if (c.label === text) return null;
    return {
      command: CHART_COMMANDS.setLabel,
      args: { id, category: c.id, label: text },
    };
  }
  const s = model.series[col - 1];
  if (s === undefined) return null;
  const trimmed = text.trim();
  const value = trimmed === "" ? null : parseNumber(trimmed, model.numberFormat.decimal);
  if (trimmed !== "" && value === null) return "invalid";
  const old = s.values.get(c.id);
  if ((old ?? null) === value) return null;
  return {
    command: CHART_COMMANDS.setValue,
    args: { id, series: s.id, category: c.id, value },
  };
}

/** Runs a command of the sheet; a failure is told in the editor's notice, not passed over. */
export function runSheetCommand(
  context: CommandContext,
  i18n: I18n,
  command: string,
  args: unknown,
): boolean {
  try {
    context.run(command, args);
    return true;
  } catch (error) {
    console.error(error);
    const name = command.slice(command.indexOf("/") + 1);
    context.services.notices.show(chartLabel("failed"), {
      action: i18n.t(`galatsa.chart:${name}`).toLowerCase(),
    });
    return false;
  }
}
