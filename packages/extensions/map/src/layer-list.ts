// SPDX-License-Identifier: GPL-3.0-or-later

// The list of a map's layers in its panel (MapPanel.svelte,
// docs/adr/0078-layers-colours-and-disputed-areas.md): a table with one row for
// each layer. A row has what every layer has at the same place, a box to turn it
// on and off and its colour, and the rest of its properties under it, in
// advanced mode. A new layer is a new row here, and its name in the messages.

import type { Label } from "@galatsa/extension-api";
import type { Control } from "@galatsa/extension-api/editing";
import type { LayerName } from "./model.ts";
import { mapLabel } from "./view.ts";

/** A property of a layer that is not its box or its colour. */
export interface LayerField {
  readonly property: string;
  readonly label: Label;
  readonly control: Control;
  /** For a box to tick, where the property is not true or false: what it is without and with the tick. */
  readonly values?: readonly [off: string, on: string];
  /** Shown in quick mode too, under the row for as long as the layer is on. */
  readonly quick?: boolean;
}

export interface LayerRow {
  readonly layer: LayerName;
  readonly label: Label;
  /** Offered in quick mode too. */
  readonly quick?: boolean;
  /** Whether it can be turned off (`on`). */
  readonly toggles: boolean;
  /** The property its colour is in, and whether it may be more than a colour. */
  readonly colour?: "fill" | "color";
  /** Its colour is offered in advanced mode only. */
  readonly hasQuietColour?: boolean;
  readonly fields?: readonly LayerField[];
}

/** A share of the colour set's own: from a quarter of it to four times. */
const width: LayerField = {
  property: "width",
  label: mapLabel("layers.width"),
  control: { kind: "range", min: 0.25, max: 4, step: 0.05, percent: true },
};
const dash: LayerField = {
  property: "dash",
  label: mapLabel("layers.dash"),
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
  label: mapLabel("layers.rank"),
  control: { kind: "range", min: -3, max: 3, step: 0.5 },
};
const strength: LayerField = {
  property: "strength",
  label: mapLabel("layers.strength"),
  control: { kind: "range", min: 0, max: 1, step: 0.05, percent: true },
};

/** Where a note stands (notes.ts): away from what the user has put in one of the corners. */
const corner: LayerField = {
  property: "corner",
  label: mapLabel("layers.corner"),
  control: {
    kind: "select",
    options: [
      { value: "se", label: mapLabel("layers.corner.se") },
      { value: "sw", label: mapLabel("layers.corner.sw") },
      { value: "ne", label: mapLabel("layers.corner.ne") },
      { value: "nw", label: mapLabel("layers.corner.nw") },
    ],
  },
};

const area = { toggles: true, colour: "fill" } as const;
const line = { toggles: true, colour: "color", fields: [width, dash] } as const;
const note = {
  toggles: true,
  colour: "color",
  hasQuietColour: true,
  fields: [corner],
} as const;
const ranked = { toggles: true, colour: "color", fields: [width, dash, rank] } as const;

export const LAYER_ROWS: readonly LayerRow[] = [
  {
    layer: "sea",
    label: mapLabel("layer.sea"),
    quick: true,
    toggles: false,
    colour: "fill",
  },
  {
    layer: "land",
    label: mapLabel("layer.land"),
    quick: true,
    toggles: false,
    colour: "fill",
    fields: [
      {
        property: "by",
        label: mapLabel("layers.by"),
        control: { kind: "toggle" },
        values: ["one", "country"],
        quick: true,
      },
    ],
  },
  {
    layer: "heights",
    label: mapLabel("layer.heights"),
    quick: true,
    toggles: true,
    fields: [strength],
  },
  { layer: "forest", label: mapLabel("layer.forest"), quick: true, ...area },
  { layer: "urban", label: mapLabel("layer.urban"), quick: true, ...area },
  { layer: "ice", label: mapLabel("layer.ice"), quick: true, ...area },
  {
    layer: "relief",
    label: mapLabel("layer.relief"),
    quick: true,
    toggles: true,
    fields: [{ ...strength, quick: true }],
  },
  { layer: "lakes", label: mapLabel("layer.lakes"), quick: true, ...area },
  { layer: "rivers", label: mapLabel("layer.rivers"), quick: true, ...ranked },
  { layer: "roads", label: mapLabel("layer.roads"), quick: true, ...ranked },
  { layer: "rail", label: mapLabel("layer.rail"), quick: true, ...ranked },
  { layer: "ferries", label: mapLabel("layer.ferries"), quick: true, ...line },
  { layer: "provinces", label: mapLabel("layer.provinces"), ...line },
  { layer: "borders", label: mapLabel("layer.borders"), quick: true, ...line },
  {
    layer: "disputed",
    label: mapLabel("layer.disputed"),
    toggles: false,
    colour: "color",
    fields: [dash],
  },
  { layer: "coast", label: mapLabel("layer.coast"), ...line },
  { layer: "grid", label: mapLabel("layer.grid"), toggles: true, colour: "color" },
  { layer: "scale", label: mapLabel("layer.scale"), quick: true, ...note },
  { layer: "credit", label: mapLabel("layer.credit"), quick: true, ...note },
];

/** A layer of names: its box and colour, and how large it is written, as the others. */
export interface NameRow {
  readonly layer: Extract<LayerName, "places" | `${string}Names`>;
  readonly label: Label;
  readonly quick?: boolean;
}

/** The names a map can have (NamesSection.svelte). `places` are the towns, with their names. */
export const NAME_ROWS: readonly NameRow[] = [
  { layer: "countryNames", label: mapLabel("names.countries"), quick: true },
  { layer: "seaNames", label: mapLabel("names.seas"), quick: true },
  { layer: "places", label: mapLabel("names.places"), quick: true },
  { layer: "regionNames", label: mapLabel("names.regions"), quick: true },
  { layer: "provinceNames", label: mapLabel("names.provinces") },
  { layer: "lakeNames", label: mapLabel("names.lakes") },
  { layer: "riverNames", label: mapLabel("names.rivers") },
];

/** How large names are written: a share of the colour set's own. */
export const NAME_SIZE = {
  kind: "range",
  min: 0.5,
  max: 3,
  step: 0.05,
  percent: true,
} as const satisfies Control;
/** How many towns there are: doublings of the scale beyond what a map has room for (`SPARE_RANKS`). */
export const TOWN_RANK = {
  kind: "range",
  min: -3,
  max: 3,
  step: 0.5,
} as const satisfies Control;

/** The rows of a mode. */
export function layerRows(isAdvanced: boolean): readonly LayerRow[] {
  return LAYER_ROWS.filter(({ quick }) => isAdvanced || quick);
}

/** The property of a row's colour, where the mode offers it. */
export const rowColour = (
  { colour, hasQuietColour }: LayerRow,
  isAdvanced: boolean,
): LayerRow["colour"] => (isAdvanced || !hasQuietColour ? colour : undefined);

/** The properties a row has beside its box and its colour, in a mode. */
export function layerFields(row: LayerRow, isAdvanced: boolean): readonly LayerField[] {
  return (row.fields ?? []).filter(({ quick }) => isAdvanced || quick);
}
