// SPDX-License-Identifier: GPL-3.0-or-later

// Where a build puts the map data, and what the files are called there
// (docs/adr/0081-map-data-in-the-editions.md): in a folder of its own, by the
// name it has in @galatsa/map-data and a checksum of its content. The name is
// thus the same in every build that has the same data, whatever else has
// changed, the program's version and the build tools too. So the web edition
// need not fetch again what it has, and a package of map data fits every
// version of the program that has the same data; and a file that is not what
// the program was built with is not found, never read as if it were.

import { createHash } from "node:crypto";

export const MAP_FOLDER = "maps/";

/** The parts of an asset of the build that its name is made from. */
export interface NamedAsset {
  readonly originalFileNames: readonly string[];
  readonly source: string | Uint8Array;
}

/** For Vite's `assetFileNames`: map data by this rule, everything else as Vite has it. */
export function assetFileName({ originalFileNames, source }: NamedAsset): string {
  const name = originalFileNames
    .map((file) => /\/map-data\/data\/(.+)\.gmd$/.exec(file.replaceAll("\\", "/"))?.[1])
    .find((found) => found !== undefined);
  if (name === undefined) return "assets/[name]-[hash][extname]";
  const sum = createHash("sha256").update(source).digest("hex").slice(0, 12);
  return `${MAP_FOLDER}${name.replaceAll("/", "-")}.${sum}.gmd`;
}

/** Whether a file of the build is map data. */
export const isMapData = (fileName: string): boolean =>
  fileName.startsWith(MAP_FOLDER) && fileName.endsWith(".gmd");

/**
 * Whether it is of the fine data: the finest level, 1:10m, with its names, and
 * the heights in rectangles. The rest, two coarser levels with their names and
 * the coarse heights of the whole globe, is enough for a map of any place, and
 * is always with the program (docs/adr/0074-inserting-a-map.md,
 * docs/adr/0079-map-topography.md).
 */
export const isFineMapData = (fileName: string): boolean =>
  isMapData(fileName) && /^[^.]+-(?:10m|60s)\b/.test(fileName);
