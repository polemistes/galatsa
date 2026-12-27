// SPDX-License-Identifier: GPL-3.0-or-later

// Which files of a build the service worker keeps for use without a network,
// and the version they make up (docs/adr/0027).

import { createHash } from "node:crypto";
import { isFineMapData, isMapData } from "./map-files.ts";

/** The ending of a presentation file: `FILE_EXTENSION` of @galatsa/format, which a build's configuration cannot import. */
const PRESENTATION = ".galatsa";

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
 * Files not kept: source maps, and fonts in WOFF, which every browser that can
 * run the program reads as WOFF2 instead (the stylesheets list WOFF2 first).
 * The map data has a list of its own (`mapFiles`), and so have the examples.
 */
function unwanted(fileName: string): boolean {
  return (
    isMapData(fileName) ||
    [".map", ".woff", PRESENTATION].some((ending) => fileName.endsWith(ending))
  );
}

/**
 * The presentations that come with the program (docs/adr/0091), sorted: each is
 * kept once it has been opened, so that nobody fetches one that is never opened. A
 * checksum of what is in it is in its name, so a new version of the program does not
 * fetch it again.
 */
export const exampleFiles = (
  bundle: Readonly<Record<string, BundleItem>>,
): readonly string[] =>
  Object.values(bundle)
    .map(({ fileName }) => fileName)
    .filter((fileName) => fileName.endsWith(PRESENTATION))
    .sort();

/** A file of the map data, and how large it is. */
export interface MapFile {
  readonly file: string;
  readonly bytes: number;
}

/**
 * The map data, sorted. The coarse part comes with the first visit: enough to
 * make a map of any place without a network, some 9.5 MB. The fine part, 76 MB,
 * is fetched when a map needs it, or when the user asks for all of it in the
 * settings. Maps in a presentation carry their own piece and need none of it.
 */
export function mapFiles(bundle: Readonly<Record<string, BundleItem>>): {
  readonly coarse: readonly MapFile[];
  readonly fine: readonly MapFile[];
} {
  const files = Object.values(bundle)
    .filter(({ fileName }) => isMapData(fileName))
    .map((item): MapFile => ({
      file: item.fileName,
      bytes: item.type === "asset" ? item.source.length : 0,
    }))
    .sort((a, b) => (a.file < b.file ? -1 : 1));
  return {
    coarse: files.filter(({ file }) => !isFineMapData(file)),
    fine: files.filter(({ file }) => isFineMapData(file)),
  };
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

/**
 * A version that changes whenever a kept file's name or content does, and with
 * the map data there is, whose names say what is in them.
 */
export function precacheVersion(
  bundle: Readonly<Record<string, BundleItem>>,
  files: readonly string[],
  maps: readonly string[] = [],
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
  for (const fileName of maps) hash.update(`${fileName}\0`);
  return hash.digest("hex").slice(0, 16);
}
