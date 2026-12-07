// SPDX-License-Identifier: GPL-3.0-or-later

// The rulers, the user's own guides and the grid (docs/adr/0060), in the
// editor with pointer events as the page sends them: the rulers' numbers at
// zoom 2^-20, 1 and 2^20 and in a frame 2^40 from the root; a guide dragged
// out of a ruler into the frame the camera is in, moved and removed by
// dragging, each one undo step; a guide that follows its frame; elements
// that snap to guides within 6 px and to the grid; and none of it in quick
// mode. The test editor shows root space one to one at first: a screen
// pixel is a world unit.

import { FRAME_TYPE, type ElementId } from "@galatsa/core";
import { addElement, setLocked } from "@galatsa/core/ydoc";
import { BASICS } from "@galatsa/extension-basics";
import { afterEach, describe, expect, it } from "vitest";
import {
  ADD_HORIZONTAL_GUIDE,
  ADD_VERTICAL_GUIDE,
  CLEAR_GUIDES,
  MOVE_GUIDE,
  TOGGLE_GRID,
  TOGGLE_RULERS,
} from "./background.ts";
import type { Editor } from "./editor.ts";
import { guidesOf } from "./ruler-guides.ts";
import { RULER_SIZE, gridStep, niceStep, numberWriter, rulerSteps } from "./rulers.ts";
import { drag, pointer, testEditor } from "./test-support.ts";
import { GRID_SETTING, RULERS_SETTING } from "./user-settings.ts";

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
});

function make(mode: "advanced" | "quick" = "advanced"): Editor {
  const { editor } = testEditor();
  editors.push(editor);
  editor.services.mode.set(mode);
  return editor;
}

function frame(editor: Editor, x: number, y: number, w: number, h: number): ElementId {
  return addElement(editor.doc, {
    type: FRAME_TYPE,
    parent: null,
    x,
    y,
    size: { w, h },
    data: {},
  });
}

function shape(
  editor: Editor,
  x: number,
  y: number,
  w: number,
  h: number,
  parent: ElementId | null = null,
): ElementId {
  const outcome = editor.run<ElementId>("examples.shape/insert", {
    kind: "rect",
    x,
    y,
    w,
    h,
    parent,
  });
  if (!outcome.ok) throw new Error(outcome.reason);
  editor.services.selection.set([]);
  return outcome.value;
}

/** The number of a ruler's label, in English. */
function valueOf(label: string): number {
  return Number(label.replace(/,/g, ""));
}

describe("the rulers' numbers", () => {
  it("are steps of 1, 2 or 5 times a power of ten, apart enough for their numbers", () => {
    expect(niceStep(64)).toBe(100);
    expect(niceStep(101)).toBe(200);
    expect(niceStep(6.1e-5)).toBe(1e-4);
    expect(niceStep(0.3)).toBe(0.5);
    const write = (step: number) => numberWriter("en", step);
    expect(rulerSteps(1, 0, 1000, write)).toEqual({ major: 100, minor: 10, per: 10 });
    // Long numbers need more room: at zoom 2^-20 near 10^12.
    const far = rulerSteps(2 ** -20, 1e12, 1.001e12, write);
    expect(far.major).toBeGreaterThanOrEqual(2e8);
    expect(numberWriter("en", 0.5)(2.5)).toBe("2.5");
    expect(numberWriter("nb", 0.5)(-2.5)).toMatch(/^[−-]2,5$/);
    expect(numberWriter("en", 1)(-1e-13)).toBe("0");
  });

  const cases: { name: string; zoom: number; far: number | null; c: number }[] = [
    { name: "zoom 1 at the root", zoom: 1, far: null, c: 500 },
    { name: "zoom 2^-20 at the root", zoom: 2 ** -20, far: null, c: 3e8 },
    { name: "zoom 2^20 at the root", zoom: 2 ** 20, far: null, c: 12.3456 },
    {
      name: "zoom 2^20 in a frame 2^40 from the root",
      zoom: 2 ** 20,
      far: 2 ** 40,
      c: 0.0002,
    },
    { name: "zoom 1 in a frame 2^40 from the root", zoom: 1, far: 2 ** 40, c: 300 },
  ];
  for (const { name, zoom, far, c } of cases)
    it(`count from the frame's corner and stand where their values are, ${name}`, () => {
      const editor = make();
      const space =
        far === null ? null : frame(editor, far, far, 4000 / zoom, 4000 / zoom);
      editor.services.camera.set({ space, cx: c, cy: c, zoom });
      expect(editor.camera.space).toBe(space);
      const model = editor.rulers.model()!;
      expect(model.size).toBe(RULER_SIZE);
      const labelled = model.top.filter((t) => t.label !== undefined);
      expect(labelled.length).toBeGreaterThanOrEqual(3);
      // Where the frame's corner (0) and every number are on screen: from
      // the editor's projection of the space, exact at any distance.
      const projection = editor.projection(space);
      for (const tick of labelled) {
        const v = valueOf(tick.label!);
        expect(Math.abs(projection.ox + v * projection.scale - tick.screen)).toBeLessThan(
          0.5,
        );
      }
      // Numbered ticks are far enough apart for their numbers.
      for (let i = 1; i < labelled.length; i++)
        expect(labelled[i]!.screen - labelled[i - 1]!.screen).toBeGreaterThanOrEqual(
          labelled[i]!.label!.length * 6,
        );
      // The left ruler counts down from the frame's top.
      for (const tick of model.left.filter((t) => t.label !== undefined)) {
        const v = valueOf(tick.label!);
        expect(Math.abs(projection.oy + v * projection.scale - tick.screen)).toBeLessThan(
          0.5,
        );
      }
    });

  it("show 0 at the corner of the frame the camera is in", () => {
    const editor = make();
    const f = frame(editor, 2 ** 40, 2 ** 40, 0.004, 0.004);
    editor.services.camera.set({ space: f, cx: 0.0002, cy: 0.0002, zoom: 2 ** 20 });
    const zero = editor.rulers.model()!.top.find((t) => t.label === "0")!;
    expect(zero).toBeDefined();
    expect(zero.screen).toBeCloseTo(500 - 0.0002 * 2 ** 20, 6);
  });

  it("are not shown in quick mode, nor with the setting off", () => {
    const editor = make("quick");
    expect(editor.rulers.model()).toBeNull();
    editor.services.mode.set("advanced");
    expect(editor.rulers.model()).not.toBeNull();
    expect(editor.run(TOGGLE_RULERS).ok).toBe(true);
    expect(editor.settings.get(RULERS_SETTING)).toBe(false);
    expect(editor.rulers.model()).toBeNull();
  });

  it("mark the selection's extent", () => {
    const editor = make();
    const a = shape(editor, 300, 200, 100, 50);
    editor.services.selection.set([a]);
    const selection = editor.rulers.model()!.selection!;
    expect(selection.x[0]).toBeCloseTo(300, 9);
    expect(selection.x[1]).toBeCloseTo(400, 9);
    expect(selection.y[0]).toBeCloseTo(200, 9);
    expect(selection.y[1]).toBeCloseTo(250, 9);
  });
});

describe("guides dragged out of the rulers", () => {
  it("go into the canvas from the top ruler, on its small ticks, as one undo step", () => {
    const editor = make();
    const steps = editor.undo.undoStack.length;
    drag(editor, { x: 300, y: 10 }, { x: 300, y: 253 });
    expect(guidesOf(editor.doc, null)).toEqual([
      { id: expect.any(String), axis: "y", at: 250 },
    ]);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    editor.undo.undo();
    expect(guidesOf(editor.doc, null)).toEqual([]);
  });

  it("land exactly under the pointer with Mod held", () => {
    const editor = make();
    drag(editor, { x: 10, y: 300 }, { x: 333, y: 300 }, { ctrlKey: true });
    expect(guidesOf(editor.doc, null)).toEqual([
      { id: expect.any(String), axis: "x", at: 333 },
    ]);
  });

  it("go into the frame the camera is in, as a share of it", () => {
    const editor = make();
    const f = frame(editor, 100, 100, 800, 400);
    editor.services.camera.set({ space: f, cx: 400, cy: 300, zoom: 1 });
    expect(editor.camera.space).toBe(f);
    // Screen x 500 is the frame's 400 (half its width).
    drag(editor, { x: 10, y: 300 }, { x: 500, y: 300 });
    expect(guidesOf(editor.doc, f)).toEqual([
      { id: expect.any(String), axis: "x", at: 0.5 },
    ]);
    expect(guidesOf(editor.doc, null)).toEqual([]);
  });

  it("are not made when let go over their ruler again, nor in a locked frame", () => {
    const editor = make();
    drag(editor, { x: 300, y: 10 }, { x: 600, y: 12 });
    expect(guidesOf(editor.doc, null)).toEqual([]);
    const f = frame(editor, 0, 0, 1000, 800);
    setLocked(editor.doc, f, true);
    editor.services.camera.set({ space: f, cx: 500, cy: 400, zoom: 1 });
    const steps = editor.undo.undoStack.length;
    drag(editor, { x: 300, y: 10 }, { x: 300, y: 300 });
    expect(guidesOf(editor.doc, f)).toEqual([]);
    expect(editor.undo.undoStack.length).toBe(steps);
    expect(editor.cursor).not.toBe("not-allowed");
  });

  it("are moved and removed by dragging them, each one undo step", () => {
    const editor = make();
    drag(editor, { x: 10, y: 300 }, { x: 400, y: 300 });
    const [guide] = guidesOf(editor.doc, null);
    // The cursor over it shows it can be moved.
    editor.pointerMove(pointer(402, 600));
    expect(editor.cursor).toBe("ew-resize");
    const steps = editor.undo.undoStack.length;
    drag(editor, { x: 402, y: 600 }, { x: 452, y: 600 });
    expect(guidesOf(editor.doc, null)).toEqual([{ id: guide!.id, axis: "x", at: 450 }]);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    // A click on it leaves it where it is, though not on a tick.
    editor.run(MOVE_GUIDE, { space: null, id: guide!.id, at: 451.5 });
    editor.pointerDown(pointer(451, 600));
    editor.pointerMove(pointer(452, 601));
    editor.pointerUp(pointer(452, 601));
    expect(guidesOf(editor.doc, null)[0]!.at).toBe(451.5);
    editor.undo.undo();
    // Back onto its ruler: removed.
    drag(editor, { x: 450, y: 600 }, { x: 8, y: 600 });
    expect(guidesOf(editor.doc, null)).toEqual([]);
    expect(editor.undo.undoStack.length).toBe(steps + 2);
    editor.undo.undo();
    expect(guidesOf(editor.doc, null)).toEqual([{ id: guide!.id, axis: "x", at: 450 }]);
  });

  it("take a press before an element under them, only with the selection tool", () => {
    const editor = make();
    const a = shape(editor, 350, 350, 100, 100);
    editor.run(ADD_VERTICAL_GUIDE, { space: null, at: 400 });
    drag(editor, { x: 400, y: 400 }, { x: 420, y: 400 });
    expect(editor.services.scene.placement(a)!.x).toBe(350);
    expect(guidesOf(editor.doc, null)[0]!.at).toBe(420);
    // A press beside it is the tool's: the shape moves.
    drag(editor, { x: 380, y: 400 }, { x: 390, y: 400 });
    expect(editor.services.scene.placement(a)!.x).toBe(360);
  });

  it("are left alone in quick mode: a press at the top edge is the tool's", () => {
    const editor = make("quick");
    const steps = editor.undo.undoStack.length;
    drag(editor, { x: 300, y: 10 }, { x: 300, y: 300 });
    expect(guidesOf(editor.doc, null)).toEqual([]);
    expect(editor.undo.undoStack.length).toBe(steps);
    expect(editor.run(ADD_HORIZONTAL_GUIDE).ok).toBe(false);
  });

  it("follow their frame when it is moved and resized", () => {
    const editor = make();
    const f = frame(editor, 100, 100, 400, 200);
    editor.run(ADD_VERTICAL_GUIDE, { space: f, at: 100 });
    editor.run(ADD_HORIZONTAL_GUIDE, { space: f, at: 50 });
    const at = () =>
      Object.fromEntries(editor.rulers.shown().map((g) => [g.axis, g.screen]));
    expect(at()).toEqual({ x: 200, y: 150 });
    expect(editor.run(BASICS.move, { ids: [f], dx: 30, dy: -20 }).ok).toBe(true);
    expect(at()).toEqual({ x: 230, y: 130 });
    expect(editor.run(BASICS.resize, { id: f, w: 800, h: 400 }).ok).toBe(true);
    // A quarter of the width and of the height.
    expect(at()).toEqual({ x: 130 + 200, y: 80 + 100 });
    // Drawn across the frame only.
    const v = editor.rulers.shown().find((g) => g.axis === "x")!;
    expect([v.from, v.to]).toEqual([80, 480]);
  });

  it("are added from the menu of empty canvas where it was opened, and cleared", () => {
    const editor = make();
    const f = frame(editor, 100, 100, 400, 200);
    const place = {
      world: { x: 300, y: 150 },
      frame: f,
      local: { x: 200, y: 50 },
      zoom: 1,
    };
    expect(editor.run(ADD_HORIZONTAL_GUIDE, place).ok).toBe(true);
    expect(editor.run(ADD_VERTICAL_GUIDE, place).ok).toBe(true);
    expect(guidesOf(editor.doc, f).map((g) => [g.axis, g.at])).toEqual(
      expect.arrayContaining([
        ["y", 0.25],
        ["x", 0.5],
      ]),
    );
    const steps = editor.undo.undoStack.length;
    expect(editor.run(CLEAR_GUIDES, place).ok).toBe(true);
    expect(guidesOf(editor.doc, f)).toEqual([]);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.run(CLEAR_GUIDES, place).ok).toBe(false);
  });
});

describe("snapping to guides and the grid", () => {
  for (const zoom of [1, 2 ** -10, 2 ** 20])
    it(`snaps a moved element to a guide within 6 px, not at 7 px (zoom ${zoom})`, () => {
      const editor = make();
      const u = 1 / zoom;
      editor.services.camera.set({ space: null, cx: 500 * u, cy: 400 * u, zoom });
      const a = shape(editor, 100 * u, 300 * u, 100 * u, 100 * u);
      editor.run(ADD_VERTICAL_GUIDE, { space: null, at: 400 * u });
      // Right edge to 394 px: 6 from the guide, snaps onto it.
      drag(editor, { x: 150, y: 350 }, { x: 344, y: 350 });
      expect(editor.services.scene.placement(a)!.x / u).toBeCloseTo(300, 6);
      // From 300 to 293 px: the right edge 7 from it, no snap.
      drag(editor, { x: 350, y: 350 }, { x: 343, y: 350 });
      expect(editor.services.scene.placement(a)!.x / u).toBeCloseTo(293, 6);
    });

  it("snaps to the guides of the frame the element is in, deep in a frame far from the root", () => {
    const editor = make();
    const zoom = 2 ** 20;
    const u = 1 / zoom;
    const f = frame(editor, 2 ** 40, 2 ** 40, 1000 * u, 800 * u);
    const a = shape(editor, 100 * u, 300 * u, 100 * u, 100 * u, f);
    editor.run(ADD_VERTICAL_GUIDE, { space: f, at: 400 * u });
    editor.services.camera.set({ space: f, cx: 500 * u, cy: 400 * u, zoom });
    drag(editor, { x: 150, y: 350 }, { x: 345, y: 350 });
    expect(editor.services.scene.placement(a)!.x / u).toBeCloseTo(300, 6);
    // Its guides are not the canvas's.
    expect(editor.services.guides.lines!(null)).toEqual({ x: [], y: [] });
    expect(editor.services.guides.lines!(f).x[0]! / u).toBeCloseTo(400, 6);
  });

  it("does not snap to guides with the rulers off, guides off, or Mod held", () => {
    const editor = make();
    const a = shape(editor, 100, 300, 100, 100);
    editor.run(ADD_VERTICAL_GUIDE, { space: null, at: 400 });
    drag(editor, { x: 150, y: 350 }, { x: 345, y: 350 }, { ctrlKey: true });
    expect(editor.services.scene.placement(a)!.x).toBe(295);
    editor.run(TOGGLE_RULERS);
    // The right edge 2 px from the guide: it stays where it is put.
    drag(editor, { x: 345, y: 350 }, { x: 348, y: 350 });
    expect(editor.services.scene.placement(a)!.x).toBe(298);
  });

  it("snaps to the grid when it is shown, whose step follows the zoom", () => {
    const editor = make();
    expect(editor.services.guides.grid!(null)).toBeNull();
    expect(editor.run(TOGGLE_GRID).ok).toBe(true);
    expect(editor.settings.get(GRID_SETTING)).toBe(true);
    expect(gridStep(1)).toBe(20);
    expect(gridStep(2 ** 20)).toBeCloseTo(2e-5, 15);
    const a = shape(editor, 100, 300, 50, 50);
    drag(editor, { x: 125, y: 325 }, { x: 132, y: 329 });
    // Moved by 7 and 4: its right edge (157) comes onto the line at 160, its
    // top (304) onto the one at 300.
    const p = editor.services.scene.placement(a)!;
    expect([p.x, p.y]).toEqual([110, 300]);
    // In a frame, counted from the frame the camera is in.
    const f = frame(editor, 7, 3, 1000, 800);
    editor.services.camera.set({ space: f, cx: 493, cy: 397, zoom: 1 });
    const g = editor.services.guides.grid!(null)!;
    expect(g.step).toBe(20);
    expect(((g.x % 20) + 20) % 20).toBe(7);
    expect(((g.y % 20) + 20) % 20).toBe(3);
  });
});
