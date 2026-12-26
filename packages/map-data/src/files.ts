// SPDX-License-Identifier: GPL-3.0-or-later

// Where the data files are. Each address is written out, so that Vite sees it, copies
// the file beside the program and puts in the address it gets there; the files are not
// part of any script. Node reads the same addresses as files.
//
// Importing this module makes a build take all of them along, so only the part of the
// editor that makes maps does. Files with "-10m" in their name are the finest level and
// its names; the others are enough for maps of a continent and up, and to find every
// country and large town. The web edition keeps those for use without a network.

import { HEIGHT_TILES } from "./height-files.ts";
import type { DegreeBox } from "./layer.ts";

const LAYERS = {
  "land-10m": new URL("../data/land-10m.gmd", import.meta.url),
  "land-50m": new URL("../data/land-50m.gmd", import.meta.url),
  "land-110m": new URL("../data/land-110m.gmd", import.meta.url),
  "provinces-10m": new URL("../data/provinces-10m.gmd", import.meta.url),
  "provinces-50m": new URL("../data/provinces-50m.gmd", import.meta.url),
  "lakes-10m": new URL("../data/lakes-10m.gmd", import.meta.url),
  "lakes-50m": new URL("../data/lakes-50m.gmd", import.meta.url),
  "lakes-110m": new URL("../data/lakes-110m.gmd", import.meta.url),
  "ice-10m": new URL("../data/ice-10m.gmd", import.meta.url),
  "ice-50m": new URL("../data/ice-50m.gmd", import.meta.url),
  "ice-110m": new URL("../data/ice-110m.gmd", import.meta.url),
  "forest-10m": new URL("../data/forest-10m.gmd", import.meta.url),
  "forest-50m": new URL("../data/forest-50m.gmd", import.meta.url),
  "urban-10m": new URL("../data/urban-10m.gmd", import.meta.url),
  "urban-50m": new URL("../data/urban-50m.gmd", import.meta.url),
  "rivers-10m": new URL("../data/rivers-10m.gmd", import.meta.url),
  "rivers-50m": new URL("../data/rivers-50m.gmd", import.meta.url),
  "rivers-110m": new URL("../data/rivers-110m.gmd", import.meta.url),
  "roads-10m": new URL("../data/roads-10m.gmd", import.meta.url),
  "roads-50m": new URL("../data/roads-50m.gmd", import.meta.url),
  "ferries-10m": new URL("../data/ferries-10m.gmd", import.meta.url),
  "ferries-50m": new URL("../data/ferries-50m.gmd", import.meta.url),
  "rail-10m": new URL("../data/rail-10m.gmd", import.meta.url),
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

/** The names in other languages than Norwegian and English, divided the same way. */
const LANGUAGES = {
  "50m": new URL("../data/languages-50m.gmd", import.meta.url),
  "10m": new URL("../data/languages-10m.gmd", import.meta.url),
} as const;

/** Natural Earth's names for how fine the data is, the finest first. */
export const LEVELS = ["10m", "50m", "110m"] as const;
export type MapLevel = (typeof LEVELS)[number];

export type LayerFileName = keyof typeof LAYERS;
export type LayerName = LayerFileName extends `${infer Name}-${MapLevel}` ? Name : never;

/** The address of a layer at a level; undefined when the level does not have it. */
export function layerFile(layer: LayerName, level: MapLevel): URL | undefined {
  const name = `${layer}-${level}`;
  return Object.hasOwn(LAYERS, name) ? LAYERS[name as LayerFileName] : undefined;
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
