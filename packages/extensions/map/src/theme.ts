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

/**
 * The classes of road that are told apart, the smallest first: the `class` of the
 * cut's roads (docs/adr/0087-drawing-fine-maps.md). One this version does not know
 * is drawn as `road`, and a `track` as a `street`.
 */
export const ROAD_CLASSES = [
  "street",
  "road",
  "secondary-road",
  "major-road",
  "motorway",
] as const;
export type RoadClass = (typeof ROAD_CLASSES)[number];

/** How the roads of a class are drawn. */
export interface RoadLook {
  /** A share of the layer's own width, on a map 40 km wide (`roadScale` in draw.ts). */
  readonly width: number;
  readonly color: ColorValue;
  /**
   * The thin line along both sides; null for none, and then the road is drawn once
   * and not twice, which tells where a town has thousands of them.
   */
  readonly edge: ColorValue | null;
  /** The colour where it is one thin line: on a map of a country or more. */
  readonly thin: ColorValue;
}

export interface MapTheme {
  readonly layers: LayerSet;
  readonly roads: { readonly [C in RoadClass]: RoadLook };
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
  /**
   * The countries' colours, where each has its own (`land/by`): by its tint,
   * which no two neighbours share (0 to 8 in the map data so far).
   */
  readonly tints: readonly ColorValue[];
  /** The bands of height, lowest first: from each of `HEIGHT_BANDS` up to the next. */
  readonly heights: readonly ColorValue[];
}

/** What every set shows unless it says otherwise: what is on, and how. */
function layersWith(colours: {
  readonly sea: ColorValue;
  readonly land: ColorValue;
  readonly by?: "one" | "country";
  readonly forest: ColorValue;
  readonly urban: ColorValue;
  readonly ice: ColorValue;
  readonly lakes: ColorValue;
  readonly rivers: ColorValue;
  readonly roads: ColorValue;
  readonly ferries: ColorValue;
  readonly rail: ColorValue;
  readonly provinces: ColorValue;
  readonly borders: ColorValue;
  readonly coast: ColorValue;
  readonly disputed: ColorValue;
  readonly grid: ColorValue;
  /**
   * How strong the relief is. Weaker where the borders are thin or light: they
   * are to be followed over mountains too (docs/adr/0079).
   */
  readonly relief?: number;
  /** Names on land, and on water. */
  readonly names: ColorValue;
  readonly waterNames: ColorValue;
  /** The layers that are off here, beside those that are off in every set. */
  readonly off?: readonly ("forest" | "urban" | "ice" | "rivers" | "roads")[];
}): LayerSet {
  const { off = [], names, waterNames } = colours;
  const on = (layer: (typeof off)[number]): boolean => !off.includes(layer);
  const solid = { width: 1, dash: "solid" } as const;
  const dashed = { width: 1, dash: "dash" } as const;
  const onLand = { size: 1, color: names };
  const onWater = { size: 1, color: waterNames };
  return {
    sea: { fill: colours.sea },
    land: { fill: colours.land, by: colours.by ?? "one" },
    forest: { on: on("forest"), fill: colours.forest },
    urban: { on: on("urban"), fill: colours.urban },
    ice: { on: on("ice"), fill: colours.ice },
    lakes: { on: true, fill: colours.lakes },
    rivers: { on: on("rivers"), color: colours.rivers, ...solid, rank: 0 },
    roads: { on: on("roads"), color: colours.roads, ...solid, rank: 0 },
    ferries: { on: false, color: colours.ferries, ...dashed },
    rail: { on: false, color: colours.rail, ...dashed, rank: 0 },
    provinces: { on: false, color: colours.provinces, ...solid },
    borders: { on: true, color: colours.borders, ...solid },
    coast: { on: true, color: colours.coast, ...solid },
    disputed: { color: colours.disputed, dash: "dash" },
    relief: { on: on("forest"), strength: colours.relief ?? 0.6 },
    heights: { on: false, strength: 1 },
    places: { on: true, rank: 0, capitals: true, size: 1 },
    countryNames: { on: true, ...onLand },
    provinceNames: { on: false, ...onLand },
    seaNames: { on: true, ...onWater },
    regionNames: { on: on("forest"), ...onLand },
    riverNames: { on: false, ...onWater },
    lakeNames: { on: false, ...onWater },
    placeNames: { on: true, ...onLand },
    grid: { on: false, color: colours.grid },
    // Both at the right: the source of a map file is written at the left (files/insert.ts).
    scale: { on: false, color: names, corner: "se" },
    // On by itself where a source asks for it (notes.ts).
    credit: { on: false, color: names, corner: "se" },
  };
}

const WIDTHS: MapTheme["widths"] = {
  rivers: 1.2,
  roads: 1,
  ferries: 1,
  rail: 1,
  provinces: 0.8,
  borders: 2,
  coast: 0.8,
  disputed: 2,
  grid: 0.7,
};
// A road map is not what most want behind a talk: the larger roads only.
const RANKS: MapTheme["ranks"] = {
  roads: -1.5,
  rail: -1.5,
  rivers: -0.5,
  places: -0.5,
  // Only the largest landscapes, lakes and rivers have their names among the towns'.
  regionNames: -2,
  lakeNames: -1.5,
  riverNames: -1.5,
};

/** The looks of the roads, from the smallest to the largest: colour, edge, and thin line. */
function roadsWith(
  looks: readonly (readonly [
    color: ColorValue,
    edge: ColorValue | null,
    thin: ColorValue,
  ])[],
): MapTheme["roads"] {
  return Object.fromEntries(
    ROAD_CLASSES.map((name, i): [RoadClass, RoadLook] => {
      const [color, edge, thin] = looks[i]!;
      return [name, { width: ROAD_WIDTHS[i]!, color, edge, thin }];
    }),
  ) as MapTheme["roads"];
}
/** In every set, as the classes of `ROAD_CLASSES`. */
const ROAD_WIDTHS = [0.95, 1.6, 2.1, 2.7, 3.4] as const;

/**
 * What every set shows on a map of a small area, also those that leave it out of a map
 * of a country: a map of a town without its roads is a blank.
 */
export const NEAR_LAYERS: readonly LayerName[] = ["urban", "rivers", "roads"];

/** Muted colours of nature: what a new map has. */
const ATLAS: MapTheme = {
  roads: roadsWith([
    ["#ffffff", null, "#cfa88c"],
    ["#fdf3dc", "#c9ad8a", "#d3a688"],
    ["#f6d9a8", "#c9a176", "#d3a585"],
    ["#f0c08a", "#c08a5c", "#cb916c"],
    ["#e8a06f", "#b9714a", "#bf7a55"],
  ]),
  layers: layersWith({
    sea: "#bcd9ea",
    land: "#eff0dd",
    forest: "#c3d8a9",
    urban: "#d3bfae",
    ice: "#ffffff",
    lakes: "#bcd9ea",
    rivers: "#83b3d3",
    roads: "#f0c08a",
    ferries: "#7c9db4",
    rail: "#8c8c8c",
    provinces: "#a9a3a8",
    borders: "#6b5b73",
    coast: "#7da7c2",
    disputed: "#6b5b73",
    grid: "#8aa9bd",
    names: "#3f3a46",
    waterNames: "#2b5a7a",
  }),
  widths: WIDTHS,
  ranks: RANKS,
  tints: [
    "#f9e5ac",
    "#c1d8ab",
    "#d7a78d",
    "#c6b9da",
    "#f1f3cc",
    "#92bfb1",
    "#efc5d1",
    "#cfc98e",
    "#dcf5e0",
    "#c4b8ae",
  ],
  heights: [
    "#dfe8c8",
    "#eceec9",
    "#f3eac0",
    "#ecdcae",
    "#e2ca9c",
    "#d6b98f",
    "#c9a98c",
    "#e6dfda",
  ],
};

/** Each country its own colour, and little else: who borders on whom. */
const POLITICAL: MapTheme = {
  roads: roadsWith([
    ["#ffffff", null, "#a2938a"],
    ["#fffaf0", "#9d8b7f", "#9c897d"],
    ["#fbe9cf", "#9a8374", "#98836f"],
    ["#f6d3a8", "#8f7059", "#8a6f5e"],
    ["#eeb088", "#84573f", "#7d5a48"],
  ]),
  layers: layersWith({
    sea: "#dce9f1",
    land: "#f2ecdc",
    by: "country",
    forest: "#b9d3a4",
    urban: "#b8a79c",
    ice: "#ffffff",
    lakes: "#dce9f1",
    rivers: "#8fb4cc",
    roads: "#f6d3a8",
    ferries: "#7c9db4",
    rail: "#7d7a80",
    provinces: "#8f8792",
    borders: "#4a4452",
    coast: "#7f98a8",
    disputed: "#4a4452",
    grid: "#9db2c0",
    relief: 0.5,
    names: "#2c2833",
    waterNames: "#295875",
    off: ["forest", "urban", "ice", "roads"],
  }),
  widths: { ...WIDTHS, rivers: 0.9 },
  ranks: { ...RANKS, rivers: -1.5 },
  tints: [
    "#f9e8a2",
    "#aad28f",
    "#e99a76",
    "#c4b6e0",
    "#eac6c0",
    "#6dbcb9",
    "#d98da6",
    "#bcb75c",
    "#cff5e3",
    "#8eb5e7",
  ],
  heights: [
    "#d8e6c4",
    "#e9ecc4",
    "#f2e7b8",
    "#ead7a4",
    "#dfc391",
    "#d2b083",
    "#c49f80",
    "#e2dad4",
  ],
};

/** Light and quiet: for a map that something else is to be seen on. */
const PLAIN: MapTheme = {
  roads: roadsWith([
    ["#cbc1b8", null, "#cdc4bb"],
    ["#ffffff", "#c8bcb2", "#cabfb5"],
    ["#f5ebe2", "#beb0a4", "#c4b6aa"],
    ["#ecd9cb", "#b19d8e", "#bdab9d"],
    ["#dcbca7", "#a68c7b", "#b8a393"],
  ]),
  layers: layersWith({
    sea: "#e6ecf0",
    land: "#fbfaf7",
    forest: "#e3ebdb",
    urban: "#dfdad5",
    ice: "#ffffff",
    lakes: "#e6ecf0",
    rivers: "#c3d2dc",
    roads: "#ecd9cb",
    ferries: "#b5c3cd",
    rail: "#bdbab8",
    provinces: "#d2cdc9",
    borders: "#9b9499",
    coast: "#a3b3be",
    disputed: "#9b9499",
    grid: "#c6d0d7",
    relief: 0.3,
    names: "#3f3c44",
    waterNames: "#4c6677",
    off: ["forest", "urban", "rivers", "roads"],
  }),
  widths: { ...WIDTHS, borders: 1.2, disputed: 1.2, coast: 0.7, rivers: 1 },
  ranks: RANKS,
  tints: [
    "#f7e9ce",
    "#dbe6d3",
    "#e5cec1",
    "#d9d4e8",
    "#f8f3e0",
    "#c4d7d3",
    "#f4d9e4",
    "#e0dbbe",
    "#e5f4ea",
    "#d9d5d2",
  ],
  heights: [
    "#f4f6ee",
    "#eeeedd",
    "#e6e1cd",
    "#dcd3bd",
    "#d0c4ad",
    "#c4b6a2",
    "#b9aa9b",
    "#ecebea",
  ],
};

/** Light lines and names on dark land and darker sea. */
const DARK: MapTheme = {
  roads: roadsWith([
    ["#757069", null, "#6b6961"],
    ["#837a6d", "#26313b", "#776f63"],
    ["#9b8462", "#26313b", "#7f6e55"],
    ["#b58f5e", "#26313b", "#967a54"],
    ["#d39a5c", "#26313b", "#b48753"],
  ]),
  layers: layersWith({
    sea: "#17222d",
    land: "#36434e",
    forest: "#34503f",
    urban: "#5c5450",
    ice: "#5b6b79",
    lakes: "#17222d",
    rivers: "#3d5f79",
    roads: "#b58f5e",
    ferries: "#4f6b80",
    rail: "#73777b",
    provinces: "#5a6873",
    borders: "#a9b7c2",
    coast: "#5f7586",
    disputed: "#e0b663",
    grid: "#35495a",
    relief: 0.4,
    names: "#eef2f5",
    waterNames: "#97bfdc",
  }),
  widths: { ...WIDTHS, borders: 1.6, disputed: 1.8 },
  ranks: RANKS,
  tints: [
    "#7a6639",
    "#3f5f52",
    "#7f4b3c",
    "#4a4470",
    "#6e6c56",
    "#1f4f54",
    "#764d6b",
    "#404a24",
    "#4d3e35",
    "#43608d",
  ],
  heights: [
    "#2f443c",
    "#3b4d39",
    "#4b563a",
    "#5b5c3d",
    "#695f45",
    "#736251",
    "#786a64",
    "#526170",
  ],
};

/** The sets there are, by the names maps are saved with, in the order they are offered. */
export const THEMES = {
  atlas: ATLAS,
  political: POLITICAL,
  plain: PLAIN,
  dark: DARK,
} as const satisfies { readonly [name: string]: MapTheme };

export type ThemeName = keyof typeof THEMES;
export const THEME_NAMES = Object.keys(THEMES) as readonly ThemeName[];

/** Whether there is a set of this name here. */
export const isThemeName = (name: unknown): name is ThemeName =>
  typeof name === "string" && Object.hasOwn(THEMES, name);

/** A theme by its name; one this version does not have is drawn as `atlas`. */
export function themeOf(name: string): MapTheme {
  return isThemeName(name) ? THEMES[name] : ATLAS;
}

/** How bright a colour is, from 0 to 1 (https://www.w3.org/TR/WCAG22/#dfn-relative-luminance). */
function luminance(color: string): number {
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})/i.exec(color)?.[1] ?? "000000";
  const full = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => {
    const part = parseInt(full.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of two colours, 1 to 21 (https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio). */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}
