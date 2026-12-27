// SPDX-License-Identifier: GPL-3.0-or-later

// Assets the program makes from an element's own data (derived.ts,
// docs/adr/0074-inserting-a-map.md), with a maker the tests hold back: what is
// written and when, what an undo gives, what is only shown, and that nothing
// waits for a maker that never answers but an export.

import type { AssetId, ElementId } from "@galatsa/core";
import {
  addAsset,
  addElement,
  deleteElements,
  forkDoc,
  initDocument,
  setData,
  setTitle,
  syncDocs,
  toSnapshot,
  trackWork,
} from "@galatsa/core/ydoc";
import {
  EXTENSION_API_VERSION,
  defineElementView,
  defineViewExtension,
} from "@galatsa/extension-api";
import {
  CancelledError,
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  insertElement,
  updateElementData,
  type AssetStore,
  type DerivedMade,
  type ExportInput,
} from "@galatsa/extension-api/editing";
import { readGalatsaFile } from "@galatsa/format";
import {
  DocumentStorage,
  createMemoryStore,
  memoryFile,
  memoryLiveness,
} from "@galatsa/storage";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { sessionAssetStore } from "./assets.ts";
import { EditorDocument } from "./document.ts";
import { SAVE_WAIT_MS, type Editor } from "./editor.ts";
import { loadExtensions, registerEditorMessages } from "./extensions.ts";
import { testEditor, testI18n } from "./test-support.ts";

const THING = "test.made/thing";

interface Thing {
  readonly view: string;
  readonly made: { readonly asset: string; readonly for: string } | null;
}

/** What the maker was asked for and has not answered. */
interface Asked {
  readonly view: string;
  cancelled: boolean;
  answer(): void;
  refuse(): void;
}

const assetFor = (view: string): AssetId =>
  `sha256-${[...view].map((c) => c.charCodeAt(0).toString(16)).join("")}`.padEnd(
    71,
    "0",
  ) as AssetId;

const store: AssetStore = {
  async put(content, info) {
    return {
      id: assetFor(await content.text()),
      info: { ...info, byteLength: content.size },
    };
  },
  get: async () => undefined,
};

function world() {
  const asked: Asked[] = [];
  const inputs: ExportInput[] = [];
  let made = 0;
  const view = defineElementView<Thing>({
    name: "thing",
    label: "common:a",
    typeVersion: 1,
    read: (data) => data as unknown as Thing,
    draw: () => {},
  });
  const extension = defineEditExtension({
    view: defineViewExtension({
      id: "test.made",
      version: "0.1.0",
      api: EXTENSION_API_VERSION,
      elementTypes: [view],
    }),
    contributes: {
      elementTypes: [
        defineElementEditing(view, {
          derived: [
            {
              key: "made",
              wanted: (m) => m.view,
              isCurrent: (m) => m.made?.for === m.view,
              make: (m, _box, { cancellation }) =>
                new Promise<DerivedMade>((resolve, reject) => {
                  made++;
                  const entry: Asked = {
                    view: m.view,
                    cancelled: false,
                    answer: () =>
                      resolve({
                        content: new Blob([m.view]),
                        info: { mediaType: "application/x-thing" },
                        value: (asset) => ({ asset, for: m.view }),
                      }),
                    refuse: () => reject(new Error("Refused on purpose")),
                  };
                  asked.push(entry);
                  cancellation.onCancel(() => {
                    entry.cancelled = true;
                    reject(new CancelledError());
                  });
                }),
            },
          ],
        }),
      ],
      commands: [
        defineCommand<string, ElementId>({
          name: "insert",
          label: "common:a",
          quick: true,
          execute: (ctx, view_) =>
            insertElement(ctx, {
              type: THING,
              x: 0,
              y: 0,
              size: { w: 100, h: 100 },
              data: { view: view_, made: null },
            }),
        }),
        defineCommand<{ id: ElementId; view: string }, void>({
          name: "view",
          label: "common:a",
          quick: true,
          execute: (ctx, { id, view: next }) =>
            updateElementData(ctx, id, { view: next }),
        }),
        defineCommand<string, void>({
          name: "title",
          label: "common:a",
          quick: true,
          execute: (ctx, title) => setTitle(ctx.doc, title),
        }),
      ],
      exporters: [
        {
          name: "dump",
          label: "common:a",
          quick: true,
          fileType: {
            label: "common:a",
            mediaTypes: ["text/plain"],
            extensions: ["txt"],
          },
          scopes: ["canvas"],
          async write(input, output) {
            inputs.push(input);
            await output.write(new Uint8Array([1]));
            return { notices: [] };
          },
        },
      ],
    },
  });
  const editors: Editor[] = [];
  const open = (doc: Y.Doc, assetStore: AssetStore = store): Editor => {
    const i18n = testI18n();
    const loaded = loadExtensions(i18n, [extension]);
    expect(loaded.problems).toEqual([]);
    const { editor } = testEditor({
      doc,
      host: loaded.host,
      i18n,
      assetStore,
      exportOptions: { pickTarget: async () => memoryFile("x"), noRenderer: true },
    });
    editors.push(editor);
    return editor;
  };
  const insert = (editor: Editor, name: string): ElementId => {
    const outcome = editor.run<ElementId>("test.made/insert", name);
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.value;
  };
  return {
    asked,
    inputs,
    made: () => made,
    open,
    insert,
    setView: (editor: Editor, id: ElementId, name: string) =>
      expect(editor.run("test.made/view", { id, view: name }).ok).toBe(true),
    close: () => {
      for (const editor of editors) editor.dispose();
    },
  };
}

function newDoc(): Y.Doc {
  const doc = new Y.Doc();
  initDocument(doc);
  return doc;
}

const stored = (doc: Y.Doc, id: ElementId): Thing =>
  toSnapshot(doc).elements[id]!.data as unknown as Thing;
const shown = (editor: Editor, id: ElementId): Thing =>
  editor.scene.element(id)!.data as unknown as Thing;
const forView = (name: string) => ({ asset: assetFor(name), for: name });
const soon = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A document with a thing whose stored asset is for another view, as a file has it. */
function staleDoc(): { doc: Y.Doc; id: ElementId } {
  const doc = newDoc();
  trackWork(doc);
  const id = addElement(doc, {
    type: THING,
    x: 0,
    y: 0,
    size: { w: 100, h: 100 },
    data: { view: "two", made: forView("one") as never },
  });
  return { doc, id };
}

let w = world();
afterEach(() => {
  w.close();
  w = world();
  vi.useRealTimers();
});

describe("what a command here changed", () => {
  it("is made and written outside undo, and an undo and a redo have it back at once", async () => {
    const editor = w.open(newDoc());
    const id = w.insert(editor, "one");
    await soon();
    expect(w.asked.map((a) => a.view)).toEqual(["one"]);
    // Until then the element is as the command left it.
    expect(stored(editor.doc, id).made).toBeNull();
    w.asked[0]!.answer();
    await soon();
    expect(stored(editor.doc, id)).toEqual({ view: "one", made: forView("one") });
    expect(toSnapshot(editor.doc).assets[assetFor("one")]).toEqual({
      mediaType: "application/x-thing",
      byteLength: 3,
    });
    expect(editor.undo.undoStack).toHaveLength(1);

    w.setView(editor, id, "two");
    await soon();
    w.asked[1]!.answer();
    await soon();
    expect(stored(editor.doc, id).made).toEqual(forView("two"));
    expect(editor.undo.undoStack).toHaveLength(2);

    editor.undo.undo();
    // Before the next picture: a microtask, no maker.
    await Promise.resolve();
    expect(stored(editor.doc, id)).toEqual({ view: "one", made: forView("one") });
    expect(editor.undo.redoStack).toHaveLength(1);
    editor.undo.redo();
    await Promise.resolve();
    expect(stored(editor.doc, id)).toEqual({ view: "two", made: forView("two") });
    // Back past the insertion, and all the way again.
    editor.undo.undo();
    editor.undo.undo();
    await soon();
    expect(editor.live.isGone(id)).toBe(true);
    editor.undo.redo();
    editor.undo.redo();
    await soon();
    expect(stored(editor.doc, id)).toEqual({ view: "two", made: forView("two") });
    expect(w.made()).toBe(2);
  });

  it("comes back as the document had it, not made anew, when a view it was opened with is undone to", async () => {
    // Made by an earlier version, of other data than there is now.
    const before = { asset: assetFor("one made before"), for: "one" };
    const doc = newDoc();
    trackWork(doc);
    addAsset(doc, before.asset, { mediaType: "application/x-thing", byteLength: 9 });
    const id = addElement(doc, {
      type: THING,
      x: 0,
      y: 0,
      size: { w: 100, h: 100 },
      data: { view: "one", made: before as never },
    });
    const editor = w.open(doc);
    await soon();
    w.setView(editor, id, "two");
    await soon();
    w.asked[0]!.answer();
    await soon();
    expect(stored(editor.doc, id).made).toEqual(forView("two"));
    editor.undo.undo();
    await Promise.resolve();
    expect(stored(editor.doc, id)).toEqual({ view: "one", made: before });
    editor.undo.redo();
    await Promise.resolve();
    expect(stored(editor.doc, id)).toEqual({ view: "two", made: forView("two") });
    expect(w.asked.map((a) => a.view)).toEqual(["two"]);
  });

  it("is given up when it changes again, and a late answer is not written", async () => {
    const editor = w.open(newDoc());
    const id = w.insert(editor, "one");
    await soon();
    w.setView(editor, id, "two");
    await soon();
    expect(w.asked.map((a) => [a.view, a.cancelled])).toEqual([
      ["one", true],
      ["two", false],
    ]);
    w.asked[0]!.answer();
    await soon();
    expect(stored(editor.doc, id).made).toBeNull();
    w.asked[1]!.answer();
    await soon();
    expect(stored(editor.doc, id).made).toEqual(forView("two"));
  });

  it("is not written to an element that is gone, nor does it bring one back", async () => {
    const editor = w.open(newDoc());
    const id = w.insert(editor, "one");
    await soon();
    // Another user deletes it, having seen all but what is being made.
    const other = forkDoc(editor.doc);
    deleteElements(other, [id]);
    w.asked[0]!.answer();
    await soon();
    expect(stored(editor.doc, id).made).toEqual(forView("one"));
    syncDocs(editor.doc, other);
    expect(editor.live.isGone(id)).toBe(true);

    const next = w.insert(editor, "two");
    await soon();
    deleteElements(editor.doc, [next]);
    await soon();
    expect(w.asked[1]!.cancelled).toBe(true);
    expect(editor.derived.running).toBe(0);
  });

  it("is tried again after the next change, and when the network is back", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const editor = w.open(newDoc());
    const id = w.insert(editor, "one");
    await soon();
    w.asked[0]!.refuse();
    await soon();
    expect(errors).toHaveBeenCalledTimes(1);
    // Nothing waits for what cannot be made.
    await editor.settled();
    expect(w.asked).toHaveLength(1);
    editor.derived.retry();
    await soon();
    w.asked[1]!.refuse();
    await soon();
    w.setView(editor, id, "one");
    w.setView(editor, id, "two");
    w.setView(editor, id, "one");
    await soon();
    w.asked[2]!.answer();
    await soon();
    expect(stored(editor.doc, id).made).toEqual(forView("one"));
    errors.mockRestore();
  });
});

describe("what came with the document, or from another user", () => {
  it("is made and shown from memory, and nothing is written until the user changes something", async () => {
    const { doc, id } = staleDoc();
    const before = Y.encodeStateAsUpdate(doc);
    const editor = w.open(doc);
    await soon();
    w.asked[0]!.answer();
    await soon();
    expect(shown(editor, id)).toEqual({ view: "two", made: forView("two") });
    expect(stored(doc, id).made).toEqual(forView("one"));
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    expect(editor.undo.undoStack).toHaveLength(0);
    // A change of something else takes it along, outside its undo step.
    editor.run("test.made/title", "Talk");
    await soon();
    expect(stored(doc, id)).toEqual({ view: "two", made: forView("two") });
    expect(shown(editor, id)).toEqual({ view: "two", made: forView("two") });
    editor.undo.undo();
    await soon();
    expect(stored(doc, id)).toEqual({ view: "two", made: forView("two") });
    expect(toSnapshot(doc).title).toBe("");
    expect(w.made()).toBe(1);
  });

  it("is not written for a change another user made, but their own is taken when it comes", async () => {
    const editor = w.open(newDoc());
    const id = w.insert(editor, "one");
    await soon();
    w.asked[0]!.answer();
    await soon();
    const other = forkDoc(editor.doc);
    setData(other, id, "view", "two");
    syncDocs(editor.doc, other);
    const before = Y.encodeStateAsUpdate(editor.doc);
    await soon();
    w.asked[1]!.answer();
    await soon();
    expect(shown(editor, id).made).toEqual(forView("two"));
    expect(Y.encodeStateAsUpdate(editor.doc)).toEqual(before);
    setData(other, id, "made", { asset: assetFor("theirs"), for: "two" });
    syncDocs(editor.doc, other);
    await soon();
    expect(shown(editor, id).made).toEqual({ asset: assetFor("theirs"), for: "two" });
  });

  it("is in what is exported, and a user who changed it here at the same time writes only their own", async () => {
    const editor = w.open(newDoc());
    const id = w.insert(editor, "one");
    await soon();
    // Their view comes while ours is being made: theirs to write.
    const other = forkDoc(editor.doc);
    setData(other, id, "view", "two");
    syncDocs(editor.doc, other);
    await soon();
    expect(w.asked[0]!.cancelled).toBe(true);
    w.asked[1]!.answer();
    await soon();
    expect(stored(editor.doc, id).made).toBeNull();
    editor.exports.open();
    await editor.exports.start(editor.exports.initialChoice()!);
    const { elements, assets } = w.inputs[0]!.snapshot;
    expect(elements[id]!.data).toEqual({ view: "two", made: forView("two") });
    expect(Object.keys(assets)).toEqual([assetFor("two")]);
  });
});

describe("a file", () => {
  it("has the asset for what the element is now, and none of those before", async () => {
    const storage = new DocumentStorage({
      backend: createMemoryStore().backend(),
      liveness: memoryLiveness(),
      channels: null,
      lifecycle: false,
      timing: { storeWait: 200, closeWait: 500 },
    });
    const session = await storage.create({ title: "Talk" });
    const editor = w.open(session.doc, sessionAssetStore(session));
    const id = w.insert(editor, "one");
    const made: string[] = [];
    for (const [i, name] of ["one", "two", "three"].entries()) {
      if (i > 0) w.setView(editor, id, name);
      await vi.waitFor(() => expect(w.asked).toHaveLength(i + 1));
      w.asked[i]!.answer();
      await editor.settled();
      made.push(stored(editor.doc, id).made!.asset);
    }
    editor.undo.undo();
    await soon();
    const file = memoryFile("talk.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    const read = await readGalatsaFile(file.bytes!);
    expect(toSnapshot(read.doc).elements[id]!.data).toMatchObject({
      view: "two",
      made: { asset: made[1], for: "two" },
    });
    expect([...read.assets.keys()]).toEqual([made[1]]);
    await session.close();
  });
});

describe("a maker that never answers", () => {
  it("does not keep the presentation from being saved as a file, with all the user did", async () => {
    const storage = new DocumentStorage({
      backend: createMemoryStore().backend(),
      liveness: memoryLiveness(),
      channels: null,
      lifecycle: false,
      timing: { storeWait: 200, closeWait: 500 },
    });
    const session = await storage.create({ title: "Talk" });
    const editor = w.open(session.doc);
    const i18n = testI18n();
    registerEditorMessages(i18n);
    const file = memoryFile("talk.galatsa");
    const document = new EditorDocument(session, {
      i18n,
      warnOnUnload: false,
      pickTarget: async () => file,
    });
    document.beforeSave = () => editor.settleForSave();
    const id = w.insert(editor, "one");
    await soon();
    expect(editor.derived.running).toBe(1);
    const began = performance.now();
    const saved = await document.saveAsFile();
    expect(saved?.ok).toBe(true);
    // It waited a while for the maker, and no longer.
    expect(performance.now() - began).toBeGreaterThan(SAVE_WAIT_MS - 50);
    const read = await readGalatsaFile(file.bytes!);
    expect(toSnapshot(read.doc).elements[id]!.data).toEqual({ view: "one", made: null });
    // The store has it as well, without any wait.
    expect(await session.flush()).toBe(true);
    await session.close();
  }, 20_000);

  it("holds an export until it is cancelled, and the rest of the program goes on", async () => {
    const editor = w.open(newDoc());
    const id = w.insert(editor, "one");
    await soon();
    editor.exports.open();
    const running = editor.exports.start(editor.exports.initialChoice()!);
    await soon();
    expect(editor.exports.state).toMatchObject({ phase: "running", progress: undefined });
    editor.run("test.made/title", "Talk");
    expect(toSnapshot(editor.doc).title).toBe("Talk");
    editor.exports.cancel();
    expect(await running).toBe(false);
    expect(editor.exports.state.phase).toBe("choosing");
    expect(w.inputs).toHaveLength(0);
    // Asked again, and answered this time.
    const again = editor.exports.start(editor.exports.initialChoice()!);
    await soon();
    w.asked[0]!.answer();
    await again;
    expect(w.inputs[0]!.snapshot.elements[id]!.data).toEqual({
      view: "one",
      made: forView("one"),
    });
  });
});
