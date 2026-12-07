// SPDX-License-Identifier: GPL-3.0-or-later

// The text extension against the real document model: loading with its texts
// in both languages, reading data (with lenient reading of values a later
// version may write), inserting a text box as one undo step, the style
// fields, bold and italic and lists on the edited selection or on whole
// boxes, the tool, and drawing.

import type { ElementId } from "@galatsa/core";
import { createUndoManager, dataMap, initDocument } from "@galatsa/core/ydoc";
import { ViewHost } from "@galatsa/extension-api";
import { EditorHost, type CommandEnvironment } from "@galatsa/extension-api/editing";
import {
  createRecordingDrawContext,
  createTestServices,
} from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage, type Locale } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  DEFAULT_STYLES,
  LINE_HEIGHT,
  NEW_TEXT_WIDTH,
  TEXT_COMMANDS,
  TEXT_TYPE,
  paragraphsIn,
  readText,
  textExtension,
  textView,
  textViewExtension,
  wordAt,
} from "./index.ts";

function setup(locale: Locale = "en") {
  const doc = new Y.Doc();
  initDocument(doc);
  const undo = createUndoManager(doc, { captureTimeout: 0 });
  const i18n = createI18n({ dev: false, locale, storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  const problems = host.load([textExtension]);
  const services = createTestServices(doc);
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = <R = unknown>(id: string, args?: unknown) =>
    host.commands.execute<R>(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = run<R>(id, args);
    if (!outcome.ok) throw new Error(`${id}: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const text = (id: ElementId): Y.Text => dataMap(doc, id).get("text") as Y.Text;
  return { doc, undo, i18n, host, problems, services, run, must, text, env };
}

describe("loading", () => {
  it("loads with its texts in both languages", () => {
    for (const locale of ["nb", "en"] as const) {
      const { problems, i18n, host } = setup(locale);
      expect(problems).toEqual([]);
      expect(i18n.t("galatsa.text:name")).not.toBe("galatsa.text:name");
      expect(host.tools("quick").map((t) => t.id)).toContain("galatsa.text/text");
    }
  });

  it("the viewing part loads alone and draws", () => {
    const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
    const host = new ViewHost({ i18n });
    expect(host.load([textViewExtension])).toEqual([]);
    const ctx = createRecordingDrawContext();
    const element = {
      type: TEXT_TYPE,
      typeVersion: 1,
      data: { text: { $y: "text" as const, delta: [{ insert: "Hi\n" }] } },
      size: { w: 100, h: 30 },
      rot: 0,
    };
    host.drawElement(ctx, element, "t");
    expect(ctx.calls.map((c) => c.op)).toContain("text");
  });
});

describe("reading", () => {
  it("reads missing keys as their defaults without a report: body text at scale 1", () => {
    const reports: string[] = [];
    expect(readText({}, (p) => reports.push(p))).toEqual({
      ...DEFAULT_STYLES.body,
      text: { $y: "text", delta: [] },
      style: "body",
      styleId: "body",
      scale: 1,
      own: {},
      base: DEFAULT_STYLES.body,
      layout: null,
      minHeight: null,
      paragraphStyles: {},
    });
    expect(reports).toEqual([]);
  });

  it("keeps a family or alignment of a later version without a report, and draws a default", () => {
    const reports: string[] = [];
    const model = readText({ fontFamily: "handwriting", align: "justify" }, (p) =>
      reports.push(p),
    );
    expect(reports).toEqual([]);
    expect(model.fontFamily).toBe("handwriting");
    expect(model.align).toBe("justify");
    const ctx = createRecordingDrawContext();
    textView.draw(model, ctx, { id: "t", w: 100, h: 20 });
    const drawn = ctx.calls.find((c) => c.op === "text") as { style: { align: string } };
    expect(drawn.style.align).toBe("left");
  });

  it("reports values that do not fit", () => {
    const reports: string[] = [];
    readText(
      {
        text: "plain",
        fontSize: -1,
        color: "red",
        fontFamily: "Bad Name",
        align: 3,
        bold: "yes",
        style: 7,
        scale: 0,
        minHeight: -3,
      },
      (p) => reports.push(p),
    );
    expect(reports.sort()).toEqual([
      "align",
      "bold",
      "color",
      "fontFamily",
      "fontSize",
      "minHeight",
      "scale",
      "style",
      "text",
    ]);
  });
});

describe("commands", () => {
  it("inserts body text as one undo step, its scale from the zoom", () => {
    const { must, undo, doc, services } = setup();
    services.state.camera = { space: null, cx: 0, cy: 0, zoom: 2 };
    const id = must<ElementId>(TEXT_COMMANDS.insert, { x: 10, y: 20, text: "a\nb" });
    const data = dataMap(doc, id);
    expect(data.get("style")).toBe("body");
    expect(data.get("scale")).toBe(0.5);
    expect(data.has("fontSize")).toBe(false);
    expect((data.get("text") as Y.Text).toString()).toBe("a\nb\n");
    expect(undo.undoStack).toHaveLength(1);
    undo.undo();
    expect(doc.getMap("elements").get(id)).toBeDefined();
  });

  it("changes the style through the fields' command, and refuses what this version does not write", () => {
    const { must, run, doc } = setup();
    const id = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, fontSize: 20 });
    expect(dataMap(doc, id).get("fontSize")).toBe(20);
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "color", value: "#FF0000" });
    expect(dataMap(doc, id).get("color")).toBe("#ff0000");
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "fontFamily", value: "serif" });
    expect(
      run(TEXT_COMMANDS.setStyle, { ids: [id], key: "fontFamily", value: "comic" }).ok,
    ).toBe(false);
    expect(run(TEXT_COMMANDS.setStyle, { ids: [id], key: "fontSize", value: 0 }).ok).toBe(
      false,
    );
    // A change that changes nothing is not offered.
    expect(
      run(TEXT_COMMANDS.setStyle, { ids: [id], key: "fontFamily", value: "serif" }).ok,
    ).toBe(false);
  });

  it("makes the selected text bold and italic while it is edited, each one step", () => {
    const { must, run, services, text, undo } = setup();
    const id = must<ElementId>(TEXT_COMMANDS.insert, {
      x: 0,
      y: 0,
      text: "one two\nthree",
    });
    services.state.text = { id, key: "text", index: 4, length: 7 };
    must(TEXT_COMMANDS.bold);
    expect(text(id).toDelta()).toEqual([
      { insert: "one " },
      { insert: "two", attributes: { bold: true } },
      { insert: "\n" },
      { insert: "thr", attributes: { bold: true } },
      { insert: "ee\n" },
    ]);
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.bold);
    expect(text(id).toDelta()).toEqual([{ insert: "one two\nthree\n" }]);
    expect(undo.undoStack.length).toBe(steps + 1);
    // With only a caret, the word it is in.
    services.state.text = { id, key: "text", index: 1, length: 0 };
    must(TEXT_COMMANDS.italic);
    expect(text(id).toDelta()[0]).toEqual({
      insert: "one",
      attributes: { italic: true },
    });
    // Not in or next to a word: nothing to format.
    const spaced = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, text: "a   b" });
    services.state.text = { id: spaced, key: "text", index: 2, length: 0 };
    expect(run(TEXT_COMMANDS.bold).ok).toBe(false);
  });

  it("underlines the selected characters, or whole boxes, one step each; reset takes it off", () => {
    const { must, run, services, text, undo } = setup();
    const id = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, text: "one two" });
    services.state.text = { id, key: "text", index: 4, length: 3 };
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.underline);
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(text(id).toDelta()).toEqual([
      { insert: "one " },
      { insert: "two", attributes: { underline: true } },
      { insert: "\n" },
    ]);
    // Pressed while the selection is underlined; again takes it off.
    expect(services.state.text).not.toBeNull();
    must(TEXT_COMMANDS.underline);
    expect(text(id).toDelta()).toEqual([{ insert: "one two\n" }]);
    // Whole boxes, not edited: every character; partly underlined becomes all.
    services.state.text = null;
    text(id).format(0, 3, { underline: true });
    must(TEXT_COMMANDS.underline, { ids: [id] });
    expect(text(id).toDelta()).toEqual([
      { insert: "one two", attributes: { underline: true } },
      { insert: "\n" },
    ]);
    must(TEXT_COMMANDS.resetToStyle, { ids: [id] });
    expect(text(id).toDelta()).toEqual([{ insert: "one two\n" }]);
    // Nothing but line breaks: nothing to underline.
    const empty = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0 });
    expect(run(TEXT_COMMANDS.underline, { ids: [empty] }).ok).toBe(false);
  });

  it("formats whole text boxes that are selected but not edited", () => {
    const { must, text, doc } = setup();
    const a = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, text: "a" });
    const b = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 50, text: "b\nc" });
    // A bold word in b: making the whole box bold makes its characters follow the box.
    must(TEXT_COMMANDS.bold, { ids: [b] });
    must(TEXT_COMMANDS.bold, { ids: [b] });
    text(b).format(0, 1, { bold: true });
    must(TEXT_COMMANDS.bold, { ids: [a, b] });
    expect(dataMap(doc, a).get("bold")).toBe(true);
    expect(dataMap(doc, b).get("bold")).toBe(true);
    expect(text(b).toDelta()).toEqual([{ insert: "b\nc\n" }]);
    must(TEXT_COMMANDS.numbers, { ids: [a, b] });
    expect(text(b).toDelta()).toEqual([
      { insert: "b" },
      { insert: "\n", attributes: { list: "ordered" } },
      { insert: "c" },
      { insert: "\n", attributes: { list: "ordered" } },
    ]);
    must(TEXT_COMMANDS.numbers, { ids: [a, b] });
    expect(text(a).toDelta()).toEqual([{ insert: "a\n" }]);
    // Bold again: the body style is not bold, so the box goes back to its style.
    must(TEXT_COMMANDS.bold, { ids: [a, b] });
    expect(dataMap(doc, a).get("bold")).toBeNull();
  });

  it("makes the edited paragraphs a list, and adds the line break a last paragraph lacks", () => {
    const { must, services, doc } = setup();
    const id = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, text: "a\nb\nc" });
    const t = dataMap(doc, id).get("text") as Y.Text;
    // Text from elsewhere without a final line break.
    doc.transact(() => t.delete(t.length - 1, 1));
    services.state.text = { id, key: "text", index: 2, length: 3 };
    must(TEXT_COMMANDS.bullets);
    expect(t.toDelta()).toEqual([
      { insert: "a\nb" },
      { insert: "\n", attributes: { list: "bullet" } },
      { insert: "c" },
      { insert: "\n", attributes: { list: "bullet" } },
    ]);
  });

  it("finds the paragraphs a selection touches and the word at a caret", () => {
    const text = "ab\ncd\nef";
    expect(paragraphsIn(text, 4, 0).map((p) => p.start)).toEqual([3]);
    expect(paragraphsIn(text, 2, 2).map((p) => p.start)).toEqual([3]);
    expect(paragraphsIn(text, 1, 5).map((p) => p.start)).toEqual([0, 3]);
    expect(wordAt("one two", 5)).toEqual({ index: 4, length: 3 });
    expect(wordAt("one  two", 4)).toBeNull();
  });
});

describe("the tool", () => {
  function tool() {
    const { host, env, doc } = setup();
    const definition = host.tools("quick").find((t) => t.id === "galatsa.text/text")!;
    const edited: ElementId[] = [];
    const state = { done: false };
    const handler = definition.definition.start({
      environment: env,
      run: (command, args) => host.commands.execute(command, env(), args),
      isEnabled: () => true,
      extensions: host,
      gesture: () => {
        throw new Error("no gesture");
      },
      scale: () => 1,
      requestOverlay: () => {},
      editText: (id) => edited.push(id),
      setCursor: () => {},
      done: () => {
        state.done = true;
      },
    });
    const at = (x: number, y: number) => ({
      screen: { x, y },
      world: { x, y },
      pointerType: "mouse" as const,
      button: 0,
      pressure: 0.5,
      modifiers: { shift: false, alt: false, ctrl: false, meta: false, mod: false },
    });
    const box = (id: ElementId) => {
      const record = doc.getMap("elements").get(id) as Y.Map<unknown>;
      return {
        ...(record.get("pos") as { x: number; y: number }),
        ...(record.get("size") as { w: number; h: number }),
        minHeight: dataMap(doc, id).get("minHeight"),
      };
    };
    return { handler, at, edited, state, box, doc };
  }

  it("a click makes a text box of the usual width when the button is let go, and edits it", () => {
    const { handler, at, edited, state, box } = tool();
    handler.pointerDown!(at(50, 60));
    expect(edited).toHaveLength(0);
    handler.pointerUp!(at(51, 60));
    expect(edited).toHaveLength(1);
    expect(state.done).toBe(true);
    const made = box(edited[0]!);
    const size = DEFAULT_STYLES.body.fontSize;
    // The usual width, a line tall, the line's middle at the pointer.
    expect(made.w).toBe(size * NEW_TEXT_WIDTH);
    expect(made.h).toBeCloseTo(size * LINE_HEIGHT, 9);
    expect(made.x).toBe(50);
    expect(made.y).toBeCloseTo(60 - (size * LINE_HEIGHT) / 2, 9);
    expect(made.minHeight).toBeUndefined();
  });

  it("a drag draws the box: its width, and its height as the least height", () => {
    const { handler, at, edited, box } = tool();
    // Drawn from the lower right to the upper left.
    handler.pointerDown!(at(500, 400));
    handler.pointerMove!(at(300, 250));
    handler.pointerUp!(at(100, 100));
    expect(edited).toHaveLength(1);
    expect(box(edited[0]!)).toMatchObject({
      x: 100,
      y: 100,
      w: 400,
      h: 300,
      minHeight: 300,
    });
  });

  it("a drag straight down gives the usual width and the height drawn", () => {
    const { handler, at, edited, box } = tool();
    handler.pointerDown!(at(100, 100));
    handler.pointerUp!(at(104, 300));
    const made = box(edited[0]!);
    expect(made.w).toBe(DEFAULT_STYLES.body.fontSize * NEW_TEXT_WIDTH);
    expect(made.h).toBe(200);
    expect(made.minHeight).toBe(200);
  });

  it("a drag less tall than a line makes a box that follows its text", () => {
    const { handler, at, edited, box } = tool();
    handler.pointerDown!(at(100, 100));
    handler.pointerUp!(at(400, 110));
    const made = box(edited[0]!);
    expect(made.w).toBe(300);
    expect(made.h).toBeCloseTo(DEFAULT_STYLES.body.fontSize * LINE_HEIGHT, 9);
    expect(made.minHeight).toBeUndefined();
  });

  it("makes nothing when the press is cancelled, or let go after Escape", () => {
    const { handler, at, edited, doc } = tool();
    const none = () => expect(doc.getMap("elements").size).toBe(0);
    handler.pointerDown!(at(100, 100));
    handler.pointerMove!(at(300, 300));
    handler.pointerCancel!();
    handler.pointerUp!(at(300, 300));
    none();
    handler.pointerDown!(at(100, 100));
    handler.pointerMove!(at(300, 300));
    expect(
      handler.keyDown!({
        key: "Escape",
        repeat: false,
        modifiers: { shift: false, alt: false, ctrl: false, meta: false, mod: false },
      }),
    ).toBe(true);
    handler.pointerUp!(at(300, 300));
    none();
    expect(edited).toHaveLength(0);
  });
});
