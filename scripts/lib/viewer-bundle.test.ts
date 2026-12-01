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
// and checked the same way (docs/adr/NNNN-the-standalone-player.md).
//
// What guards the quality is the marks: a bundle that carries editing code,
// Yjs, Svelte or the editor fails. The sizes are tripwires, not budgets: each
// is measured minified, as a player is shipped, and the ceiling is what was
// measured plus 15 % (the rule of F2-02, after E29: a number without a reason
// is no limit), so that growth nobody noticed fails the test and is looked at.
// The marks are looked for in the bundle before it is minified, where the
// names of classes (Yjs's UndoManager, the editor's CommandRegistry) are
// still there to be found.

import { join } from "node:path";
import { build, type Rolldown } from "vite";
import { describe, expect, it } from "vitest";
import { workspaceConfig } from "../../vite.shared.ts";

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
async function standalone(minify: boolean): Promise<{ code: string; chunks: number }> {
  const result = await build({
    configFile: join(root, "packages/player/vite.config.ts"),
    root: join(root, "packages/player"),
    logLevel: "silent",
    build: { write: false, minify },
  });
  const outputs = (
    Array.isArray(result) ? result : [result]
  ) as Rolldown.RolldownOutput[];
  return { code: codeOf(result), chunks: outputs.flatMap((o) => o.output).length };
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
const VIEWER_CEILING = 62_000;
const PLAYER_CORE_CEILING = 117_000;
const PLAYER_CEILING = 274_000;
const STANDALONE_CEILING = 237_000;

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
