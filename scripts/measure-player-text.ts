// SPDX-License-Identifier: GPL-3.0-or-later

// Measures what the player's bundle would save if it did not carry the
// browser's text layout (docs/adr/0032-same-text-everywhere.md, point 6 of
// its package): the whole player with the text extension's viewing part,
// built minified as a page would ship it, once as it is and once with the
// renderer's browser text layout (text-dom.ts) replaced by nothing, so that
// only the stored line breaking and the simple layout remain. And the size
// of the stored line breaking's own code. Prints bytes, minified and gzipped.
//
//     node scripts/measure-player-text.ts

import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Plugin, type Rolldown } from "vite";
import { workspaceConfig } from "../vite.shared.ts";

const root = join(import.meta.dirname, "..");
const src = (path: string): string => JSON.stringify(join(root, path));

const PLAYER = `
  import { ViewHost } from ${src("packages/extension-api/src/index.ts")};
  import { transitionsExtension, readComfortPreferences } from ${src("packages/extensions/transitions/src/index.ts")};
  import { shapeViewExtension } from ${src("packages/extensions/shape/src/view.ts")};
  import { routesViewExtension } from ${src("packages/extensions/routes/src/view.ts")};
  import { textViewExtension } from ${src("packages/extensions/text/src/view.ts")};
  import { mountPlayer, sourceFromSnapshot } from ${src("packages/player/src/index.ts")};
  import { assetsFromSnapshot, sceneFromSnapshot } from ${src("packages/renderer/src/index.ts")};
  import { createI18n } from ${src("packages/i18n/src/index.ts")};
  const i18n = createI18n({ dev: false });
  const host = new ViewHost({ i18n });
  host.load([transitionsExtension, shapeViewExtension, routesViewExtension, textViewExtension]);
  globalThis.viewer = (parent, snapshot, stored) => mountPlayer(parent, {
    host,
    i18n,
    source: sourceFromSnapshot(snapshot),
    scene: sceneFromSnapshot(snapshot),
    assets: assetsFromSnapshot(snapshot),
    preferences: readComfortPreferences(stored),
  });
`;

const STORED_ONLY = `
  export { readStoredLayout, StoredLayouts } from ${src("packages/renderer/src/stored-layout.ts")};
`;

/** text-dom.ts replaced by a module with the same names and no code. */
const NO_DOM_LAYOUT: Plugin = {
  name: "no-dom-layout",
  enforce: "pre",
  load: (id) =>
    id.endsWith("/renderer/src/text-dom.ts")
      ? "export class DomTextEngine { constructor() { throw new Error('none'); } }\n" +
        "export const EDIT_CLASS = ''; export function ensureEditStyles() {}\n" +
        "export function fillTextRoot() {} export function styleTextRoot() {}\n" +
        "export function referenceWidth() { return 0; }"
      : null,
};

async function size(entry: string, plugins: Plugin[] = []): Promise<[number, number]> {
  const id = "\0measure-entry";
  const result = await build({
    configFile: false,
    ...workspaceConfig({
      logLevel: "silent",
      root,
      plugins: [
        ...plugins,
        {
          name: "measure-entry",
          enforce: "pre",
          resolveId: (source) => (source.endsWith("measure-entry") ? id : null),
          load: (source) => (source === id ? entry : null),
        },
      ],
      build: {
        write: false,
        minify: true,
        lib: { entry: "measure-entry", formats: ["es"], fileName: "measure" },
        rollupOptions: { treeshake: true },
      },
    }),
  });
  const outputs = (
    Array.isArray(result) ? result : [result]
  ) as Rolldown.RolldownOutput[];
  const code = outputs
    .flatMap((o) => o.output)
    .map((chunk) => ("code" in chunk ? chunk.code : ""))
    .join("\n");
  return [code.length, gzipSync(code).length];
}

const show = ([raw, gz]: [number, number]): string => `${raw} bytes (${gz} gzipped)`;
const whole = await size(PLAYER);
const without = await size(PLAYER, [NO_DOM_LAYOUT]);
console.log(`whole player with text, minified: ${show(whole)}`);
console.log(`the same without the browser's text layout: ${show(without)}`);
console.log(`saved: ${whole[0] - without[0]} bytes (${whole[1] - without[1]} gzipped)`);
console.log(`the stored line breaking alone: ${show(await size(STORED_ONLY))}`);
