// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { MAP_DATA_NOTICE } from "@galatsa/map-data/editions";
import { defineConfig, type Plugin } from "vite";
import { programVersion, workspaceConfig } from "../../vite.shared.ts";
import { assetFileName } from "./offline/map-files.ts";
import { offline } from "./offline/plugin.ts";
import { pdfResources } from "./pdf-resources/plugin.ts";
import { playerScript } from "./player-script/plugin.ts";

/** The font packages whose files the page ships (packages/renderer/src/fonts.css). */
const FONT_PACKAGES = ["noto-sans", "noto-serif", "noto-sans-mono"];

/**
 * Puts the fonts' licence (SIL Open Font License, with their copyright
 * notices) into the build, as licenses/fonts/<family>.txt: the licence asks
 * that every copy of the fonts carries it (docs/adr/0011-text.md). And where
 * the map data comes from, with thanks, as licenses/map-data.txt.
 */
function licenses(): Plugin {
  const require = createRequire(import.meta.url);
  return {
    name: "galatsa-licenses",
    apply: "build",
    generateBundle() {
      for (const name of FONT_PACKAGES)
        this.emitFile({
          type: "asset",
          fileName: `licenses/fonts/${name}.txt`,
          source: readFileSync(require.resolve(`@fontsource/${name}/LICENSE`), "utf8"),
        });
      this.emitFile({
        type: "asset",
        fileName: "licenses/map-data.txt",
        source: MAP_DATA_NOTICE,
      });
    },
  };
}

export default defineConfig(
  workspaceConfig({
    // The editor's interface is Svelte components, compiled from source.
    // offline(): the manifests, the icons and the service worker (docs/adr/0027).
    // The sample scene, which only tests and measurements open, is not kept
    // for use without a network.
    // playerScript(): the standalone player for the HTML export.
    // pdfResources(): what pdf.js reads to draw a PDF's pages (docs/adr/0054).
    plugins: [
      svelte(),
      licenses(),
      pdfResources(),
      playerScript(),
      offline({ leaveOut: (id) => id.endsWith("/src/sample-scene.ts") }),
    ],
    // The checkpoint worker is an ES module (it imports the file format). The
    // map data is read in one too, and is named the same in both builds.
    worker: {
      format: "es",
      rolldownOptions: { output: { assetFileNames: assetFileName } },
    },
    define: { __GALATSA_VERSION__: JSON.stringify(programVersion()) },
    // Relative paths, so that the built page works from any folder (GitHub
    // Pages serves it from /galatsa/).
    base: "./",
    build: {
      outDir: "dist",
      target: "es2023",
      rolldownOptions: { output: { assetFileNames: assetFileName } },
    },
  }),
);
