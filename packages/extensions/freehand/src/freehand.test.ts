// SPDX-License-Identifier: GPL-3.0-or-later

// Strokes drawn by hand (docs/adr/0062): the four standing tests for the new
// element type (a total reader, two users at once, a copy to share without
// what was removed; saving and opening is in packages/format), one undo step
// per stroke, pressure giving a varying width, the positions the browser
// folds into one event, the line not moving when the pen is lifted, the
// eraser, the tools' choices, and exactness at zoom 2^20 in a frame far
// from the root.

import {
  FRAME_TYPE,
  Resolver,
  type ElementId,
  type ExtensionElement,
} from "@galatsa/core";
import {
  addElement,
  createUndoManager,
  forkDoc,
  independentCopy,
  initDocument,
  syncDocs,
  toSnapshot,
  yLookup,
} from "@galatsa/core/ydoc";
import {
  EditorHost,
  type CommandEnvironment,
  type ToolHandler,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import {
  createRecordingDrawContext,
  createTestServices,
} from "@galatsa/extension-api/testing";
import { basicsExtension } from "@galatsa/extension-basics";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  DRAWING_PANEL,
  FREEHAND_COMMANDS,
  FREEHAND_TOOLS,
  MAX_POINTS,
  PRESSURE_SETTING,
  SIMPLIFY_PX,
  SIZES,
  STROKE_TYPE,
  cachedLine,
  finishedLine,
  freehandExtension,
  lineHit,
  rawLine,
  readStroke,
  strokeView,
  toolOptions,
  widthSetting,
  type Line,
  type StrokeModel,
} from "./index.ts";

function setup(doc = new Y.Doc(), init = true) {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  const problems = host.load([basicsExtension, freehandExtension]);
  const services = createTestServices(doc, { mode: "advanced" });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = (id: string, args?: unknown) => host.commands.execute(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = host.commands.execute<R>(id, env(), args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const element = (id: ElementId) => toSnapshot(doc).elements[id] as ExtensionElement;
  /** The strokes the user sees, top to bottom on the canvas (by their box's top edge). */
  const strokes = (): ElementId[] => {
    const r = new Resolver(yLookup(doc));
    return r
      .drawOrder()
      .filter((id) => r.get(id)?.type === STROKE_TYPE && !r.isGone(id))
      .sort((a, b) => r.localPosition(a).y - r.localPosition(b).y);
  };
  const add = (init: Parameters<typeof addElement>[1]): ElementId => {
    const id = addElement(doc, init);
    undo.clear();
    return id;
  };
  const model = (id: ElementId): StrokeModel =>
    strokeView.read(element(id).data, 1, () => {});
  const session: ToolSession = {
    environment: env,
    run: (id, args) => host.commands.execute(id, env(), args),
    isEnabled: (id, args) => host.commands.isEnabled(id, env(), args),
    extensions: host,
    gesture: () => host.commands.beginGesture(env()),
    scale: () => services.state.camera.zoom,
    requestOverlay: () => {},
    editText: () => {},
    setCursor: () => {},
    done: () => {},
  };
  const tool = (id: string): ToolHandler =>
    host
      .tools()
      .find((r) => r.id === id)!
      .definition.start(session);
  return {
    doc,
    undo,
    host,
    problems,
    services,
    env,
    run,
    must,
    element,
    strokes,
    add,
    model,
    tool,
  };
}

type Setup = ReturnType<typeof setup>;

const NO_KEYS = { shift: false, alt: false, ctrl: false, meta: false, mod: false };

/** A pointer at a point of root space, at the camera's zoom. */
function pointer(
  t: Setup,
  x: number,
  y: number,
  options: {
    pressure?: number;
    type?: ToolPointerEvent["pointerType"];
    samples?: readonly [number, number, number][];
  } = {},
): ToolPointerEvent {
  const zoom = t.services.state.camera.zoom;
  return {
    screen: { x: x * zoom, y: y * zoom },
    world: { x, y },
    pointerType: options.type ?? "mouse",
    button: 0,
    pressure: options.pressure ?? 0.5,
    modifiers: NO_KEYS,
    ...(options.samples
      ? {
          samples: options.samples.map(([sx, sy, p]) => ({
            screen: { x: sx * zoom, y: sy * zoom },
            world: { x: sx, y: sy },
            pressure: p,
          })),
        }
      : {}),
  };
}

/** Draws a stroke through points of root space with `tool`. */
function draw(
  t: Setup,
  tool: ToolHandler,
  points: readonly (readonly [number, number] | readonly [number, number, number])[],
  type: ToolPointerEvent["pointerType"] = "mouse",
): void {
  const [first, ...rest] = points;
  const at = (p: readonly number[]) =>
    pointer(t, p[0]!, p[1]!, { pressure: p[2] ?? 0.5, type });
  tool.pointerDown!(at(first!));
  for (const p of rest) tool.pointerMove!(at(p));
  tool.pointerUp!(at(points[points.length - 1]!));
}

/** A wavy line of `n` points from (x, y), `length` long. */
function wave(x: number, y: number, length: number, n: number): [number, number][] {
  return Array.from({ length: n }, (_, i) => [
    x + (i / (n - 1)) * length,
    y + Math.sin((i / (n - 1)) * Math.PI * 4) * length * 0.1,
  ]);
}

/** A stroke in the root, from data. */
function addStroke(
  t: Setup,
  data: Record<string, unknown>,
  box = { x: 100, y: 100, w: 100, h: 50 },
  parent: ElementId | null = null,
): ElementId {
  return t.add({
    type: STROKE_TYPE,
    x: box.x,
    y: box.y,
    size: { w: box.w, h: box.h },
    ...(parent !== null ? { parent } : {}),
    data: {
      points: [0, 0, 0.5, 0.5, 1, 0.5, 1, 0, 0.5],
      color: "#1e293b",
      width: 4,
      kind: "pen",
      smoothing: 0,
      ...data,
    } as never,
  });
}

/** A random number generator with a seed, for repeatable junk. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Random JSON, with values near the right form. */
function junk(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * (depth > 2 ? 5 : 8));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return next() * 4 - 2;
    case 2:
      return [Infinity, NaN, -0, 1e300, 2 ** 60, "1", true, "#ff0000", "palette:2"][
        Math.floor(next() * 9)
      ];
    case 3:
      return ["pen", "highlight", "marker", "__proto__", ""][Math.floor(next() * 5)];
    case 4:
      return next() < 0.5;
    case 5:
      return Array.from({ length: Math.floor(next() * 7) }, () => junk(next, depth + 1));
    case 6:
      return Array.from({ length: 3 * Math.floor(next() * 4) }, () => next() * 3 - 1);
    default:
      return { x: junk(next, depth + 1) };
  }
}

/** The largest distance from a point of line `a` to line `b` (as polylines). */
function reach(a: Line, b: Line): number {
  let worst = 0;
  for (let i = 0; i < a.xs.length; i++) {
    let best = Infinity;
    for (let j = 0; j + 1 < b.xs.length; j++) {
      const ax = b.xs[j]!;
      const ay = b.ys[j]!;
      const dx = b.xs[j + 1]! - ax;
      const dy = b.ys[j + 1]! - ay;
      const len2 = dx * dx + dy * dy;
      const tt =
        len2 > 0
          ? Math.min(1, Math.max(0, ((a.xs[i]! - ax) * dx + (a.ys[i]! - ay) * dy) / len2))
          : 0;
      best = Math.min(best, Math.hypot(ax + tt * dx - a.xs[i]!, ay + tt * dy - a.ys[i]!));
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

describe("a stroke's data", () => {
  it("is read totally: any JSON gives a model and reports, never an error", () => {
    const next = random(11);
    let reported = 0;
    for (let i = 0; i < 3000; i++) {
      const data: Record<string, unknown> = {};
      for (const key of ["points", "color", "width", "kind", "smoothing", "other"])
        if (next() < 0.7) data[key] = junk(next);
      const reports: string[] = [];
      let model: StrokeModel | undefined;
      expect(() => {
        model = strokeView.read(data as never, 1, (path) => reports.push(path));
      }).not.toThrow();
      const m = model!;
      expect(m.points.length % 3).toBe(0);
      expect(m.points.every(Number.isFinite)).toBe(true);
      expect(m.width > 0 && Number.isFinite(m.width)).toBe(true);
      expect(m.smoothing >= 0 && m.smoothing <= 1).toBe(true);
      expect(["pen", "highlight"]).toContain(m.kind);
      const box = { id: "x", w: 50 * next(), h: 40 };
      expect(() => strokeView.draw(m, createRecordingDrawContext(), box)).not.toThrow();
      expect(() => strokeView.bounds!(m, box)).not.toThrow();
      expect(() => strokeView.hitTest!(m, { x: 10, y: 10 }, box, 1)).not.toThrow();
      if (reports.length > 0) reported++;
      for (const r of reports)
        expect(["points", "color", "width", "kind", "smoothing"]).toContain(r);
    }
    expect(reported).toBeGreaterThan(1000);
    // Nothing set is the defaults, without a report.
    const empty = strokeView.read({}, 1, () => expect.fail("reported"));
    expect(empty).toMatchObject({ points: [], kind: "pen", width: 2, smoothing: 0.5 });
  });

  it("is lenient about what a later version may write: a new kind, numbers out of range, more points", () => {
    const reports: string[] = [];
    const many = Array.from({ length: (MAX_POINTS + 5) * 3 }, (_, i) =>
      i % 3 === 2 ? 2 : i / 1e5,
    );
    const model = readStroke(
      { points: many, kind: "marker", smoothing: 7, width: 1e300 },
      (path) => reports.push(path),
    );
    expect(reports).toEqual([]);
    expect(model.kind).toBe("pen");
    expect(model.smoothing).toBe(1);
    expect(model.points).toHaveLength(MAX_POINTS * 3);
    // Pressures are drawn within 0 to 1.
    expect(Math.max(...model.points.filter((_, i) => i % 3 === 2))).toBe(1);
  });

  it("is merged without loss when two users change a stroke at once", () => {
    const a = setup();
    const id = addStroke(a, {});
    const b = setup(forkDoc(a.doc, 2), false);
    a.must(FREEHAND_COMMANDS.set, { ids: [id], key: "color", value: "#ff0000" });
    b.must(FREEHAND_COMMANDS.set, { ids: [id], key: "width", value: 9 });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    expect(a.model(id)).toMatchObject({ color: "#ff0000", width: 9 });
    // Two users drawing at once: both strokes are kept.
    draw(a, a.tool(FREEHAND_TOOLS.pen), wave(0, 0, 100, 20));
    draw(b, b.tool(FREEHAND_TOOLS.highlighter), wave(0, 50, 100, 20));
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    expect(a.strokes()).toHaveLength(3);
    // One erases a stroke the other changes: the copies end alike.
    a.must(FREEHAND_COMMANDS.erase, { ids: [id] });
    b.must(FREEHAND_COMMANDS.set, { ids: [id], key: "smoothing", value: 0.25 });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
  });

  it("holds no erased stroke in a copy to share", () => {
    const t = setup();
    const id = addStroke(t, { points: [0.123456789, 0.987654321, 0.5, 1, 1, 0.5] });
    expect(JSON.stringify(toSnapshot(t.doc))).toContain("123456");
    t.must(FREEHAND_COMMANDS.erase, { ids: [id] });
    const copy = independentCopy(t.doc, { purge: true });
    expect(String.fromCharCode(...Y.encodeStateAsUpdate(copy))).not.toContain("123456");
  });

  it("is written only in the form this version writes", () => {
    const t = setup();
    const id = addStroke(t, {});
    for (const [key, value] of [
      ["color", "red"],
      ["width", 0],
      ["width", Infinity],
      ["smoothing", 1.5],
      ["kind", "marker"],
      ["points", [0, 0, 0.5]],
    ] as const)
      expect(t.run(FREEHAND_COMMANDS.set, { ids: [id], key, value }).ok, key).toBe(false);
    const good = {
      parent: null,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      points: [0, 0, 0.5, 1, 1, 0.5],
      color: "#000000",
      width: 2,
      kind: "pen",
      smoothing: 0.5,
    };
    expect(t.run(FREEHAND_COMMANDS.insert, good).ok).toBe(true);
    for (const bad of [
      { points: [0, 0] },
      { points: [0, 0, 2] },
      { points: [0, 0, NaN] },
      { w: 0 },
      { kind: "marker" },
      { color: "palette:x" },
      { parent: "nothing" },
    ])
      expect(
        t.run(FREEHAND_COMMANDS.insert, { ...good, ...bad }).ok,
        JSON.stringify(bad),
      ).toBe(false);
  });
});

describe("the pen and the highlighter", () => {
  it("make one element and one undo step per stroke, and stay the tool", () => {
    const t = setup();
    const pen = t.tool(FREEHAND_TOOLS.pen);
    draw(t, pen, wave(0, 0, 200, 40));
    draw(t, pen, wave(0, 100, 200, 40));
    expect(t.strokes()).toHaveLength(2);
    expect(t.undo.undoStack).toHaveLength(2);
    expect(t.services.state.selection).toEqual([]);
    t.undo.undo();
    expect(t.strokes()).toHaveLength(1);
    const [id] = t.strokes();
    const m = t.model(id!);
    // Medium width at zoom 1, in the default colour, simplified.
    expect(m.width).toBe(SIZES.pen[1]);
    expect(m.kind).toBe("pen");
    expect(m.points.length / 3).toBeLessThan(40);
    expect(m.points.length / 3).toBeGreaterThan(4);
    // The box holds the ink.
    const e = t.element(id!);
    expect(e.pos.x).toBeCloseTo(-m.width / 2, 6);
    expect(e.size!.w).toBeCloseTo(200 + m.width, 6);
  });

  it("vary the width with a pen's pressure, and not with a mouse or with pressure turned off", () => {
    const t = setup();
    const pen = t.tool(FREEHAND_TOOLS.pen);
    const pressed = wave(0, 0, 200, 30).map(
      ([x, y], i) => [x, y, 0.1 + (0.8 * i) / 29] as const,
    );
    draw(t, pen, pressed, "pen");
    const [id] = t.strokes();
    const { w, h } = t.element(id!).size!;
    const line = cachedLine(t.model(id!), w, h);
    expect(Math.max(...line.rs) / Math.min(...line.rs)).toBeGreaterThan(2);
    // Drawn as a filled band, not as one line of one width (close up; thin
    // on the screen it is runs of lines, see below).
    const ctx = createRecordingDrawContext({ scale: 4 });
    strokeView.draw(t.model(id!), ctx, { id: id!, w, h });
    expect(ctx.calls.some((c) => c.op === "fill")).toBe(true);
    expect(ctx.calls.some((c) => c.op === "stroke")).toBe(false);
    // A mouse: one width.
    draw(t, pen, pressed, "mouse");
    const mouse = t.strokes().find((s) => s !== id)!;
    expect(new Set(t.model(mouse).points.filter((_, i) => i % 3 === 2))).toEqual(
      new Set([0.5]),
    );
    // Pressure turned off.
    t.services.settings.set(PRESSURE_SETTING, false);
    draw(t, t.tool(FREEHAND_TOOLS.pen), pressed, "pen");
    const off = t.strokes().find((s) => s !== id && s !== mouse)!;
    expect(new Set(t.model(off).points.filter((_, i) => i % 3 === 2))).toEqual(
      new Set([0.5]),
    );
  });

  it("use the positions the browser folded into one event", () => {
    const t = setup();
    const pen = t.tool(FREEHAND_TOOLS.pen);
    pen.pointerDown!(pointer(t, 0, 0));
    // One move event to (100, 0) that passed through a bend at (50, 40).
    pen.pointerMove!(
      pointer(t, 100, 0, {
        samples: [
          [25, 20, 0.5],
          [50, 40, 0.5],
          [75, 20, 0.5],
        ],
      }),
    );
    pen.pointerUp!(pointer(t, 100, 0));
    const [id] = t.strokes();
    expect(t.element(id!).size!.h).toBeGreaterThan(40);
  });

  it("do not move the line when the pen is lifted: the stroke is drawn where the preview was", () => {
    for (const smoothing of [0, 0.5, 1]) {
      const t = setup();
      t.services.settings.set("galatsa.freehand.smoothing", smoothing);
      const pen = t.tool(FREEHAND_TOOLS.pen);
      const points = Array.from({ length: 300 }, (_, i) => {
        const a = (i / 299) * Math.PI * 3;
        return [
          100 + Math.cos(a) * (50 + i * 0.2),
          100 + Math.sin(a) * 40,
          0.3 + 0.4 * Math.sin(a),
        ] as const;
      });
      // What the preview shows just before the pen is lifted.
      const width = SIZES.pen[1];
      const preview = finishedLine(
        rawLine(
          points.flatMap(([x, y]) => [x, y, 0.5]),
          width,
          "pen",
        ),
        width,
        smoothing,
      );
      draw(t, pen, points);
      const [id] = t.strokes();
      const e = t.element(id!);
      const line = cachedLine(t.model(id!), e.size!.w, e.size!.h);
      const placed: Line = {
        xs: line.xs.map((x) => x + e.pos.x),
        ys: line.ys.map((y) => y + e.pos.y),
        rs: line.rs,
      };
      // Within the simplification's quarter pixel (and a hair).
      expect(reach(placed, preview), `smoothing ${smoothing}`).toBeLessThan(
        SIMPLIFY_PX * 1.2,
      );
      expect(reach(preview, placed), `smoothing ${smoothing}`).toBeLessThan(
        SIMPLIFY_PX * 1.2,
      );
    }
  });

  it("draw a see-through highlighter of one width, under the tool's own colour", () => {
    const t = setup();
    draw(t, t.tool(FREEHAND_TOOLS.highlighter), wave(0, 0, 100, 20), "pen");
    const [id] = t.strokes();
    const m = t.model(id!);
    expect(m.kind).toBe("highlight");
    expect(m.color).toBe("#facc15");
    expect(m.width).toBe(SIZES.highlighter[1]);
    const ctx = createRecordingDrawContext();
    strokeView.draw(m, ctx, { id: id!, ...t.element(id!).size! });
    expect(ctx.calls.map((c) => c.op)).toContain("begin-opacity");
  });

  it("drop the stroke with Escape, and a single press makes a dot", () => {
    const t = setup();
    const pen = t.tool(FREEHAND_TOOLS.pen);
    pen.pointerDown!(pointer(t, 0, 0));
    pen.pointerMove!(pointer(t, 50, 50));
    expect(pen.keyDown!({ key: "Escape", modifiers: NO_KEYS, repeat: false })).toBe(true);
    pen.pointerUp!(pointer(t, 50, 50));
    expect(t.strokes()).toHaveLength(0);
    draw(t, pen, [[10, 10]]);
    const [dot] = t.strokes();
    expect(t.element(dot!).size).toEqual({ w: SIZES.pen[1], h: SIZES.pen[1] });
    expect(
      strokeView.hitTest!(t.model(dot!), { x: 2, y: 2 }, { id: dot!, w: 4, h: 4 }, 0),
    ).toBe(true);
  });

  it("draw thinner when zoomed in, as many pixels wide on the screen", () => {
    const t = setup();
    t.services.state.camera = { space: null, cx: 0, cy: 0, zoom: 4 };
    draw(t, t.tool(FREEHAND_TOOLS.pen), wave(0, 0, 20, 10));
    expect(t.model(t.strokes()[0]!).width).toBe(SIZES.pen[1] / 4);
  });

  it("draw a thin line of varying width as runs of one width each, a wide one as one shape", () => {
    const points: number[] = [];
    for (let i = 0; i < 60; i++) points.push(i / 59, 0.5 + 0.4 * Math.sin(i / 5), i / 59);
    const model: StrokeModel = {
      points,
      color: "#1e293b",
      width: 4,
      kind: "pen",
      smoothing: 0.5,
    };
    const box = { id: "s" as ElementId, w: 150, h: 80 };
    const ops = (m: StrokeModel, scale: number) => {
      const ctx = createRecordingDrawContext({ scale });
      strokeView.draw(m, ctx, box);
      return ctx.calls;
    };
    // Zoomed out: strokes only, in widths that step by at most a quarter of
    // a pixel on the screen, from thin to thick.
    const thin = ops(model, 0.3);
    expect(thin.every((c) => c.op === "stroke")).toBe(true);
    const widths = thin.map((c) => (c as { style: { width: number } }).style.width * 0.3);
    expect(widths.length).toBeGreaterThan(3);
    for (let i = 1; i < widths.length; i++)
      expect(Math.abs(widths[i]! - widths[i - 1]!)).toBeLessThanOrEqual(
        2 * 0.25 * 2 + 1e-9,
      );
    expect(widths[widths.length - 1]!).toBeGreaterThan(widths[0]! * 2);
    // Close up: one shape.
    expect(ops(model, 20).map((c) => c.op)).toEqual(["fill"]);
    // See-through ink is one shape too, so no two runs overlap where they meet.
    expect(ops({ ...model, color: "#1e293b80" }, 0.3).map((c) => c.op)).toEqual(["fill"]);
    expect(ops({ ...model, color: "palette:2/80" }, 0.3).map((c) => c.op)).toEqual([
      "fill",
    ]);
  });

  it("go into the frame the stroke starts in, exactly at zoom 2^20 far from the root", () => {
    const t = setup();
    const far = 2 ** 40;
    const frame = t.add({
      type: FRAME_TYPE,
      x: far,
      y: far,
      size: { w: 1, h: 1 },
      data: {},
    });
    const zoom = 2 ** 20;
    t.services.state.camera = { space: frame, cx: 0.25, cy: 0.25, zoom };
    const at = (x: number, y: number): ToolPointerEvent => ({
      screen: { x: x * zoom, y: y * zoom },
      world: { x: far + x, y: far + y },
      local: { space: frame, x, y },
      pointerType: "mouse",
      button: 0,
      pressure: 0.5,
      modifiers: NO_KEYS,
    });
    const pen = t.tool(FREEHAND_TOOLS.pen);
    // 300 by 100 screen pixels, deep in the frame.
    pen.pointerDown!(at(0.25, 0.25));
    pen.pointerMove!(at(0.25 + 150 / zoom, 0.25 + 100 / zoom));
    pen.pointerUp!(at(0.25 + 300 / zoom, 0.25));
    const [id] = t.strokes();
    const e = t.element(id!);
    expect(e.parent).toBe(frame);
    const r = SIZES.pen[1] / 2;
    // To within a hundredth of a screen pixel.
    expect(Math.abs((e.pos.x - 0.25) * zoom + r)).toBeLessThan(0.01);
    expect(Math.abs(e.size!.w * zoom - (300 + 2 * r))).toBeLessThan(0.01);
    expect(Math.abs(e.size!.h * zoom - (100 + 2 * r))).toBeLessThan(0.01);
  });
});

describe("the eraser", () => {
  it("removes the strokes it touches as one undo step, shown faded until it is lifted", () => {
    const t = setup();
    const pen = t.tool(FREEHAND_TOOLS.pen);
    draw(t, pen, wave(0, 0, 200, 20));
    draw(t, pen, wave(0, 100, 200, 20));
    draw(t, pen, wave(0, 300, 200, 20));
    const [a, b, c] = t.strokes();
    const eraser = t.tool(FREEHAND_TOOLS.eraser);
    // Down across the first two, not reaching the third.
    eraser.pointerDown!(pointer(t, 100, -40));
    eraser.pointerMove!(pointer(t, 100, 60));
    expect(Object.keys(t.services.state.preview ?? {})).toEqual([a]);
    eraser.pointerMove!(pointer(t, 100, 140));
    expect(t.undo.undoStack).toHaveLength(3);
    eraser.pointerUp!(pointer(t, 100, 140));
    expect(t.undo.undoStack).toHaveLength(4);
    expect(t.strokes()).toEqual([c]);
    t.undo.undo();
    expect(t.strokes()).toEqual([a, b, c]);
    // A press that touches nothing makes no step.
    eraser.pointerDown!(pointer(t, 500, 500));
    eraser.pointerUp!(pointer(t, 500, 500));
    expect(t.undo.undoStack).toHaveLength(3);
  });

  it("touches a turned stroke where its ink is, and not its box's empty corner", () => {
    const t = setup();
    // A line along the box's diagonal, turned a quarter.
    const id = t.add({
      type: STROKE_TYPE,
      x: 0,
      y: 0,
      size: { w: 100, h: 100 },
      rot: Math.PI / 2,
      data: {
        points: [0, 0, 0.5, 1, 1, 0.5],
        color: "#000000",
        width: 2,
        kind: "pen",
        smoothing: 0,
      },
    });
    const eraser = t.tool(FREEHAND_TOOLS.eraser);
    // Turned a quarter about the middle, the line runs from (100, 0) to (0, 100).
    eraser.pointerDown!(pointer(t, 10, 10));
    eraser.pointerUp!(pointer(t, 10, 10));
    expect(t.strokes()).toEqual([id]);
    eraser.pointerDown!(pointer(t, 85, 15));
    eraser.pointerUp!(pointer(t, 85, 15));
    expect(t.strokes()).toEqual([]);
  });
});

describe("the drawing panel", () => {
  it("is shown while a drawing tool is the tool, and its choices are settings, not undo steps", () => {
    const t = setup();
    const ctx = t.host.commands.context(t.env());
    const panel = t.host.panels("advanced").find((p) => p.id === DRAWING_PANEL)!;
    expect(panel.definition.visible!(ctx)).toBe(false);
    t.services.tools.pick(FREEHAND_TOOLS.highlighter);
    expect(panel.definition.visible!(t.host.commands.context(t.env()))).toBe(true);
    t.must(FREEHAND_COMMANDS.setToolOption, {
      ids: [],
      key: "size.highlighter",
      value: 32,
    });
    t.must(FREEHAND_COMMANDS.setToolOption, {
      ids: [],
      key: "color",
      value: "palette:2",
    });
    expect(
      t.run(FREEHAND_COMMANDS.setToolOption, { ids: [], key: "size.pen", value: 2 }).ok,
    ).toBe(false);
    expect(
      t.run(FREEHAND_COMMANDS.setToolOption, { ids: [], key: "pressure", value: false })
        .ok,
    ).toBe(false);
    expect(
      t.run(FREEHAND_COMMANDS.setToolOption, { ids: [], key: "width", value: 1000 }).ok,
    ).toBe(false);
    expect(t.undo.undoStack).toHaveLength(0);
    expect(t.services.settings.get(widthSetting("highlighter"))).toBe(32);
    expect(toolOptions(t.services.settings, "highlighter").color).toBe("palette:2");
    draw(t, t.tool(FREEHAND_TOOLS.highlighter), wave(0, 0, 100, 10));
    expect(t.model(t.strokes()[0]!)).toMatchObject({ color: "palette:2", width: 32 });
  });

  it("loads without problems, and a stroke is hit only on its ink", () => {
    const t = setup();
    expect(t.problems).toEqual([]);
    const m = readStroke({ points: [0, 0, 0.5, 1, 1, 0.5], width: 2 }, () => {});
    const line = cachedLine(m, 100, 100);
    expect(lineHit(line, { x: 50, y: 50 }, 0)).toBe(true);
    expect(lineHit(line, { x: 90, y: 10 }, 0)).toBe(false);
  });
});
