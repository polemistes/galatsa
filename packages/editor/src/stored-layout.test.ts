// SPDX-License-Identifier: GPL-3.0-or-later

// Line breaking stored with the text, in the editor
// (docs/adr/0032-same-text-everywhere.md): what changes a text, its style or
// its width stores its lines in the same undo step, and an undo gives back
// lines for the text it gives back; a colour keeps them; a resize and a
// scale fit the height and store the lines anew; two users who change the
// same text at once never leave lines for another text than the one there.

import type { ElementId } from "@galatsa/core";
import { dataMap, initDocument, roots } from "@galatsa/core/ydoc";
import { readData } from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { TEXT_COMMANDS, readText, styleOf, textExtension } from "@galatsa/extension-text";
import { ViewHost } from "@galatsa/extension-api";
import { textViewExtension } from "@galatsa/extension-text/view";
import {
  CanvasRenderer,
  DEFAULT_FAMILIES,
  readStoredLayout,
  sceneFromSnapshot,
  type TextEditOptions,
  type TextEditSession,
  type TextSelection,
} from "@galatsa/renderer";
import { toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { Editor } from "./editor.ts";
import { loadExtensions } from "./extensions.ts";
import { nullContext, testEditor, testI18n } from "./test-support.ts";

function fresh(): Y.Doc {
  const doc = new Y.Doc();
  initDocument(doc);
  return doc;
}

/** A stand-in for the editing element: it keeps the selection it is given. */
function session(id: string, options: TextEditOptions): TextEditSession {
  let selection: TextSelection = options.selection ?? { index: 0, length: 0 };
  return {
    id,
    element: {} as HTMLElement,
    composing: false,
    setContent: (_content, next) => {
      if (next) selection = next;
    },
    setTarget: () => {},
    selection: () => selection,
    select: (next) => {
      selection = next;
    },
    contentHeight: () => 0,
    end: () => {},
  };
}

function editorOn(doc = fresh()): Editor {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [textExtension]);
  expect(loaded.problems).toEqual([]);
  const { editor } = testEditor({ doc, i18n, host: loaded.host, textSessions: session });
  editor.undo.captureTimeout = 0;
  return editor;
}

function must<R>(editor: Editor, command: string, args?: unknown): R {
  const outcome = editor.run<R>(command, args);
  if (!outcome.ok) throw new Error(`${command} was refused: ${JSON.stringify(outcome)}`);
  return outcome.value;
}

const LONG = "Ord etter ord etter ord, til linja er full og teksten må brytes";

function text(editor: Editor, words = LONG): ElementId {
  return must<ElementId>(editor, TEXT_COMMANDS.insert, {
    x: 0,
    y: 0,
    w: 200,
    text: words,
    scale: 1,
  });
}

function size(editor: Editor, id: ElementId): { w: number; h: number } {
  return roots(editor.doc).elements.get(id)!.get("size") as { w: number; h: number };
}

/** The stored lines, read as the renderer reads them; null where they are not for the text. */
function lines(editor: Editor, id: ElementId) {
  const data = readData({ doc: editor.doc }, id);
  const model = readText(data, () => {});
  return readStoredLayout(
    data["layout"],
    model.text,
    styleOf(model),
    size(editor, id).w,
    DEFAULT_FAMILIES,
  );
}

function stored(editor: Editor, id: ElementId): unknown {
  return dataMap(editor.doc, id).get("layout");
}

describe("line breaking stored with the text", () => {
  it("is stored with a new text, and gives its height", () => {
    const editor = editorOn();
    const id = text(editor);
    const layout = lines(editor, id);
    expect(layout).not.toBeNull();
    expect(layout!.lineCount).toBeGreaterThan(1);
    expect(layout!.height).toBeCloseTo(size(editor, id).h, 6);
    expect(editor.undo.undoStack.length).toBe(1);
  });

  it("is stored anew by a command that changes how the text is laid out, in its step", () => {
    const editor = editorOn();
    const id = text(editor);
    const before = stored(editor, id);
    must(editor, TEXT_COMMANDS.bold, { ids: [id] });
    expect(stored(editor, id)).not.toEqual(before);
    expect(lines(editor, id)).not.toBeNull();
    expect(editor.undo.undoStack.length).toBe(2);
    editor.undo.undo();
    expect(stored(editor, id)).toEqual(before);
    expect(lines(editor, id)).not.toBeNull();
    // The alignment moves the lines: stored anew.
    must(editor, TEXT_COMMANDS.setStyle, { ids: [id], key: "align", value: "right" });
    expect(stored(editor, id)).not.toEqual(before);
    expect(lines(editor, id)).not.toBeNull();
  });

  it("is kept when only the colour changes", () => {
    const editor = editorOn();
    const id = text(editor);
    const before = stored(editor, id);
    must(editor, TEXT_COMMANDS.setStyle, { ids: [id], key: "color", value: "#ff0000" });
    expect(stored(editor, id)).toEqual(before);
    expect(lines(editor, id)).not.toBeNull();
  });

  it("follows a resize and a scale with the height, in the same step", () => {
    const editor = editorOn();
    const id = text(editor);
    const narrow = size(editor, id);
    const count = lines(editor, id)!.lineCount;
    must(editor, BASICS.resize, { id, w: 600, h: narrow.h });
    const wide = size(editor, id);
    expect(wide.w).toBe(600);
    expect(lines(editor, id)!.lineCount).toBeLessThan(count);
    expect(wide.h).toBeCloseTo(lines(editor, id)!.height, 6);
    expect(wide.h).toBeLessThan(narrow.h);
    editor.undo.undo();
    expect(size(editor, id)).toEqual(narrow);
    expect(lines(editor, id)!.lineCount).toBe(count);
    // A scale makes the box wider, and the text's lines follow.
    must(editor, BASICS.scale, { ids: [id], anchor: { x: 0, y: 0 }, factor: 3 });
    expect(size(editor, id).w).toBeCloseTo(600, 9);
    expect(size(editor, id).h).toBeCloseTo(wide.h, 6);
    expect(lines(editor, id)).not.toBeNull();
    expect(editor.undo.undoStack.length).toBe(2);
  });

  it("a resize to a taller box keeps the height, with the lines, in one step", () => {
    const editor = editorOn();
    const id = text(editor);
    const fitted = size(editor, id);
    const min = (): unknown => dataMap(editor.doc, id).get("minHeight") ?? null;
    const steps = editor.undo.undoStack.length;
    must(editor, BASICS.resize, { id, w: 300, h: 500 });
    expect(size(editor, id)).toEqual({ w: 300, h: 500 });
    expect(min()).toBe(500);
    expect(lines(editor, id)).not.toBeNull();
    expect(lines(editor, id)!.height).toBeLessThan(500);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    // Wider only: the height the user gave stays.
    must(editor, BASICS.resize, { id, w: 600, h: 500 });
    expect(size(editor, id)).toEqual({ w: 600, h: 500 });
    // Scaled, the least height is scaled with the box.
    must(editor, BASICS.scale, { ids: [id], anchor: { x: 0, y: 0 }, factor: 0.5 });
    expect(size(editor, id).w).toBeCloseTo(300, 9);
    expect(size(editor, id).h).toBeCloseTo(250, 9);
    expect(min()).toBeCloseTo(250, 9);
    // Dragged up into its text: the box follows the text again.
    must(editor, BASICS.resize, { id, w: 200, h: 1 });
    expect(min()).toBeNull();
    expect(size(editor, id)).toEqual(fitted);
    // Each of them one undo step, and undone, the box is as it was.
    while (editor.undo.undoStack.length > steps) editor.undo.undo();
    expect(size(editor, id)).toEqual(fitted);
    expect(min()).toBeNull();
  });

  it("is not for the text any more after a change that does not lay it out, and is drawn anew", () => {
    const editor = editorOn();
    const id = text(editor);
    // A change straight to the shared text, as another program might make.
    editor.doc.transact(() =>
      (dataMap(editor.doc, id).get("text") as Y.Text).insert(0, "X"),
    );
    expect(stored(editor, id)).not.toBeNull();
    expect(lines(editor, id)).toBeNull();
  });

  it("never stays for another text when two users change the same text at once", () => {
    const docA = fresh();
    const a = editorOn(docA);
    const id = text(a);
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    const b = editorOn(docB);
    expect(lines(b, id)).not.toBeNull();
    // At the same time: A makes the text bold, B makes it a list and wider.
    must(a, TEXT_COMMANDS.bold, { ids: [id] });
    must(b, TEXT_COMMANDS.bullets, { ids: [id] });
    must(b, BASICS.resize, { id, w: 300, h: size(b, id).h });
    expect(lines(a, id)).not.toBeNull();
    expect(lines(b, id)).not.toBeNull();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA), "from-a");
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB), "from-b");
    // Both have the same text, bold and a list at 300: lines that one of
    // them stored are for neither, and are not used.
    expect(stored(a, id)).toEqual(stored(b, id));
    expect(lines(a, id)).toBeNull();
    expect(lines(b, id)).toBeNull();
    // The next change of it, on either side, stores lines for it again.
    must(a, TEXT_COMMANDS.setStyle, { ids: [id], key: "align", value: "center" });
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA), "from-a");
    expect(lines(a, id)).not.toBeNull();
    expect(lines(b, id)).not.toBeNull();
  });

  it("draws a saved text by its stored lines with the viewing part alone, as the player does", () => {
    const editor = editorOn();
    const id = text(editor);
    // A snapshot, the text extension's viewing part and a renderer of its
    // own: what the standalone player draws with (packages/player).
    const host = new ViewHost();
    expect(host.load([textViewExtension])).toEqual([]);
    const renderer = new CanvasRenderer({ host });
    renderer.attach(nullContext(), { width: 800, height: 600, devicePixelRatio: 1 });
    renderer.setScene(sceneFromSnapshot(toSnapshot(editor.doc)));
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    const drawn = renderer.drawnText(id);
    expect(drawn?.stored).toBe(true);
    expect(drawn!.lines.map((l) => l.start)).toEqual(
      lines(editor, id)!.lines.map((l) => l.start),
    );
  });

  it("is stored anew with the height when a list's indent wraps a line, also while the text is edited", () => {
    const editor = editorOn();
    // One line of 9 characters at 24 units (the estimate: 13.2 units each)
    // in a box of 130; with the list's indent of 36 it wraps.
    const make = (): ElementId =>
      must<ElementId>(editor, TEXT_COMMANDS.insert, {
        x: 0,
        y: 0,
        w: 130,
        text: "aaaa bbbb",
        scale: 1,
      });
    const id = make();
    expect(lines(editor, id)!.lineCount).toBe(1);
    const steps = editor.undo.undoStack.length;
    must(editor, TEXT_COMMANDS.bullets, { ids: [id] });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(lines(editor, id)?.lineCount).toBe(2);
    expect(size(editor, id).h).toBeCloseTo(lines(editor, id)!.height, 6);

    // The same from the keyboard's command while the text is edited in place.
    const edited = make();
    expect(editor.editText(edited)).toBe(true);
    editor.services.text.select(0, 4);
    must(editor, TEXT_COMMANDS.numbers, {});
    expect(lines(editor, edited)?.lineCount).toBe(2);
    expect(size(editor, edited).h).toBeCloseTo(lines(editor, edited)!.height, 6);
  });
});
