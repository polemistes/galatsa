// SPDX-License-Identifier: GPL-3.0-or-later

// The list of a map's layers in its panel (MapPanel.svelte,
// docs/adr/0078-layers-colours-and-disputed-areas.md): a table with one row for
// each layer. A row has what every layer has at the same place, a box to turn it
// on and off and its colour, and the rest of its properties under it, in
// advanced mode. A new layer is a new row here, and its name in the messages.

import type { Control } from "@galatsa/extension-api/editing";
import type { BundleKey } from "@galatsa/i18n";
import type { mapMessages } from "./messages/index.ts";
import type { LayerName } from "./model.ts";
import { mapLabel } from "./view.ts";

type MessageKey = BundleKey<typeof mapMessages>;

/** A property of a layer that is not its box or its colour. */
export interface LayerField {
  readonly property: string;
  readonly label: MessageKey;
  readonly control: Control;
  /** For a box to tick, where the property is not true or false: what it is without and with the tick. */
  readonly values?: readonly [off: string, on: string];
  /** Shown in quick mode too, always under the row. */
  readonly quick?: boolean;
}

export interface LayerRow {
  readonly layer: LayerName;
  readonly label: MessageKey;
  /** Offered in quick mode too. */
  readonly quick?: boolean;
  /** Whether it can be turned off (`on`). */
  readonly toggles: boolean;
  /** The property its colour is in, and whether it may be more than a colour. */
  readonly colour?: "fill" | "color";
  readonly fields?: readonly LayerField[];
  /** The program does not draw it yet: not in the list. */
  readonly isToCome?: boolean;
}

/** A share of the colour set's own: from a quarter of it to four times. */
const width: LayerField = {
  property: "width",
  label: "layers.width",
  control: { kind: "range", min: 0.25, max: 4, step: 0.05, percent: true },
};
const dash: LayerField = {
  property: "dash",
  label: "layers.dash",
  control: {
    kind: "select",
    options: [
      { value: "solid", label: mapLabel("layers.dash.solid") },
      { value: "dash", label: mapLabel("layers.dash.dash") },
      { value: "dot", label: mapLabel("layers.dash.dot") },
    ],
  },
};
/** The data has things up to three doublings of the scale beyond those shown (`SPARE_RANKS`). */
const rank: LayerField = {
  property: "rank",
  label: "layers.rank",
  control: { kind: "range", min: -3, max: 3, step: 0.5 },
};
const strength: LayerField = {
  property: "strength",
  label: "layers.strength",
  control: { kind: "range", min: 0, max: 1, step: 0.05, percent: true },
  quick: true,
};

const area = { toggles: true, colour: "fill" } as const;
const line = { toggles: true, colour: "color", fields: [width, dash] } as const;
const ranked = { toggles: true, colour: "color", fields: [width, dash, rank] } as const;

export const LAYER_ROWS: readonly LayerRow[] = [
  { layer: "sea", label: "layer.sea", quick: true, toggles: false, colour: "fill" },
  {
    layer: "land",
    label: "layer.land",
    quick: true,
    toggles: false,
    colour: "fill",
    fields: [
      {
        property: "by",
        label: "layers.by",
        control: { kind: "toggle" },
        values: ["one", "country"],
        quick: true,
      },
    ],
  },
  {
    layer: "heights",
    label: "layer.heights",
    quick: true,
    toggles: true,
    fields: [strength],
    isToCome: true,
  },
  { layer: "forest", label: "layer.forest", quick: true, ...area, isToCome: true },
  { layer: "urban", label: "layer.urban", quick: true, ...area },
  { layer: "ice", label: "layer.ice", quick: true, ...area },
  {
    layer: "relief",
    label: "layer.relief",
    quick: true,
    toggles: true,
    fields: [strength],
    isToCome: true,
  },
  { layer: "lakes", label: "layer.lakes", quick: true, ...area },
  { layer: "rivers", label: "layer.rivers", quick: true, ...ranked },
  { layer: "roads", label: "layer.roads", quick: true, ...ranked },
  { layer: "rail", label: "layer.rail", quick: true, ...ranked },
  { layer: "ferries", label: "layer.ferries", quick: true, ...line },
  { layer: "provinces", label: "layer.provinces", ...line },
  { layer: "borders", label: "layer.borders", quick: true, ...line },
  {
    layer: "disputed",
    label: "layer.disputed",
    toggles: false,
    colour: "color",
    fields: [dash],
  },
  { layer: "coast", label: "layer.coast", ...line },
  { layer: "grid", label: "layer.grid", toggles: true, colour: "color" },
];

/** The rows of a mode. */
export function layerRows(isAdvanced: boolean): readonly LayerRow[] {
  return LAYER_ROWS.filter(({ quick, isToCome }) => !isToCome && (isAdvanced || quick));
}

/** The properties a row has beside its box and its colour, in a mode. */
export function layerFields(row: LayerRow, isAdvanced: boolean): readonly LayerField[] {
  return (row.fields ?? []).filter(({ quick }) => isAdvanced || quick);
}
