// SPDX-License-Identifier: GPL-3.0-or-later

// The viewing parts of the extension interface, and the player
// (packages/player), stay free of editing code: a
// bundle of what a player imports (the viewing host, the comfort guard, the
// placeholder, the built-in transitions with their comfort settings, the
// shape and routes extensions' viewing parts, and the viewing parts of the example
// extensions) contains no Yjs and none of the
// document's operations. A bundle of the
// editing entry is built the same way as a control. See section 10 of
// docs/adr/0005-extension-interface.md. The standalone player, the one
// script a page carries with its presentation, is built as it is shipped
// and checked the same way (docs/adr/0030-the-standalone-player.md).
//
// What guards the quality is the marks: a bundle that carries editing code,
// Yjs, Svelte or the editor fails. The sizes are tripwires, not budgets: each
// is measured minified, as a player is shipped, and the ceiling is what was
// measured plus 15 % (the rule of F2-02, after E29: a number without a reason
// is no limit), so that growth nobody noticed fails the test and is looked at.
// The marks are looked for in the bundle before it is minified, where the
// names of classes (Yjs's UndoManager, the editor's CommandRegistry) are
// still there to be found.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { build, type Rolldown } from "vite";
import { describe, expect, it } from "vitest";
import { workspaceConfig } from "../../vite.shared.ts";
import { hasPlayerException, PLAYER_LICENSE } from "./spdx.ts";

const root = join(import.meta.dirname, "..", "..");
const API = join(root, "packages/extension-api/src");
const EXAMPLES = join(root, "packages/extensions/examples/src");
const TRANSITIONS = join(root, "packages/extensions/transitions/src");
const SHAPE = join(root, "packages/extensions/shape/src");
const ROUTES = join(root, "packages/extensions/routes/src");
const PLAYER = join(root, "packages/player/src");
const RENDERER = join(root, "packages/renderer/src");
const I18N = join(root, "packages/i18n/src");

/** The code of a build that was not written. */
function codeOf(result: Awaited<ReturnType<typeof build>>): string {
  const outputs = (
    Array.isArray(result) ? result : [result]
  ) as Rolldown.RolldownOutput[];
  return outputs
    .flatMap((o) => o.output)
    .map((chunk) => ("code" in chunk ? chunk.code : ""))
    .join("\n");
}

/** Builds a virtual entry with the workspace settings and returns the code. */
async function bundle(entry: string, minify = false): Promise<string> {
  const id = "\0viewer-entry";
  const result = await build({
    configFile: false,
    ...workspaceConfig({
      logLevel: "silent",
      root,
      plugins: [
        {
          name: "viewer-entry",
          enforce: "pre",
          resolveId: (source) => (source.endsWith("viewer-entry") ? id : null),
          load: (source) => (source === id ? entry : null),
        },
      ],
      build: {
        write: false,
        minify,
        target: "es2023",
        lib: { entry: "viewer-entry", formats: ["es"], fileName: "viewer" },
        rollupOptions: { treeshake: true },
      },
    }),
  });
  return codeOf(result);
}

/** The standalone player as packages/player/vite.config.ts builds it, minified or not. */
async function standalone(
  minify: boolean,
): Promise<{ code: string; chunks: number; modules: string[] }> {
  const result = await build({
    configFile: join(root, "packages/player/vite.config.ts"),
    root: join(root, "packages/player"),
    logLevel: "silent",
    build: { write: false, minify },
  });
  const outputs = (
    Array.isArray(result) ? result : [result]
  ) as Rolldown.RolldownOutput[];
  const output = outputs.flatMap((o) => o.output);
  return {
    code: codeOf(result),
    chunks: output.length,
    modules: output.flatMap((chunk) => ("moduleIds" in chunk ? chunk.moduleIds : [])),
  };
}

/**
 * Licences of code from others that the exported presentation may carry: those
 * that ask for nothing, not even a notice, so that the file can be given on
 * under any terms (the player exception). Code under a licence that asks for
 * its notice to go with every copy (MIT, BSD) would need that notice in the
 * exported file first.
 */
const LICENCES_FOR_EXPORT: readonly string[] = ["CC0-1.0", "0BSD", "Unlicense"];

/** The licence of the npm package a file in node_modules belongs to. */
function packageLicence(file: string): { name: string; license: string } {
  let dir = dirname(file);
  while (dir !== dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const json = JSON.parse(readFileSync(manifest, "utf8")) as {
        name?: string;
        license?: string;
      };
      if (typeof json.name === "string")
        return { name: json.name, license: String(json.license ?? "") };
    }
    dir = dirname(dir);
  }
  return { name: file, license: "" };
}

/** Marks of code that only editing needs. */
const EDITING_MARKS = [
  "UndoManager",
  "encodeStateAsUpdate",
  "Records cannot be created",
  "CommandRegistry",
  // The renderer's in-place text editing, which an editor passes in.
  "DomTextEditSession",
];

/** Marks of the editor and its interface, which a player must not carry. */
const EDITOR_MARKS = ["svelte", "galatsa-canvas", "EditorHost", "RoutesPanel", "Y.Doc"];

/**
 * The ceilings, minified, measured 2026-12-01 (F2-02) plus 15 %, rounded
 * up to the kB. Measured: the viewing host and the extensions' viewing parts
 * (the example extensions' included) 53 512 bytes; with the player's core
 * 101 107; with the whole player, the renderer and the translations
 * 238 048; the standalone player, with the program's element types (shapes,
 * text, images) instead of the examples', its start screen and reading the
 * page, 205 467. Before, the first was held to 100 kB unminified (a
 * number without a reason, E29) and the others to ceilings a little above
 * what was measured unminified (185 kB and 400 kB, see docs/adr/0015).
 */
// Again 2026-12-06 (F3-03, free shapes and six new kinds: reading and
// drawing points, the new kinds and their texts): the first
// 67 647 (57 137 before), the player's core 116 252 (111 798), plus 15 %.
const VIEWER_CEILING = 78_000;
const PLAYER_CORE_CEILING = 134_000;
// The whole player again 2026-12-04 (F3-05, image adjustments: the
// renderer makes versions with a colour matrix): 274 040, plus 15 %.
const PLAYER_CEILING = 316_000;
// The standalone player again 2026-12-03 (F3-06a, tables): 234 727, of
// which the table's viewing part is 8 060. And 2026-12-04 (F3-07, charts):
// 254 002, of which the chart's viewing part is 15 583 (its texts in two
// languages about 4 500 of it). And 2026-12-04 (F3-05, image adjustments
// and masks): 264 869, 10 867 more (the renderer's adjusted versions and
// its worker, the image's matrices and masks, their texts), plus 15 %.
const STANDALONE_CEILING = 305_000;

describe("viewer bundle", () => {
  it("has no Yjs, no document operations and no editing code", async () => {
    const entry = `
      import { ViewHost, guardComfort, drawPlaceholder } from ${JSON.stringify(join(API, "index.ts"))};
      import { exampleViewExtensions } from ${JSON.stringify(join(EXAMPLES, "view.ts"))};
      import { transitionsExtension, resolveComfort, readComfortPreferences, watchSystemReducedMotion } from ${JSON.stringify(join(TRANSITIONS, "index.ts"))};
      import { shapeViewExtension } from ${JSON.stringify(join(SHAPE, "view.ts"))};
      import { routesViewExtension } from ${JSON.stringify(join(ROUTES, "view.ts"))};
      const host = new ViewHost();
      host.load([transitionsExtension, shapeViewExtension, routesViewExtension, ...exampleViewExtensions]);
      globalThis.viewer = [host, guardComfort, drawPlaceholder, resolveComfort, readComfortPreferences, watchSystemReducedMotion];
    `;
    const code = await bundle(entry);
    for (const mark of EDITING_MARKS) expect(code, mark).not.toContain(mark);
    // The examples' and the shapes' drawing code and the flight path are there.
    expect(code).toContain("roundRect");
    expect(code).toContain("galatsa.shape");
    expect(code).toContain("Math.asinh");
    expect(code).toContain("prefers-reduced-motion");
    // The routes extension's viewing part, without its panel or the editor.
    expect(code).toContain("galatsa.routes");
    expect(code).not.toContain("RoutesPanel");
    expect(code).not.toContain("svelte");
    const size = (await bundle(entry, true)).length;
    console.info(`viewer bundle without the player: ${size} bytes minified`);
    expect(size).toBeLessThan(VIEWER_CEILING);
  }, 60_000);

  it("covers the player's core: the presentation and its camera, without editing code", async () => {
    const entry = `
      import { ViewHost, drawPlaceholder } from ${JSON.stringify(join(API, "index.ts"))};
      import { exampleViewExtensions } from ${JSON.stringify(join(EXAMPLES, "view.ts"))};
      import { transitionsExtension, readComfortPreferences } from ${JSON.stringify(join(TRANSITIONS, "index.ts"))};
      import { shapeViewExtension } from ${JSON.stringify(join(SHAPE, "view.ts"))};
      import { routesViewExtension } from ${JSON.stringify(join(ROUTES, "view.ts"))};
      import { Presentation, sourceFromSnapshot } from ${JSON.stringify(join(PLAYER, "core.ts"))};
      const host = new ViewHost();
      host.load([transitionsExtension, shapeViewExtension, routesViewExtension, ...exampleViewExtensions]);
      globalThis.viewer = (snapshot, screen) => [drawPlaceholder, readComfortPreferences, new Presentation({
        source: sourceFromSnapshot(snapshot),
        screen,
        transitions: (id) => host.transition(id),
      })];
    `;
    const code = await bundle(entry);
    for (const mark of [...EDITING_MARKS, ...EDITOR_MARKS])
      expect(code, mark).not.toContain(mark);
    // The presentation, breaking off a transition, and the comfort guard are there.
    expect(code).toContain("Presentation");
    expect(code).toContain('"roaming"');
    expect(code).toContain("breakOff");
    expect(code).toContain("guardComfort");
    // No stage and no renderer: the core draws nothing.
    expect(code).not.toContain("CanvasRenderer");
    expect(code).not.toContain("requestFullscreen");
    const size = (await bundle(entry, true)).length;
    console.info(`viewer bundle with the player's core: ${size} bytes minified`);
    expect(size).toBeLessThan(PLAYER_CORE_CEILING);
  }, 60_000);

  it("covers the whole player: stage, input and notes, with the renderer and no editing code", async () => {
    const entry = `
      import { ViewHost } from ${JSON.stringify(join(API, "index.ts"))};
      import { exampleViewExtensions } from ${JSON.stringify(join(EXAMPLES, "view.ts"))};
      import { transitionsExtension, readComfortPreferences } from ${JSON.stringify(join(TRANSITIONS, "index.ts"))};
      import { shapeViewExtension } from ${JSON.stringify(join(SHAPE, "view.ts"))};
      import { routesViewExtension } from ${JSON.stringify(join(ROUTES, "view.ts"))};
      import { mountPlayer, sourceFromSnapshot } from ${JSON.stringify(join(PLAYER, "index.ts"))};
      import { assetsFromSnapshot, sceneFromSnapshot } from ${JSON.stringify(join(RENDERER, "index.ts"))};
      import { createI18n } from ${JSON.stringify(join(I18N, "index.ts"))};
      const i18n = createI18n({ dev: false });
      const host = new ViewHost({ i18n });
      host.load([transitionsExtension, shapeViewExtension, routesViewExtension, ...exampleViewExtensions]);
      globalThis.viewer = (parent, snapshot, stored) => mountPlayer(parent, {
        host,
        i18n,
        source: sourceFromSnapshot(snapshot),
        scene: sceneFromSnapshot(snapshot),
        assets: assetsFromSnapshot(snapshot),
        preferences: readComfortPreferences(stored),
      });
    `;
    const code = await bundle(entry);
    for (const mark of [...EDITING_MARKS, ...EDITOR_MARKS])
      expect(code, mark).not.toContain(mark);
    // The player in a page: the stage with the renderer, full screen, the
    // laser pointer and the notes, in both languages.
    expect(code).toContain("Presentation");
    expect(code).toContain('"roaming"');
    expect(code).toContain("CanvasRenderer");
    expect(code).toContain("requestFullscreen");
    expect(code).toContain("gp-laser");
    expect(code).toContain("Notater for presentasjonen");
    expect(code).toContain("Presenter notes");
    const size = (await bundle(entry, true)).length;
    console.info(`viewer bundle with the whole player: ${size} bytes minified`);
    expect(size).toBeLessThan(PLAYER_CEILING);
  }, 60_000);

  it("is the standalone player: one script, with no editing code, nothing it loads, nothing that ends its element", async () => {
    const plain = await standalone(false);
    for (const mark of [...EDITING_MARKS, ...EDITOR_MARKS])
      expect(plain.code, mark).not.toContain(mark);
    // The player in a page, with what it reads from the page and the element
    // types of the program (shapes, text, images), in both languages.
    expect(plain.code).toContain("CanvasRenderer");
    expect(plain.code).toContain("galatsa-presentation");
    expect(plain.code).toContain("galatsa.shape");
    expect(plain.code).toContain("galatsa.text");
    expect(plain.code).toContain("galatsa.image");
    expect(plain.code).toContain("Start med notatvindu");
    expect(plain.code).toContain("Start with the notes window");
    const { code, chunks } = await standalone(true);
    // One file, which loads nothing: no chunks, no imports, no requests.
    expect(chunks).toBe(1);
    expect(code.startsWith("(function(){")).toBe(true);
    for (const loads of [
      /\bimport\s*\(/,
      /\bimport\s*[{*"']/,
      /\bfetch\s*\(/,
      "XMLHttpRequest",
      "serviceWorker",
      "importScripts",
    ])
      expect(code, String(loads)).not.toMatch(loads);
    // Nothing in it ends the script element it is put in (embed.ts).
    expect(code).not.toMatch(/<\/script/i);
    expect(code).not.toContain("<!--");
    console.info(`standalone player: ${code.length} bytes minified`);
    expect(code.length).toBeLessThan(STANDALONE_CEILING);
  }, 60_000);

  it("carries only files under the player exception, and code of others that asks for nothing", async () => {
    // Every source file of ours in the exported presentation's player names
    // the exception (LICENSES/AdditionRef-Galatsa-Player-exception-1.0.txt);
    // a file that is new in the bundle fails here until it does.
    const { modules } = await standalone(false);
    const ours: string[] = [];
    const theirs: string[] = [];
    const unmarked: string[] = [];
    for (const id of modules) {
      const file = id.split("?")[0]!;
      const path = relative(root, file).split(sep).join("/");
      if (path.split("/").includes("node_modules")) {
        const { name, license } = packageLicence(file);
        theirs.push(`${name} (${license})`);
        expect(LICENCES_FOR_EXPORT, `${name}: ${license}`).toContain(license);
      } else {
        // Nothing but files of the repository (no code a build tool adds).
        expect(path.startsWith("packages/"), id).toBe(true);
        ours.push(path);
        if (!hasPlayerException(path, readFileSync(file, "utf8"))) unmarked.push(path);
      }
    }
    expect(unmarked, `files without "${PLAYER_LICENSE}"`).toEqual([]);
    expect(ours.length).toBeGreaterThan(50);
    expect(ours).toContain("packages/player/src/standalone/main.ts");
    console.info(
      `standalone player: ${ours.length} files of ours, others: ${[...new Set(theirs)].join(", ")}`,
    );
  }, 60_000);

  it("is much smaller than the editing entry with the same extensions", async () => {
    const code = await bundle(`
      import { EditorHost } from ${JSON.stringify(join(API, "editing.ts"))};
      import { exampleExtensions } from ${JSON.stringify(join(EXAMPLES, "index.ts"))};
      const host = new EditorHost();
      host.load(exampleExtensions);
      globalThis.editor = host;
    `);
    expect(code).toContain("Records cannot be created");
    expect(code).toContain("CommandRegistry");
    expect(code.length).toBeGreaterThan(200_000);
  }, 60_000);
});
