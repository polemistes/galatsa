// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-chart: charts, with their editing part
// (docs/adr/0050-charts.md). A chart is bars, lines or a pie of numbers kept
// in the chart itself, typed in its data sheet (a panel under the
// properties), pasted there from a spreadsheet, taken from a CSV file, or
// copied from a table ("Make a chart of the table"). It draws through the
// drawing context like every element type, so the player and every export
// show it. A viewer imports "@galatsa/extension-chart/view".

import {
  defineEditExtension,
  defineElementEditing,
  type EditExtension,
  type FieldDefinition,
  type PanelContent,
} from "@galatsa/extension-api/editing";
import { STYLES, TEXT_EXTENSION, styleOptions, textLabel } from "@galatsa/extension-text";
import { CHART_COMMANDS, COLOR_FIELDS, chartCommands } from "./commands.ts";
import DataSheet from "./DataSheet.svelte";
import { editableChart } from "./data.ts";
import { chartTool } from "./tool.ts";
import {
  CHART_EXTENSION,
  DECIMALS,
  GROUPS,
  KINDS,
  MAX_DECIMALS,
  chartLabel,
  chartView,
  chartViewExtension,
  drawnKind,
  formatNumber,
  seriesColorValue,
  type ChartModel,
} from "./view.ts";

export * from "./view.ts";
export {
  CHART_COMMANDS,
  NEW_CHART_HEIGHT,
  NEW_CHART_WIDTH,
  sampleSheet,
  tableStrings,
  type AddArgs,
  type InsertChartArgs,
  type MoveArgs,
  type PasteArgs,
  type ReplaceArgs,
  type SetValueArgs,
} from "./commands.ts";
export {
  MAX_CATEGORIES,
  MAX_SERIES,
  MAX_VALUES,
  sheetFromGrid,
  trimGrid,
  type Sheet,
} from "./sheet.ts";
export { chartTool } from "./tool.ts";

export const CHART_TOOL = `${CHART_EXTENSION}/chart`;
export const SHEET_PANEL = `${CHART_EXTENSION}/sheet`;

const GROUP_LABELS = {
  "": "group.none",
  " ": "group.space",
  ".": "group.point",
  ",": "group.comma",
} as const;

/** A bound of the value axis as its field shows it: "" for automatic. */
function boundText(model: ChartModel, value: number | null): string {
  return value === null ? "" : formatNumber(value, { ...model.numberFormat, group: "" });
}

const notPie = (m: ChartModel): boolean => drawnKind(m) !== "pie";

const FIELDS: readonly FieldDefinition<ChartModel>[] = [
  {
    key: "kind",
    label: chartLabel("kind"),
    quick: true,
    control: {
      kind: "select",
      options: KINDS.map((value) => ({ value, label: chartLabel(`kind.${value}`) })),
    },
    get: (m) => drawnKind(m),
    command: CHART_COMMANDS.set,
  },
  {
    key: "title",
    label: chartLabel("title"),
    quick: true,
    control: { kind: "text" },
    get: (m) => m.title,
    command: CHART_COMMANDS.set,
  },
  {
    key: "legend",
    label: chartLabel("legend"),
    quick: true,
    control: { kind: "toggle" },
    get: (m) => m.legend,
    command: CHART_COMMANDS.set,
  },
  {
    key: "style",
    label: textLabel("style"),
    quick: true,
    control: {
      kind: "select",
      options: STYLES.map((value) => ({ value, label: textLabel(`style.${value}`) })),
    },
    // The presentation's styles, those the user added too (docs/adr/0057).
    options: styleOptions,
    get: (m) => m.style,
    command: CHART_COMMANDS.set,
  },
  {
    key: "stacked",
    label: chartLabel("stacked"),
    control: { kind: "toggle" },
    get: (m) => m.stacked,
    applies: notPie,
    command: CHART_COMMANDS.set,
  },
  {
    key: "axisMin",
    label: chartLabel("axis-min"),
    section: chartLabel("section.axes"),
    control: { kind: "text" },
    get: (m) => boundText(m, m.axisMin),
    applies: notPie,
    command: CHART_COMMANDS.set,
  },
  {
    key: "axisMax",
    label: chartLabel("axis-max"),
    section: chartLabel("section.axes"),
    control: { kind: "text" },
    get: (m) => boundText(m, m.axisMax),
    applies: notPie,
    command: CHART_COMMANDS.set,
  },
  {
    key: "gridlines",
    label: chartLabel("gridlines"),
    section: chartLabel("section.axes"),
    control: { kind: "toggle" },
    get: (m) => m.gridlines,
    applies: notPie,
    command: CHART_COMMANDS.set,
  },
  {
    key: "valueLabels",
    label: chartLabel("value-labels"),
    section: chartLabel("section.numbers"),
    control: { kind: "toggle" },
    get: (m) => m.valueLabels,
    command: CHART_COMMANDS.set,
  },
  {
    key: "decimal",
    label: chartLabel("decimal"),
    section: chartLabel("section.numbers"),
    control: {
      kind: "select",
      options: DECIMALS.map((value) => ({
        value,
        label: chartLabel(value === "," ? "decimal.comma" : "decimal.point"),
      })),
    },
    get: (m) => m.numberFormat.decimal,
    command: CHART_COMMANDS.set,
  },
  {
    key: "group",
    label: chartLabel("group"),
    section: chartLabel("section.numbers"),
    control: {
      kind: "select",
      options: GROUPS.map((value) => ({ value, label: chartLabel(GROUP_LABELS[value]) })),
    },
    get: (m) => m.numberFormat.group,
    command: CHART_COMMANDS.set,
  },
  {
    key: "decimals",
    label: chartLabel("decimals"),
    section: chartLabel("section.numbers"),
    control: {
      kind: "select",
      options: [
        { value: "auto", label: chartLabel("decimals.auto") },
        ...Array.from({ length: MAX_DECIMALS + 1 }, (_, n) => ({
          value: n,
          label: chartLabel(`decimals.${n as 0 | 1 | 2 | 3 | 4 | 5 | 6}`),
        })),
      ],
    },
    get: (m) => m.numberFormat.decimals ?? "auto",
    command: CHART_COMMANDS.set,
  },
  // A colour for each of the first series (the rest take the palette's in turn).
  ...Array.from({ length: COLOR_FIELDS }, (_, i): FieldDefinition<ChartModel> => ({
    key: `color.${i + 1}`,
    label: chartLabel(`color.${(i + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`),
    section: chartLabel("section.colors"),
    control: { kind: "color" },
    get: (m) => seriesColorValue(m, i),
    applies: (m) => notPie(m) && m.series.length > i,
    command: CHART_COMMANDS.set,
  })),
];

export const chartEditing = defineElementEditing(chartView, {
  properties: FIELDS,
});

/**
 * The data sheet, for the editor's Svelte binding of custom panels. Its
 * props are written out in this package (`SheetProps`), which cannot depend
 * on the editor (the player draws charts, and the editor depends on the
 * player); so the binding's type, which the editor adds, is not known here.
 */
const sheetContent = {
  kind: "custom",
  binding: "svelte",
  view: DataSheet,
} as unknown as PanelContent;

export const chartExtension: EditExtension = defineEditExtension({
  view: chartViewExtension,
  // The text styles' names are the text extension's words.
  dependencies: [{ id: TEXT_EXTENSION }],
  contributes: {
    elementTypes: [chartEditing],
    commands: chartCommands,
    tools: [chartTool(CHART_COMMANDS.insert)],
    panels: [
      {
        // The chart's numbers, under its properties while it is the one selected.
        name: "sheet",
        label: chartLabel("sheet"),
        quick: true,
        location: "side",
        side: "end",
        visible: (ctx) => {
          const ids = ctx.services.selection.get();
          return ids.length === 1 && editableChart(ctx, ids[0]);
        },
        content: sheetContent,
        commands: [
          CHART_COMMANDS.setValue,
          CHART_COMMANDS.setLabel,
          CHART_COMMANDS.setName,
          CHART_COMMANDS.addCategory,
          CHART_COMMANDS.addSeries,
          CHART_COMMANDS.removeCategory,
          CHART_COMMANDS.removeSeries,
          CHART_COMMANDS.moveCategory,
          CHART_COMMANDS.moveSeries,
          CHART_COMMANDS.paste,
          CHART_COMMANDS.replace,
        ],
      },
    ],
  },
});
