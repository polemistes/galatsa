// SPDX-License-Identifier: GPL-3.0-or-later

// Drawing on something that has lines and places of its own (docs/adr/0085), here a
// sheet with two lines and a mark, which is no map: points go to them when they are
// near, and what is drawn follows a line from one point on it to the next.

import {
  FRAME_TYPE,
  type ElementData,
  type ElementId,
  type ExtensionElement,
  type Point,
} from "@galatsa/core";
import {
  addElement,
  createUndoManager,
  deleteElements,
  initDocument,
  setExt,
  toSnapshot,
} from "@galatsa/core/ydoc";
import {
  BACKGROUND_SLOT,
  EXTENSION_API_VERSION,
  EditorHost,
  defineEditExtension,
  defineElementEditing,
  defineElementView,
  defineViewExtension,
  type CommandEnvironment,
  type LineSpot,
  type LinesOn,
  type LinesUse,
  type ToolHandler,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import {
  createRecordingDrawContext,
  createTestServices,
} from "@galatsa/extension-api/testing";
import { basicsExtension } from "@galatsa/extension-basics";
import { textExtension } from "@galatsa/extension-text";
import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { inSteps, thinnedWays } from "./ground-lines.ts";
import {
  MAX_POINTS,
  NODES_KEY,
  SHAPE_PEN_TOOL,
  SHAPE_TYPE,
  nodesToLocal,
  shapeExtension,
  shapeView,
  type PathNodes,
} from "./index.ts";

/** The lines of the sheet, from left to right: a jagged one, and a straight one far below it. */
const LINES: readonly (readonly Point[])[] = [
  Array.from({ length: 41 }, (_, i) => ({ x: 10 * i, y: 100 + (i % 2 === 0 ? 0 : 8) })),
  [
    { x: 0, y: 300 },
    { x: 400, y: 300 },
  ],
];
const MARK: Point = { x: 250, y: 200 };

interface Spot extends LineSpot {
  readonly line?: number;
}

/** What the sheet is asked, and how it answers. */
const sheet = {
  isRead: true,
  opened: 0,
  closed: 0,
  use: null as LinesUse | null,
};
beforeEach(() => Object.assign(sheet, { isRead: true, opened: 0, closed: 0, use: null }));

const linesOn = (_: unknown, __: unknown, use: LinesUse): LinesOn => {
  sheet.opened++;
  sheet.use = use;
  return {
    near({ x, y }, reach) {
      const spots: (Spot & { far: number })[] = [];
      const mark = Math.hypot(MARK.x - x, MARK.y - y);
      if (mark <= reach) spots.push({ kind: "place", at: MARK, far: mark });
      if (sheet.isRead)
        LINES.forEach((line, n) => {
          const at = line.reduce((a, b) =>
            Math.hypot(b.x - x, b.y - y) < Math.hypot(a.x - x, a.y - y) ? b : a,
          );
          const far = Math.hypot(at.x - x, at.y - y);
          if (far <= reach) spots.push({ kind: "line", at, far, line: n });
        });
      return spots.sort((a, b) => a.far - b.far);
    },
    way(from, to, turn, drawn) {
      const on = (spots: readonly Spot[]) => spots.find((one) => one.line !== undefined);
      const [a, b] = [on(from), on(to)];
      if (a === undefined || b === undefined) return null;
      if (a.line !== b.line) return { from: a, to: b, points: null };
      if (turn % 2 === 1 || (drawn?.length ?? 0) > 0) return null;
      const line = LINES[a.line!]!;
      const [i, k] = [line.indexOf(a.at), line.indexOf(b.at)];
      const points = line.slice(Math.min(i, k) + 1, Math.max(i, k));
      return { from: a, to: b, points: i < k ? points : points.reverse() };
    },
    close: () => void sheet.closed++,
  };
};

const sheetView = defineElementView<ElementData>({
  name: "sheet",
  label: "common:name",
  typeVersion: 1,
  read: (data) => data,
  draw() {},
});
const sheetExtension = defineEditExtension({
  view: defineViewExtension({
    id: "test.sheet",
    version: "0.0.0",
    api: EXTENSION_API_VERSION,
    elementTypes: [sheetView],
  }),
  contributes: {
    elementTypes: [
      defineElementEditing(sheetView, { fillsFrame: { fill: () => ({}) }, linesOn }),
    ],
  },
});

const FRONT = "galatsa.shape/front";
const ARROW = "galatsa.shape/arrow";

/** A frame at 1000, 500 with the sheet in it, and a tool that draws there. */
function setup() {
  const doc = new Y.Doc();
  initDocument(doc);
  const undo = createUndoManager(doc);
  const host = new EditorHost();
  expect(
    host.load([basicsExtension, textExtension, shapeExtension, sheetExtension]),
  ).toEqual([]);
  const services = createTestServices(doc, { mode: "advanced" });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const frame = addElement(doc, {
    type: FRAME_TYPE,
    x: 1000,
    y: 500,
    size: { w: 400, h: 400 },
  });
  const filler = addElement(doc, {
    type: "test.sheet/sheet",
    typeVersion: 1,
    parent: frame,
    x: 0,
    y: 0,
    size: { w: 400, h: 400 },
  });
  setExt(doc, filler, BACKGROUND_SLOT, true);
  undo.clear();
  let done = 0;
  const session: ToolSession = {
    environment: env,
    run: (id, args) => host.commands.execute(id, env(), args),
    isEnabled: (id, args) => host.commands.isEnabled(id, env(), args),
    extensions: host,
    gesture: () => host.commands.beginGesture(env()),
    scale: () => 1,
    requestOverlay: () => {},
    editText: () => {},
    setCursor: () => {},
    done: () => void done++,
  };
  const tool = (id: string): ToolHandler =>
    host
      .tools()
      .find((one) => one.id === id)!
      .definition.start(session);
  const seen = new Set<string>();
  /** The shape that is new since it was last asked for, with its points in the frame's space. */
  const made = () => {
    const found = Object.entries(toSnapshot(doc).elements)
      .filter(([id, element]) => element.type === SHAPE_TYPE && !seen.has(id))
      .map(([id, one]) => {
        const element = one as ExtensionElement;
        const { params } = shapeView.read(element.data, 1, () => {});
        const nodes = params[NODES_KEY] as PathNodes | undefined;
        const runs = nodes
          ? nodesToLocal(nodes, element.size!.w, element.size!.h)
          : [{ closed: false, points: [] }];
        return {
          id: id as ElementId,
          element,
          params,
          closed: runs[0]!.closed,
          points: runs[0]!.points.map((p) => ({
            ...p,
            x: Math.round((p.x + element.pos.x) * 1e6) / 1e6,
            y: Math.round((p.y + element.pos.y) * 1e6) / 1e6,
          })),
        };
      });
    expect(found).toHaveLength(1);
    seen.add(found[0]!.id);
    return found[0]!;
  };
  return { doc, undo, tool, made, seen, frame, done: () => done };
}

type Held = { readonly mod?: boolean; readonly shift?: boolean };
/** The pointer at a point of the frame. */
const pointer = (x: number, y: number, held: Held = {}): ToolPointerEvent => ({
  screen: { x: 1000 + x, y: 500 + y },
  world: { x: 1000 + x, y: 500 + y },
  pointerType: "mouse",
  button: 0,
  pressure: 0.5,
  modifiers: {
    shift: held.shift === true,
    alt: false,
    ctrl: held.mod === true,
    meta: false,
    mod: held.mod === true,
  },
});
const key = (name: string) => ({
  key: name,
  modifiers: pointer(0, 0).modifiers,
  repeat: false,
});
function click(tool: ToolHandler, x: number, y: number, held?: Held): void {
  tool.pointerMove!(pointer(x, y, held));
  tool.pointerDown!(pointer(x, y, held));
  tool.pointerUp!(pointer(x, y, held));
}
const at = ({ x, y }: Point): Point => ({ x, y });

describe("the pen on lines", () => {
  it("goes to a line that is near, and follows it to the next point on it", () => {
    const t = setup();
    const pen = t.tool(SHAPE_PEN_TOOL);
    click(pen, 52, 112);
    click(pen, 201, 97);
    click(pen, 220, 50);
    pen.keyDown!(key("Enter"));
    const shape = t.made();
    // The jagged line's own points, from the one end to the other, and then straight.
    expect(shape.points.map(at)).toEqual([...LINES[0]!.slice(5, 21), { x: 220, y: 50 }]);
    expect(shape.closed).toBe(false);
    expect(t.undo.undoStack).toHaveLength(1);
    expect(sheet.closed).toBe(sheet.opened);
  });

  it("follows a line back to the first point, and not over what it has drawn", () => {
    const t = setup();
    let pen = t.tool(SHAPE_PEN_TOOL);
    // Up from the line, across, and down to it again: closed along it.
    for (const [x, y] of [
      [100, 100],
      [100, 20],
      [200, 20],
      [200, 100],
      [101, 101],
    ] as const)
      click(pen, x, y);
    const area = t.made();
    expect(area.closed).toBe(true);
    expect(area.points).toHaveLength(4 + 9);
    // Along it first, and then away: closed with a straight side.
    pen = t.tool(SHAPE_PEN_TOOL);
    click(pen, 100, 100);
    click(pen, 200, 100);
    click(pen, 101, 101);
    expect(t.made().points.map(at)).toEqual(LINES[0]!.slice(10, 21));
  });

  it("draws a straight line where Ctrl is held, with Tab, and where none leads", () => {
    const t = setup();
    const draw = (steps: (pen: ToolHandler) => void): Point[] => {
      const pen = t.tool(SHAPE_PEN_TOOL);
      steps(pen);
      pen.keyDown!(key("Enter"));
      return t.made().points.map(at);
    };
    // Where it is clicked, and nothing is followed.
    expect(
      draw((pen) => {
        click(pen, 52, 111);
        click(pen, 201, 97, { mod: true });
      }),
    ).toEqual([
      { x: 50, y: 108 },
      { x: 201, y: 97 },
    ]);
    // On the line, but straight; the next is along it again.
    const turned = draw((pen) => {
      click(pen, 100, 100);
      pen.pointerMove!(pointer(200, 100));
      expect(pen.keyDown!(key("Tab"))).toBe(true);
      click(pen, 200, 100);
      click(pen, 240, 100);
    });
    expect(turned).toEqual([{ x: 100, y: 100 }, ...LINES[0]!.slice(20, 25)]);
    // Turned twice, it is the first again.
    expect(
      draw((pen) => {
        click(pen, 100, 100);
        pen.pointerMove!(pointer(200, 100));
        pen.keyDown!(key("Tab"));
        pen.keyDown!(key("Tab"));
        click(pen, 200, 100);
      }),
    ).toHaveLength(11);
    // To the other line.
    expect(
      draw((pen) => {
        click(pen, 100, 100);
        click(pen, 398, 302);
      }),
    ).toEqual([
      { x: 100, y: 100 },
      { x: 400, y: 300 },
    ]);
  });

  it("shows before the click what comes of it", () => {
    const t = setup();
    const pen = t.tool(SHAPE_PEN_TOOL);
    const strokes = () => {
      const ctx = createRecordingDrawContext();
      pen.drawOverlay!(ctx);
      return ctx.calls
        .filter(({ op }) => op === "stroke")
        .map((call) => JSON.stringify(call));
    };
    // A ring round where it would begin, before anything is drawn.
    pen.pointerMove!(pointer(150, 150));
    expect(strokes()).toEqual([]);
    pen.pointerMove!(pointer(98, 103));
    expect(strokes()).not.toEqual([]);
    click(pen, 100, 100);
    pen.pointerMove!(pointer(200, 101));
    const along = strokes().join();
    expect(along).not.toContain("dash");
    pen.pointerMove!(pointer(398, 302));
    // Dashed, and in another colour than a line that goes nowhere in particular.
    const apart = strokes().find((one) => one.includes("dash"))!;
    pen.pointerMove!(pointer(300, 250));
    const free = strokes().find((one) => one.includes("dash"))!;
    expect(apart).toContain("#b45309");
    expect(free).not.toContain("#b45309");
  });

  it("takes back a point with the way to it", () => {
    const t = setup();
    const pen = t.tool(SHAPE_PEN_TOOL);
    click(pen, 100, 100);
    click(pen, 200, 100);
    pen.keyDown!(key("Backspace"));
    click(pen, 120, 40);
    pen.keyDown!(key("Enter"));
    expect(t.made().points.map(at)).toEqual([
      { x: 100, y: 100 },
      { x: 120, y: 40 },
    ]);
  });

  it("goes to lines that come while it draws", () => {
    const t = setup();
    sheet.isRead = false;
    const pen = t.tool(SHAPE_PEN_TOOL);
    click(pen, 101, 98);
    click(pen, 202, 103);
    sheet.isRead = true;
    sheet.use!.changed();
    pen.keyDown!(key("Enter"));
    expect(t.made().points.map(at)).toEqual(LINES[0]!.slice(10, 21));
  });

  it("goes to a place, and keeps the curves beside what it follows", () => {
    const t = setup();
    const pen = t.tool(SHAPE_PEN_TOOL);
    click(pen, 100, 100);
    // Dragged out: a curve on from here, and not on the way to it.
    pen.pointerDown!(pointer(200, 100));
    pen.pointerMove!(pointer(200, 130));
    pen.pointerUp!(pointer(200, 130));
    click(pen, 253, 197);
    pen.keyDown!(key("Enter"));
    const { points } = t.made();
    expect(points).toHaveLength(12);
    expect(points[10]).toMatchObject({ x: 200, y: 100, out: expect.anything() });
    expect(points[10]).not.toHaveProperty("in");
    expect(at(points[11]!)).toEqual(MARK);
  });
});

describe("lines and fronts on lines", () => {
  it("draws an arrow from a line to a place, and not on to the frame it is in", () => {
    const t = setup();
    const arrow = t.tool(ARROW);
    arrow.pointerDown!(pointer(101, 98));
    arrow.pointerMove!(pointer(200, 150));
    arrow.pointerUp!(pointer(254, 204));
    const { element, params } = t.made();
    const { x, y } = element.pos;
    const { w } = element.size!;
    expect(w).toBeCloseTo(Math.hypot(150, 100), 6);
    expect([x + w / 2, y]).toEqual([expect.closeTo(175, 6), expect.closeTo(150, 6)]);
    expect(params).toMatchObject({ fromEl: null, toEl: null });
    // With Ctrl it stays where it is put.
    const free = t.tool(ARROW);
    free.pointerDown!(pointer(101, 98, { mod: true }));
    free.pointerUp!(pointer(254, 204, { mod: true }));
    expect(t.made().element.size!.w).toBeCloseTo(Math.hypot(153, 106), 6);
  });

  it("fastens the ends of a front to what they are clicked on, as it is drawn", () => {
    const t = setup();
    // On the canvas above the frame; the numbers are counted from its corner.
    const boxes = [20, 320].map((x) =>
      addElement(t.doc, {
        type: SHAPE_TYPE,
        typeVersion: 1,
        x: 1000 + x,
        y: 200,
        size: { w: 40, h: 40 },
        data: { kind: "rect", fill: "#ffffff" },
      }),
    );
    for (const id of boxes) t.seen.add(id);
    t.undo.clear();
    const front = t.tool(FRONT);
    click(front, 40, -280);
    click(front, 180, -260);
    click(front, 340, -280);
    front.keyDown!(key("Enter"));
    const drawn = t.made();
    expect(drawn.params).toMatchObject({
      fromEl: boxes[0],
      fromAt: null,
      toEl: boxes[1],
      toAt: null,
    });
    // On the sides that face each other.
    expect(drawn.points.map(at)).toEqual([
      { x: 1060, y: 220 },
      { x: 1180, y: 240 },
      { x: 1320, y: 220 },
    ]);
    expect(t.undo.undoStack).toHaveLength(1);
    // Another user removes one of them meanwhile: the front is made all the same.
    const again = t.tool(FRONT);
    click(again, 40, -280);
    click(again, 180, -200);
    deleteElements(t.doc, [boxes[0]!]);
    again.keyDown!(key("Enter"));
    const free = t.made();
    expect(free.params).toMatchObject({ fromEl: null, toEl: null });
    expect(free.points).toHaveLength(2);
  });

  it("follows a line smoothly", () => {
    const t = setup();
    const front = t.tool(FRONT);
    click(front, 100, 100);
    click(front, 300, 100);
    front.keyDown!(key("Enter"));
    const { points, params } = t.made();
    expect(points.map(at)).toEqual(LINES[0]!.slice(10, 31));
    expect(points[3]).toMatchObject({ in: expect.anything(), out: expect.anything() });
    expect(params).toMatchObject({ fromEl: null, toEl: null });
  });
});

describe("lines of very many points", () => {
  const coast = (count: number, y: number): Point[] =>
    Array.from({ length: count }, (_, i) => ({
      x: (400 * i) / count,
      y: y + 4 * Math.sin(i / 9) + Math.sin(i * 7.3),
    }));

  it("are thinned together to as many as a shape can have, and the ends stay", () => {
    const ways = [coast(30_000, 0), coast(3_000, 50), coast(1, 80)];
    const thin = thinnedWays(ways, MAX_POINTS);
    const count = thin.reduce((sum, { length }) => sum + length, 0);
    expect(count).toBeLessThanOrEqual(MAX_POINTS);
    expect(count).toBeGreaterThan(MAX_POINTS / 2);
    thin.forEach((way, i) => {
      expect(way[0]).toEqual(ways[i]![0]);
      expect(way.at(-1)).toEqual(ways[i]!.at(-1));
    });
    expect(thinnedWays(ways.slice(1), MAX_POINTS)).toEqual(ways.slice(1));
  });

  it("are gone along in steps, past narrow inlets and round large ones", () => {
    const line: Point[] = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      // 4 wide and 30 deep.
      { x: 50, y: 30 },
      { x: 54, y: 30 },
      { x: 54, y: 0 },
      { x: 100, y: 0 },
      // As narrow, and very deep.
      { x: 100, y: 500 },
      { x: 104, y: 500 },
      { x: 104, y: 0 },
      { x: 150, y: 0 },
    ];
    const steps = inSteps(line, 12);
    expect(steps.some(({ y }) => y === 30)).toBe(false);
    expect(steps.some(({ y }) => y === 500)).toBe(true);
  });
});
