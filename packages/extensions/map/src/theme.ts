// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The colour sets a map can have (docs/adr/0073-the-map-element.md). A map
// says only which set it has and what the user changed, so a set never changes
// once it is released: a new look gets a new name.

import type { ColorValue } from "@galatsa/extension-api";
import type { LayerName, LayerSet } from "./model.ts";

/** The layers drawn as lines. */
export type LineLayer =
  | "rivers"
  | "roads"
  | "ferries"
  | "rail"
  | "provinces"
  | "borders"
  | "coast"
  | "disputed"
  | "grid";

export interface MapTheme {
  readonly layers: LayerSet;
  /**
   * How wide lines are on a map of 1 920 by 1 080 (`lineUnit` in draw.ts);
   * the layers' own `width` is a share of this.
   */
  readonly widths: { readonly [L in LineLayer]: number };
  /**
   * How much more (or less) of a layer is shown than the ranks of the map data
   * say there is room for, in doublings of the scale; the user's `rank` is
   * added.
   */
  readonly ranks: { readonly [L in LayerName]?: number };
  /** The countries' colours, where each has its own (`land/by`): by its tint. */
  readonly tints: readonly ColorValue[];
  /** The colours of the height bands, the lowest first: one for each of BAND_HEIGHTS. */
  readonly heights: readonly ColorValue[];
}

const NAMES = { on: true, size: 1, color: "#3f3a46" } as const;
const WATER_NAMES = { on: true, size: 1, color: "#38688a" } as const;

/** Muted colours of nature: what a new map has. */
const ATLAS: MapTheme = {
  layers: {
    sea: { fill: "#bcd9ea" },
    land: { fill: "#eff0dd", by: "one" },
    forest: { on: true, fill: "#c3d8a9" },
    urban: { on: true, fill: "#d3bfae" },
    ice: { on: true, fill: "#ffffff" },
    lakes: { on: true, fill: "#bcd9ea" },
    rivers: { on: true, color: "#83b3d3", width: 1, dash: "solid", rank: 0 },
    roads: { on: true, color: "#d8a48f", width: 1, dash: "solid", rank: 0 },
    ferries: { on: false, color: "#7c9db4", width: 1, dash: "dash" },
    rail: { on: false, color: "#8c8c8c", width: 1, dash: "dash", rank: 0 },
    provinces: { on: false, color: "#a9a3a8", width: 1, dash: "solid" },
    borders: { on: true, color: "#6b5b73", width: 1, dash: "solid" },
    coast: { on: true, color: "#7da7c2", width: 1, dash: "solid" },
    disputed: { color: "#6b5b73", dash: "dash" },
    relief: { on: true, strength: 0.6 },
    heights: { on: false, strength: 1 },
    places: { on: true, rank: 0, capitals: true, size: 1 },
    countryNames: NAMES,
    provinceNames: { ...NAMES, on: false },
    seaNames: WATER_NAMES,
    regionNames: { ...NAMES, on: false },
    riverNames: { ...WATER_NAMES, on: false },
    lakeNames: { ...WATER_NAMES, on: false },
    placeNames: NAMES,
    grid: { on: false, color: "#8aa9bd" },
    scale: { on: false, color: "#3f3a46" },
    credit: { on: false, color: "#3f3a46" },
  },
  widths: {
    rivers: 1.2,
    roads: 1,
    ferries: 1,
    rail: 1,
    provinces: 0.8,
    borders: 2,
    coast: 0.8,
    disputed: 2,
    grid: 0.7,
  },
  // A road map is not what most want behind a talk: the larger roads only.
  ranks: { roads: -1.5, rail: -1.5, rivers: -0.5 },
  tints: [
    "#f4d9a8",
    "#cfe3b4",
    "#f2b8a0",
    "#d9c7e8",
    "#fbe9a0",
    "#b9dcd2",
    "#f0c8d4",
    "#d6d6b0",
    "#e8d0b8",
    "#c8d8f0",
  ],
  heights: [
    "#e2ebcf",
    "#eff0cd",
    "#f4e6b8",
    "#eed4a2",
    "#e4c08e",
    "#d9ad7f",
    "#d3b09c",
    "#efeae6",
  ],
};

export const THEMES: { readonly [name: string]: MapTheme } = { atlas: ATLAS };

/** A theme by its name; one this version does not have is drawn as `atlas`. */
export function themeOf(name: string): MapTheme {
  return Object.hasOwn(THEMES, name) ? THEMES[name]! : ATLAS;
}
