// SPDX-License-Identifier: GPL-3.0-or-later

// Where the data files are. Each address is written out, so that Vite sees it, copies
// the file beside the program and puts in the address it gets there; the files are not
// part of any script. Node reads the same addresses as files.
//
// Importing this module makes a build take all of them along, so only the part of the
// editor that makes maps does. Files with "-10m" in their name are the finest level and
// its names, and those of the rectangles in heights-60s/ the fine heights; the others are
// enough for maps of a continent and up, and to find every country and large town. Those
// are always there, and the fine ones where they are wanted: a package of their own on
// Linux, fetched when they are used in the web edition (docs/adr/0081).

import { HEIGHT_TILES } from "./height-files.ts";
import { boxesMeet, type DegreeBox } from "./layer.ts";
import { LAYER_PARTS } from "./layer-parts.ts";

const LAYERS = {
  "land-10m": new URL("../data/land-10m.gmd", import.meta.url),
  "land-50m": new URL("../data/land-50m.gmd", import.meta.url),
  "land-110m": new URL("../data/land-110m.gmd", import.meta.url),
  "provinces-50m": new URL("../data/provinces-50m.gmd", import.meta.url),
  "lakes-10m": new URL("../data/lakes-10m.gmd", import.meta.url),
  "lakes-50m": new URL("../data/lakes-50m.gmd", import.meta.url),
  "lakes-110m": new URL("../data/lakes-110m.gmd", import.meta.url),
  "ice-50m": new URL("../data/ice-50m.gmd", import.meta.url),
  "ice-110m": new URL("../data/ice-110m.gmd", import.meta.url),
  "forest-50m": new URL("../data/forest-50m.gmd", import.meta.url),
  "urban-50m": new URL("../data/urban-50m.gmd", import.meta.url),
  "rivers-50m": new URL("../data/rivers-50m.gmd", import.meta.url),
  "rivers-110m": new URL("../data/rivers-110m.gmd", import.meta.url),
  "roads-50m": new URL("../data/roads-50m.gmd", import.meta.url),
  "ferries-10m": new URL("../data/ferries-10m.gmd", import.meta.url),
  "ferries-50m": new URL("../data/ferries-50m.gmd", import.meta.url),
  "rail-50m": new URL("../data/rail-50m.gmd", import.meta.url),
  "places-10m": new URL("../data/places-10m.gmd", import.meta.url),
  "places-50m": new URL("../data/places-50m.gmd", import.meta.url),
  "places-110m": new URL("../data/places-110m.gmd", import.meta.url),
  "seas-10m": new URL("../data/seas-10m.gmd", import.meta.url),
  "seas-50m": new URL("../data/seas-50m.gmd", import.meta.url),
  "seas-110m": new URL("../data/seas-110m.gmd", import.meta.url),
  "regions-10m": new URL("../data/regions-10m.gmd", import.meta.url),
  "regions-50m": new URL("../data/regions-50m.gmd", import.meta.url),
  "regions-110m": new URL("../data/regions-110m.gmd", import.meta.url),
} as const;

const NAMES = {
  /** Of everything the two coarser levels have. */
  "50m": new URL("../data/names-50m.gmd", import.meta.url),
  /** Of the rest. */
  "10m": new URL("../data/names-10m.gmd", import.meta.url),
} as const;

/**
 * The fine outlines of the disputed areas with a border on land, for maps of small areas
 * (docs/adr/0090-fine-borders.md). They are OpenStreetMap's, and under its licence.
 */
export const OUTLINES_FILE = new URL("../data/outlines-10m.gmd", import.meta.url);

/** The names in other languages than Norwegian and English, divided the same way. */
const LANGUAGES = {
  "50m": new URL("../data/languages-50m.gmd", import.meta.url),
  "10m": new URL("../data/languages-10m.gmd", import.meta.url),
} as const;

/** Natural Earth's names for how fine the data is, the finest first. */
export const LEVELS = ["10m", "50m", "110m"] as const;
export type MapLevel = (typeof LEVELS)[number];

export type LayerFileName = keyof typeof LAYERS | keyof typeof LAYER_PARTS;
export type LayerName = LayerFileName extends `${infer Name}-${MapLevel}` ? Name : never;

/**
 * The files of a layer at a level with what is in a rectangle, or all of them. The large
 * layers of the finest level are divided by region. None when the level does not have
 * the layer, or the layer nothing there.
 */
export function layerFiles(layer: LayerName, level: MapLevel, box?: DegreeBox): URL[] {
  const name = `${layer}-${level}`;
  if (Object.hasOwn(LAYERS, name)) return [LAYERS[name as keyof typeof LAYERS]];
  if (!Object.hasOwn(LAYER_PARTS, name)) return [];
  return LAYER_PARTS[name as keyof typeof LAYER_PARTS]
    .filter((part) => box === undefined || boxesMeet(part.box, box))
    .map(({ file }) => file);
}

export const namesFile = (part: "50m" | "10m"): URL => NAMES[part];
export const languagesFile = (part: "50m" | "10m"): URL => LANGUAGES[part];

/**
 * How long a cell of the heights is, in seconds of arc: 1.85 km, in rectangles of 10 by
 * 10 degrees, and 7.4 km, in one file for the whole globe.
 */
export const HEIGHT_LEVELS = ["60s", "240s"] as const;
export type HeightLevel = (typeof HEIGHT_LEVELS)[number];

const WHOLE_GLOBE = new URL("../data/heights-240s.gmd", import.meta.url);
/** The sides of the rectangles in degrees. */
const TILE = 10;

/**
 * The files with the heights in a rectangle, which can reach across the date line. Where
 * there is only sea, there is no file.
 */
export function heightFiles(
  [west, south, east, north]: DegreeBox,
  level: HeightLevel,
): URL[] {
  if (level === "240s") return [WHOLE_GLOBE];
  if (![west, south, east, north].every(Number.isFinite)) return [];
  const columns = new Set<number>();
  const last = Math.floor(Math.min(east, west + 360) / TILE);
  for (let column = Math.floor(west / TILE); column <= last; column++) {
    columns.add(((((column * TILE + 180) % 360) + 360) % 360) - 180);
  }
  const files: URL[] = [];
  const top = Math.min(90 - TILE, Math.floor(north / TILE) * TILE);
  for (let y = Math.max(-90, Math.floor(south / TILE) * TILE); y <= top; y += TILE) {
    for (const x of columns) {
      const name =
        `${y < 0 ? "S" : "N"}${String(Math.abs(y)).padStart(2, "0")}` +
        `${x < 0 ? "W" : "E"}${String(Math.abs(x)).padStart(3, "0")}`;
      if (Object.hasOwn(HEIGHT_TILES, name)) files.push(HEIGHT_TILES[name]!);
    }
  }
  return files;
}
