// SPDX-License-Identifier: GPL-3.0-or-later

// A text box with a least height
// (docs/adr/0052-text-toolbar-and-drawn-boxes.md): the height it was drawn
// with or dragged to stays, the box grows where its text needs more and
// comes back when the text is shorter, and a box without one follows its
// text as before. The reader is total for the new key.

import type { ElementId } from "@galatsa/core";
import {
  createUndoManager,
  dataMap,
  edit,
  initDocument,
  resizeElement,
  roots,
} from "@galatsa/core/ydoc";
import {
  EditorHost,
  fitElementSize,
  type CommandEnvironment,
  type FitCause,
} from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  DEFAULT_STYLES,
  LINE_HEIGHT,
  MAX_SIZE,
  TEXT_COMMANDS,
  leastHeight,
  newTextData,
  readText,
  textExtension,
} from "./index.ts";

/** A line of body text: the test services lay out one line per paragraph. */
const LINE = DEFAULT_STYLES.body.fontSize * LINE_HEIGHT;

function setup() {
  const doc = new Y.Doc();
  initDocument(doc);
  const undo = createUndoManager(doc, { captureTimeout: 0 });
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  expect(host.load([textExtension])).toEqual([]);
  const services = createTestServices(doc);
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const ctx = { doc, extensions: host, services };
  const insert = (args: Record<string, unknown> = {}): ElementId => {
    const outcome = host.commands.execute<ElementId>(TEXT_COMMANDS.insert, env(), {
      x: 0,
      y: 0,
      w: 200,
      scale: 1,
      ...args,
    });
    if (!outcome.ok) throw new Error(`insert: ${outcome.reason}`);
    return outcome.value;
  };
  const size = (id: ElementId) =>
    roots(doc).elements.get(id)!.get("size") as { w: number; h: number };
  const min = (id: ElementId): unknown => dataMap(doc, id).get("minHeight") ?? null;
  /** Sets the size as a command would, and fits the box with the cause. */
  const sized = (id: ElementId, w: number, h: number, cause?: FitCause): void => {
    edit(doc, () => {
      resizeElement(doc, id, w, h);
      fitElementSize(ctx, id, cause !== undefined ? { cause } : undefined);
    });
  };
  /** Types into the text and fits the box, as editing in place does. */
  const type = (id: ElementId, text: string): void => {
    edit(doc, () => {
      const shared = dataMap(doc, id).get("text") as Y.Text;
      shared.delete(0, shared.length);
      shared.insert(0, `${text}\n`);
      fitElementSize(ctx, id);
    });
  };
  return { doc, undo, insert, size, min, sized, type };
}

describe("a text box drawn with a height", () => {
  it("keeps the height as its least height, in the step that makes it", () => {
    const { insert, size, min, undo } = setup();
    const id = insert({ h: 300 });
    expect(size(id)).toEqual({ w: 200, h: 300 });
    expect(min(id)).toBe(300);
    expect(undo.undoStack).toHaveLength(1);
  });

  it("follows its text when it is drawn no taller than a line, or with no height", () => {
    const { insert, size, min } = setup();
    for (const args of [{}, { h: LINE / 2 }, { h: LINE }]) {
      const id = insert(args);
      expect(size(id).h).toBeCloseTo(LINE, 9);
      expect(min(id)).toBeNull();
    }
  });

  it("is as tall as text that is given with it and needs more", () => {
    const { insert, size, min } = setup();
    const id = insert({ h: 2 * LINE, text: "a\nb\nc\nd" });
    expect(size(id).h).toBeCloseTo(4 * LINE, 9);
    expect(min(id)).toBe(2 * LINE);
  });

  it("refuses a height that is not above 0", () => {
    const { insert } = setup();
    for (const h of [0, -5, Number.NaN, Infinity, "tall"])
      expect(() => insert({ h })).toThrow();
  });

  it("grows downwards when the text needs more, and comes back when it is shorter", () => {
    const { insert, size, min, type } = setup();
    const id = insert({ h: 3 * LINE });
    type(id, "one\ntwo");
    expect(size(id).h).toBeCloseTo(3 * LINE, 9);
    type(id, "one\ntwo\nthree\nfour\nfive");
    expect(size(id).h).toBeCloseTo(5 * LINE, 9);
    expect(min(id)).toBe(3 * LINE);
    type(id, "one");
    expect(size(id).h).toBeCloseTo(3 * LINE, 9);
    expect(min(id)).toBe(3 * LINE);
  });
});

describe("the size the user gives a text box", () => {
  it("a taller box keeps its height; one dragged to its text follows the text again", () => {
    const { insert, size, min, sized } = setup();
    const id = insert({ text: "one\ntwo" });
    expect(min(id)).toBeNull();
    const from = size(id);
    sized(id, 200, 400, { kind: "resize", from });
    expect(size(id).h).toBe(400);
    expect(min(id)).toBe(400);
    // Dragged shorter than its text: as tall as the text, with no least height.
    sized(id, 200, LINE, { kind: "resize", from: size(id) });
    expect(size(id).h).toBeCloseTo(2 * LINE, 9);
    expect(min(id)).toBeNull();
  });

  it("a change of the width alone keeps what the height follows", () => {
    const { insert, size, min, sized } = setup();
    const free = insert({ text: "one\ntwo" });
    sized(free, 500, size(free).h, { kind: "resize", from: size(free) });
    expect(min(free)).toBeNull();
    expect(size(free).h).toBeCloseTo(2 * LINE, 9);
    const drawn = insert({ h: 300 });
    sized(drawn, 500, size(drawn).h, { kind: "resize", from: size(drawn) });
    expect(min(drawn)).toBe(300);
    expect(size(drawn)).toEqual({ w: 500, h: 300 });
  });

  it("a scale scales the least height, and gives none to a box that follows its text", () => {
    const { insert, size, min, sized } = setup();
    const drawn = insert({ h: 300 });
    sized(drawn, 400, 600, { kind: "scale", factor: 2 });
    expect(min(drawn)).toBe(600);
    expect(size(drawn)).toEqual({ w: 400, h: 600 });
    const free = insert({ text: "one\ntwo" });
    sized(free, 400, 4 * LINE, { kind: "scale", factor: 2 });
    expect(min(free)).toBeNull();
    expect(size(free).h).toBeCloseTo(2 * LINE, 9);
  });

  it("a fit for another reason leaves the least height as it is", () => {
    const { insert, size, min, sized } = setup();
    const drawn = insert({ h: 300 });
    // The size is wrong (a paste, a setting): the box comes back to its least height.
    sized(drawn, 200, 50);
    expect(size(drawn).h).toBe(300);
    expect(min(drawn)).toBe(300);
  });
});

describe("leastHeight", () => {
  const resize = (h: number): FitCause => ({ kind: "resize", from: { w: 100, h } });

  it("is what it was without a cause", () => {
    expect(leastHeight(null, 500, 50, undefined)).toBeNull();
    expect(leastHeight(120, 500, 50, undefined)).toBe(120);
  });

  it("is the box's height after a resize that changed the height, where the text is shorter", () => {
    expect(leastHeight(null, 200, 50, resize(50))).toBe(200);
    expect(leastHeight(300, 200, 50, resize(300))).toBe(200);
    expect(leastHeight(300, 40, 50, resize(300))).toBeNull();
    expect(leastHeight(300, 50, 50, resize(300))).toBeNull();
    expect(leastHeight(300, 300, 50, resize(300))).toBe(300);
    expect(leastHeight(null, 50, 20, resize(50))).toBeNull();
  });

  it("is scaled, and never a value the reader would not take", () => {
    expect(leastHeight(100, 0, 0, { kind: "scale", factor: 3 })).toBe(300);
    expect(leastHeight(null, 0, 0, { kind: "scale", factor: 3 })).toBeNull();
    expect(leastHeight(MAX_SIZE, 0, 0, { kind: "scale", factor: 3 })).toBeNull();
    expect(leastHeight(100, 0, 0, { kind: "scale", factor: Number.NaN })).toBeNull();
  });
});

describe("reading the least height", () => {
  it("reads a number above 0, and anything else as none, with a report", () => {
    const read = (minHeight: unknown) => {
      const reports: string[] = [];
      const model = readText({ minHeight } as never, (path) => reports.push(path));
      return { min: model.minHeight, reports };
    };
    expect(read(240)).toEqual({ min: 240, reports: [] });
    expect(read(null)).toEqual({ min: null, reports: [] });
    expect(read(undefined)).toEqual({ min: null, reports: [] });
    for (const bad of [0, -1, Number.NaN, Infinity, MAX_SIZE * 2, "12", true, [], {}])
      expect(read(bad)).toEqual({ min: null, reports: ["minHeight"] });
  });

  it("is written for a new text only where it is given", () => {
    expect(newTextData({ text: "a" })).not.toHaveProperty("minHeight");
    expect(newTextData({ text: "a", minHeight: 80 })["minHeight"]).toBe(80);
  });
});
