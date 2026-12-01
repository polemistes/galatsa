// SPDX-License-Identifier: GPL-3.0-or-later

// Empty canvas (docs/adr/0019): the context menu of a right click there and
// a double click there, with the text extension's "Insert text" as the
// canvas's double-click action and a command of a test extension offered in
// the menu. Each action is one undo step. The test editor shows root space
// one to one: a screen pixel is a world unit.

import type { ElementId, Point } from "@galatsa/core";
import { initDocument, setLocked } from "@galatsa/core/ydoc";
import { EXTENSION_API_VERSION, messageKey } from "@galatsa/extension-api";
import {
  defineCommand,
  defineEditExtension,
  defineViewExtension,
} from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { fixturesExtension, INSERT_FRAME } from "@galatsa/extension-basics/testing";
import { shapeExtension } from "@galatsa/extension-examples";
import {
  CLICK_FRAME,
  FRAME_TOOL,
  GUIDES_COMMAND,
  LABEL_HEIGHT,
  padlockCentre,
  SELECT_TOOL,
} from "@galatsa/extension-select";
import { TEXT_COMMANDS, TEXT_TYPE, textExtension } from "@galatsa/extension-text";
import { defineMessages } from "@galatsa/i18n";
import type { TextEditSession } from "@galatsa/renderer";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  canvasMenuEntries,
  openContextMenu,
  type MenuClipboard,
} from "./context-menu.ts";
import { CHANGE_BACKGROUND } from "./background.ts";
import { Editor } from "./editor.ts";
import { loadExtensions } from "./extensions.ts";
import { nullContext, pointer, testI18n, VIEW } from "./test-support.ts";

const fixtureMessages = defineMessages("test.canvas", {
  nb: { look: "Se her", "look.menu": "Se her, fra menyen" },
  en: { look: "Look here", "look.menu": "Look here, from the menu" },
});

/** Where the test extension's command was last run, from the menu. */
let looked: Point | null = null;

/** A command offered on empty canvas in a group of its own, changing nothing. */
const lookHere = defineCommand<{ x: number; y: number }, void>({
  name: "look",
  label: messageKey(fixtureMessages, "look"),
  quick: true,
  undoable: false,
  canvas: {
    group: "looking",
    label: messageKey(fixtureMessages, "look.menu"),
    args: (place) => ({ x: place.world.x, y: place.world.y }),
  },
  execute(_ctx, args) {
    looked = args;
  },
});

const fixture = defineEditExtension({
  view: defineViewExtension({
    id: "test.canvas",
    version: "0.1.0",
    api: EXTENSION_API_VERSION,
    messages: [fixtureMessages],
  }),
  contributes: { commands: [lookHere] },
});

/** A stand-in for the editing element, enough to begin and end editing. */
function fakeSession(id: string): TextEditSession {
  return {
    id,
    element: {} as HTMLElement,
    composing: false,
    setContent() {},
    setTarget() {},
    selection: () => ({ index: 0, length: 0 }),
    select() {},
    contentHeight: () => 0,
    end() {},
  };
}

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
  looked = null;
});

function make(): Editor {
  const i18n = testI18n();
  const doc = new Y.Doc();
  initDocument(doc);
  const loaded = loadExtensions(i18n, [
    textExtension,
    shapeExtension,
    fixturesExtension,
    fixture,
  ]);
  if (loaded.problems.length > 0)
    throw new Error(loaded.problems.map((p) => p.detail).join("; "));
  const editor = new Editor({
    doc,
    host: loaded.host,
    i18n,
    platform: { mac: false },
    schedule: () => () => {},
    defaultTool: SELECT_TOOL,
    textSessions: (id) => fakeSession(id),
  });
  editor.attach(nullContext(), VIEW);
  editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 1 });
  editors.push(editor);
  return editor;
}

function must<R>(editor: Editor, command: string, args?: unknown): R {
  const outcome = editor.run<R>(command, args);
  if (!outcome.ok) throw new Error(`${command}: ${outcome.reason}`);
  return outcome.value;
}

function rect(editor: Editor, x: number, y: number, w: number, h: number): ElementId {
  return must<ElementId>(editor, "examples.shape/insert", { kind: "rect", x, y, w, h });
}

function frame(editor: Editor, x: number, y: number, w: number, h: number): ElementId {
  return must<ElementId>(editor, INSERT_FRAME, { x, y, w, h });
}

function texts(editor: Editor): ElementId[] {
  return [...editor.live.ids()].filter(
    (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === TEXT_TYPE,
  );
}

function click(editor: Editor, x: number, y: number): void {
  editor.pointerDown(pointer(x, y));
  editor.pointerUp(pointer(x, y));
}

function doubleClick(editor: Editor, x: number, y: number): void {
  for (let i = 0; i < 2; i++) {
    editor.pointerDown(pointer(x, y));
    editor.pointerUp(pointer(x, y));
  }
}

const noClipboard: MenuClipboard = { copy() {}, cut() {}, paste() {} };

describe("the context menu on empty canvas", () => {
  it("offers inserting, paste, a new frame, the extensions' entries and select all", () => {
    const editor = make();
    const chosen: Array<Point | undefined> = [];
    const clipboard: MenuClipboard = {
      ...noClipboard,
      chooseFiles: (at) => chosen.push(at),
    };
    const shape = rect(editor, 100, 100, 50, 50);
    editor.services.selection.set([shape]);
    openContextMenu(editor, { x: 600, y: 500 }, clipboard);
    const menu = editor.contextMenu.state!;
    expect(menu.entries.map((e) => [e.key, e.group, e.enabled])).toEqual([
      [TEXT_COMMANDS.insert, 0, true],
      ["import", 0, true],
      [BASICS.paste, 1, true],
      ["new-frame", 1, true],
      [GUIDES_COMMAND, 2, true],
      ["test.canvas/look", 3, true],
      [CHANGE_BACKGROUND, 4, true],
      [BASICS.selectAll, 5, true],
    ]);
    expect(menu.entries.find((e) => e.key === "test.canvas/look")!.label).toBe(
      "test.canvas:look.menu",
    );
    // A right click on empty canvas clears the selection, as a click does.
    expect(editor.selection).toEqual([]);
    editor.contextMenu.choose(menu.entries.find((e) => e.key === "import")!);
    expect(chosen).toEqual([{ x: 600, y: 500 }]);
    openContextMenu(editor, { x: 600, y: 500 }, clipboard);
    editor.contextMenu.choose(
      editor.contextMenu.state!.entries.find((e) => e.key === "test.canvas/look")!,
    );
    expect(looked).toEqual({ x: 600, y: 500 });
  });

  it("acts on the selection inside its box, between its elements", () => {
    const editor = make();
    const a = rect(editor, 100, 100, 50, 50);
    const b = rect(editor, 300, 100, 50, 50);
    editor.services.selection.set([a, b]);
    openContextMenu(editor, { x: 220, y: 120 }, noClipboard);
    expect(editor.selection).toEqual([a, b]);
    const keys = editor.contextMenu.state!.entries.map((e) => e.key);
    expect(keys).toContain(BASICS.delete);
    expect(keys).not.toContain("new-frame");
  });

  it("inserts a text where it was opened and edits it, as one undo step", () => {
    const editor = make();
    openContextMenu(editor, { x: 400, y: 300 }, noClipboard);
    const steps = editor.undo.undoStack.length;
    editor.contextMenu.choose(
      editor.contextMenu.state!.entries.find((e) => e.key === TEXT_COMMANDS.insert)!,
    );
    const [id] = texts(editor);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.textEdit.current()?.id).toBe(id);
    const at = editor.services.scene.placement(id!)!;
    expect(at.worldX).toBe(400);
    // The first line is centred on the point.
    expect(at.worldY + at.h / 2).toBeCloseTo(300, 6);
    // Left empty, it is taken back as if never made.
    editor.textEdit.end();
    expect(texts(editor)).toEqual([]);
    expect(editor.undo.undoStack.length).toBe(steps);
  });

  it("makes a new frame with its corner where it was opened, as one undo step", () => {
    const editor = make();
    editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 2 });
    const point = { x: 300, y: 200 };
    const world = editor.screenToWorld(point);
    openContextMenu(editor, point, noClipboard);
    const steps = editor.undo.undoStack.length;
    editor.contextMenu.choose(
      editor.contextMenu.state!.entries.find((e) => e.key === "new-frame")!,
    );
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    const [id] = editor.selection;
    const at = editor.services.scene.placement(id!)!;
    expect([at.worldX, at.worldY]).toEqual([world.x, world.y]);
    expect([at.w, at.h]).toEqual([CLICK_FRAME.w / 2, CLICK_FRAME.h / 2]);
    editor.undo.undo();
    expect(editor.live.get(id!) === undefined || editor.live.isGone(id!)).toBe(true);
  });

  it("knows the frame a place is in, and the point in its space", () => {
    const editor = make();
    const f = frame(editor, 200, 100, 400, 300);
    const place = editor.canvasPlace({ x: 250, y: 150 });
    expect(place.frame).toBe(f);
    expect(place.local).toEqual({ x: 50, y: 50 });
    expect(editor.canvasPlace({ x: 50, y: 50 }).frame).toBeNull();
    // Entries for a place in a frame put what they make into it.
    const entries = canvasMenuEntries(editor, noClipboard, place, { x: 250, y: 150 });
    editor.contextMenu.choose(entries.find((e) => e.key === "new-frame")!);
    expect(editor.live.logicalParentOf(editor.selection[0]!)).toBe(f);
  });

  it("on the background of a frame that is not selected, is the canvas's, in the frame", () => {
    const editor = make();
    const f = frame(editor, 200, 100, 400, 300);
    editor.services.selection.set([]);
    openContextMenu(editor, { x: 300, y: 200 }, noClipboard);
    expect(editor.selection).toEqual([]);
    const entries = editor.contextMenu.state!.entries;
    expect(entries.map((e) => e.key)).toContain("new-frame");
    editor.contextMenu.choose(entries.find((e) => e.key === TEXT_COMMANDS.insert)!);
    const [text] = texts(editor);
    expect(editor.live.logicalParentOf(text!)).toBe(f);
    editor.textEdit.end();
    // A selected frame, and a frame by its name, give the frame's own menu.
    editor.services.selection.set([f]);
    openContextMenu(editor, { x: 300, y: 200 }, noClipboard);
    expect(editor.selection).toEqual([f]);
    expect(editor.contextMenu.state!.entries.map((e) => e.key)).toContain(
      BASICS.removeFrame,
    );
    editor.services.selection.set([]);
    openContextMenu(editor, { x: 220, y: 100 - LABEL_HEIGHT / 2 }, noClipboard);
    expect(editor.selection).toEqual([f]);
  });

  it("is the selection's in the turned box of one element, the canvas's outside it", () => {
    const editor = make();
    const shape = rect(editor, 400, 300, 200, 20);
    must(editor, BASICS.rotate, { ids: [shape], by: Math.PI / 4 });
    editor.services.selection.set([shape]);
    // The corner of the unturned bounds: outside the turned box.
    openContextMenu(editor, { x: 430, y: 330 }, noClipboard);
    expect(editor.selection).toEqual([]);
    expect(editor.contextMenu.state!.entries.map((e) => e.key)).toContain("new-frame");
  });

  it("hides the padlock, as a press elsewhere does", () => {
    const editor = make();
    const shape = rect(editor, 100, 200, 200, 100);
    must(editor, BASICS.lock, { ids: [shape] });
    click(editor, 150, 250);
    openContextMenu(editor, { x: 700, y: 600 }, noClipboard);
    editor.contextMenu.close();
    const lock = padlockCentre(
      editor.services.scene.bounds(shape)!,
      editor.services.camera.viewport(),
      1,
    );
    click(editor, lock.x, lock.y);
    expect(editor.live.get(shape)?.locked).toBe(true);
  });
});

describe("a double click on a text", () => {
  it("edits it, but not where a handle of the selection tool is over it", () => {
    const editor = make();
    const id = must<ElementId>(editor, TEXT_COMMANDS.insert, {
      x: 300,
      y: 300,
      text: "Hello there",
    });
    editor.textEdit.end();
    const box = editor.services.scene.bounds(id)!;
    editor.services.selection.set([id]);
    // On the bottom right corner's handle, which lies over the text.
    doubleClick(editor, box.x + box.w - 2, box.y + box.h - 2);
    expect(editor.textEdit.current()).toBeNull();
    // In the middle of the text, away from the handles: editing begins.
    doubleClick(editor, box.x + box.w / 2, box.y + box.h / 2);
    expect(editor.textEdit.current()?.id).toBe(id);
  });
});

describe("a double click on empty canvas", () => {
  it("starts a new text there, as one undo step", () => {
    const editor = make();
    const steps = editor.undo.undoStack.length;
    doubleClick(editor, 400, 300);
    const [id] = texts(editor);
    expect(id).toBeDefined();
    expect(editor.textEdit.current()?.id).toBe(id);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.services.scene.placement(id!)!.worldX).toBe(400);
    expect(editor.live.logicalParentOf(id!)).toBeNull();
  });

  it("on a frame's background puts the text in the frame", () => {
    const editor = make();
    const f = frame(editor, 200, 100, 400, 300);
    doubleClick(editor, 300, 200);
    const [id] = texts(editor);
    expect(editor.live.logicalParentOf(id!)).toBe(f);
    expect(editor.services.scene.placement(id!)!.worldX).toBe(300);
  });

  it("on a locked element counts as empty canvas", () => {
    const editor = make();
    const shape = rect(editor, 100, 100, 200, 200);
    setLocked(editor.doc, shape, true);
    doubleClick(editor, 150, 150);
    expect(texts(editor)).toHaveLength(1);
  });

  it("does nothing on an element, on a frame's name, or with another tool", () => {
    const editor = make();
    const shape = rect(editor, 100, 100, 50, 50);
    doubleClick(editor, 120, 120);
    expect(texts(editor)).toEqual([]);
    expect(editor.selection).toEqual([shape]);
    frame(editor, 400, 300, 400, 300);
    doubleClick(editor, 420, 300 - LABEL_HEIGHT / 2);
    expect(texts(editor)).toEqual([]);
    editor.tools.select(FRAME_TOOL);
    doubleClick(editor, 50, 600);
    expect(texts(editor)).toEqual([]);
  });

  it("needs both presses on empty canvas: not after a click on an element locked since", () => {
    const editor = make();
    const shape = rect(editor, 100, 100, 200, 200);
    editor.pointerDown(pointer(150, 150));
    editor.pointerUp(pointer(150, 150));
    expect(editor.selection).toEqual([shape]);
    setLocked(editor.doc, shape, true);
    editor.pointerDown(pointer(150, 150));
    editor.pointerUp(pointer(150, 150));
    expect(texts(editor)).toEqual([]);
  });

  it("does nothing on a handle: the rotation handle, a corner outside a small shape", () => {
    const editor = make();
    const shape = rect(editor, 100, 100, 200, 100);
    editor.services.selection.set([shape]);
    // The rotation handle, 24 px above the box.
    doubleClick(editor, 200, 100 - 24);
    expect(texts(editor)).toEqual([]);
    expect(editor.selection).toEqual([shape]);
    // A 10 px shape: its handles stand on a box of 28 px, outside it.
    const small = rect(editor, 500, 500, 10, 10);
    editor.services.selection.set([small]);
    doubleClick(editor, 505 - 14, 505 - 14);
    expect(texts(editor)).toEqual([]);
    expect(editor.selection).toEqual([small]);
  });

  it("does nothing between the selection's elements, inside its box", () => {
    const editor = make();
    const a = rect(editor, 100, 100, 50, 50);
    const b = rect(editor, 300, 100, 50, 50);
    editor.services.selection.set([a, b]);
    doubleClick(editor, 220, 120);
    expect(texts(editor)).toEqual([]);
    expect(editor.selection).toEqual([a, b]);
  });

  it("does nothing on the padlock: a quick click there unlocks", () => {
    const editor = make();
    const shape = rect(editor, -500, -500, 2000, 2000);
    setLocked(editor.doc, shape, true);
    const lock = padlockCentre(
      editor.services.scene.bounds(shape)!,
      editor.services.camera.viewport(),
      1,
    );
    // The padlock is kept on screen near the corner of the view; a click on
    // the element there shows it, and a second click, at once, takes it.
    doubleClick(editor, lock.x, lock.y);
    expect(texts(editor)).toEqual([]);
    expect(editor.live.get(shape)?.locked).toBe(false);
    expect(editor.selection).toEqual([shape]);
  });

  it("left empty is taken back without an undo step", () => {
    const editor = make();
    const steps = editor.undo.undoStack.length;
    doubleClick(editor, 400, 300);
    editor.pointerDown(pointer(700, 700));
    editor.pointerUp(pointer(700, 700));
    expect(texts(editor)).toEqual([]);
    expect(editor.undo.undoStack.length).toBe(steps);
  });
});
