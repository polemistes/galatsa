// SPDX-License-Identifier: GPL-3.0-or-later

// The standalone player's built script for the HTML export
// (@galatsa/extension-export-html, docs/adr/0035-html-export.md): a Vite
// plugin that builds the player as its own package builds it
// (packages/player/vite.config.ts: one minified script, no imports) and
// gives it to the program as the text of `virtual:galatsa-player-script`.
// The exporter imports that module only when a presentation is exported, so
// the script is a chunk of its own, loaded then (and kept for use without a
// network with the rest of the build, docs/adr/0027). Built once per server
// or build, when first asked for.

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { build, type Plugin, type Rolldown } from "vite";

/** The module the exporter imports. */
export const PLAYER_SCRIPT_MODULE = "virtual:galatsa-player-script";
const RESOLVED = `\0${PLAYER_SCRIPT_MODULE}`;

/** Builds the standalone player and returns its script. */
export async function buildPlayerScript(): Promise<string> {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("@galatsa/player/package.json"));
  const result = await build({
    configFile: join(root, "vite.config.ts"),
    root,
    logLevel: "warn",
    build: { write: false },
  });
  const outputs = (
    Array.isArray(result) ? result : [result]
  ) as Rolldown.RolldownOutput[];
  const chunks = outputs.flatMap((o) => o.output).filter((c) => c.type === "chunk");
  if (chunks.length !== 1)
    throw new Error(`The standalone player built into ${chunks.length} chunks, not one.`);
  return chunks[0]!.code.trimEnd();
}

export function playerScript(): Plugin {
  let script: Promise<string> | null = null;
  return {
    name: "galatsa-player-script",
    resolveId: (id) => (id === PLAYER_SCRIPT_MODULE ? RESOLVED : null),
    async load(id) {
      if (id !== RESOLVED) return null;
      script ??= buildPlayerScript();
      return `export default ${JSON.stringify(await script)};\n`;
    },
  };
}
