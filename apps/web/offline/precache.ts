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
 * Files never kept: source maps; fonts in WOFF, which every browser that can
 * run the program reads as WOFF2 instead (the stylesheets list WOFF2 first);
 * and the map data (`.gmd`, some 20 MB), which would come down with the first
 * visit of everyone, map or not (docs/adr/0073-the-map-element.md). Maps in a
 * presentation carry their own piece of it and need none of these.
 */
function unwanted(fileName: string): boolean {
  return [".map", ".woff", ".gmd"].some((ending) => fileName.endsWith(ending));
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
