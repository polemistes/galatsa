// SPDX-License-Identifier: GPL-3.0-or-later

// Text styles the user adds (docs/adr/0057): added, named, duplicated and
// removed in the styles' panel, each one undo step; a text given such a
// style follows it; a removed style keeps its look for the texts that use
// it and is no longer offered; tables and charts list the same styles; two
// users who add or change styles at once both keep their work.

import type { ElementId } from "@galatsa/core";
import { createUndoManager, dataMap, initDocument, setSetting } from "@galatsa/core/ydoc";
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
  DEFAULT_STYLES,
  TEXT_COMMANDS,
  chosenStyle,
  documentStyles,
  readStyle,
  readText,
  styleOptions,
  styleSetting,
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
  const model = (id: ElementId): TextModel => {
    const data: Record<string, unknown> = {};
    for (const [key, value] of dataMap(doc, id).entries())
      data[key] =
        value instanceof Y.Text ? { $y: "text", delta: value.toDelta() } : value;
    return readText(data as never, () => {}, documentSettings({ doc }));
  };
  const insert = (args: Record<string, unknown> = {}): ElementId =>
    must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, scale: 1, text: "Hi", ...args });
  const settings = () => documentSettings({ doc });
  const ctx = { doc, services };
  return { doc, undo, host, services, run, must, model, insert, settings, ctx };
}

describe("styles the user adds", () => {
  it("adds a style that looks as body text does, at the end, and chooses it; one step", () => {
    const { must, undo, settings, ctx, doc } = setup();
    setSetting(doc, styleSetting("body", "color"), "#123456");
    const steps = undo.undoStack.length;
    const id = must<string>(TEXT_COMMANDS.newStyle);
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(id).toMatch(/^s[a-z0-9]{10}$/);
    expect(documentStyles(ctx)).toEqual(["title", "subtitle", "body", id]);
    expect(readStyle(settings(), id)).toEqual({
      ...DEFAULT_STYLES.body,
      color: "#123456",
    });
    expect(chosenStyle(ctx)).toBe(id);
    expect(settings()(styleSetting(id, "name"))).toBe("galatsa.text:new-style.name");
    // A second one gets a name not taken, and comes after it.
    const second = must<string>(TEXT_COMMANDS.newStyle);
    expect(settings()(styleSetting(second, "name"))).toBe(
      "galatsa.text:new-style.name 2",
    );
    expect(documentStyles(ctx)).toEqual(["title", "subtitle", "body", id, second]);
    undo.undo();
    undo.undo();
    expect(documentStyles(ctx)).toEqual(["title", "subtitle", "body"]);
    expect(chosenStyle(ctx)).toBe("body");
  });

  it("names, duplicates and removes the chosen style; built-in ones cannot be removed", () => {
    const { must, run, settings, ctx, insert, model, undo } = setup();
    must(TEXT_COMMANDS.chooseStyle, { ids: [], key: "style", value: "title" });
    expect(run(TEXT_COMMANDS.removeStyle).ok).toBe(false);
    // A built-in style can be renamed, and given its own name back.
    must(TEXT_COMMANDS.renameStyle, { ids: [], key: "name", value: "  Heading " });
    expect(settings()(styleSetting("title", "name"))).toBe("Heading");
    must(TEXT_COMMANDS.renameStyle, { ids: [], key: "name", value: "" });
    expect(settings()(styleSetting("title", "name"))).toBeNull();
    // A duplicate has the look and the name, with "(copy)".
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "color", value: "#00ff00" });
    const copy = must<string>(TEXT_COMMANDS.duplicateStyle);
    expect(readStyle(settings(), copy)).toEqual({
      ...DEFAULT_STYLES.title,
      color: "#00ff00",
    });
    expect(settings()(styleSetting(copy, "name"))).toBe(
      'galatsa.text:duplicate-style.name {"name":"galatsa.text:style.title"}',
    );
    // A style the user added must have a name.
    expect(run(TEXT_COMMANDS.renameStyle, { ids: [], key: "name", value: " " }).ok).toBe(
      false,
    );
    expect(
      run(TEXT_COMMANDS.renameStyle, { ids: [], key: "name", value: "x".repeat(101) }).ok,
    ).toBe(false);
    must(TEXT_COMMANDS.renameStyle, { ids: [], key: "name", value: "Quote" });
    // A text in it follows it.
    const id = insert({ style: copy });
    expect(model(id)).toMatchObject({ style: copy, styleId: copy, color: "#00ff00" });
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "color", value: "#ff00ff" });
    expect(model(id).color).toBe("#ff00ff");
    // Removed: not offered, the text keeps its look; one step.
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.removeStyle);
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(model(id)).toMatchObject({ styleId: copy, color: "#ff00ff" });
    expect(chosenStyle(ctx)).toBe("body");
    expect(run(TEXT_COMMANDS.setStyle, { ids: [id], key: "style", value: copy }).ok).toBe(
      false,
    );
    expect(run(TEXT_COMMANDS.insert, { x: 0, y: 0, style: copy }).ok).toBe(false);
    expect(
      run(TEXT_COMMANDS.chooseStyle, { ids: [], key: "style", value: copy }).ok,
    ).toBe(false);
    // Listed for the texts that use it, hidden from the choices.
    const option = styleOptions(ctx).find((o) => o.value === copy)!;
    expect(option).toMatchObject({ text: "Quote", hidden: true });
    // Another style can still be given to the text.
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "style", value: "body" });
    expect(model(id).color).toBe(DEFAULT_STYLES.body.color);
    undo.undo();
    undo.undo();
    expect(styleOptions(ctx).find((o) => o.value === copy)!.hidden).toBeUndefined();
  });

  it("draws a text of a style the document lacks as body text, and follows it once it comes", () => {
    const { doc, insert, model, must } = setup();
    const id = insert();
    dataMap(doc, id).set("style", "sabcdefghij");
    expect(model(id)).toMatchObject({ style: "sabcdefghij", styleId: "body" });
    // What the text reads now: its style's settings and body text's.
    expect(textView.settingsOf!(model(id))).toEqual([
      "galatsa.text.style.sabcdefghij.",
      "galatsa.text.style.body.",
    ]);
    setSetting(doc, styleSetting("sabcdefghij", "name"), "Late");
    setSetting(doc, styleSetting("sabcdefghij", "fontSize"), 50);
    expect(model(id)).toMatchObject({ styleId: "sabcdefghij", fontSize: 50 });
    // A name that is not one does not make a style.
    setSetting(doc, styleSetting("sbbbbbbbbbb", "name"), "   ");
    expect(
      must<unknown>(TEXT_COMMANDS.insert, { x: 0, y: 0 }) !== undefined &&
        documentStyles({ doc }).includes("sbbbbbbbbbb"),
    ).toBe(false);
  });

  it("offers the styles in their order, by the names they are shown by", () => {
    const { must, ctx } = setup();
    const a = must<string>(TEXT_COMMANDS.newStyle);
    must(TEXT_COMMANDS.renameStyle, { ids: [], key: "name", value: "A" });
    const options = styleOptions(ctx);
    expect(options.map((o) => o.value)).toEqual(["title", "subtitle", "body", a]);
    expect(options[0]).toEqual({ value: "title", label: "galatsa.text:style.title" });
    expect(options[3]).toEqual({
      value: a,
      label: "galatsa.text:style.custom",
      text: "A",
    });
  });
});

describe("two users", () => {
  it("who add styles and change one at once both keep their work", () => {
    const a = setup();
    const b = setup(new Y.Doc());
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    const one = a.must<string>(TEXT_COMMANDS.newStyle);
    const two = b.must<string>(TEXT_COMMANDS.newStyle);
    b.must(TEXT_COMMANDS.chooseStyle, { ids: [], key: "style", value: "title" });
    b.must(TEXT_COMMANDS.changeStyle, { ids: [], key: "fontSize", value: 99 });
    a.must(TEXT_COMMANDS.renameStyle, { ids: [], key: "name", value: "Mine" });
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    for (const { doc } of [a, b]) {
      const styles = documentStyles({ doc });
      expect(styles).toContain(one);
      expect(styles).toContain(two);
      const settings = documentSettings({ doc });
      expect(settings(styleSetting(one, "name"))).toBe("Mine");
      expect(readStyle(settings, "title").fontSize).toBe(99);
    }
    expect(documentStyles({ doc: a.doc })).toEqual(documentStyles({ doc: b.doc }));
  });
});
