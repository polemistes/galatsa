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

function setup() {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [textExtension, shapeExtension]);
  expect(loaded.problems).toEqual([]);
  const { editor } = testEditor({ i18n, host: loaded.host, textSessions: session });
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

  it("a field changes the whole box, as one undo step, and the editing goes on", () => {
    const { editor, text, data, field } = setup();
    const id = text("Hello world");
    editor.editText(id);
    const steps = editor.undo.undoStack.length;
    expect(field("style").value).toBe("body");
    expect(changeField(editor, field("style"), "title").ok).toBe(true);
    expect(data(id, "style")).toBe("title");
    expect(field("style").value).toBe("title");
    expect(changeField(editor, field("fontFamily"), "serif").ok).toBe(true);
    expect(changeField(editor, field("fontSize"), 48).ok).toBe(true);
    expect(changeField(editor, field("align"), "center").ok).toBe(true);
    expect([data(id, "fontFamily"), data(id, "fontSize"), data(id, "align")]).toEqual([
      "serif",
      48,
      "center",
    ]);
    expect(editor.undo.undoStack.length).toBe(steps + 4);
    expect(editor.textEdit.id).toBe(id);
    // A value that is not the field's is refused, and nothing changes.
    expect(changeField(editor, field("fontSize"), 0).ok).toBe(false);
    expect(data(id, "fontSize")).toBe(48);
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
