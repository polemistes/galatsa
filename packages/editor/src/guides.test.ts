// SPDX-License-Identifier: GPL-3.0-or-later

// Guides and snapping with the selection tool (docs/adr/0025), in the editor
// with pointer events and keys as the page sends them: the snapping distance
// is the same on screen at every zoom, also deep in a frame far from the
// root; edges, equal spacing and equal sizes snap and draw their lines in
// the container's space; Mod held during a drag (or pressed without moving)
// turns them off; the user's setting turns them off altogether, from the
// canvas menu with a check mark; and moving among 2,000 elements stays quick.

import { BACKGROUND_SLOT, FRAME_TYPE, type ElementId, type Point } from "@galatsa/core";
import { addElement, setExt, setLocked } from "@galatsa/core/ydoc";
import type { DrawContext, Path } from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { SHAPE_TYPE } from "@galatsa/extension-examples";
import { FRAME_TOOL, GUIDE_COLOR } from "@galatsa/extension-select";
import { TOGGLE_GUIDES } from "./background.ts";
import { afterEach, describe, expect, it } from "vitest";
import { canvasMenuEntries, type MenuClipboard } from "./context-menu.ts";
import type { Editor } from "./editor.ts";
import { key, pointer, testEditor } from "./test-support.ts";
import { GUIDES_SETTING } from "./user-settings.ts";

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
});

/** Records what is drawn: each stroke's colour and the points of its path, and the space asked for. */
function recorder() {
  const strokes: { color: string; points: Point[]; space: ElementId | null | "root" }[] =
    [];
  let space: ElementId | null | "root" = "root";
  const make = (): DrawContext => ({
    scale: 1,
    detail: "full",
    view: { x: 0, y: 0, w: 800, h: 600 },
    createPath: () => {
      const points: Point[] = [];
      const path = new Proxy({} as Path & { points: Point[] }, {
        get: (_t, name) =>
          name === "points"
            ? points
            : (...args: number[]) => {
                if (name === "moveTo" || name === "lineTo")
                  points.push({ x: args[0]!, y: args[1]! });
              },
      });
      return path;
    },
    keptPath() {
      return this.createPath();
    },
    fill: () => {},
    stroke: (path, style) =>
      strokes.push({
        color: style.color,
        points: (path as Path & { points: Point[] }).points,
        space,
      }),
    withOpacity: (_a, draw) => draw(),
    withClip: (_p, draw) => draw(),
    withOffset: (_x, _y, draw) => draw(),
    drawImage: () => "drawn",
    decoded: () => ({ state: "missing" }),
    layoutText: () => ({ width: 10, height: 10, lineCount: 1 }),
    drawText: () => {},
    t: (label) => String(label),
  });
  const root = make();
  return {
    strokes,
    draw(editor: Editor) {
      strokes.length = 0;
      space = "root";
      editor.tools.drawOverlay(root, (s) => {
        space = s;
        return make();
      });
    },
    guides() {
      return strokes.filter((s) => s.color === GUIDE_COLOR);
    },
    /** The segments of the guides (each a move and a line), as [from, to]. */
    segments(): [Point, Point][] {
      const out: [Point, Point][] = [];
      for (const stroke of strokes.filter((s) => s.color === GUIDE_COLOR))
        for (let i = 0; i + 1 < stroke.points.length; i += 2)
          out.push([stroke.points[i]!, stroke.points[i + 1]!]);
      return out;
    },
  };
}

/**
 * A scene at a zoom, the same on screen at every zoom: in the space of
 * `space` (the root, or a frame `far` from it), A is 100 × 50 px at (0, 0)
 * and B 40 × 40 px at (300, 200), in units of one screen pixel (`u`). The
 * camera shows (200, 100) px in the middle of the screen (500, 400).
 */
function scene(zoom: number, far: number | null) {
  const { editor } = testEditor();
  editors.push(editor);
  const u = 1 / zoom;
  const space =
    far === null
      ? null
      : addElement(editor.doc, {
          type: FRAME_TYPE,
          parent: null,
          x: far,
          y: far,
          size: { w: 2000 * u, h: 2000 * u },
          data: {},
        });
  // The frame's box starts 500 px left of and above the shapes, so its edges are far from them.
  const at = (x: number) => (space === null ? x : x + 500) * u;
  const rect = (x: number, y: number, w: number, h: number): ElementId => {
    const outcome = editor.run<ElementId>("examples.shape/insert", {
      kind: "rect",
      x: at(x),
      y: at(y),
      w: w * u,
      h: h * u,
      parent: space,
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.value;
  };
  const a = rect(0, 0, 100, 50);
  const b = rect(300, 200, 40, 40);
  editor.services.camera.set({ space, cx: at(200), cy: at(100), zoom });
  editor.services.selection.set([]);
  /** Where a point of the layout (px) is on screen. */
  const screen = (x: number, y: number): Point => ({
    x: x - 200 + 500,
    y: y - 100 + 400,
  });
  /** The local box of an element, in px of the layout. */
  const box = (id: ElementId) => {
    const p = editor.services.scene.placement(id)!;
    return {
      x: p.x / u - (space === null ? 0 : 500),
      y: p.y / u - (space === null ? 0 : 500),
      w: p.w / u,
      h: p.h / u,
    };
  };
  return { editor, u, space, a, b, rect, screen, box, at };
}

const ZOOMS: { name: string; zoom: number; far: number | null }[] = [
  { name: "zoom 1 at the root", zoom: 1, far: null },
  { name: "zoom 2^-10 at the root", zoom: 2 ** -10, far: null },
  { name: "zoom 2^20 at the root", zoom: 2 ** 20, far: null },
  // The deepest zoom there is (MAX_ZOOM, 2^32), near the root and 2^40 from it.
  { name: "zoom 2^32 in a frame near the root", zoom: 2 ** 32, far: 0 },
  { name: "zoom 2^20 in a frame 2^40 from the root", zoom: 2 ** 20, far: 2 ** 40 },
  { name: "zoom 2^32 in a frame 2^40 from the root", zoom: 2 ** 32, far: 2 ** 40 },
];

/** Drags from one screen point to another in steps, the last move at `to`, and lets go there. */
function dragTo(
  editor: Editor,
  from: Point,
  to: Point,
  extra: Parameters<typeof pointer>[2] = {},
  beforeUp?: () => void,
): void {
  editor.pointerDown(pointer(from.x, from.y, extra));
  for (let i = 1; i <= 4; i++) {
    const t = i / 4;
    editor.pointerMove(
      pointer(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, extra),
    );
  }
  beforeUp?.();
  editor.pointerUp(pointer(to.x, to.y, extra));
}

describe("the snapping distance is the same on screen at every zoom", () => {
  for (const { name, zoom, far } of ZOOMS) {
    it(`snaps within 6 px and not at 7 px: ${name}`, () => {
      const s = scene(zoom, far);
      const from = s.screen(320, 220);
      // B's left edge (300) to 5 px right of A's right edge (100): it snaps onto it.
      const rec = recorder();
      dragTo(s.editor, from, { x: from.x - 195, y: from.y }, {}, () =>
        rec.draw(s.editor),
      );
      expect(Math.abs(s.box(s.b).x - 100)).toBeLessThan(1e-6);
      expect(Math.abs(s.box(s.b).y - 200)).toBeLessThan(1e-6);
      // The line is drawn in the container's space, at A's right edge, from A's top to B's bottom.
      expect(rec.guides().map((g) => g.space)).toEqual([s.space]);
      const lines = rec.segments();
      expect(lines.length).toBe(1);
      const [p, q] = lines[0]!;
      expect(Math.abs(p!.x - s.at(100))).toBeLessThan(1e-6 * s.u);
      expect(Math.abs(q!.x - s.at(100))).toBeLessThan(1e-6 * s.u);
      expect(Math.abs(p!.y - s.at(0))).toBeLessThan(1e-6 * s.u);
      expect(Math.abs(q!.y - s.at(240))).toBeLessThan(1e-6 * s.u);
      // 7 px away: no snap. B starts at 100; its left edge goes to 107.
      // Each drag starts from nothing selected: the handles of a selection
      // are placed in root space (docs/adr/0008, known limitations), which
      // cannot tell them from the element deep in a frame far from the root.
      s.editor.services.selection.set([]);
      const start = s.screen(120, 220);
      dragTo(s.editor, start, { x: start.x + 7, y: start.y });
      expect(Math.abs(s.box(s.b).x - 107)).toBeLessThan(1e-6);
      // From 107 by 10 px to 97: 3 px from 100 on the other side.
      s.editor.services.selection.set([]);
      const more = s.screen(127, 220);
      dragTo(s.editor, more, { x: more.x - 10, y: more.y });
      expect(Math.abs(s.box(s.b).x - 100)).toBeLessThan(1e-6);
    });
  }

  for (const { name, zoom, far } of ZOOMS.filter((z) => z.far === null || z.far === 0)) {
    it(`snaps a resize to another's width and a scaling to its size: ${name}`, () => {
      const s = scene(zoom, far);
      s.editor.services.selection.set([s.b]);
      // The right side handle of B (340, 220) dragged 57 px: 97 wide, near A's 100.
      const side = s.screen(340, 220);
      dragTo(s.editor, side, { x: side.x + 57, y: side.y });
      expect(Math.abs(s.box(s.b).w - 100)).toBeLessThan(1e-6);
      expect(Math.abs(s.box(s.b).x - 300)).toBeLessThan(1e-6);
      s.editor.undo.undo();
      expect(Math.abs(s.box(s.b).w - 40)).toBeLessThan(1e-6);
      // The lower right corner (340, 240) dragged along the diagonal to a
      // scale of 2.45: 98 × 98, near A's width.
      const corner = s.screen(340, 240);
      dragTo(s.editor, corner, { x: corner.x + 58, y: corner.y + 58 });
      expect(Math.abs(s.box(s.b).w - 100)).toBeLessThan(1e-6);
      expect(Math.abs(s.box(s.b).h - 100)).toBeLessThan(1e-6);
    });
  }
});

describe("guides", () => {
  it("snaps midway between two elements in a row and draws both spaces", () => {
    const s = scene(1, null);
    const c = s.rect(300, 0, 100, 50);
    void c;
    // B (40 wide) from (300, 200) up into the row of A and C, its left edge at 177: midway is 180.
    const from = s.screen(320, 220);
    const rec = recorder();
    dragTo(s.editor, from, { x: from.x - 123, y: from.y - 195 }, {}, () =>
      rec.draw(s.editor),
    );
    expect(s.box(s.b).x).toBe(180);
    // Two spaces of 80 drawn at the middle of the overlap (y 5..45: 25).
    const along = rec
      .segments()
      .filter(([p, q]) => p.y === 25 && q.y === 25)
      .map(([p, q]) => [p.x, q.x]);
    // and B's centre on the centres of A and C, across the row.
    expect(along).toEqual([
      [100, 180],
      [220, 300],
      [0, 400],
    ]);
  });

  it("does not snap with Mod held, nor once Mod is pressed during the drag", () => {
    const s = scene(1, null);
    const from = s.screen(320, 220);
    dragTo(s.editor, from, { x: from.x - 195, y: from.y }, { ctrlKey: true });
    expect(s.box(s.b).x).toBe(105);
    s.editor.undo.undo();
    // Mod pressed after the last move: the preview follows it at once.
    const rec = recorder();
    dragTo(s.editor, from, { x: from.x - 195, y: from.y }, {}, () => {
      rec.draw(s.editor);
      expect(rec.guides().length).toBe(1);
      s.editor.keyDown(key("Control", { ctrlKey: true, code: "ControlLeft" }));
      rec.draw(s.editor);
      expect(rec.guides().length).toBe(0);
      expect(s.editor.scene.preview.get(s.b)).toMatchObject({ x: 105 });
      s.editor.keyUp(key("Control", { code: "ControlLeft" }));
      expect(s.editor.scene.preview.get(s.b)).toMatchObject({ x: 100 });
      s.editor.keyDown(key("Control", { ctrlKey: true, code: "ControlLeft" }));
      expect(s.editor.scene.preview.get(s.b)).toMatchObject({ x: 105 });
    });
    // Where it is let go, the release's own modifiers count (no Mod there).
    expect(s.box(s.b).x).toBe(100);
  });

  it("is turned off and on by the user's setting, from the canvas menu with a check mark", () => {
    const s = scene(1, null);
    const noClipboard: MenuClipboard = { copy() {}, cut() {}, paste() {} };
    const entry = () =>
      canvasMenuEntries(s.editor, noClipboard, s.editor.canvasPlace({ x: 900, y: 700 }), {
        x: 900,
        y: 700,
      }).find((e) => e.key === TOGGLE_GUIDES)!;
    expect(entry().checked).toBe(true);
    const steps = s.editor.undo.undoStack.length;
    s.editor.contextMenu.choose(entry());
    expect(s.editor.services.guides.enabled()).toBe(false);
    expect(entry().checked).toBe(false);
    // Not an undo step; remembered with the user's settings.
    expect(s.editor.undo.undoStack.length).toBe(steps);
    expect(s.editor.settings.get(GUIDES_SETTING)).toBe(false);
    const from = s.screen(320, 220);
    dragTo(s.editor, from, { x: from.x - 195, y: from.y });
    expect(s.box(s.b).x).toBe(105);
    s.editor.run(TOGGLE_GUIDES);
    expect(s.editor.services.guides.enabled()).toBe(true);
  });

  it("does not snap to a background, which counts as empty canvas", () => {
    const s = scene(1, null);
    // A background picture whose left edge is at 103.
    const back = s.rect(103, 500, 300, 300);
    setExt(s.editor.doc, back, BACKGROUND_SLOT, true);
    s.editor.services.selection.set([]);
    // B's left edge from 300 to 105: 2 from 103, 5 from A's right edge (100).
    const from = s.screen(320, 220);
    dragTo(s.editor, from, { x: from.x - 195, y: from.y });
    expect(s.box(s.b).x).toBe(100);
  });

  it("snaps to the edges and centre of the frame the elements are in", () => {
    const s = scene(1, 0);
    // The frame's box is (-500, -500) to (1500, 1500) in the layout: its centre is 500.
    const from = s.screen(320, 220);
    // B's centre (320) to 503: 3 px from the frame's centre.
    dragTo(s.editor, from, { x: from.x + 183, y: from.y });
    expect(s.box(s.b).x).toBe(480);
  });

  it("does not snap to elements off screen, nor to those in other frames", () => {
    const s = scene(1, null);
    // An element below the screen (y 2000 is 2300 px down) with its left edge at 650.
    s.rect(650, 2000, 10, 10);
    // A frame below B's row, with an element in it whose left edge is at 603.
    const inner = addElement(s.editor.doc, {
      type: FRAME_TYPE,
      parent: null,
      x: 600,
      y: 400,
      size: { w: 300, h: 300 },
      data: {},
    });
    s.editor.run("examples.shape/insert", {
      kind: "rect",
      x: 3,
      y: 100,
      w: 10,
      h: 10,
      parent: inner,
    });
    s.editor.services.selection.set([]);
    const from = s.screen(320, 220);
    // The frame is on the canvas with B: B's left edge 3 px from its left edge (600) snaps to it.
    dragTo(s.editor, from, { x: from.x + 303, y: from.y });
    expect(s.box(s.b).x).toBe(600);
    s.editor.undo.undo();
    // 4 px from the element in the frame (603) and 7 from the frame: no snap.
    dragTo(s.editor, from, { x: from.x + 307, y: from.y });
    expect(s.box(s.b).x).toBe(607);
    s.editor.undo.undo();
    // 2 px from the element off screen (650): no snap.
    dragTo(s.editor, from, { x: from.x + 352, y: from.y });
    expect(s.box(s.b).x).toBe(652);
  });
});

describe("drawing", () => {
  for (const { name, zoom, far } of ZOOMS) {
    it(`draws a frame whose corners snap, in the frame it starts in: ${name}`, () => {
      const s = scene(zoom, far);
      s.editor.tools.select(FRAME_TOOL);
      // From 3 px off B's right edge and A's bottom (343, 47)... to make a
      // frame 97 × 52: it snaps to (340, 50) and to A's size, 100 × 50.
      const from = s.screen(343, 47);
      const rec = recorder();
      dragTo(s.editor, from, { x: from.x + 97, y: from.y + 52 }, {}, () =>
        rec.draw(s.editor),
      );
      expect(rec.guides().map((g) => g.space)).toEqual([s.space]);
      const made = s.editor.selection[0]!;
      expect(s.editor.live.logicalParentOf(made)).toBe(s.space);
      const box = s.box(made);
      expect(Math.abs(box.x - 340)).toBeLessThan(1e-6);
      expect(Math.abs(box.y - 50)).toBeLessThan(1e-6);
      expect(Math.abs(box.w - 100)).toBeLessThan(1e-6);
      expect(Math.abs(box.h - 50)).toBeLessThan(1e-6);
    });
  }

  for (const zoom of [2 ** 20, 2 ** 32]) {
    it(`finds the frame drawn in, nested in a frame 2^40 from the root, in its own space: zoom ${zoom}`, () => {
      const s = scene(zoom, 2 ** 40);
      // G, in F, at (400, 250) to (550, 400) of the layout; the camera is in F, outside G.
      const g = addElement(s.editor.doc, {
        type: FRAME_TYPE,
        parent: s.space,
        x: s.at(400),
        y: s.at(250),
        size: { w: 150 * s.u, h: 150 * s.u },
        data: {},
      });
      // A and B go: their outline, 2 units wide, would cover the whole view.
      expect(s.editor.run(BASICS.delete, { ids: [s.a, s.b] }).ok).toBe(true);
      s.editor.services.selection.set([]);
      const draw = (x: number, y: number): ElementId => {
        s.editor.tools.select(FRAME_TOOL);
        const from = s.screen(x, y);
        dragTo(s.editor, from, { x: from.x + 20, y: from.y + 20 }, { ctrlKey: true });
        return s.editor.selection[0]!;
      };
      // The menu of empty canvas finds the same frames.
      expect(s.editor.canvasPlace(s.screen(450, 300)).frame).toBe(g);
      expect(s.editor.canvasPlace(s.screen(350, 300)).frame).toBe(s.space);
      // In G: into G.
      expect(s.editor.live.logicalParentOf(draw(450, 300))).toBe(g);
      // 50 px left of G, in F: into F (not G, not the frame just drawn).
      expect(s.editor.live.logicalParentOf(draw(350, 300))).toBe(s.space);
      // 30 px right of the frame just drawn (350..370): into F.
      expect(s.editor.live.logicalParentOf(draw(390, 300))).toBe(s.space);
    });
  }

  it("draws into a frame only where it is on top: not under what lies over it", () => {
    const s = scene(1, null);
    const frame = (x: number, y: number, w: number, h: number): ElementId =>
      addElement(s.editor.doc, {
        type: FRAME_TYPE,
        parent: null,
        x,
        y,
        size: { w, h },
        data: {},
      });
    const f = frame(400, 300, 300, 300);
    // A shape on the canvas over part of F, and a locked frame over another part.
    s.rect(600, 300, 100, 100);
    const l = frame(400, 500, 100, 100);
    setLocked(s.editor.doc, l, true);
    s.editor.services.selection.set([]);
    const draw = (x: number, y: number): ElementId | null => {
      s.editor.tools.select(FRAME_TOOL);
      const from = s.screen(x, y);
      dragTo(s.editor, from, { x: from.x + 20, y: from.y + 20 }, { ctrlKey: true });
      return s.editor.live.logicalParentOf(s.editor.selection[0]!);
    };
    expect(draw(450, 350)).toBe(f);
    // Over the shape: on top of the canvas, so it is seen.
    expect(draw(630, 330)).toBeNull();
    // Over the locked frame: on the canvas too.
    expect(draw(430, 530)).toBeNull();
  });

  it("draws a frame without snapping with Mod held", () => {
    const s = scene(1, null);
    s.editor.tools.select(FRAME_TOOL);
    const from = s.screen(343, 47);
    dragTo(s.editor, from, { x: from.x + 97, y: from.y + 52 }, { ctrlKey: true });
    expect(s.box(s.editor.selection[0]!)).toEqual({ x: 343, y: 47, w: 97, h: 52 });
  });
});

/** A fragment of 2,000 squares in a grid, 50 to a row, 20 px apart, as the clipboard holds one. */
function grid() {
  const elements: Record<string, unknown> = {};
  for (let i = 0; i < 2000; i++)
    elements[`e${String(i).padStart(21, "0")}`] = {
      type: SHAPE_TYPE,
      typeVersion: 1,
      parent: null,
      order: "a0",
      pos: { x: (i % 50) * 20, y: Math.floor(i / 50) * 20, space: null },
      size: { w: 15, h: 15 },
      rot: 0,
      rebase: null,
      name: "",
      locked: false,
      rev: {},
      deleted: {},
      dissolved: false,
      purged: false,
      refs: [],
      ext: {},
      data: { kind: "rect", fill: "#93c5fd", stroke: "#1e3a8a", strokeWidth: 2 },
    };
  return {
    elements,
    roots: Object.keys(elements),
    stops: {},
    routes: {},
    fallbackViews: {},
    assets: {},
  };
}

describe("cost", () => {
  it("moves one of 2,000 elements on screen, all aligned, about as quickly as without guides", () => {
    const { editor } = testEditor();
    editors.push(editor);
    expect(editor.run(BASICS.paste, { fragment: grid() }).ok).toBe(true);
    editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 1 });
    /** Milliseconds for the start of a drag (its first move) and for each move after it. */
    const time = (on: boolean): { start: number; move: number } => {
      editor.settings.set(GUIDES_SETTING, on);
      editor.services.selection.set([]);
      let t = performance.now();
      editor.pointerDown(pointer(507, 407));
      editor.pointerMove(pointer(511, 407));
      const start = performance.now() - t;
      t = performance.now();
      for (let i = 1; i <= 60; i++)
        editor.pointerMove(pointer(507 + i * 1.7, 407 + i * 1.3));
      const move = (performance.now() - t) / 60;
      editor.pointerCancel();
      return { start, move };
    };
    // Warm up, then the best of three of each.
    time(true);
    time(false);
    const best = (on: boolean) => {
      const runs = [time(on), time(on), time(on)];
      return {
        start: Math.min(...runs.map((r) => r.start)),
        move: Math.min(...runs.map((r) => r.move)),
      };
    };
    const off = best(false);
    const on = best(true);
    // Measured in Node: about 10 ms against 3 ms to start, and 3.5 against
    // 3 ms a move. The bounds leave room for a slow machine.
    expect(on.start - off.start).toBeLessThan(60);
    expect(on.move - off.move).toBeLessThan(4);
  }, 30_000);
});
