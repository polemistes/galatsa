// SPDX-License-Identifier: GPL-3.0-or-later

// Text styles in the editor (docs/adr/0023): a text pasted into a
// presentation with other styles is fitted to them in the paste's undo step;
// a change of a style by another user fits the texts here that it reaches
// (one made or moved to the style meanwhile, one deleted that an undo brings
// back), not as an undo step of this user's.

import type { ElementId } from "@galatsa/core";
import { initDocument, roots, setSetting } from "@galatsa/core/ydoc";
import { BASICS } from "@galatsa/extension-basics";
import { TEXT_COMMANDS, textExtension } from "@galatsa/extension-text";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { Editor } from "./editor.ts";
import { loadExtensions } from "./extensions.ts";
import { presentationWatch } from "./present.ts";
import { elementsReading } from "./scene-source.ts";
import { testEditor, testI18n } from "./test-support.ts";

const LINE = 1.2;

function editorOn(doc: Y.Doc): Editor {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [textExtension]);
  expect(loaded.problems).toEqual([]);
  return testEditor({ doc, i18n, host: loaded.host }).editor;
}

function fresh(): Y.Doc {
  const doc = new Y.Doc();
  initDocument(doc);
  return doc;
}

function must<R>(editor: Editor, command: string, args?: unknown): R {
  const outcome = editor.run<R>(command, args);
  if (!outcome.ok) throw new Error(`${command} was refused`);
  return outcome.value;
}

/** A one-line title, wide enough never to wrap. */
function title(editor: Editor, y = 0): ElementId {
  return must<ElementId>(editor, TEXT_COMMANDS.insert, {
    x: 0,
    y,
    w: 5000,
    text: "Hi",
    style: "title",
    scale: 1,
  });
}

function height(editor: Editor, id: ElementId): number {
  return (roots(editor.doc).elements.get(id)!.get("size") as { h: number }).h;
}

const settle = (): Promise<void> => new Promise((resolve) => queueMicrotask(resolve));

describe("text styles in the editor", () => {
  it("a text pasted into a presentation with other styles takes their height, in the paste's step", () => {
    const from = editorOn(fresh());
    const to = editorOn(fresh());
    setSetting(to.doc, "galatsa.text.style.title.fontSize", 128);
    const id = title(from);
    expect(height(from, id)).toBeCloseTo(64 * LINE);
    const fragment = must<unknown>(from, BASICS.copy, { ids: [id] });
    const steps = to.undo.undoStack.length;
    const pasted = must<{ ids: ElementId[] }>(to, BASICS.paste, { fragment });
    const copy = pasted.ids[0]!;
    expect(height(to, copy)).toBeCloseTo(128 * LINE);
    expect(to.undo.undoStack.length).toBe(steps + 1);
    // A duplicate in the same presentation keeps the height.
    const twin = must<{ ids: ElementId[] }>(to, BASICS.duplicate, { ids: [copy] })
      .ids[0]!;
    expect(height(to, twin)).toBeCloseTo(128 * LINE);
  });

  it("another user's change of a style fits what it reaches here, not as an undo step", async () => {
    const docA = fresh();
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    // Every change goes to the other side at once, as a server would.
    docA.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "from-b") Y.applyUpdate(docB, update, "from-a");
    });
    docB.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "from-a") Y.applyUpdate(docA, update, "from-b");
    });
    const a = editorOn(docA);
    const b = editorOn(docB);
    const kept = title(b, 0);
    const deleted = title(b, 200);
    must(b, BASICS.delete, { ids: [deleted] });
    const bSteps = b.undo.undoStack.length;

    a.run(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 100 });
    // A fitted the title that is seen, and B has A's change.
    expect(height(b, kept)).toBeCloseTo(100 * LINE);
    await settle();
    // B's fitting is no step of B's; an undo of the deletion brings the
    // deleted title back at the new height, on both sides.
    expect(b.undo.undoStack.length).toBe(bSteps);
    b.undo.undo();
    expect(b.live.isGone(deleted)).toBe(false);
    expect(height(b, deleted)).toBeCloseTo(100 * LINE);
    expect(height(a, deleted)).toBeCloseTo(100 * LINE);
  });

  it("a text made here while another user changes its style gets that style's height", async () => {
    const docA = fresh();
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    const a = editorOn(docA);
    const b = editorOn(docB);
    // Made at the same time, before either side hears of the other.
    const made = title(b);
    a.run(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 90 });
    const steps = b.undo.undoStack.length;
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA), "from-a");
    expect(height(b, made)).toBeCloseTo(64 * LINE);
    await settle();
    expect(height(b, made)).toBeCloseTo(90 * LINE);
    expect(b.undo.undoStack.length).toBe(steps);
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB), "from-b");
    expect(height(a, made)).toBeCloseTo(90 * LINE);
  });

  it("a change of a style draws again only the texts of that style", () => {
    const editor = editorOn(fresh());
    const titled = title(editor);
    const body = must<ElementId>(editor, TEXT_COMMANDS.insert, {
      x: 0,
      y: 300,
      text: "b",
    });
    expect(
      elementsReading(editor.doc, editor.live, editor.host, [
        "galatsa.text.style.title.color",
      ]),
    ).toEqual([titled]);
    expect(
      elementsReading(editor.doc, editor.live, editor.host, [
        "galatsa.text.style.body.bold",
      ]),
    ).toEqual([body]);
    expect(
      elementsReading(editor.doc, editor.live, editor.host, ["core.background"]),
    ).toEqual([]);
  });

  it("a text measured before its fonts had loaded is fitted again when they have, not as a step", () => {
    const editor = editorOn(fresh());
    const id = title(editor);
    const real = editor.renderer.textLayout.bind(editor.renderer);
    // The fonts are not loaded yet: the height is a guess, and there are no
    // lines to store.
    editor.renderer.textLayout = (content, style, width) => ({
      height: real(content, style, width).height / 2,
      provisional: true,
      stored: null,
    });
    must(editor, TEXT_COMMANDS.changeStyle, {
      ids: [],
      key: "title.fontSize",
      value: 100,
    });
    expect(height(editor, id)).toBeCloseTo((100 * LINE) / 2);
    const steps = editor.undo.undoStack.length;
    editor.renderer.textLayout = real;
    editor.fontsLoaded();
    expect(height(editor, id)).toBeCloseTo(100 * LINE);
    expect(editor.undo.undoStack.length).toBe(steps);
    // Nothing is left to fit again.
    editor.renderer.textLayout = () => ({ height: 1, provisional: false, stored: null });
    editor.fontsLoaded();
    expect(height(editor, id)).toBeCloseTo(100 * LINE);
  });

  it("tells a presentation of the texts a change of a style reaches, for the stage and the notes' pictures", async () => {
    const editor = editorOn(fresh());
    const titled = title(editor);
    must<ElementId>(editor, TEXT_COMMANDS.insert, { x: 0, y: 300, text: "b" });
    const reports: ElementId[][] = [];
    const stop = presentationWatch(editor)((ids) => reports.push([...ids]));
    editor.run(TEXT_COMMANDS.changeStyle, {
      ids: [],
      key: "title.color",
      value: "#ff0000",
    });
    await settle();
    expect(reports.length).toBe(1);
    expect(reports[0]).toContain(titled);
    stop();
    editor.run(TEXT_COMMANDS.changeStyle, {
      ids: [],
      key: "title.color",
      value: "#00ff00",
    });
    await settle();
    expect(reports.length).toBe(1);
  });
});
