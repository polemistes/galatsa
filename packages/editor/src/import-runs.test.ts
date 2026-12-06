// SPDX-License-Identifier: GPL-3.0-or-later

// Imports that run (docs/adr/0054-import-svg-and-pdf.md): their progress,
// cancelling one (nothing is pasted), the report of one that gave more than
// one notice, and work a command starts through the imports service.

import { FRAME_TYPE } from "@galatsa/core";
import { toSnapshot } from "@galatsa/core/ydoc";
import {
  buildFragment,
  defineCommand,
  defineEditExtension,
  EXTENSION_API_VERSION,
  throwIfCancelled,
  type EditExtension,
  type ImportContext,
  type ImportWork,
} from "@galatsa/extension-api/editing";
import {
  imageExtension,
  shapeExtension,
  textExtension,
} from "@galatsa/extension-examples";
import { fixturesExtension } from "@galatsa/extension-basics/testing";
import { describe, expect, it } from "vitest";
import { sessionAssetStore, type AssetAccess } from "./assets.ts";
import { loadExtensions } from "./extensions.ts";
import { ImportRuns, reportLines, type ImportFile } from "./import.ts";
import { testEditor, testI18n } from "./test-support.ts";

function file(name: string, bytes = new Uint8Array([1, 2, 3])): ImportFile {
  return {
    name,
    type: "",
    size: bytes.length,
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

/** A promise and the function that settles it. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

const access: AssetAccess = {
  putAsset: async () => "sha256-00" as never,
  getAsset: async () => undefined,
  putPreviews: async () => {},
  previewFacts: async () => [],
  getPreview: async () => undefined,
};

/**
 * An editor with a test importer for ".slow" files: it reports halfway,
 * waits for `step`, then makes a frame and gives `notices`.
 */
function editorWithSlowImporter(notices: { message: string }[] = []) {
  const step = gate();
  const seen: (number | undefined)[] = [];
  const work: ImportWork[] = [];
  const extension: EditExtension = defineEditExtension({
    view: { id: "slow", version: "1.0.0", api: EXTENSION_API_VERSION },
    contributes: {
      importers: [
        {
          name: "slow",
          label: "common:a",
          quick: true,
          fileTypes: [{ label: "common:a", mediaTypes: [], extensions: ["slow"] }],
          async read(_source, context: ImportContext) {
            context.progress(0.5);
            await step.wait;
            throwIfCancelled(context.cancellation);
            return {
              fragment: buildFragment([
                { container: "frame", x: 0, y: 0, w: 10, h: 10, children: [] },
              ]),
              notices: notices.map((n) => ({ message: n.message as never })),
            };
          },
        },
      ],
      commands: [
        defineCommand<{ name: string }, void>({
          name: "rename-all",
          label: "common:a",
          undoLabel: "common:a",
          quick: true,
          internal: true,
          execute(ctx, args) {
            ctx.services.notices.show("common:a", { name: args.name });
          },
        }),
      ],
    },
  });
  const loaded = loadExtensions(testI18n(), [
    textExtension,
    shapeExtension,
    imageExtension,
    fixturesExtension,
    extension,
  ]);
  const { editor } = testEditor({
    host: loaded.host,
    assetStore: sessionAssetStore(access, async () => []),
  });
  editor.subscribe(() => {
    const progress = editor.importProgress;
    if (progress !== null) seen.push(progress.fraction);
  });
  return { editor, step, seen, work };
}

const frames = (editor: ReturnType<typeof testEditor>["editor"]) =>
  Object.values(toSnapshot(editor.doc).elements).filter((e) => e.type === FRAME_TYPE);

describe("an import that runs", () => {
  it("shows its progress, and pastes when it ends", async () => {
    const { editor, step, seen } = editorWithSlowImporter();
    const done = editor.importFiles([file("a.slow")]);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.importing).toBe(true);
    expect(seen).toContain(0.5);
    step.open();
    expect(await done).toBe(true);
    expect(editor.importing).toBe(false);
    expect(editor.importProgress).toBeNull();
    expect(frames(editor)).toHaveLength(1);
  });

  it("cancelled, pastes nothing and tells nothing", async () => {
    const { editor, step } = editorWithSlowImporter([{ message: "common:a" }]);
    const steps = editor.undo.undoStack.length;
    const done = editor.importFiles([file("a.slow"), file("b.slow")]);
    await new Promise((r) => setTimeout(r, 0));
    editor.cancelImport();
    step.open();
    expect(await done).toBe(false);
    expect(frames(editor)).toHaveLength(0);
    expect(editor.undo.undoStack.length).toBe(steps);
    expect(editor.notice).toBeNull();
    expect(editor.importReport).toBeNull();
  });

  it("shows one notice as a notice, and more in the report, each once with a count", async () => {
    const one = editorWithSlowImporter([{ message: "common:a" }]);
    one.step.open();
    await one.editor.importFiles([file("a.slow")]);
    expect(one.editor.notice).toEqual({ message: "common:a" });
    expect(one.editor.importReport).toBeNull();

    const many = editorWithSlowImporter([
      { message: "common:a" },
      { message: "common:b" },
      { message: "common:a" },
    ]);
    many.step.open();
    await many.editor.importFiles([file("a.slow")]);
    expect(many.editor.notice).toBeNull();
    expect(many.editor.importReport).toEqual([
      { message: "common:a", count: 2 },
      { message: "common:b", count: 1 },
    ]);
    many.editor.dismissImportReport();
    expect(many.editor.importReport).toBeNull();
  });
});

describe("work a command starts", () => {
  it("runs the command it gives, once, and refuses a second while it runs", async () => {
    const { editor } = editorWithSlowImporter();
    const step = gate();
    const started = editor.services.imports.start({
      async read(context) {
        expect(context.assets).toBeDefined();
        await step.wait;
        return { command: "slow/rename-all", args: { name: "x" }, notices: [] };
      },
    });
    expect(started).toBe(true);
    expect(editor.services.imports.running()).toBe(true);
    expect(
      editor.services.imports.start({
        read: async () => ({ command: null, notices: [] }),
      }),
    ).toBe(false);
    step.open();
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.services.imports.running()).toBe(false);
    expect(editor.notice).toEqual({ message: "common:a", values: { name: "x" } });
  });

  it("says so when the command it gives is refused, and runs nothing when cancelled", async () => {
    const { editor } = editorWithSlowImporter();
    editor.services.imports.start({
      read: async () => ({ command: "slow/no-such-command", notices: [] }),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.notice).toEqual({ message: "editor:import.workFailed" });
    editor.dismissNotice();

    const step = gate();
    editor.services.imports.start({
      async read() {
        await step.wait;
        return { command: "slow/rename-all", args: { name: "y" }, notices: [] };
      },
    });
    editor.cancelImport();
    step.open();
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.notice).toBeNull();
  });
});

describe("the report and the runs", () => {
  it("counts the same notice with the same values once", () => {
    expect(
      reportLines([
        { message: "x:a", values: { n: 1 } },
        { message: "x:a", values: { n: 2 } },
        { message: "x:a", values: { n: 1 } },
      ]),
    ).toEqual([
      { message: "x:a", values: { n: 1 }, count: 2 },
      { message: "x:a", values: { n: 2 }, count: 1 },
    ]);
  });

  it("tells progress in steps of a percent, and cancels every run", () => {
    let changes = 0;
    const runs = new ImportRuns(() => changes++);
    const a = runs.begin();
    const b = runs.begin();
    expect(changes).toBe(2);
    b.progress(0.001);
    b.progress(0.004);
    expect(changes).toBe(3);
    expect(runs.progress).toEqual({ fraction: 0.001 });
    b.progress(0.02);
    expect(runs.progress).toEqual({ fraction: 0.02 });
    let heard = 0;
    a.cancellation.onCancel(() => heard++);
    runs.cancel();
    expect(a.cancellation.cancelled && b.cancellation.cancelled).toBe(true);
    expect(heard).toBe(1);
    a.finish();
    b.finish();
    b.finish();
    expect(runs.running).toBe(false);
  });
});
