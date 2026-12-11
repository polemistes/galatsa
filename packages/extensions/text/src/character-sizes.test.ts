// SPDX-License-Identifier: GPL-3.0-or-later

// The size of selected characters (docs/adr/0070-character-sizes.md): the
// attribute `size` on characters, a factor of their paragraph's size. The
// reader is total (any value of it, and any data, gives sizes that can be
// shown, never an error); the size field is offered only while a text is
// edited, and sets the selected characters' size exactly, per paragraph, as
// one undo step with the height; with only a caret, what is typed next.
// Two users who size and type in one text at once both keep their work.
// "Reset to the style" takes the sizes away.

import type { ElementId } from "@galatsa/core";
import { createUndoManager, dataMap, edit, initDocument } from "@galatsa/core/ydoc";
import {
  EditorHost,
  documentSettings,
  type CommandEnvironment,
} from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  editedSize,
  MAX_SIZE_FACTOR,
  mixedSizes,
  readText,
  selectedSizes,
  TEXT_COMMANDS,
  textEditing,
  textExtension,
  textView,
  type TextModel,
} from "./index.ts";

function setup(doc = new Y.Doc()) {
  if (doc.getMap("meta").size === 0) initDocument(doc);
  const undo = createUndoManager(doc, { captureTimeout: 0 });
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  expect(host.load([textExtension])).toEqual([]);
  const services = createTestServices(doc);
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = <R = unknown>(id: string, args?: unknown) =>
    host.commands.execute<R>(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = run<R>(id, args);
    if (!outcome.ok) throw new Error(`${id}: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const model = (id: ElementId): TextModel =>
    readText(
      Object.fromEntries(
        [...dataMap(doc, id).entries()].map(([k, v]) => [
          k,
          v instanceof Y.Text ? { $y: "text", delta: v.toDelta() } : v,
        ]),
      ) as never,
      () => {},
      documentSettings({ doc }),
    );
  const text = (id: ElementId): Y.Text => dataMap(doc, id).get("text") as Y.Text;
  const insert = (value: string, args: Record<string, unknown> = {}): ElementId =>
    must<ElementId>(TEXT_COMMANDS.insert, {
      x: 0,
      y: 0,
      w: 5000,
      scale: 1,
      text: value,
      ...args,
    });
  const editAt = (id: ElementId, index: number, length = 0) => {
    services.state.text = { id, key: "text", index, length };
  };
  const size = (id: ElementId, value: unknown) =>
    run(TEXT_COMMANDS.setStyle, { ids: [id], key: "fontSize", value });
  return { doc, undo, services, run, must, model, text, insert, editAt, size };
}

/** A small, repeatable source of random numbers (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function junk(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * 9);
  switch (pick) {
    case 0:
      return null;
    case 1:
      return next() < 0.5;
    case 2:
      return (next() - 0.5) * 10 ** Math.floor(next() * 12 - 6);
    case 3:
      return [0, -1, NaN, Infinity, MAX_SIZE_FACTOR * 4, 1e-30][Math.floor(next() * 6)];
    case 4:
      return String(next());
    case 5:
      return depth > 2 ? 1 : [junk(next, depth + 1), junk(next, depth + 1)];
    case 6:
      return depth > 2 ? {} : { size: junk(next, depth + 1) };
    default:
      return next() * 4;
  }
}

describe("the size of characters", () => {
  it("is read totally: any attribute or data gives sizes that can be shown", () => {
    const next = random(7);
    for (let i = 0; i < 2000; i++) {
      const delta: { insert: unknown; attributes?: unknown }[] = [];
      const n = 1 + Math.floor(next() * 5);
      for (let k = 0; k < n; k++)
        delta.push({
          insert: next() < 0.2 ? "\n" : next() < 0.1 ? { image: 1 } : "ab c",
          ...(next() < 0.8
            ? {
                attributes: {
                  size: junk(next),
                  style: next() < 0.3 ? "title" : junk(next),
                },
              }
            : {}),
        });
      const data: Record<string, unknown> = { text: { $y: "text", delta } };
      if (next() < 0.5) data["fontSize"] = junk(next);
      if (next() < 0.5) data["scale"] = junk(next);
      const m = readText(data as never, () => {});
      const length = delta.reduce(
        (sum, op) => sum + (typeof op.insert === "string" ? op.insert.length : 1),
        0,
      );
      const index = Math.floor(next() * (length + 2)) - 1;
      const span = Math.floor(next() * 4);
      for (const s of [
        editedSize(m, { index, length: span }),
        editedSize(m, { index, length: 0, pending: { size: junk(next) } }),
        ...selectedSizes(m, index, span),
      ]) {
        expect(Number.isFinite(s)).toBe(true);
        expect(s).toBeGreaterThan(0);
      }
      expect(typeof mixedSizes(m, { index, length: span })).toBe("boolean");
    }
  });

  it("is offered only while the text is edited: not for boxes as wholes", () => {
    const { insert, size, editAt, model } = setup();
    const id = insert("Some words");
    expect(size(id, 30).ok).toBe(false);
    const field = textEditing.properties!.find((f) => f.key === "fontSize")!;
    expect(field.whileEditing).toBe(true);
    editAt(id, 0, 4);
    expect(field.textValue!(model(id), { id, key: "text", index: 0, length: 4 })).toBe(
      24,
    );
  });

  it("sets the selected characters' size exactly, per paragraph, as one undo step with the height", () => {
    const { insert, size, editAt, text, undo, model, doc } = setup();
    const id = insert("Heading text\nBody text");
    // The first paragraph a heading (64), the second body text (24).
    edit(doc, () => text(id).format(12, 1, { style: "title" }));
    editAt(id, 8, 10);
    expect(mixedSizes(model(id), { index: 8, length: 10 })).toBe(true);
    const steps = undo.undoStack.length;
    const h = dataMap(doc, id);
    expect(size(id, 32).ok).toBe(true);
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(text(id).toDelta()).toEqual([
      { insert: "Heading " },
      { insert: "text", attributes: { size: 0.5 } },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Body ", attributes: { size: 32 / 24 } },
      { insert: "text\n" },
    ]);
    expect(selectedSizes(model(id), 8, 10).every((s) => Math.abs(s - 32) < 1e-9)).toBe(
      true,
    );
    expect(h.get("fontSize")).toBeUndefined();
    // The same size again is not offered; a size that is no size is refused.
    expect(size(id, 32).ok).toBe(false);
    expect(size(id, 0).ok).toBe(false);
    expect(size(id, "big").ok).toBe(false);
    // The paragraph's own size takes the attribute off.
    editAt(id, 8, 4);
    expect(size(id, 64).ok).toBe(true);
    expect(text(id).toDelta()[0]).toEqual({ insert: "Heading text" });
    undo.undo();
    undo.undo();
    expect(text(id).toDelta()).toEqual([
      { insert: "Heading text" },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Body text\n" },
    ]);
  });

  it("with only a caret is for what is typed next, and writes nothing", () => {
    const { insert, size, editAt, text, undo, services, model } = setup();
    const id = insert("Words");
    editAt(id, 5, 0);
    const steps = undo.undoStack.length;
    expect(size(id, 48).ok).toBe(true);
    expect(undo.undoStack.length).toBe(steps);
    expect(text(id).toDelta()).toEqual([{ insert: "Words\n" }]);
    expect(services.state.text!.pending).toEqual({ size: 2 });
    expect(editedSize(model(id), services.state.text!)).toBe(48);
    // The same again is not offered.
    expect(size(id, 48).ok).toBe(false);
    // Back to the paragraph's size: no attribute for what is typed.
    expect(size(id, 24).ok).toBe(true);
    expect(services.state.text!.pending).toEqual({ size: null });
  });

  it('is taken away by "Reset to the style"', () => {
    const { insert, must, text, doc } = setup();
    const id = insert("Words");
    edit(doc, () => text(id).format(0, 3, { size: 2 }));
    must(TEXT_COMMANDS.resetToStyle, { ids: [id] });
    expect(text(id).toDelta()).toEqual([{ insert: "Words\n" }]);
  });

  it("is drawn by the viewing part alone from a file's data", () => {
    const m = textView.read(
      {
        text: {
          $y: "text",
          delta: [{ insert: "ab", attributes: { size: 3 } }, { insert: "\n" }],
        },
      },
      textView.typeVersion,
      () => {},
    );
    expect(selectedSizes(m, 0, 2)).toEqual([72, 72]);
  });
});

describe("two users at once", () => {
  function pair() {
    const a = new Y.Doc();
    initDocument(a);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const sync = (): void => {
      Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    };
    return { a: setup(a), b: setup(b), sync };
  }

  it("sizing and typing in one text at once end alike, and neither loses work", () => {
    const { a, b, sync } = pair();
    const id = a.insert("one two three four");
    sync();
    // A sizes "two three"; B types inside it, sizes "four" and deletes "one ".
    a.editAt(id, 4, 9);
    expect(a.size(id, 48).ok).toBe(true);
    edit(b.doc, () => b.text(id).insert(7, "X"));
    b.editAt(id, 15, 4);
    expect(b.size(id, 12).ok).toBe(true);
    edit(b.doc, () => b.text(id).delete(0, 4));
    sync();
    expect(a.text(id).toDelta()).toEqual(b.text(id).toDelta());
    expect(a.text(id).toString()).toBe("twoX three four\n");
    const sizes = (side: typeof a) =>
      selectedSizes(side.model(id), 0, 15).map((s) => Math.round(s));
    // "two" and "three" from A (X typed inside them takes nothing of A's
    // sizing, made before it), "four" from B.
    expect(sizes(a)).toEqual(sizes(b));
    expect(sizes(a).slice(0, 3)).toEqual([48, 48, 48]);
    expect(sizes(a).slice(5, 10)).toEqual([48, 48, 48, 48, 48]);
    expect(sizes(a).slice(11)).toEqual([12, 12, 12, 12]);
  });
});
