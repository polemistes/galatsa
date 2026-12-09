// SPDX-License-Identifier: GPL-3.0-or-later

// Builds bench/src/large-file.ts into one file that runs with Node.js alone,
// without the workspace's packages: the desktop checks in the clean
// containers of the Linux packages (.github/workflows/linux-packages.yml)
// make and check their large file with it.
//
// Usage: node --conditions=@galatsa/source scripts/bundle-large-file.ts <out.mjs>

import { dirname, join, resolve } from "node:path";
import { build } from "vite";

const out = process.argv[2];
if (out === undefined) {
  console.error("Usage: node scripts/bundle-large-file.ts <out.mjs>");
  process.exit(2);
}
const target = resolve(out);
const root = join(import.meta.dirname, "..");

await build({
  root: join(root, "bench"),
  configFile: false,
  logLevel: "warn",
  resolve: { conditions: ["@galatsa/source"] },
  ssr: {
    noExternal: true,
    target: "node",
    resolve: { conditions: ["@galatsa/source", "node", "import", "default"] },
  },
  build: {
    ssr: join(root, "bench", "src", "large-file.ts"),
    outDir: dirname(target),
    emptyOutDir: false,
    minify: false,
    rollupOptions: {
      output: { entryFileNames: target.split(/[\\/]/).pop()!, format: "es" },
    },
  },
});
