// SPDX-License-Identifier: GPL-3.0-or-later

// The toolbar over a text while it is edited
// (docs/adr/0052-text-toolbar-and-drawn-boxes.md): shown only then, with the
// fields and buttons the text's extension asks for; a field changes the box
// and the editing goes on; a button acts on the text's selection and shows
// whether it holds; it stands over the element.

import type { ElementId } from "@galatsa/core";
import { dataMap } from "@galatsa/core/ydoc";
import { SHAPE_INSERT, shapeExtension } from "@galatsa/extension-shape";
import { TEXT_COMMANDS, textExtension } from "@galatsa/extension-text";
import type { TextEditOptions, TextEditSession, TextSelection } from "@galatsa/renderer";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  openTextMenu,
  textMenuEntries,
  type TextMenuClipboard,
} from "../context-menu.ts";
import { loadExtensions } from "../extensions.ts";
import { testEditor, testI18n } from "../test-support.ts";
import { changeField } from "./properties.ts";
import { SELECTION_TOOLBAR_GAP } from "./selection-toolbar.ts";
import {
  TEXT_TOOLBAR_CLEARANCE,
  placeTextToolbar,
  pressTextButton,
  textToolbarContent,
  textToolbarGeometry,
} from "./text-toolbar.ts";

/** A stand-in for the editing element: it keeps the selection it is given. */
function session(id: string, options: TextEditOptions): TextEditSession {
  let selection: TextSelection = options.selection ?? { index: 0, length: 0 };
  return {
    id,
    element: { focus: () => {} } as unknown as HTMLElement,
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

function setup(mode?: "advanced") {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [textExtension, shapeExtension]);
  expect(loaded.problems).toEqual([]);
  const { editor } = testEditor({
    i18n,
    host: loaded.host,
    textSessions: session,
    ...(mode !== undefined ? { mode } : {}),
  });
  editor.undo.captureTimeout = 0;
  const text = (words: string, args: Record<string, unknown> = {}): ElementId => {
    const made = editor.run<ElementId>(TEXT_COMMANDS.insert, {
      x: 300,
      y: 300,
      w: 200,
      scale: 1,
      text: words,
      ...args,
    });
    if (!made.ok) throw new Error("no text");
    return made.value;
  };
  const data = (id: ElementId, key: string): unknown => dataMap(editor.doc, id).get(key);
  const delta = (id: ElementId): unknown[] =>
    (dataMap(editor.doc, id).get("text") as Y.Text).toDelta() as unknown[];
  const button = (id: string) =>
    textToolbarContent(editor)!.buttons.find((b) => b.id === id)!;
  const field = (key: string) =>
    textToolbarContent(editor)!.fields.find((f) => f.key === key)!;
  return { editor, text, data, delta, button, field };
}

describe("the toolbar over the text being edited", () => {
  it("is shown only while a text is edited, with the text box's fields and buttons", () => {
    const { editor, text } = setup();
    expect(textToolbarContent(editor)).toBeNull();
    const id = text("Hello world");
    editor.services.selection.set([id]);
    expect(textToolbarContent(editor)).toBeNull();
    expect(editor.editText(id)).toBe(true);
    const content = textToolbarContent(editor)!;
    expect(content.id).toBe(id);
    // The whole box's look; bold and italic are buttons, for the selection.
    expect(content.fields.map((f) => f.key)).toEqual([
      "style",
      "fontFamily",
      "fontSize",
      "color",
      "align",
    ]);
    expect(content.fields.every((f) => f.ids.length === 1 && f.ids[0] === id)).toBe(true);
    expect(content.buttons.map((b) => b.id)).toEqual([
      TEXT_COMMANDS.bold,
      TEXT_COMMANDS.italic,
      TEXT_COMMANDS.underline,
      TEXT_COMMANDS.bullets,
      TEXT_COMMANDS.numbers,
      TEXT_COMMANDS.link,
    ]);
    // Each button has an icon of its own and the shortcut that reaches it.
    expect(new Set(content.buttons.map((b) => b.icon)).size).toBe(6);
    expect(content.buttons.every((b) => b.shortcut !== null)).toBe(true);
    editor.textEdit.end();
    expect(textToolbarContent(editor)).toBeNull();
  });

  it("is not shown for an element whose type asks for nothing, nor while input is off", () => {
    const { editor, text } = setup();
    const shape = editor.run<ElementId>(SHAPE_INSERT, {
      kind: "rect",
      x: 0,
      y: 0,
      w: 50,
      h: 50,
    });
    expect(shape.ok).toBe(true);
    expect(textToolbarContent(editor)).toBeNull();
    const id = text("Hello");
    editor.editText(id);
    expect(textToolbarContent(editor)).not.toBeNull();
    // Turning input off ends the editing, and the toolbar goes with it.
    editor.setInputEnabled(false);
    expect(textToolbarContent(editor)).toBeNull();
    expect(textToolbarGeometry(editor)).toBeNull();
  });

  it("a field changes the whole box, as one undo step, and the editing goes on (not the size)", () => {
    const { editor, text, data, field } = setup();
    const id = text("Hello world");
    editor.editText(id);
    const steps = editor.undo.undoStack.length;
    expect(field("style").value).toBe("body");
    expect(changeField(editor, field("style"), "title").ok).toBe(true);
    expect(data(id, "style")).toBe("title");
    expect(field("style").value).toBe("title");
    expect(changeField(editor, field("fontFamily"), "serif").ok).toBe(true);
    expect(changeField(editor, field("align"), "center").ok).toBe(true);
    expect([data(id, "fontFamily"), data(id, "align")]).toEqual(["serif", "center"]);
    expect(editor.undo.undoStack.length).toBe(steps + 3);
    expect(editor.textEdit.id).toBe(id);
    // A value that is not the field's is refused, and nothing changes.
    expect(changeField(editor, field("fontSize"), 0).ok).toBe(false);
    expect(data(id, "fontSize")).toBeUndefined();
  });

  it("the size is the selected characters', exactly; with a caret, what is typed next", () => {
    // docs/adr/0070-character-sizes.md
    const { editor, text, data, delta, field } = setup();
    const id = text("Title words\nBody\n", { style: "body" });
    editor.editText(id);
    // A heading paragraph (64) and body text (24).
    editor.services.text.select(0, 1);
    expect(changeField(editor, field("style"), "title").ok).toBe(true);
    editor.services.text.select(6, 5);
    expect(field("fontSize")).toMatchObject({ value: 64, mixed: false });
    const steps = editor.undo.undoStack.length;
    expect(changeField(editor, field("fontSize"), 32).ok).toBe(true);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(delta(id)).toEqual([
      { insert: "Title " },
      { insert: "words", attributes: { size: 0.5 } },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Body\n" },
    ]);
    expect(field("fontSize")).toMatchObject({ value: 32, mixed: false });
    // The box keeps no size of its own.
    expect(data(id, "fontSize")).toBeUndefined();
    // Across the heading and the body: mixed, and then one size for all.
    editor.services.text.select(0, 16);
    expect(field("fontSize").mixed).toBe(true);
    expect(changeField(editor, field("fontSize"), 24).ok).toBe(true);
    expect(delta(id)).toEqual([
      { insert: "Title words", attributes: { size: 0.375 } },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Body\n" },
    ]);
    expect(field("fontSize")).toMatchObject({ value: 24, mixed: false });
    // The same again is not offered.
    expect(changeField(editor, field("fontSize"), 24).ok).toBe(false);
    editor.undo.undo();
    expect(delta(id)[1]).toEqual({ insert: "words", attributes: { size: 0.5 } });
    // With only a caret: nothing changes now, and the field shows what
    // will be typed.
    editor.services.text.select(16, 0);
    const before = editor.undo.undoStack.length;
    expect(changeField(editor, field("fontSize"), 40).ok).toBe(true);
    expect(editor.undo.undoStack.length).toBe(before);
    expect(delta(id)).toHaveLength(4);
    expect(field("fontSize").value).toBe(40);
    expect(editor.services.text.current()!.pending).toEqual({ size: 40 / 24 });
    // Moving the caret drops it.
    editor.services.text.select(15, 0);
    expect(editor.services.text.current()!.pending).toBeUndefined();
    expect(field("fontSize").value).toBe(24);
  });

  it("a colour is the selected characters' alone, and the box's with only a caret", () => {
    const { editor, text, data, delta, field } = setup();
    const id = text("Hello world");
    editor.editText(id);
    editor.services.text.select(11, 0);
    expect(textToolbarContent(editor)!.selected).toBe(false);
    expect(changeField(editor, field("color"), "#AA0000").ok).toBe(true);
    expect(data(id, "color")).toBe("#aa0000");
    expect(delta(id)).toEqual([{ insert: "Hello world\n" }]);

    editor.services.text.select(0, 5);
    expect(textToolbarContent(editor)!.selected).toBe(true);
    const steps = editor.undo.undoStack.length;
    expect(changeField(editor, field("color"), "#0000BB").ok).toBe(true);
    expect(delta(id)).toEqual([
      { insert: "Hello", attributes: { color: "#0000bb" } },
      { insert: " world\n" },
    ]);
    expect(data(id, "color")).toBe("#aa0000");
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    // The same colour again changes nothing: refused.
    expect(changeField(editor, field("color"), "#0000bb").ok).toBe(false);
    // The box's own colour takes the characters' colour off: they follow the box.
    expect(changeField(editor, field("color"), "#aa0000").ok).toBe(true);
    expect(delta(id)).toEqual([{ insert: "Hello world\n" }]);
    // The lines stored with the text are for it as it is formatted now.
    expect(data(id, "layout")).toBeDefined();
  });

  it("the buttons act on the selection and show whether they hold", () => {
    const { editor, text, delta, button } = setup();
    const id = text("one two\nthree");
    editor.editText(id);
    editor.services.text.select(4, 3);
    expect(button(TEXT_COMMANDS.bold).pressed).toBe(false);
    pressTextButton(editor, button(TEXT_COMMANDS.bold));
    expect(delta(id)).toEqual([
      { insert: "one " },
      { insert: "two", attributes: { bold: true } },
      { insert: "\nthree\n" },
    ]);
    expect(button(TEXT_COMMANDS.bold).pressed).toBe(true);
    expect(button(TEXT_COMMANDS.italic).pressed).toBe(false);
    // The caret in a word that is not bold: not pressed; between words: greyed out.
    editor.services.text.select(1, 0);
    expect(button(TEXT_COMMANDS.bold).pressed).toBe(false);
    expect(button(TEXT_COMMANDS.bold).enabled).toBe(true);
    // A list for the caret's paragraph; the other list takes its place.
    editor.services.text.select(9, 0);
    pressTextButton(editor, button(TEXT_COMMANDS.bullets));
    expect(button(TEXT_COMMANDS.bullets).pressed).toBe(true);
    expect(button(TEXT_COMMANDS.numbers).pressed).toBe(false);
    editor.services.text.select(1, 0);
    expect(button(TEXT_COMMANDS.bullets).pressed).toBe(false);
    expect(editor.textEdit.id).toBe(id);
  });

  it("bold in a box with no characters yet is the box's, so that what is typed is bold", () => {
    const { editor, data, button } = setup();
    const made = editor.run<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, scale: 1 });
    if (!made.ok) throw new Error("no text");
    const id = made.value;
    editor.editText(id);
    expect(button(TEXT_COMMANDS.bold).enabled).toBe(true);
    expect(button(TEXT_COMMANDS.bold).pressed).toBe(false);
    pressTextButton(editor, button(TEXT_COMMANDS.bold));
    expect(data(id, "bold")).toBe(true);
    expect(button(TEXT_COMMANDS.bold).pressed).toBe(true);
    pressTextButton(editor, button(TEXT_COMMANDS.bold));
    expect(data(id, "bold") ?? null).toBeNull();
    expect(button(TEXT_COMMANDS.bold).pressed).toBe(false);
  });

  it("stands over the element, below it where there is no room, else at the top of the canvas", () => {
    const { editor, text } = setup();
    const id = text("Hello world");
    editor.editText(id);
    // The camera's middle (500, 400) is the middle of the 1000 by 800 canvas.
    const geometry = textToolbarGeometry(editor)!;
    const pad = TEXT_TOOLBAR_CLEARANCE;
    expect(geometry.around.x).toBeCloseTo(300 - pad, 6);
    expect(geometry.around.y).toBeCloseTo(300 - pad, 6);
    expect(geometry.around.w).toBeCloseTo(200 + 2 * pad, 6);
    expect(geometry.handles).toEqual([]);
    const size = { width: 400, height: 36 };
    const canvas = { width: 1000, height: 800 };
    const gap = SELECTION_TOOLBAR_GAP;
    const above = placeTextToolbar(geometry, size, canvas)!;
    expect(above.y).toBeCloseTo(geometry.around.y - gap - size.height, 6);
    // Centred on the box.
    expect(above.x).toBeCloseTo(400 - size.width / 2, 6);
    // The text at the top of the canvas: the toolbar goes below it.
    const c = editor.services.camera.get();
    editor.services.camera.set({ ...c, cy: c.cy + 290 });
    const top = textToolbarGeometry(editor)!;
    const below = placeTextToolbar(top, size, canvas)!;
    expect(below.y).toBeCloseTo(top.around.y + top.around.h + gap, 6);
    // No room above or below (a box as tall as the canvas): the top of the canvas.
    const tall = { around: { x: 100, y: 5, w: 300, h: 790 }, handles: [] };
    expect(placeTextToolbar(tall, size, canvas)).toEqual({ x: 50, y: gap });
    // Out of sight, or a canvas narrower than the toolbar: not shown.
    expect(
      placeTextToolbar(
        { around: { x: 2000, y: 0, w: 10, h: 10 }, handles: [] },
        size,
        canvas,
      ),
    ).toBeNull();
    expect(placeTextToolbar(geometry, size, { width: 300, height: 800 })).toBeNull();
  });
});

describe("the menu of the text being edited (a right click in it)", () => {
  function clipboard(paste = true) {
    const calls: string[] = [];
    const out: TextMenuClipboard = {
      cut: () => calls.push("cut"),
      copy: () => calls.push("copy"),
      ...(paste ? { paste: () => calls.push("paste") } : {}),
    };
    return { out, calls };
  }

  it("is the clipboard, the styles and the buttons over the text, only while a text is edited", () => {
    const { editor, text } = setup();
    const id = text("one two");
    const { out, calls } = clipboard();
    expect(textMenuEntries(editor, out)).toEqual([]);
    expect(openTextMenu(editor, { x: 10, y: 10 }, out)).toBe(false);
    expect(editor.contextMenu.state).toBeNull();

    editor.editText(id);
    editor.services.text.select(7, 0);
    const entries = textMenuEntries(editor, out);
    expect(entries.map((e) => e.key)).toEqual([
      "cut",
      "copy",
      "paste",
      'style:"title"',
      'style:"subtitle"',
      'style:"body"',
      TEXT_COMMANDS.bold,
      TEXT_COMMANDS.italic,
      TEXT_COMMANDS.underline,
      TEXT_COMMANDS.bullets,
      TEXT_COMMANDS.numbers,
      TEXT_COMMANDS.link,
    ]);
    expect(entries.map((e) => e.group)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    // Nothing selected: nothing to cut or copy; the box's style is checked.
    expect(entries.filter((e) => e.group === 0).map((e) => e.enabled)).toEqual([
      false,
      false,
      true,
    ]);
    expect(entries.filter((e) => e.checked === true).map((e) => e.key)).toEqual([
      'style:"body"',
    ]);
    // The buttons carry their commands' labels.
    expect(entries.find((e) => e.key === TEXT_COMMANDS.bold)!.label).toBe(
      editor.host.commands.get(TEXT_COMMANDS.bold)!.definition.label,
    );

    editor.services.text.select(4, 3);
    const selected = textMenuEntries(editor, out);
    expect(selected.find((e) => e.key === "cut")!.enabled).toBe(true);
    selected.find((e) => e.key === "cut")!.run();
    selected.find((e) => e.key === "copy")!.run();
    selected.find((e) => e.key === "paste")!.run();
    expect(calls).toEqual(["cut", "copy", "paste"]);

    // Opened, it is the text's menu.
    expect(openTextMenu(editor, { x: 10, y: 20 }, out)).toBe(true);
    expect(editor.contextMenu.state).toMatchObject({ x: 10, y: 20, text: true });
    editor.contextMenu.close();
    // No paste where the page cannot read the clipboard.
    expect(textMenuEntries(editor, clipboard(false).out).map((e) => e.key)).not.toContain(
      "paste",
    );
  });

  it("a style is the paragraph's, a button acts on the selection, and the editing goes on", () => {
    const { editor, text, data, delta } = setup();
    const id = text("one two\nthree");
    editor.editText(id);
    const { out } = clipboard();
    const entry = (key: string) =>
      textMenuEntries(editor, out).find((e) => e.key === key)!;

    editor.services.text.select(4, 3);
    entry(TEXT_COMMANDS.bold).run();
    expect(delta(id)).toEqual([
      { insert: "one " },
      { insert: "two", attributes: { bold: true } },
      { insert: "\nthree\n" },
    ]);
    expect(entry(TEXT_COMMANDS.bold).checked).toBe(true);
    expect(entry(TEXT_COMMANDS.italic).checked).toBe(false);

    // The caret in the second paragraph: Title is that paragraph's alone.
    editor.services.text.select(9, 0);
    const steps = editor.undo.undoStack.length;
    entry('style:"title"').run();
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(delta(id).at(-1)).toEqual({ insert: "\n", attributes: { style: "title" } });
    expect(data(id, "style")).toBe("body");
    expect(entry('style:"title"').checked).toBe(true);
    // The checked style again changes nothing.
    entry('style:"title"').run();
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.textEdit.id).toBe(id);
  });

  it("offers the styles the user made by their names, and not removed ones", () => {
    const { editor, text } = setup("advanced");
    const made = editor.run<string>(TEXT_COMMANDS.newStyle, {});
    if (!made.ok) throw new Error(JSON.stringify(made));
    const id = text("Hello");
    editor.editText(id);
    const styles = () =>
      textMenuEntries(editor, clipboard().out).filter((e) => e.group === 1);
    const custom = styles().find((e) => e.key === `style:${JSON.stringify(made.value)}`)!;
    expect(custom).toBeDefined();
    expect(typeof custom.text).toBe("string");
    expect(custom.text!.length).toBeGreaterThan(0);
    // Removed: no longer offered.
    expect(editor.run(TEXT_COMMANDS.removeStyle, {}).ok).toBe(true);
    expect(styles().map((e) => e.key)).not.toContain(
      `style:${JSON.stringify(made.value)}`,
    );
  });
});
