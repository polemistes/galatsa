// SPDX-License-Identifier: GPL-3.0-or-later

// The toolbar over the selection (docs/adr/0019): when it is shown, its
// colour (fill for shapes, colour for text) and buttons, each press one undo
// step, a button an extension asks for, and where it stands: above the
// selection, below it when there is no room, never over a handle.

import type { ElementId } from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import { EXTENSION_API_VERSION, messageKey } from "@galatsa/extension-api";
import {
  defineCommand,
  defineEditExtension,
  defineViewExtension,
} from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { FRAME_TOOL } from "@galatsa/extension-select";
import { SHAPE_INSERT, shapeExtension } from "@galatsa/extension-shape";
import { TEXT_COMMANDS, textExtension } from "@galatsa/extension-text";
import { defineMessages } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import { loadExtensions } from "../extensions.ts";
import { pointer, testEditor, testI18n } from "../test-support.ts";
import { changeField } from "./properties.ts";
import {
  placeSelectionToolbar,
  pressSelectionButton,
  SELECTION_TOOLBAR_GAP,
  selectionContentChanges,
  selectionToolbarContent,
  selectionToolbarGeometry,
  selectionToolbarModel,
  type SelectionToolbarModel,
} from "./selection-toolbar.ts";

const messages = defineMessages("test.bar", {
  nb: { mark: "Merk", "mark.button": "Merk dette" },
  en: { mark: "Mark", "mark.button": "Mark this" },
});

/** Ids the test extension's button was pressed with. */
const marked: unknown[] = [];

const markCommand = defineCommand<{ ids: string[] }, void>({
  name: "mark",
  label: messageKey(messages, "mark"),
  icon: "route-add",
  quick: true,
  undoable: false,
  selectionToolbar: { label: messageKey(messages, "mark.button") },
  enabled: (_ctx, args) => (args?.ids.length ?? 0) > 0,
  execute(_ctx, args) {
    marked.push(args.ids);
  },
});

const fixture = defineEditExtension({
  view: defineViewExtension({
    id: "test.bar",
    version: "0.1.0",
    api: EXTENSION_API_VERSION,
    messages: [messages],
  }),
  contributes: { commands: [markCommand] },
});

function setup(mode: "quick" | "advanced" = "quick") {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [textExtension, shapeExtension, fixture]);
  expect(loaded.problems).toEqual([]);
  const { editor } = testEditor({ i18n, host: loaded.host, mode });
  const shape = (kind: string, x = 100, y = 300, w = 200, h = 100): ElementId => {
    const made = editor.run<ElementId>(SHAPE_INSERT, { kind, x, y, w, h });
    if (!made.ok) throw new Error(`no ${kind}`);
    return made.value;
  };
  const data = (id: ElementId) =>
    (
      roots(editor.doc).elements.get(id)!.get("data") as {
        toJSON(): Record<string, unknown>;
      }
    ).toJSON();
  return { editor, shape, data };
}

const ids = (model: SelectionToolbarModel | null) =>
  model?.buttons.map((b) => [b.id, b.enabled]) ?? null;

describe("the toolbar over the selection", () => {
  it("works out what it holds again when the selection or the document changes, not when the camera moves", () => {
    const { editor, shape } = setup();
    const many = Array.from({ length: 40 }, (_, i) =>
      shape("rect", 10 * i, 10 * i, 20, 20),
    );
    editor.services.selection.set(many);
    let told = 0;
    const stop = selectionContentChanges(editor).subscribe(() => told++);
    const before = selectionToolbarGeometry(editor)!.around;
    // A pan and a zoom: the toolbar moves, its contents are the same.
    for (let i = 1; i <= 10; i++) {
      const c = editor.services.camera.get();
      editor.services.camera.set({ ...c, cx: c.cx + 5, zoom: c.zoom * 1.01 });
    }
    expect(told).toBe(0);
    expect(selectionToolbarGeometry(editor)!.around).not.toEqual(before);
    // The selection and the document do tell.
    editor.services.selection.set(many.slice(1));
    expect(told).toBeGreaterThan(0);
    const after = told;
    editor.run(BASICS.bringToFront, { ids: [many[0]!] });
    expect(told).toBeGreaterThan(after);
    stop();
    // The two halves make the whole.
    expect(selectionToolbarModel(editor)).toEqual({
      ...selectionToolbarContent(editor)!,
      ...selectionToolbarGeometry(editor)!,
    });
  });

  it("asks to the front and to the back for 400 elements in linear time", () => {
    const { editor, shape } = setup();
    const many = Array.from({ length: 800 }, (_, i) => shape("rect", i, 0, 10, 10));
    // Every other element: each can pass one that is not chosen.
    editor.services.selection.set(many.filter((_, i) => i % 2 === 0));
    const start = performance.now();
    const content = selectionToolbarContent(editor)!;
    const ms = performance.now() - start;
    const enabled = (id: string) => content.buttons.find((b) => b.id === id)?.enabled;
    expect(enabled(BASICS.bringToFront)).toBe(true);
    expect(enabled(BASICS.sendToBack)).toBe(true);
    // Was several seconds when each element read its container's slots again.
    expect(ms).toBeLessThan(1000);
    // The frontmost ones already in front: to the front changes nothing.
    editor.services.selection.set(many.slice(400));
    const front = selectionToolbarContent(editor)!;
    expect(front.buttons.find((b) => b.id === BASICS.bringToFront)?.enabled).toBe(false);
    expect(front.buttons.find((b) => b.id === BASICS.sendToBack)?.enabled).toBe(true);
  });

  it("is shown with the selection tool while something is selected", () => {
    const { editor, shape } = setup();
    const rect = shape("rect");
    shape("ellipse", 400, 300);
    editor.services.selection.set([]);
    expect(selectionToolbarModel(editor)).toBeNull();
    editor.services.selection.set([rect]);
    expect(ids(selectionToolbarModel(editor))).toEqual([
      // Already at the back: to the back is greyed out.
      [BASICS.bringToFront, true],
      [BASICS.sendToBack, false],
      [BASICS.lock, true],
      ["test.bar/mark", true],
      [BASICS.delete, true],
    ]);
    const mark = selectionToolbarModel(editor)!.buttons[3]!;
    expect(mark.label).toBe("test.bar:mark.button");
    // Another tool: no handles, no toolbar.
    editor.tools.select(FRAME_TOOL);
    expect(selectionToolbarModel(editor)).toBeNull();
  });

  it("is hidden while a pointer is down on the canvas and while a text is edited", () => {
    const { editor, shape } = setup();
    const rect = shape("rect");
    editor.services.selection.set([rect]);
    editor.pointerDown(pointer(150, 350));
    expect(selectionToolbarModel(editor)).toBeNull();
    editor.pointerMove(pointer(180, 370));
    expect(selectionToolbarModel(editor)).toBeNull();
    editor.pointerUp(pointer(180, 370));
    expect(selectionToolbarModel(editor)).not.toBeNull();
    const text = editor.run<ElementId>(TEXT_COMMANDS.insert, { x: 600, y: 100 });
    if (!text.ok) throw new Error("no text");
    editor.services.selection.set([text.value]);
    expect(selectionToolbarModel(editor)).not.toBeNull();
    // Editing begins only with a page that has a canvas; the test checks the
    // rule with the text service's answer instead.
    const current = editor.services.text.current;
    editor.services.text.current = () => ({
      id: text.value,
      key: "text",
      index: 0,
      length: 0,
    });
    expect(selectionToolbarModel(editor)).toBeNull();
    editor.services.text.current = current;
  });

  it("offers a shape's fill and a text's colour, not for a mix of types", () => {
    const { editor, shape, data } = setup();
    const rect = shape("rect");
    editor.services.selection.set([rect]);
    const fill = selectionToolbarModel(editor)!.color!;
    expect(fill.field.key).toBe("fill");
    expect(fill.enabled).toBe(true);
    const steps = editor.undo.undoStack.length;
    changeField(editor, fill.field, "#ff0000");
    expect(data(rect)["fill"]).toBe("#ff0000");
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    const text = editor.run<ElementId>(TEXT_COMMANDS.insert, { x: 600, y: 100 });
    if (!text.ok) throw new Error("no text");
    editor.services.selection.set([text.value]);
    expect(selectionToolbarModel(editor)!.color!.field.key).toBe("color");
    editor.services.selection.set([rect, text.value]);
    expect(selectionToolbarModel(editor)!.color).toBeNull();
    // A line has no fill: its line colour; with a rectangle, the line colour
    // of both, which both have.
    const line = shape("line", 100, 600, 200, 0);
    editor.services.selection.set([line]);
    expect(selectionToolbarModel(editor)!.color!.field.key).toBe("stroke");
    editor.services.selection.set([rect, line]);
    expect(selectionToolbarModel(editor)!.color!.field.key).toBe("stroke");
    // A frame in a visible style: its fill; an invisible one has no colour.
    const frame = editor.run<ElementId>(BASICS.frame, {
      rect: { x: 0, y: 900, w: 160, h: 90 },
      style: "none",
    });
    if (!frame.ok) throw new Error("no frame");
    expect(selectionToolbarModel(editor)!.color).toBeNull();
    editor.run(BASICS.setFrame, { ids: [frame.value], key: "style", value: "rect" });
    const frameFill = selectionToolbarModel(editor)!.color!;
    expect(frameFill.field.key).toBe("fill");
    expect(frameFill.enabled).toBe(true);
    changeField(editor, frameFill.field, "#00ff00");
    expect(data(frame.value)["fill"]).toBe("#00ff00");
  });

  it("shows no colour, values that differ, and is greyed out for a locked element", () => {
    const { editor, shape } = setup();
    const a = shape("rect", 100, 300);
    const b = shape("rect", 400, 300);
    changeField(editor, selectionToolbarModel(editor)!.color!.field, null);
    editor.services.selection.set([b]);
    const none = selectionToolbarModel(editor)!.color!;
    expect(none.field.value).toBeNull();
    expect(none.field.mixed).toBe(false);
    editor.services.selection.set([a, b]);
    expect(selectionToolbarModel(editor)!.color!.field.mixed).toBe(true);
    // A locked element, selected with a right click: the colour would be refused.
    editor.run(BASICS.lock, { ids: [a] });
    editor.services.selection.set([a]);
    expect(selectionToolbarModel(editor)!.color!.enabled).toBe(false);
  });

  it("runs each button's command on the selection as one undo step", () => {
    const { editor, shape } = setup();
    const a = shape("rect", 100, 300);
    const b = shape("rect", 150, 320);
    editor.services.selection.set([b]);
    const press = (id: string): void => {
      const button = selectionToolbarModel(editor)!.buttons.find((x) => x.id === id)!;
      const steps = editor.undo.undoStack.length;
      pressSelectionButton(editor, button);
      expect(editor.undo.undoStack.length).toBe(steps + 1);
    };
    const order = () =>
      editor.services.scene.visible().filter((id) => id === a || id === b);
    press(BASICS.sendToBack);
    expect(order()).toEqual([b, a]);
    press(BASICS.bringToFront);
    expect(order()).toEqual([a, b]);
    press(BASICS.lock);
    expect(editor.live.get(b)?.locked).toBe(true);
    // A locked element selected (with a right click) offers unlock instead.
    editor.services.selection.set([b]);
    expect(ids(selectionToolbarModel(editor))).toContainEqual([BASICS.unlock, true]);
    press(BASICS.unlock);
    expect(editor.live.get(b)?.locked).toBe(false);
    editor.services.selection.set([b]);
    marked.length = 0;
    pressSelectionButton(
      editor,
      selectionToolbarModel(editor)!.buttons.find((x) => x.id === "test.bar/mark")!,
    );
    expect(marked).toEqual([[b]]);
    press(BASICS.delete);
    expect(editor.live.isGone(b)).toBe(true);
    expect(selectionToolbarModel(editor)).toBeNull();
  });

  it("keeps clear of every handle, turned, and after the canvas changes size", () => {
    const { editor, shape } = setup();
    const size = { width: 220, height: 36 };
    /**
     * Every handle on screen, worked out here from the element and the
     * camera alone: the corners, the sides and the rotation handle (24 px
     * above), on the box made at least 28 px, turned with the element.
     */
    const handles = (id: ElementId) => {
      const p = editor.services.scene.placement(id)!;
      const zoom = editor.camera.zoom;
      const w = Math.max(p.w, 28 / zoom) / 2;
      const h = Math.max(p.h, 28 / zoom) / 2;
      const cx = p.worldX + p.w / 2;
      const cy = p.worldY + p.h / 2;
      const local = [
        [-w, -h],
        [w, -h],
        [w, h],
        [-w, h],
        [0, -h],
        [w, 0],
        [0, h],
        [-w, 0],
        [0, -h - 24 / zoom],
      ];
      const { cx: camX, cy: camY } = editor.camera;
      const { width, height } = editor.screen;
      return local.map(([u, v]) => {
        const x = cx + u! * Math.cos(p.rot) - v! * Math.sin(p.rot);
        const y = cy + u! * Math.sin(p.rot) + v! * Math.cos(p.rot);
        return { x: (x - camX) * zoom + width / 2, y: (y - camY) * zoom + height / 2 };
      });
    };
    const clear = (id: ElementId): void => {
      const model = selectionToolbarModel(editor)!;
      const at = placeSelectionToolbar(model, size, editor.screen);
      expect(at).not.toBeNull();
      const bar = { x: at!.x, y: at!.y, w: size.width, h: size.height };
      const { width, height } = editor.screen;
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.y).toBeGreaterThanOrEqual(0);
      expect(bar.x + bar.w).toBeLessThanOrEqual(width);
      expect(bar.y + bar.h).toBeLessThanOrEqual(height);
      // No handle within its reach (7 px) of the toolbar.
      for (const p of handles(id)) {
        const apart =
          p.x + 7 <= bar.x ||
          p.x - 7 >= bar.x + bar.w ||
          p.y + 7 <= bar.y ||
          p.y - 7 >= bar.y + bar.h;
        expect(apart, JSON.stringify({ p, bar })).toBe(true);
      }
    };
    const rect = shape("rect", 300, 300, 200, 100);
    editor.services.selection.set([rect]);
    clear(rect);
    for (const by of [Math.PI / 4, Math.PI / 2, Math.PI / 4]) {
      editor.run(BASICS.rotate, { ids: [rect], by });
      clear(rect);
    }
    // The canvas changes size (a window, a panel made wider): the editor
    // tells of it, and the toolbar's place is worked out again.
    const told: string[] = [];
    editor.subscribe((change) => told.push(change));
    for (const [width, height] of [
      [600, 500],
      [420, 700],
      [1000, 800],
    ] as const) {
      editor.setViewport({ width, height, devicePixelRatio: 1 });
      clear(rect);
    }
    expect(told.filter((c) => c === "screen")).toHaveLength(3);
    // A small element: the handles stand outside it.
    const small = shape("rect", 480, 380, 6, 6);
    editor.services.selection.set([small]);
    clear(small);
  });
});

describe("where the toolbar stands", () => {
  const canvas = { width: 1000, height: 800 };
  const size = { width: 200, height: 36 };
  const handle = (x: number, y: number) => ({ x: x - 7, y: y - 7, w: 14, h: 14 });

  it("goes below the selection when there is no room above, inside the canvas", () => {
    const around = { x: -50, y: 10, w: 200, h: 100 };
    const at = placeSelectionToolbar({ around, handles: [] }, size, canvas)!;
    expect(at.y).toBe(110 + SELECTION_TOOLBAR_GAP);
    expect(at.x).toBe(SELECTION_TOOLBAR_GAP);
  });

  it("without room above or below, takes an edge of the canvas where no handle is", () => {
    const around = { x: 100, y: -100, w: 600, h: 1000 };
    const handles = [handle(400, 20), handle(100, 400), handle(700, 400)];
    const at = placeSelectionToolbar({ around, handles }, size, canvas)!;
    expect(at.y).toBe(canvas.height - SELECTION_TOOLBAR_GAP - size.height);
    const both = [...handles, handle(400, 780)];
    expect(placeSelectionToolbar({ around, handles: both }, size, canvas)).toBeNull();
  });

  it("is not shown for a selection out of sight", () => {
    const around = { x: 1200, y: 100, w: 100, h: 100 };
    expect(placeSelectionToolbar({ around, handles: [] }, size, canvas)).toBeNull();
  });
});
