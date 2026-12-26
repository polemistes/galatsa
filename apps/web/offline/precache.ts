// SPDX-License-Identifier: GPL-3.0-or-later

// Which files of a build the service worker keeps for use without a network,
// and the version they make up (docs/adr/0027).

import { createHash } from "node:crypto";

/** The parts of a bundle entry (Rolldown's output chunk or asset) used here. */
export type BundleItem =
  | {
      readonly type: "chunk";
      readonly fileName: string;
      readonly isEntry: boolean;
      readonly facadeModuleId: string | null;
      readonly imports: readonly string[];
      readonly dynamicImports: readonly string[];
      readonly code: string;
    }
  | {
      readonly type: "asset";
      readonly fileName: string;
      readonly source: string | Uint8Array;
    };

export interface PrecacheOptions {
  /**
   * Modules whose chunks (and what only they import) are left out: parts of
   * the page that only tests and measurements load, such as the sample scene.
   */
  readonly leaveOut: (moduleId: string) => boolean;
  /** Files never kept, such as the worker itself. */
  readonly skip?: readonly string[];
}

/**
 * The map data (`.gmd`) that comes with the first visit: the two coarser
 * levels and their names, the coarse heights of the whole globe among them, some
 * 8.5 MB, enough to make a map of any place without a network
 * (docs/adr/0074-inserting-a-map.md, docs/adr/0079-map-topography.md). Not the
 * names in other languages, which no map has yet.
 */
const COARSE_MAPS = /(?:^|\/)(?!languages-)[a-z]+-(?:50m|110m|240s)\b[^/]*\.gmd$/;
/** The rest: kept once a map has needed them. The fine heights are in rectangles, named by a corner. */
const MAPS = /(?:^|\/)(?:[a-z]+-(?:10m|50m|110m)|[NS]\d\d[EW]\d{3})\b[^/]*\.gmd$/;

/**
 * Files not kept from the first visit: source maps; fonts in WOFF, which every
 * browser that can run the program reads as WOFF2 instead (the stylesheets
 * list WOFF2 first); and the map data, but for the coarser levels: all of it is
 * 84 MB, which would come down with the first visit of everyone, map or not.
 * Maps in a presentation carry their own piece of it and need none of these.
 */
function unwanted(fileName: string): boolean {
  if (fileName.endsWith(".gmd")) return !COARSE_MAPS.test(fileName);
  return [".map", ".woff"].some((ending) => fileName.endsWith(ending));
}

/** The files that are kept when they are first used, sorted: the finer map data. */
export function filesKeptWhenUsed(
  bundle: Readonly<Record<string, BundleItem>>,
): string[] {
  return Object.keys(bundle)
    .filter((fileName) => MAPS.test(fileName) && unwanted(fileName))
    .sort();
}

/**
 * The files to keep, sorted: every chunk the entries reach through their
 * imports and dynamic imports, except those `leaveOut` names and what only
 * they reach, and every asset except the unwanted.
 */
export function precacheFiles(
  bundle: Readonly<Record<string, BundleItem>>,
  options: PrecacheOptions,
): string[] {
  const skip = new Set(options.skip ?? []);
  const items = Object.values(bundle);
  const reached = new Set<string>();
  const visit = (fileName: string): void => {
    if (reached.has(fileName)) return;
    const item = bundle[fileName];
    if (item?.type !== "chunk") return;
    if (item.facadeModuleId !== null && options.leaveOut(item.facadeModuleId)) return;
    reached.add(fileName);
    for (const next of [...item.imports, ...item.dynamicImports]) visit(next);
  };
  for (const item of items)
    if (item.type === "chunk" && item.isEntry) visit(item.fileName);
  const files = items
    .filter((item) =>
      item.type === "chunk" ? reached.has(item.fileName) : !unwanted(item.fileName),
    )
    .map((item) => item.fileName)
    .filter((fileName) => !skip.has(fileName));
  return files.sort();
}

/** A version that changes whenever a kept file's name or content does. */
export function precacheVersion(
  bundle: Readonly<Record<string, BundleItem>>,
  files: readonly string[],
): string {
  const hash = createHash("sha256");
  for (const fileName of files) {
    const item = bundle[fileName];
    if (item === undefined) throw new Error(`${fileName} is not in the build`);
    hash.update(fileName);
    hash.update("\0");
    hash.update(item.type === "chunk" ? item.code : item.source);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}
