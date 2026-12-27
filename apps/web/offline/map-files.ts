// SPDX-License-Identifier: GPL-3.0-or-later

// Where a build puts the map data (docs/adr/0081-map-data-in-the-editions.md): in a
// folder of its own, under names that change only with the content (`builtName`).

import { builtName, isFine } from "@galatsa/map-data/editions";

export const MAP_FOLDER = "maps/";

/** The parts of an asset of the build that its name is made from. */
export interface NamedAsset {
  readonly originalFileNames: readonly string[];
  readonly source: string | Uint8Array;
}

/** For Vite's `assetFileNames`: map data by its content, everything else as Vite has it. */
export function assetFileName({ originalFileNames, source }: NamedAsset): string {
  const file = originalFileNames
    .map((name) => /\/map-data\/data\/(.+\.gmd)$/.exec(name.replaceAll("\\", "/"))?.[1])
    .find((found) => found !== undefined);
  return file === undefined
    ? "assets/[name]-[hash][extname]"
    : `${MAP_FOLDER}${builtName(file, source)}`;
}

/** Whether a file of the build is map data. */
export const isMapData = (fileName: string): boolean =>
  fileName.startsWith(MAP_FOLDER) && fileName.endsWith(".gmd");

/** Whether it is of the fine data, which is not in every edition from the start. */
export const isFineMapData = (fileName: string): boolean =>
  isMapData(fileName) && isFine(fileName.slice(MAP_FOLDER.length));
