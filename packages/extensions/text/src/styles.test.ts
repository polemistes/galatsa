// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's text styles (docs/adr/0023): a text uses one style, a
// change of a style changes every text that uses it (with new heights) as
// one undo step, what a text sets itself wins until it is reset, the style
// can be updated from a text, and concurrent changes of a style and of a
// text merge.

import { FRAME_TYPE, GROUP_TYPE, type ElementId } from "@galatsa/core";
import {
  addElement,
  createUndoManager,
  dataMap,
  edit,
  initDocument,
  reparent,
  roots,
  setLocked,
  setSetting,
} from "@galatsa/core/ydoc";
import { ViewHost } from "@galatsa/extension-api";
import {
  EditorHost,
  documentSettings,
  fitElementSize,
  type CommandEnvironment,
} from "@galatsa/extension-api/editing";
import {
  createRecordingDrawContext,
  createTestServices,
} from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  DEFAULT_STYLES,
  LINE_HEIGHT,
  MAX_SIZE,
  STYLES_PANEL,
  TEXT_COMMANDS,
  TEXT_TYPE,
  readText,
  scaleAt,
  styleSetting,
  textExtension,
  textView,
  textViewExtension,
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
  const model = (id: ElementId): TextModel => {
    const data: Record<string, unknown> = {};
    for (const [key, value] of dataMap(doc, id).entries())
      data[key] =
        value instanceof Y.Text ? { $y: "text", delta: value.toDelta() } : value;
    return readText(data as never, () => {}, documentSettings({ doc }));
  };
  const height = (id: ElementId): number =>
    (roots(doc).elements.get(id)!.get("size") as { h: number }).h;
  const insert = (args: Record<string, unknown> = {}): ElementId =>
    must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, scale: 1, text: "Hi", ...args });
  const ctx = () => ({ doc, extensions: host, services });
  return { doc, undo, host, services, run, must, model, height, insert, ctx };
}

describe("a text's style", () => {
  it("new text is body text, and its style is chosen with the style field", () => {
    const { insert, must, model, undo, height } = setup();
    const id = insert();
    expect(model(id).style).toBe("body");
    expect(model(id).fontSize).toBe(DEFAULT_STYLES.body.fontSize);
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "style", value: "title" });
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(model(id)).toMatchObject({ ...DEFAULT_STYLES.title, style: "title" });
    // The height follows the larger text in the same step.
    expect(height(id)).toBeCloseTo(DEFAULT_STYLES.title.fontSize * LINE_HEIGHT);
    undo.undo();
    expect(model(id).style).toBe("body");
    expect(height(id)).toBeCloseTo(DEFAULT_STYLES.body.fontSize * LINE_HEIGHT);
  });

  it("refuses a style this version does not write, and a change that changes nothing", () => {
    const { insert, run, doc } = setup();
    const id = insert();
    expect(
      run(TEXT_COMMANDS.setStyle, { ids: [id], key: "style", value: "quote" }).ok,
    ).toBe(false);
    expect(
      run(TEXT_COMMANDS.setStyle, { ids: [id], key: "style", value: "body" }).ok,
    ).toBe(false);
    // Body text where the key is missing or null: choosing body text is no step.
    for (const missing of [null, undefined]) {
      edit(doc, () => {
        if (missing === null) dataMap(doc, id).set("style", null);
        else dataMap(doc, id).delete("style");
      });
      expect(
        run(TEXT_COMMANDS.setStyle, { ids: [id], key: "style", value: "body" }).ok,
      ).toBe(false);
    }
  });

  it("keeps a style of a later version, drawn as body text", () => {
    const reports: string[] = [];
    const m = readText({ style: "quote" }, (p) => reports.push(p));
    expect(reports).toEqual([]);
    expect(m.style).toBe("quote");
    expect(m.fontSize).toBe(DEFAULT_STYLES.body.fontSize);
  });

  it("is drawn with the document's styles, by the viewing part alone", () => {
    const doc = new Y.Doc();
    initDocument(doc);
    setSetting(doc, styleSetting("title", "color"), "#ff0000");
    const host = new ViewHost();
    expect(host.load([textViewExtension])).toEqual([]);
    const ctx = createRecordingDrawContext();
    host.drawElement(
      ctx,
      {
        type: TEXT_TYPE,
        typeVersion: 1,
        data: { text: { $y: "text", delta: [{ insert: "Hi\n" }] }, style: "title" },
        size: { w: 100, h: 30 },
      },
      "t",
      documentSettings({ doc }),
    );
    const drawn = ctx.calls.find((c) => c.op === "text") as {
      style: { color: string; bold: boolean; fontSize: number };
    };
    expect(drawn.style).toMatchObject({ color: "#ff0000", bold: true, fontSize: 64 });
  });

  it("a text made zoomed in is smaller in proportion, and follows its style's size", () => {
    const { insert, must, model, services } = setup();
    expect(scaleAt(4)).toBe(0.25);
    expect(scaleAt(1.3)).toBe(1);
    expect(scaleAt(0.3)).toBe(4);
    services.state.camera = { space: null, cx: 0, cy: 0, zoom: 4 };
    const near = must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, text: "near" });
    const far = insert({ style: "title" });
    must(TEXT_COMMANDS.setStyle, { ids: [near], key: "style", value: "title" });
    expect(model(near).fontSize).toBe(16);
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 100 });
    expect(model(near).fontSize).toBe(25);
    expect(model(far).fontSize).toBe(100);
  });
});

describe("changing a style", () => {
  it("changes every text of the style, with its height, as one undo step", () => {
    const { insert, must, model, height, undo } = setup();
    const a = insert({ style: "title", text: "One\nTwo" });
    const b = insert({ style: "title" });
    const own = insert({ style: "title", fontSize: 30 });
    const body = insert();
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 80 });
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(model(a).fontSize).toBe(80);
    expect(model(b).fontSize).toBe(80);
    expect(height(a)).toBeCloseTo(2 * 80 * LINE_HEIGHT);
    expect(height(b)).toBeCloseTo(80 * LINE_HEIGHT);
    // What a text sets itself wins.
    expect(model(own).fontSize).toBe(30);
    expect(model(body).fontSize).toBe(DEFAULT_STYLES.body.fontSize);
    undo.undo();
    expect(model(a).fontSize).toBe(DEFAULT_STYLES.title.fontSize);
    expect(height(a)).toBeCloseTo(2 * DEFAULT_STYLES.title.fontSize * LINE_HEIGHT);
  });

  it("lays texts out again only where the layout can change: not for a colour", () => {
    const { insert, must, services } = setup();
    const id = insert({ style: "title" });
    let measured = 0;
    const layout = services.text.layout;
    (services.text as { layout: typeof layout }).layout = (...args) => {
      measured++;
      return layout(...args);
    };
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.color", value: "#ff0000" });
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "color", value: "#00ff00" });
    expect(measured).toBe(0);
    // The alignment moves the lines, whose places are stored with the text
    // (docs/adr/0032-same-text-everywhere.md).
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.align", value: "center" });
    expect(measured).toBe(1);
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.italic", value: true });
    expect(measured).toBe(2);
  });

  it("fits locked texts, and texts in frames and groups, with a change of their style", () => {
    const { insert, must, doc, height, undo } = setup();
    const frame = addElement(doc, {
      type: FRAME_TYPE,
      x: 0,
      y: 0,
      size: { w: 2000, h: 1000 },
      data: {},
    });
    const framed = insert({ style: "title", parent: frame });
    const grouped = insert({ style: "title", y: 500 });
    const group = addElement(doc, { type: GROUP_TYPE, x: 0, y: 0 });
    reparent(doc, grouped, group);
    const locked = insert({ style: "title", y: 800 });
    setLocked(doc, locked, true);
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 30 });
    expect(undo.undoStack.length).toBe(steps + 1);
    for (const id of [framed, grouped, locked])
      expect(height(id)).toBeCloseTo(30 * LINE_HEIGHT);
    undo.undo();
    for (const id of [framed, grouped, locked])
      expect(height(id)).toBeCloseTo(DEFAULT_STYLES.title.fontSize * LINE_HEIGHT);
  });

  it("changes each key of a style, and refuses what changes nothing or does not fit", () => {
    const { insert, must, run, model } = setup();
    const id = insert({ style: "subtitle" });
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "subtitle.color", value: "#00AA00" });
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "subtitle.bold", value: true });
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "subtitle.italic", value: true });
    must(TEXT_COMMANDS.changeStyle, {
      ids: [],
      key: "subtitle.fontFamily",
      value: "serif",
    });
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "subtitle.align", value: "center" });
    expect(model(id)).toMatchObject({
      color: "#00aa00",
      bold: true,
      italic: true,
      fontFamily: "serif",
      align: "center",
    });
    expect(
      run(TEXT_COMMANDS.changeStyle, { ids: [], key: "subtitle.align", value: "center" })
        .ok,
    ).toBe(false);
    for (const [key, value] of [
      ["subtitle.align", "justify"],
      ["subtitle.fontSize", 0],
      ["quote.fontSize", 10],
      ["subtitle.weight", 700],
      ["weight", 700],
    ] as const)
      expect(run(TEXT_COMMANDS.changeStyle, { ids: [], key, value }).ok).toBe(false);
  });

  it("reads a style setting that does not fit as the default's", () => {
    const { doc, insert, model } = setup();
    const id = insert({ style: "title" });
    setSetting(doc, styleSetting("title", "fontSize"), "huge");
    setSetting(doc, styleSetting("title", "color"), "#ABCDEF");
    expect(model(id).fontSize).toBe(DEFAULT_STYLES.title.fontSize);
    expect(model(id).color).toBe("#abcdef");
  });

  it("the styles' panel has the chosen style's keys as fields, read from the document", () => {
    const { host, doc, services, must, insert } = setup();
    const panel = host.panels("quick").find((p) => p.id === STYLES_PANEL)!;
    expect(panel.definition.content.kind).toBe("fields");
    const content = panel.definition.content as unknown as {
      fields: { key: string; quick?: boolean; get(ctx: unknown): unknown }[];
    };
    expect(content.fields.map((f) => f.key)).toEqual([
      "style",
      "name",
      "fontFamily",
      "fontSize",
      "bold",
      "italic",
      "color",
      "align",
    ]);
    // The name is for advanced mode.
    expect(content.fields.filter((f) => f.quick !== true).map((f) => f.key)).toEqual([
      "name",
    ]);
    const field = (key: string) => content.fields.find((f) => f.key === key)!;
    const ctx = { doc, services };
    setSetting(doc, styleSetting("title", "fontSize"), 70);
    expect(field("style").get(ctx)).toBe("body");
    expect(field("fontSize").get(ctx)).toBe(DEFAULT_STYLES.body.fontSize);
    // "Change the style…" opens the panel on the text's style.
    const id = insert({ style: "title" });
    must(TEXT_COMMANDS.editStyle, { ids: [id] });
    expect([...services.state.openPanels]).toEqual([STYLES_PANEL]);
    expect(field("style").get(ctx)).toBe("title");
    expect(field("fontSize").get(ctx)).toBe(70);
    // Its fields change the chosen style.
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "fontSize", value: 72 });
    expect(doc.getMap("settings").get(styleSetting("title", "fontSize"))).toBe(72);
    // Choosing another style is no step and no change of the document.
    const before = Y.encodeStateVector(doc);
    must(TEXT_COMMANDS.chooseStyle, { ids: [], key: "style", value: "subtitle" });
    expect(Y.encodeStateVector(doc)).toEqual(before);
    expect(field("style").get(ctx)).toBe("subtitle");
  });
});

describe("what a text sets itself", () => {
  it("wins over the style, and goes where it is set to the style's value", () => {
    const { insert, must, doc, model } = setup();
    const id = insert({ style: "title" });
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "color", value: "#ff0000" });
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.color", value: "#0000ff" });
    expect(model(id).color).toBe("#ff0000");
    // The style's own value: the text follows its style again.
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "color", value: "#0000FF" });
    expect(dataMap(doc, id).get("color")).toBeNull();
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.color", value: "#00ff00" });
    expect(model(id).color).toBe("#00ff00");
  });

  it("is reset to the style as one undo step: the box's keys and the characters' formatting", () => {
    const { insert, must, run, model, doc, undo } = setup();
    const id = insert({ text: "one two" });
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "fontSize", value: 50 });
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "italic", value: true });
    const text = dataMap(doc, id).get("text") as Y.Text;
    edit(doc, () => {
      text.format(0, 3, { bold: true, color: "#ff0000" });
      text.format(7, 1, { list: "bullet" });
    });
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.resetToStyle, { ids: [id] });
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(model(id).own).toEqual({});
    expect(model(id).fontSize).toBe(DEFAULT_STYLES.body.fontSize);
    // Lists are the text's structure, not its look: they stay.
    expect(text.toDelta()).toEqual([
      { insert: "one two" },
      { insert: "\n", attributes: { list: "bullet" } },
    ]);
    // Nothing left to reset.
    expect(run(TEXT_COMMANDS.resetToStyle, { ids: [id] }).ok).toBe(false);
    undo.undo();
    expect(model(id).fontSize).toBe(50);
    expect(text.toDelta()[0]).toEqual({
      insert: "one",
      attributes: { bold: true, color: "#ff0000" },
    });
  });

  it("updates the style with a size it can hold, from a text made far zoomed in", () => {
    const { insert, must, doc, model } = setup();
    const tiny = insert({ style: "title", scale: 2 ** -40 });
    const other = insert({ style: "title" });
    must(TEXT_COMMANDS.setStyle, { ids: [tiny], key: "fontSize", value: 1000 });
    must(TEXT_COMMANDS.updateStyle, { ids: [tiny] });
    expect(roots(doc).settings.get(styleSetting("title", "fontSize"))).toBe(MAX_SIZE);
    expect(model(other).fontSize).toBe(MAX_SIZE);
  });

  it("updates the style it uses: every text of the style changes, as one undo step", () => {
    const { insert, must, run, model, doc, undo, height } = setup();
    const source = insert({ style: "title", scale: 0.5 });
    const other = insert({ style: "title" });
    const own = insert({ style: "title", color: "#ff0000" });
    must(TEXT_COMMANDS.setStyle, { ids: [source], key: "fontSize", value: 20 });
    must(TEXT_COMMANDS.setStyle, { ids: [source], key: "color", value: "#123456" });
    // Nothing set on it: nothing to update the style with.
    expect(run(TEXT_COMMANDS.updateStyle, { ids: [other] }).ok).toBe(false);
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.updateStyle, { ids: [source] });
    expect(undo.undoStack.length).toBe(steps + 1);
    // The size as it would be at scale 1: the text made at zoom 2 keeps its look.
    expect(roots(doc).settings.get(styleSetting("title", "fontSize"))).toBe(40);
    expect(model(source)).toMatchObject({ fontSize: 20, color: "#123456", own: {} });
    expect(model(other)).toMatchObject({ fontSize: 40, color: "#123456" });
    expect(height(other)).toBeCloseTo(40 * LINE_HEIGHT);
    expect(model(own).color).toBe("#ff0000");
    undo.undo();
    expect(model(other).fontSize).toBe(DEFAULT_STYLES.title.fontSize);
    expect(model(source).fontSize).toBe(20);
  });

  it("makes characters upright or regular in a bold or italic style while editing", () => {
    const { insert, must, services, doc } = setup();
    const id = insert({ style: "title", text: "big word" });
    services.state.text = { id, key: "text", index: 4, length: 4 };
    must(TEXT_COMMANDS.bold);
    const text = dataMap(doc, id).get("text") as Y.Text;
    expect(text.toDelta()).toEqual([
      { insert: "big " },
      { insert: "word", attributes: { bold: false } },
      { insert: "\n" },
    ]);
    must(TEXT_COMMANDS.bold);
    expect(text.toDelta()).toEqual([{ insert: "big word\n" }]);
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

  it("one changes a style while the other changes a text of it: both are kept", () => {
    const { a, b, sync } = pair();
    const id = a.insert({ style: "title" });
    sync();
    a.must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 90 });
    b.must(TEXT_COMMANDS.setStyle, { ids: [id], key: "color", value: "#ff0000" });
    sync();
    for (const side of [a, b])
      expect(side.model(id)).toMatchObject({ fontSize: 90, color: "#ff0000" });
  });

  it("two keys of one style changed at once are both kept, and undone one by one", () => {
    const { a, b, sync } = pair();
    const id = a.insert({ style: "title" });
    sync();
    a.must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 90 });
    b.must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.color", value: "#00ff00" });
    sync();
    for (const side of [a, b])
      expect(side.model(id)).toMatchObject({ fontSize: 90, color: "#00ff00" });
    b.undo.undo();
    sync();
    expect(a.model(id)).toMatchObject({
      fontSize: 90,
      color: DEFAULT_STYLES.title.color,
    });
  });

  it("a text changed to a style another changes meanwhile gets the new style", () => {
    const { a, b, sync } = pair();
    const id = a.insert();
    sync();
    a.must(TEXT_COMMANDS.changeStyle, { ids: [], key: "subtitle.fontSize", value: 50 });
    b.must(TEXT_COMMANDS.setStyle, { ids: [id], key: "style", value: "subtitle" });
    sync();
    for (const side of [a, b]) expect(side.model(id).fontSize).toBe(50);
    // B fitted the text with the subtitle it knew (40). Its editor fits it
    // again when A's change arrives (fitElementSize, as editor/src/text-styles.test.ts
    // shows); then both have the height of the new style.
    expect(b.height(id)).toBeCloseTo(40 * LINE_HEIGHT);
    expect(fitElementSize(b.ctx(), id, { origin: "remote-fit" })).toBe(true);
    sync();
    for (const side of [a, b]) expect(side.height(id)).toBeCloseTo(50 * LINE_HEIGHT);
  });
});

describe("the view", () => {
  it("says which settings it reads", () => {
    expect(textView.settings).toEqual(["galatsa.text.style."]);
  });
});
