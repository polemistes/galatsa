// SPDX-License-Identifier: GPL-3.0-or-later

// Builds the standalone player (src/standalone/main.ts) into one minified
// script, dist/player/galatsa-player.js, that a page carries together
// with its presentation (docs/adr/NNNN-the-standalone-player.md). One file
// with no imports and no chunks: a page opened from disk can load nothing
// beside it. The library build of the package is tsc's (dist/).

import { defineConfig } from "vite";
import { workspaceConfig } from "../../vite.shared.ts";

/** The built script's file name, in dist/player/. */
export const STANDALONE_FILE = "galatsa-player.js";

export default defineConfig(
  workspaceConfig({
    // Nothing is copied from a public folder, and no HTML page is built.
    publicDir: false,
    build: {
      // Its own folder: emptying it must not remove tsc's dist/standalone/embed.*.
      outDir: "dist/player",
      emptyOutDir: true,
      target: "es2023",
      minify: true,
      sourcemap: false,
      lib: {
        entry: "src/standalone/main.ts",
        formats: ["iife"],
        name: "GalatsaPlayer",
        fileName: () => STANDALONE_FILE,
      },
    },
  }),
);
