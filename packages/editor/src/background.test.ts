// SPDX-License-Identifier: GPL-3.0-or-later

// The canvas's background, the palette and background images
// (docs/adr/0021): each change one undo step, the renderer and the
// thumbnails following the document, a preview that changes nothing, and
// background elements passed over by the pointer as empty canvas (a click, a
// band, select all, a drag that moves the canvas, a right click that gives
// the canvas's menu, a double click that starts a text, no padlock). The test
// editor shows root space one to one: a screen pixel is a world unit.

import { FRAME_TYPE, type ElementId, type Fragment } from "@galatsa/core";
import { dissolve, roots, setExt, setLocked, setSetting } from "@galatsa/core/ydoc";
import * as Y from "yjs";
import {
  BACKGROUND_SETTING,
  BACKGROUND_SLOT,
  DEFAULT_PALETTE,
  EXTENSION_API_VERSION,
  messageKey,
  paletteSetting,
  type Fill,
} from "@galatsa/extension-api";
import {
  defineCommand,
  defineEditExtension,
  defineViewExtension,
} from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { INSERT_FRAME } from "@galatsa/extension-basics/testing";
import { shapeExtension } from "@galatsa/extension-examples";
import { TEXT_TYPE, textExtension } from "@galatsa/extension-text";
import type { TextEditSession } from "@galatsa/renderer";
import { defineMessages } from "@galatsa/i18n";
import { afterEach, describe, expect, it } from "vitest";
import {
  ADD_BACKGROUND_IMAGE,
  BACKGROUND_DIALOG,
  CHANGE_BACKGROUND,
  TOGGLE_GUIDES,
  DETACH_BACKGROUND,
  SET_BACKGROUND,
  SET_PALETTE_COLOR,
  backgroundElements,
  documentPalette,
  refusalOf,
} from "./background.ts";
import { menuEntries, openContextMenu, type MenuClipboard } from "./context-menu.ts";
import type { Editor } from "./editor.ts";
import { loadExtensions } from "./extensions.ts";
import { elementsReading } from "./scene-source.ts";
import { drag, pointer, testEditor, testI18n } from "./test-support.ts";

const editors: Editor[] = [];
function make(): Editor {
  const { editor } = testEditor();
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
});

function must<R>(editor: Editor, command: string, args?: unknown): R {
  const outcome = editor.run<R>(command, args);
  if (!outcome.ok) throw new Error(`${command}: ${outcome.reason}`);
  return outcome.value;
}

function rect(
  editor: Editor,
  x: number,
  y: number,
  w: number,
  h: number,
  parent: ElementId | null = null,
): ElementId {
  return must<ElementId>(editor, "examples.shape/insert", {
    kind: "rect",
    x,
    y,
    w,
    h,
    parent,
  });
}

/** Marks an element as a background, as "Use as background" does. */
function asBackground(editor: Editor, id: ElementId): void {
  setExt(editor.doc, id, BACKGROUND_SLOT, true);
}

const noClipboard: MenuClipboard = { copy() {}, cut() {}, paste() {} };

const gradient: Fill = { kind: "linear", from: "#0f172a", to: "#38bdf8", angle: 135 };

describe("the canvas's background", () => {
  it("is set as one undo step, drawn by the renderer and the thumbnails, and undone", () => {
    const editor = make();
    expect(editor.background).toBeNull();
    expect(editor.renderer.background).toBe("#ffffff");
    const steps = editor.undo.undoStack.length;
    must(editor, SET_BACKGROUND, { fill: gradient });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(roots(editor.doc).settings.get(BACKGROUND_SETTING)).toEqual(gradient);
    expect(editor.background).toEqual(gradient);
    expect(editor.renderer.background).toEqual(gradient);
    // The same again makes no step.
    must(editor, SET_BACKGROUND, { fill: { ...gradient } });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    editor.undo.undo();
    expect(editor.background).toBeNull();
    expect(editor.renderer.background).toBe("#ffffff");
    editor.undo.redo();
    expect(editor.renderer.background).toEqual(gradient);
    // None: the canvas is white again.
    must(editor, SET_BACKGROUND, { fill: null });
    expect(editor.renderer.background).toBe("#ffffff");
  });

  it("refuses what is not a fill", () => {
    const editor = make();
    for (const args of [
      {},
      { fill: "red" },
      { fill: { kind: "linear", from: "#000000", to: "#ffffff" } },
      undefined,
    ])
      expect(editor.run(SET_BACKGROUND, args)).toMatchObject({
        ok: false,
        reason: "disabled",
      });
  });

  it("is previewed on the canvas without a change of the document", () => {
    const editor = make();
    const steps = editor.undo.undoStack.length;
    editor.previewBackground("#fef3c7");
    expect(editor.renderer.background).toBe("#fef3c7");
    expect(editor.background).toBeNull();
    expect(editor.undo.undoStack.length).toBe(steps);
    editor.previewBackground(undefined);
    expect(editor.renderer.background).toBe("#ffffff");
  });

  it("is changed from a dialog the canvas's menu and the toolbar open", () => {
    const editor = make();
    openContextMenu(editor, { x: 600, y: 500 }, noClipboard);
    const entries = editor.contextMenu.state!.entries;
    const keys = entries.map((e) => e.key);
    // Last but guides (docs/adr/0025) before select all.
    expect(keys.slice(-3)).toEqual([CHANGE_BACKGROUND, TOGGLE_GUIDES, BASICS.selectAll]);
    editor.contextMenu.choose(entries.find((e) => e.key === CHANGE_BACKGROUND)!);
    expect(editor.services.panels.isOpen(BACKGROUND_DIALOG)).toBe(true);
    const toolbar = editor.host.commands.toolbar("quick");
    expect(toolbar.some((g) => g.commands.some((c) => c.id === CHANGE_BACKGROUND))).toBe(
      true,
    );
  });
});

describe("the palette", () => {
  it("has eight colours, and one is changed as one undo step", () => {
    const editor = make();
    expect(editor.palette).toEqual(DEFAULT_PALETTE);
    const steps = editor.undo.undoStack.length;
    must(editor, SET_PALETTE_COLOR, { index: 3, color: "#ABCDEF" });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.palette[3]).toBe("#abcdef");
    expect(editor.palette.filter((_, i) => i !== 3)).toEqual(
      DEFAULT_PALETTE.filter((_, i) => i !== 3),
    );
    must(editor, SET_PALETTE_COLOR, { index: 3, color: "#abcdef" });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    editor.undo.undo();
    expect(editor.palette).toEqual(DEFAULT_PALETTE);
    for (const args of [
      { index: 8, color: "#000000" },
      { index: -1, color: "#000000" },
      { index: 1.5, color: "#000000" },
      { index: 0, color: "black" },
    ])
      expect(editor.run(SET_PALETTE_COLOR, args)).toMatchObject({ ok: false });
  });

  it("keeps both of two changes of two colours made at once, and undo takes back one", () => {
    const editor = make();
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(editor.doc));
    // Another user changes colour 5 while this one changes colour 3.
    setSetting(other, paletteSetting(5), "#555555");
    must(editor, SET_PALETTE_COLOR, { index: 3, color: "#333333" });
    Y.applyUpdate(editor.doc, Y.encodeStateAsUpdate(other));
    Y.applyUpdate(other, Y.encodeStateAsUpdate(editor.doc));
    expect(editor.palette[3]).toBe("#333333");
    expect(editor.palette[5]).toBe("#555555");
    expect(documentPalette(other)).toEqual(editor.palette);
    editor.undo.undo();
    expect(editor.palette[3]).toBe(DEFAULT_PALETTE[3]);
    expect(editor.palette[5]).toBe("#555555");
  });

  it("changes nothing that is coloured already", () => {
    const editor = make();
    const shape = rect(editor, 0, 0, 10, 10);
    must(editor, "examples.shape/set-style", {
      ids: [shape],
      key: "fill",
      value: DEFAULT_PALETTE[2],
    });
    must(editor, SET_PALETTE_COLOR, { index: 2, color: "#000000" });
    const data = roots(editor.doc).elements.get(shape)!.get("data") as {
      get(k: string): unknown;
    };
    expect(data.get("fill")).toBe(DEFAULT_PALETTE[2]);
  });
});

describe("colours that follow the palette (docs/adr/0059)", () => {
  const setFrame = BASICS.setFrame;

  it("keep their place in the palette when it changes, and everything is drawn again", () => {
    const editor = make();
    const shape = rect(editor, 0, 0, 10, 10);
    const frame = must<ElementId>(editor, INSERT_FRAME, { x: 50, y: 0, w: 400, h: 300 });
    must(editor, "examples.shape/set-style", {
      ids: [shape],
      key: "fill",
      value: "palette:2",
    });
    must(editor, setFrame, { ids: [frame], key: "style", value: "rect" });
    must(editor, setFrame, {
      ids: [frame],
      key: "fill",
      value: {
        kind: "pattern",
        pattern: "grid",
        color: "palette:2",
        background: "#ffffff",
        scale: 10,
        angle: 0,
      },
    });
    must(editor, setFrame, { ids: [frame], key: "stroke", value: "palette:4/80" });
    must(editor, setFrame, { ids: [frame], key: "strokeDash", value: "dot" });
    // Every element is drawn again when a colour of the palette changes,
    // the frame too, though no type says it reads the palette.
    const reading = elementsReading(editor.doc, editor.live, editor.host, [
      paletteSetting(2),
    ]);
    expect(reading).toEqual(expect.arrayContaining([shape, frame]));
    const steps = editor.undo.undoStack.length;
    must(editor, SET_PALETTE_COLOR, { index: 2, color: "#000000" });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    const data = (id: ElementId) =>
      (roots(editor.doc).elements.get(id)!.get("data") as Y.Map<unknown>).toJSON();
    expect(data(shape)["fill"]).toBe("palette:2");
    expect(data(frame)).toMatchObject({
      fill: { color: "palette:2" },
      stroke: "palette:4/80",
      strokeDash: "dot",
    });
    // Other settings draw only what reads them.
    expect(
      elementsReading(editor.doc, editor.live, editor.host, ["core.something"]),
    ).toEqual([]);
  });

  it("are kept with a change of the palette made at the same time by another user", () => {
    const editor = make();
    const shape = rect(editor, 0, 0, 10, 10);
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(editor.doc));
    // Another user changes colour 2 while this one fills the shape with it.
    setSetting(other, paletteSetting(2), "#222222");
    must(editor, "examples.shape/set-style", {
      ids: [shape],
      key: "fill",
      value: "palette:2",
    });
    Y.applyUpdate(editor.doc, Y.encodeStateAsUpdate(other));
    Y.applyUpdate(other, Y.encodeStateAsUpdate(editor.doc));
    for (const doc of [editor.doc, other]) {
      expect(documentPalette(doc)[2]).toBe("#222222");
      expect(
        (roots(doc).elements.get(shape)!.get("data") as Y.Map<unknown>).get("fill"),
      ).toBe("palette:2");
    }
  });

  it("may be the canvas's background, which is never a pattern", () => {
    const editor = make();
    must(editor, SET_BACKGROUND, { fill: "palette:1" });
    expect(editor.background).toBe("palette:1");
    expect(
      editor.run(SET_BACKGROUND, {
        fill: {
          kind: "pattern",
          pattern: "dots",
          color: "#000000",
          background: null,
          scale: 8,
          angle: 0,
        },
      }),
    ).toMatchObject({ ok: false, reason: "disabled" });
    expect(editor.run(SET_BACKGROUND, { fill: "palette:8" })).toMatchObject({
      ok: false,
    });
  });
});

describe("background images are never selected", () => {
  it("not by the selection service, a band in a frame, or a finger held in a frame", () => {
    const editor = make();
    const frame = must<ElementId>(editor, INSERT_FRAME, { x: 0, y: 0, w: 400, h: 300 });
    const back = rect(editor, 0, 0, 400, 300, frame);
    const front = rect(editor, 300, 200, 50, 50, frame);
    asBackground(editor, back);
    editor.services.selection.set([back, front]);
    expect(editor.selection).toEqual([front]);
    editor.services.selection.set([]);
    // Shift and a drag from the frame's background, and from the background image.
    drag(editor, { x: 5, y: 5 }, { x: 395, y: 295 }, { shiftKey: true });
    expect(editor.selection).toEqual([front]);
    editor.services.selection.set([]);
    drag(editor, { x: 100, y: 100 }, { x: 395, y: 295 }, { shiftKey: true });
    expect(editor.selection).toEqual([front]);
  });

  it("not after removing the frame or the group it is in; it goes to the back", () => {
    const editor = make();
    const behind = rect(editor, 0, 0, 50, 50);
    const frame = must<ElementId>(editor, INSERT_FRAME, { x: 0, y: 0, w: 400, h: 300 });
    const back = rect(editor, 0, 0, 400, 300, frame);
    const inside = rect(editor, 100, 100, 50, 50, frame);
    asBackground(editor, back);
    const steps = editor.undo.undoStack.length;
    must(editor, BASICS.removeFrame, { ids: [frame] });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.selection).toEqual([inside]);
    // At the back of the canvas, behind what lay behind the frame.
    const order = editor.live.children(null).filter((id) => !editor.live.isGone(id));
    expect(order[0]).toBe(back);
    expect(order.indexOf(behind)).toBeGreaterThan(0);
    expect(backgroundElements(editor).map((b) => b.id)).toEqual([back]);
    editor.undo.undo();
    // A group with a background in it, ungrouped.
    const a = rect(editor, 600, 0, 50, 50);
    const b = rect(editor, 700, 0, 50, 50);
    const group = must<ElementId>(editor, BASICS.group, { ids: [a, b] });
    asBackground(editor, a);
    must(editor, BASICS.ungroup, { ids: [group] });
    expect(editor.selection).toEqual([b]);
  });

  it("not after undo of a detach while it was selected", () => {
    const editor = make();
    const back = rect(editor, 100, 100, 200, 200);
    asBackground(editor, back);
    must(editor, DETACH_BACKGROUND, { ids: [back] });
    editor.services.selection.set([back]);
    expect(editor.selection).toEqual([back]);
    editor.undo.undo();
    expect(backgroundElements(editor).map((e) => e.id)).toEqual([back]);
    expect(editor.selection).toEqual([]);
  });
});

describe("backgrounds stay at the back", () => {
  for (const inFrame of [false, true]) {
    it(`to the back and one step back stop in front of them ${inFrame ? "in a frame" : "on the canvas"}`, () => {
      const editor = make();
      const parent = inFrame
        ? must<ElementId>(editor, INSERT_FRAME, { x: 0, y: 0, w: 900, h: 700 })
        : null;
      const back = rect(editor, 0, 0, 400, 300, parent);
      const other = rect(editor, 500, 0, 50, 50, parent);
      const shape = rect(editor, 100, 100, 50, 50, parent);
      asBackground(editor, back);
      const order = (): ElementId[] =>
        editor.live.children(parent).filter((id) => !editor.live.isGone(id));
      expect(order()).toEqual([back, other, shape]);
      const steps = editor.undo.undoStack.length;
      must(editor, BASICS.sendToBack, { ids: [shape] });
      expect(order()).toEqual([back, shape, other]);
      expect(editor.undo.undoStack.length).toBe(steps + 1);
      // Right in front of the backgrounds: neither goes further back.
      expect(editor.run(BASICS.sendToBack, { ids: [shape] }).ok).toBe(false);
      expect(editor.run(BASICS.sendBackward, { ids: [shape] }).ok).toBe(false);
      must(editor, BASICS.sendBackward, { ids: [other] });
      expect(order()).toEqual([back, other, shape]);
      expect(editor.run(BASICS.sendBackward, { ids: [other] }).ok).toBe(false);
    });
  }
});

describe("background images", () => {
  it("are passed over by a click, a band and select all", () => {
    const editor = make();
    const back = rect(editor, 100, 100, 400, 300);
    const front = rect(editor, 600, 100, 50, 50);
    asBackground(editor, back);
    editor.services.selection.set([]);
    const scene = editor.services.scene;
    expect(scene.elementAt({ x: 200, y: 200 }, 1)).toBeNull();
    expect(scene.elementAt({ x: 200, y: 200 }, 1, { locked: true })).toBeNull();
    expect(scene.elementsIn({ x: 0, y: 0, w: 1000, h: 800 }, "touching")).toEqual([
      front,
    ]);
    editor.pointerDown(pointer(200, 200));
    editor.pointerUp(pointer(200, 200));
    expect(editor.selection).toEqual([]);
    editor.runFromShortcut(BASICS.selectAll);
    expect(editor.selection).toEqual([front]);
    // A band over it selects what is not a background.
    editor.services.selection.set([]);
    drag(editor, { x: 50, y: 50 }, { x: 700, y: 500 }, { shiftKey: true });
    expect(editor.selection).toEqual([front]);
  });

  it("count as empty canvas: a drag moves the canvas, a right click gives its menu", () => {
    const editor = make();
    const back = rect(editor, 100, 100, 400, 300);
    asBackground(editor, back);
    editor.services.selection.set([]);
    const before = editor.camera;
    const steps = editor.undo.undoStack.length;
    drag(editor, { x: 200, y: 200 }, { x: 260, y: 230 });
    expect(editor.camera.cx).toBeCloseTo(before.cx - 60);
    expect(editor.camera.cy).toBeCloseTo(before.cy - 30);
    expect(editor.undo.undoStack.length).toBe(steps);
    openContextMenu(editor, { x: 200, y: 200 }, noClipboard);
    const keys = editor.contextMenu.state!.entries.map((e) => e.key);
    expect(keys).toContain("new-frame");
    expect(keys).not.toContain(BASICS.delete);
    expect(editor.selection).toEqual([]);
  });

  it("show no padlock when locked, and a double click on one starts a text", () => {
    // With the text extension, whose "Insert text" is the double click's.
    const i18n = testI18n();
    const loaded = loadExtensions(i18n, [textExtension, shapeExtension]);
    expect(loaded.problems).toEqual([]);
    const session = (id: string): TextEditSession => ({
      id,
      element: {} as HTMLElement,
      composing: false,
      setContent() {},
      setTarget() {},
      selection: () => ({ index: 0, length: 0 }),
      select() {},
      contentHeight: () => 0,
      end() {},
    });
    const { editor } = testEditor({
      host: loaded.host,
      i18n,
      textSessions: (id) => session(id),
    });
    editors.push(editor);
    const back = rect(editor, 100, 100, 400, 300);
    asBackground(editor, back);
    setLocked(editor.doc, back, true);
    editor.services.selection.set([]);
    editor.pointerDown(pointer(200, 200));
    editor.pointerUp(pointer(200, 200));
    expect(editor.services.scene.elementAt({ x: 200, y: 200 }, 1, { locked: true })).toBe(
      null,
    );
    const texts = (): number =>
      [...editor.live.ids()].filter(
        (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === TEXT_TYPE,
      ).length;
    const count = texts();
    for (let i = 0; i < 2; i++) {
      editor.pointerDown(pointer(220, 220));
      editor.pointerUp(pointer(220, 220));
    }
    expect(texts()).toBe(count + 1);
  });

  it("are listed with the frame they are the background of, and detached as one step", () => {
    const editor = make();
    const frame = must<ElementId>(editor, INSERT_FRAME, { x: 0, y: 0, w: 400, h: 300 });
    must(editor, BASICS.rename, { id: frame, name: "Intro" });
    const inFrame = rect(editor, 10, 10, 100, 100, frame);
    const onCanvas = rect(editor, 600, 0, 100, 100);
    asBackground(editor, inFrame);
    asBackground(editor, onCanvas);
    expect(backgroundElements(editor)).toEqual([
      { id: inFrame, name: "", frame: { id: frame, name: "Intro" } },
      { id: onCanvas, name: "", frame: null },
    ]);
    const steps = editor.undo.undoStack.length;
    must(editor, DETACH_BACKGROUND, { ids: [onCanvas] });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(backgroundElements(editor).map((b) => b.id)).toEqual([inFrame]);
    expect(editor.services.scene.elementAt({ x: 650, y: 50 }, 1)).toBe(onCanvas);
    editor.undo.undo();
    expect(backgroundElements(editor).map((b) => b.id)).toEqual([inFrame, onCanvas]);
    // Deleting one from the dialog is the basics' delete.
    must(editor, BASICS.delete, { ids: [inFrame] });
    expect(backgroundElements(editor).map((b) => b.id)).toEqual([onCanvas]);
    // Something that is not a background is not detached.
    expect(editor.run(DETACH_BACKGROUND, { ids: [frame] })).toMatchObject({ ok: false });
  });

  it("in a locked frame: detach and delete are refused, and the dialog says why", () => {
    const editor = make();
    const frame = must<ElementId>(editor, INSERT_FRAME, { x: 0, y: 0, w: 400, h: 300 });
    must(editor, BASICS.rename, { id: frame, name: "Intro" });
    const back = rect(editor, 0, 0, 400, 300, frame);
    asBackground(editor, back);
    setLocked(editor.doc, frame, true);
    expect(editor.run(DETACH_BACKGROUND, { ids: [back] }).ok).toBe(false);
    expect(editor.run(BASICS.delete, { ids: [back] }).ok).toBe(false);
    expect(refusalOf(editor, back)).toEqual({
      message: "editor:background.lockedFrame",
      values: { name: "Intro" },
    });
    setLocked(editor.doc, frame, false);
    expect(refusalOf(editor, back)).toEqual({ message: "editor:background.refused" });
  });

  it("in a frame that is gone are listed on the canvas", () => {
    const editor = make();
    const frame = must<ElementId>(editor, INSERT_FRAME, { x: 0, y: 0, w: 400, h: 300 });
    const back = rect(editor, 0, 0, 400, 300, frame);
    asBackground(editor, back);
    // Removed by another way than the command (another user, say).
    dissolve(editor.doc, frame);
    expect(backgroundElements(editor)).toEqual([{ id: back, name: "", frame: null }]);
  });

  it("from a file fill the visible part of the canvas, at the back, as one step", () => {
    const editor = make();
    const other = rect(editor, 0, 0, 10, 10);
    const source = rect(editor, 0, 0, 200, 100);
    const fragment = must<Fragment>(editor, BASICS.copy, { ids: [source] });
    must(editor, BASICS.delete, { ids: [source] });
    const steps = editor.undo.undoStack.length;
    const rectArg = { x: 0, y: 0, w: 1000, h: 800 };
    const id = must<ElementId>(editor, ADD_BACKGROUND_IMAGE, { fragment, rect: rectArg });
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.selection).toEqual([]);
    // Proportions kept (2:1), covering 1000 x 800: 1600 x 800, centred.
    const bounds = editor.services.scene.bounds(id)!;
    expect(bounds.w).toBeCloseTo(1600);
    expect(bounds.h).toBeCloseTo(800);
    expect(bounds.x).toBeCloseTo(-300);
    expect(bounds.y).toBeCloseTo(0);
    expect(backgroundElements(editor).map((b) => b.id)).toEqual([id]);
    expect(editor.live.children(null)[0]).toBe(id);
    expect(editor.live.children(null)).toContain(other);
    editor.undo.undo();
    expect(backgroundElements(editor)).toEqual([]);
  });
});

describe("the context menu of a selection", () => {
  const messages = defineMessages("test.menu", {
    nb: { mark: "Merk" },
    en: { mark: "Mark" },
  });
  const fixture = defineEditExtension({
    view: defineViewExtension({
      id: "test.menu",
      version: "0.1.0",
      api: EXTENSION_API_VERSION,
      messages: [messages],
    }),
    contributes: {
      commands: [
        defineCommand<{ ids: readonly ElementId[] }, void>({
          name: "mark",
          label: messageKey(messages, "mark"),
          quick: true,
          undoable: false,
          selectionMenu: {},
          // Only for frames.
          enabled: (ctx, args) =>
            args !== undefined &&
            args.ids.every(
              (id) => roots(ctx.doc).elements.get(id)?.get("type") === FRAME_TYPE,
            ),
          execute() {},
        }),
      ],
    },
  });

  it("offers an extension's entry where it would be accepted, before select all", () => {
    const i18n = testI18n();
    const loaded = loadExtensions(i18n, [shapeExtension, fixture]);
    expect(loaded.problems).toEqual([]);
    const { editor } = testEditor({ host: loaded.host, i18n });
    editors.push(editor);
    const frame = must<ElementId>(editor, BASICS.frame, {
      rect: { x: 0, y: 0, w: 100, h: 100 },
      parent: null,
    });
    editor.services.selection.set([frame]);
    const keys = menuEntries(editor, noClipboard).map((e) => e.key);
    expect(keys.slice(-2)).toEqual(["test.menu/mark", BASICS.selectAll]);
    const shape = rect(editor, 300, 300, 10, 10);
    editor.services.selection.set([shape]);
    expect(menuEntries(editor, noClipboard).map((e) => e.key)).not.toContain(
      "test.menu/mark",
    );
  });
});
