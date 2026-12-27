// SPDX-License-Identifier: GPL-3.0-or-later

// The curved arrow and the front line (docs/adr/0076): the four standing tests
// for their data (a total reader, two users at once, a copy to share without
// what was removed; saving and opening is in packages/format), how they are
// drawn (as wide as they say, without holes, teeth evenly on one side), their
// tools, the handles on their ends and their bend, their points, fastened
// ends, changes of kind, and exactness deep in a frame.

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
  forkDoc,
  independentCopy,
  initDocument,
  syncDocs,
  toSnapshot,
} from "@galatsa/core/ydoc";
import {
  EditorHost,
  elementHandles,
  type CommandEnvironment,
  type ToolHandler,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import {
  createRecordingDrawContext,
  createTestServices,
} from "@galatsa/extension-api/testing";
import { BASICS, basicsExtension } from "@galatsa/extension-basics";
import { textExtension } from "@galatsa/extension-text";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { band, bandAreas, Course, drawAreas } from "./band.ts";
import { geometryOf } from "./draw.ts";
import { extent, flatten, insideFill, RecordingPath } from "./geometry.ts";
import {
  NODES_KEY,
  nodesToLocal,
  SHAPE_INSERT,
  SHAPE_MOVE_END,
  SHAPE_POINT_TOOL,
  SHAPE_SET,
  SHAPE_SET_NODES,
  SHAPE_SWITCH_SIDE,
  SHAPE_TO_PATH,
  SHAPE_TYPE,
  shapeExtension,
  shapeKinds,
  shapeView,
  type NodePoint,
  type PathNodes,
  type ShapeModel,
} from "./index.ts";

function setup(doc = new Y.Doc(), init = true, mode: "quick" | "advanced" = "advanced") {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const host = new EditorHost();
  const problems = host.load([basicsExtension, textExtension, shapeExtension]);
  const services = createTestServices(doc, { mode });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = (id: string, args?: unknown) => host.commands.execute(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = host.commands.execute<R>(id, env(), args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const element = (id: ElementId) => toSnapshot(doc).elements[id] as ExtensionElement;
  const add = (init: Parameters<typeof addElement>[1]): ElementId => {
    const id = addElement(doc, init);
    undo.clear();
    return id;
  };
  const model = (id: ElementId): ShapeModel =>
    shapeView.read(element(id).data, 1, () => {});
  /** The points of a shape's line, in its parent's space (for a box that is not turned). */
  const points = (id: ElementId): readonly NodePoint[] => {
    const e = element(id);
    const nodes = nodesToLocal(
      model(id).params[NODES_KEY] as PathNodes,
      e.size!.w,
      e.size!.h,
    );
    const by = (p: Point): Point => ({ x: p.x + e.pos.x, y: p.y + e.pos.y });
    return nodes[0]!.points.map((p) => ({
      ...by(p),
      ...(p.in ? { in: by(p.in) } : {}),
      ...(p.out ? { out: by(p.out) } : {}),
    }));
  };
  let done = 0;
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
    done: () => {
      done += 1;
    },
  };
  const tool = (id: string): ToolHandler =>
    host
      .tools()
      .find((r) => r.id === id)!
      .definition.start(session);
  const handles = (id: ElementId) =>
    elementHandles({ doc, extensions: host }, id, element(id).size!);
  /** Drags one of a shape's own handles from where it stands by (dx, dy). */
  const dragHandle = (
    id: ElementId,
    index: number,
    dx: number,
    dy: number,
    let_go = true,
  ) => {
    const own = handles(id)!;
    const e = element(id);
    const at = own.points[index]!;
    const from = { x: e.pos.x + at.x, y: e.pos.y + at.y };
    const drag = own.drag(session, id, index, pointer(from.x, from.y));
    drag.move(pointer(from.x + dx / 2, from.y + dy / 2));
    drag.move(pointer(from.x + dx, from.y + dy));
    if (let_go) drag.end(pointer(from.x + dx, from.y + dy));
    else drag.cancel();
  };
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
    add,
    model,
    points,
    tool,
    handles,
    dragHandle,
    done: () => done,
  };
}

type T = ReturnType<typeof setup>;

const NO_KEYS = { shift: false, alt: false, ctrl: false, meta: false, mod: false };

function pointer(
  x: number,
  y: number,
  keys: Partial<typeof NO_KEYS> = {},
): ToolPointerEvent {
  return {
    screen: { x, y },
    world: { x, y },
    pointerType: "mouse",
    button: 0,
    pressure: 0.5,
    modifiers: { ...NO_KEYS, ...keys },
  };
}

const key = (k: string) => ({ key: k, modifiers: NO_KEYS, repeat: false });

const click = (tool: ToolHandler, x: number, y: number) => {
  tool.pointerDown!(pointer(x, y));
  tool.pointerUp!(pointer(x, y));
};

const drag = (
  tool: ToolHandler,
  from: Point,
  to: Point,
  keys: Partial<typeof NO_KEYS> = {},
) => {
  tool.pointerDown!(pointer(from.x, from.y));
  tool.pointerMove!(pointer((from.x + to.x) / 2, (from.y + to.y) / 2, keys));
  tool.pointerMove!(pointer(to.x, to.y, keys));
  tool.pointerUp!(pointer(to.x, to.y, keys));
};

/** One open run of points, as the data holds it. */
const course = (...points: NodePoint[]) => [{ closed: false, points }];
const STRAIGHT = course({ x: 0, y: 0 }, { x: 1, y: 0 });

function insert(
  t: T,
  kind: string,
  nodes: unknown,
  box = { x: 100, y: 100, w: 200, h: 100 },
  extra: Record<string, unknown> = {},
): ElementId {
  const id = t.must<ElementId>(SHAPE_INSERT, {
    kind,
    ...box,
    params: { [NODES_KEY]: nodes, ...extra },
  });
  t.undo.clear();
  return id;
}

/** A random number generator with a seed. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** What a shape draws, as polylines. */
function drawn(data: ElementData, box: { w: number; h: number }) {
  const model = shapeView.read(data, 1, (p, problem) => {
    throw new Error(`${p}: ${problem}`);
  });
  const kind = shapeKinds.kinds.get(model.kind)!;
  const path = new RecordingPath();
  const none = new RecordingPath();
  kind.outline({ body: none, lines: none, marks: path }, geometryOf(kind, model, box));
  // One area in the outline's colour: nothing is stroked.
  expect(none.ops).toEqual([]);
  return flatten(path.ops, 0.01).lines;
}

const KINDS = ["sweep", "front"] as const;
const OWN = {
  sweep: ["nodes", "tipLength", "tipWidth", "taper"],
  front: ["nodes", "tooth", "toothSize", "toothGap", "toothSide"],
} as const;

describe("the data of a curved arrow and a front line", () => {
  const junk = (next: () => number, depth = 0): unknown => {
    switch (Math.floor(next() * (depth > 3 ? 6 : 10))) {
      case 0:
        return null;
      case 1:
        return next() * 4 - 2;
      case 2:
        return [Infinity, NaN, -0, 1e300, -1e300, "1", true, 0][Math.floor(next() * 8)];
      case 3:
        return ["round", "mark", "Bad Name", "__proto__", "", "spike"][
          Math.floor(next() * 6)
        ];
      case 4:
        return next() < 0.5;
      case 5:
        return next() < 0.5 ? 1 : -1;
      case 6:
        return Array.from({ length: Math.floor(next() * 4) }, () =>
          junk(next, depth + 1),
        );
      case 7:
        return [{ closed: next() < 0.5, points: junk(next, depth + 1) }];
      case 8:
        return Array.from({ length: Math.floor(next() * 4) }, () => ({
          x: next() < 0.9 ? next() * 3 - 1 : junk(next, depth + 1),
          y: next() < 0.9 ? next() * 3 - 1 : junk(next, depth + 1),
          ...(next() < 0.4 ? { in: { x: next(), y: next() } } : {}),
          ...(next() < 0.4 ? { out: { x: next(), y: next() } } : {}),
        }));
      default:
        return {
          x: junk(next, depth + 1),
          y: junk(next, depth + 1),
          out: junk(next, depth + 1),
        };
    }
  };

  it.each(KINDS)("is read totally (%s): any JSON is drawn, never an error", (kind) => {
    const next = random(11);
    let reported = 0;
    for (let i = 0; i < 800; i += 1) {
      const data: Record<string, unknown> = { kind, strokeWidth: next() * 30 };
      for (const name of OWN[kind]) if (next() < 0.6) data[name] = junk(next);
      const reports: string[] = [];
      const box = { id: "x", w: next() * 200, h: next() < 0.2 ? 0 : next() * 200 };
      expect(() => {
        const model = shapeView.read(data as ElementData, 1, (p) => reports.push(p));
        const run = (model.params[NODES_KEY] as PathNodes)[0]!;
        expect(run.closed).toBe(false);
        expect(run.points.length).toBeGreaterThan(1);
        shapeView.draw(model, createRecordingDrawContext(), box);
        const b = shapeView.bounds!(model, box);
        expect(Number.isFinite(b.x + b.y + b.w + b.h)).toBe(true);
        shapeView.hitTest!(model, { x: 5, y: 5 }, box, 1);
      }, JSON.stringify(data)).not.toThrow();
      if (reports.length > 0) reported += 1;
      for (const p of reports) expect(OWN[kind]).toContain(p);
    }
    expect(reported).toBeGreaterThan(200);
    shapeView.read({ kind }, 1, () => expect.fail("reported"));
  });

  it("draws more than one run, as a later version may write, along the first, and leaves them alone", () => {
    const t = setup();
    const later = [
      {
        closed: true,
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
        ],
      },
      ...STRAIGHT,
    ];
    const id = t.add({
      type: SHAPE_TYPE,
      x: 0,
      y: 0,
      size: { w: 100, h: 100 },
      data: { kind: "front", [NODES_KEY]: later as never },
    });
    const reports: string[] = [];
    const model = shapeView.read(t.element(id).data, 1, (p) => reports.push(p));
    expect(reports).toEqual([]);
    expect(model.params[NODES_KEY]).toEqual([
      { closed: false, points: later[0]!.points },
    ]);
    const nodes = course({ x: 0, y: 0 }, { x: 50, y: 50 });
    expect(t.run(SHAPE_SET_NODES, { id, nodes }).ok).toBe(false);
    expect(t.run(SHAPE_MOVE_END, { id, end: 1, x: 9, y: 9, to: null }).ok).toBe(false);
    t.must(SHAPE_SET, { ids: [id], key: "toothGap", value: 2 });
    expect(t.element(id).data[NODES_KEY]).toEqual(later);
  });

  it("is written only as one open run of two points or more, by insert and by the point commands", () => {
    const t = setup();
    const bad: unknown[] = [
      [],
      course({ x: 0, y: 0 }),
      [{ closed: true, points: STRAIGHT[0]!.points }],
      [{ ...STRAIGHT[0], role: "mark" }],
      [...STRAIGHT, ...STRAIGHT],
      "line",
    ];
    for (const kind of KINDS) {
      const id = insert(t, kind, STRAIGHT, { x: 0, y: 0, w: 100, h: 0 });
      for (const nodes of bad) {
        expect(t.run(SHAPE_SET_NODES, { id, nodes }).ok, JSON.stringify(nodes)).toBe(
          false,
        );
        const box = { x: 0, y: 0, w: 9, h: 9 };
        const args = { kind, ...box, params: { [NODES_KEY]: nodes } };
        expect(t.run(SHAPE_INSERT, args).ok).toBe(false);
      }
    }
    const args = { kind: "front", x: 0, y: 0, w: 9, h: 9 };
    for (const side of [0, 2, "1", null])
      expect(t.run(SHAPE_INSERT, { ...args, params: { toothSide: side } }).ok).toBe(
        false,
      );
    expect(t.undo.undoStack).toHaveLength(0);
  });

  it("is merged without loss: two users' changes of different properties and of the line are all kept", () => {
    const a = setup();
    const id = insert(a, "sweep", STRAIGHT, { x: 0, y: 0, w: 100, h: 0 });
    const b = setup(forkDoc(a.doc, 2), false);
    const c = setup(forkDoc(a.doc, 3), false);
    a.must(SHAPE_SET, { ids: [id], key: "tipLength", value: 3 });
    b.must(SHAPE_SET, { ids: [id], key: "tipWidth", value: 4 });
    c.must(SHAPE_SET_NODES, {
      id,
      nodes: course({ x: 0, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 0 }),
    });
    syncDocs(a.doc, b.doc);
    syncDocs(b.doc, c.doc);
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    expect(toSnapshot(c.doc)).toEqual(toSnapshot(a.doc));
    expect(a.model(id).params).toMatchObject({ tipLength: 3, tipWidth: 4 });
    expect(a.points(id)).toHaveLength(3);
    // Both change the line: one user's whole line, never a mix.
    a.must(SHAPE_SET_NODES, { id, nodes: course({ x: 0, y: 0 }, { x: 10, y: 80 }) });
    b.must(SHAPE_SET_NODES, {
      id,
      nodes: course({ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 9, y: 0 }, { x: 70, y: 20 }),
    });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    expect([2, 4]).toContain(a.points(id).length);
  });

  it("holds no removed point in a copy to share", () => {
    const t = setup();
    const id = insert(
      t,
      "front",
      course({ x: 0, y: 0 }, { x: 0.123456789, y: 0.987654321 }, { x: 1, y: 1 }),
    );
    t.must(SHAPE_SET_NODES, { id, nodes: course({ x: 0, y: 0 }, { x: 200, y: 100 }) });
    expect(JSON.stringify(toSnapshot(t.doc))).not.toContain("123456");
    const copy = independentCopy(t.doc, { purge: true });
    expect(String.fromCharCode(...Y.encodeStateAsUpdate(copy))).not.toContain("123456");
  });

  it("has fields for its own numbers in advanced mode, and none for a line style, a fill or its points", () => {
    const t = setup();
    const fields = (kind: string) =>
      t.host
        .properties(SHAPE_TYPE, "advanced")
        .filter((f) => f.applies?.(shapeView.read({ kind }, 1, () => {})) ?? true)
        .map((f) => f.key);
    expect(fields("sweep")).toEqual([
      "stroke",
      "strokeWidth",
      "opacity",
      "kind",
      "tipLength",
      "tipWidth",
      "taper",
    ]);
    expect(fields("front")).toEqual([
      "stroke",
      "strokeWidth",
      "opacity",
      "kind",
      "tooth",
      "toothSize",
      "toothGap",
    ]);
  });
});

// ---------------------------------------------------------------------------

describe("how they are drawn", () => {
  const styled = (kind: string, extra: Record<string, unknown>): ElementData =>
    ({ kind, stroke: "#123456", ...extra }) as unknown as ElementData;

  it.each(KINDS)("%s is one area in the outline's colour, of the palette too", (kind) => {
    for (const stroke of ["#123456", "palette:2"]) {
      const ctx = createRecordingDrawContext();
      const model = shapeView.read({ kind, stroke, fill: "#ff0000" }, 1, () => {});
      shapeView.draw(model, ctx, { id: "x", w: 200, h: 80 });
      expect(ctx.calls.filter((c) => c.op === "stroke")).toEqual([]);
      const fills = ctx.calls.filter((c) => c.op === "fill");
      expect(fills).toHaveLength(1);
      expect(fills[0]).toMatchObject({ color: stroke });
    }
    // Without a colour, or without a width, nothing is seen, but the line is
    // still there to be clicked, as other lines are.
    for (const none of [{ stroke: null }, { strokeWidth: 0 }]) {
      const ctx = createRecordingDrawContext();
      const model = shapeView.read({ kind, ...none } as ElementData, 1, () => {});
      shapeView.draw(model, ctx, { id: "x", w: 200, h: 80 });
      const seen = ctx.calls.filter((c) => c.op === "fill" || c.op === "stroke");
      expect(seen).toEqual([]);
      const box = { id: "x", w: 200, h: 80 };
      expect(shapeView.hitTest!(model, { x: 100, y: 0 }, box, 1)).toBe(true);
      expect(shapeView.hitTest!(model, { x: 100, y: 40 }, box, 1)).toBe(false);
    }
  });

  /** How wide a shape is across the point (x, y), measured up and down. */
  const widthAt = (lines: ReturnType<typeof drawn>, x: number, y: number) => {
    let up = 0;
    let down = 0;
    while (insideFill(lines, x, y - up - 0.05)) up += 0.05;
    while (insideFill(lines, x, y + down + 0.05)) down += 0.05;
    return up + down;
  };

  it("draws a curved arrow narrow behind and wide in front, with its tip on the end", () => {
    const data = styled("sweep", {
      strokeWidth: 20,
      [NODES_KEY]: STRAIGHT,
      tipLength: 2,
      tipWidth: 3,
      taper: 0.5,
    });
    const lines = drawn(data, { w: 300, h: 0 });
    // The tip's foot is 40 from the end: from 10 wide there to 20 at the foot.
    expect(widthAt(lines, 1, 0)).toBeCloseTo(10, 0);
    expect(widthAt(lines, 130, 0)).toBeCloseTo(15, 0);
    expect(widthAt(lines, 259, 0)).toBeCloseTo(20, 0);
    expect(widthAt(lines, 261, 0)).toBeGreaterThan(57);
    const e = extent(lines)!;
    expect(e.x).toBeCloseTo(0, 6);
    expect(e.x + e.w).toBeCloseTo(300, 6);
    expect(e.h).toBeCloseTo(60, 6);
    // Not narrower behind at all, and narrowed to a point.
    expect(widthAt(drawn({ ...data, taper: 0 }, { w: 300, h: 0 }), 1, 0)).toBeCloseTo(
      20,
      0,
    );
    expect(widthAt(drawn({ ...data, taper: 1 }, { w: 300, h: 0 }), 1, 0)).toBeLessThan(
      0.5,
    );
  });

  it("keeps its width when it is stretched, and is drawn smaller whole when it is too short for its tip", () => {
    const data = styled("sweep", {
      strokeWidth: 20,
      [NODES_KEY]: STRAIGHT,
      taper: 0,
      tipLength: 2,
      tipWidth: 2,
    });
    for (const w of [120, 500, 5000])
      expect(widthAt(drawn(data, { w, h: 0 }), 10, 0), `${w} long`).toBeCloseTo(20, 0);
    // 20 long: the tip takes half of it, a quarter of its size.
    const short = extent(drawn(data, { w: 20, h: 0 }))!;
    expect(short.w).toBeCloseTo(20, 6);
    expect(short.h).toBeCloseTo(10, 6);
  });

  /** The teeth of a front: the areas besides the line's own (which is first). */
  const teeth = (data: ElementData, box: { w: number; h: number }) => {
    const [, ...rest] = drawn(data, box).filter((l) => l.points.length > 2);
    return rest.map((l) => {
      const xs = l.points.filter((_, i) => i % 2 === 0);
      const ys = l.points.filter((_, i) => i % 2 === 1);
      return {
        x0: Math.min(...xs),
        x1: Math.max(...xs),
        y0: Math.min(...ys),
        y1: Math.max(...ys),
      };
    });
  };

  it.each(["triangle", "round"])(
    "puts %s teeth evenly along a front, on one side",
    (tooth) => {
      const data = styled("front", {
        strokeWidth: 4,
        [NODES_KEY]: STRAIGHT,
        tooth,
        toothSize: 5,
        toothGap: 1,
      });
      const found = teeth(data, { w: 430, h: 0 });
      // 20 wide with 20 between: ten of them, 43 apart.
      expect(found).toHaveLength(10);
      found.forEach((one, i) => {
        expect((one.x0 + one.x1) / 2).toBeCloseTo(21.5 + 43 * i, 4);
        // Up, to the left of the way, on the line's edge.
        expect(one.y0).toBeCloseTo(tooth === "round" ? -12 : -18, 4);
        expect(one.y1).toBeLessThanOrEqual(1e-9);
      });
      const other = teeth({ ...data, toothSide: -1 }, { w: 430, h: 0 });
      expect(other).toHaveLength(10);
      for (const one of other) expect(one.y0).toBeGreaterThanOrEqual(-1e-9);
      // More of them, as large, on a longer line; one on a line shorter than a tooth.
      expect(teeth(data, { w: 860, h: 0 })).toHaveLength(21);
      expect(teeth(data, { w: 12, h: 0 })).toHaveLength(1);
      expect(teeth({ ...data, tooth: "none" }, { w: 430, h: 0 })).toEqual([]);
    },
  );

  it("keeps the teeth on the same side round sharp corners, with none on the corner", () => {
    // Right, sharply back to the left, and right again.
    const nodes = course(
      { x: 0, y: 0 },
      { x: 1, y: 0.3 },
      { x: 0, y: 0.6 },
      { x: 1, y: 1 },
    );
    const box = { w: 300, h: 300 };
    const data = styled("front", { strokeWidth: 4, [NODES_KEY]: nodes });
    const line = new Course(nodesToLocal(nodes, box.w, box.h)[0]!);
    const areas = drawn(data, box).filter((l) => new Set(l.points).size <= 6);
    expect(areas.length).toBeGreaterThan(15);
    for (const { points } of areas) {
      // Two corners stand on the line, one after the other along it, and the
      // third is the tip.
      const corners = [0, 2, 4].map((i) => {
        const [x, y] = [points[i]!, points[i + 1]!];
        let best = { d: Infinity, s: 0 };
        for (let s = 0; s <= line.length; s += 0.05) {
          const p = line.at(s);
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < best.d) best = { d, s };
        }
        return { x, y, ...best };
      });
      const tip = corners.reduce((a, b) => (b.d > a.d ? b : a));
      const [a, b] = corners.filter((c) => c !== tip).sort((p, q) => p.s - q.s);
      expect(a!.d).toBeLessThan(0.1);
      expect(b!.d).toBeLessThan(0.1);
      // Both on one leg of the line, as far apart as every tooth is wide.
      expect(Math.hypot(b!.x - a!.x, b!.y - a!.y)).toBeCloseTo(22.5, 4);
      // To the left of the way (up on a line to the right).
      const side = (b!.x - a!.x) * (tip.y - a!.y) - (b!.y - a!.y) * (tip.x - a!.x);
      expect(side / 22.5).toBeCloseTo(-18, 4);
    }
  });

  it("covers the whole width along any line, however it turns, without holes", () => {
    const next = random(3);
    let whole = 0;
    let tried = 0;
    let missing = 0;
    for (let c = 0; c < 400; c += 1) {
      const points = Array.from({ length: 2 + Math.floor(next() * 5) }, () => {
        const p = { x: next() * 200, y: next() * 200 };
        const angle = next() * 7;
        const [a, b] = [next() * 80, next() * 80];
        return next() < 0.6
          ? {
              ...p,
              out: { x: p.x + Math.cos(angle) * a, y: p.y + Math.sin(angle) * a },
              in: { x: p.x - Math.cos(angle) * b, y: p.y - Math.sin(angle) * b },
            }
          : p;
      });
      const line = new Course({ closed: false, points });
      const radius = 2 + next() * 18;
      const made = band(line, line.length, () => radius, 0, 2 * radius);
      if (!("parts" in made)) whole += 1;
      const path = new RecordingPath();
      drawAreas(path, bandAreas(made, [], []));
      const { lines } = flatten(path.ops, 0.02);
      for (let k = 1; k < 60; k += 1) {
        const p = line.at((k / 60) * line.length);
        const inside = (u: number) =>
          insideFill(lines, p.x - p.ty * u * radius, p.y + p.tx * u * radius);
        expect(inside(0), `line ${c}, ${k}/60 along`).toBe(true);
        for (const u of [-0.5, 0.5]) {
          tried += 1;
          if (!inside(u)) missing += 1;
        }
      }
    }
    // Further out, where the line turns more sharply than the band is wide
    // right at an end, a sliver on the inside may be left out.
    expect(missing / tried).toBeLessThan(1e-3);
    // Most are one outline, even among lines as wild as these.
    expect(whole).toBeGreaterThan(200);
  });

  it("is made a free shape as one clean outline: a curved arrow drawn as usual", () => {
    const t = setup();
    drag(t.tool("galatsa.shape/sweep"), { x: 100, y: 200 }, { x: 400, y: 150 });
    const id = t.services.state.selection[0]!;
    t.must(SHAPE_TO_PATH, { ids: [id] });
    const runs = t.model(id).params[NODES_KEY] as PathNodes;
    expect(runs).toHaveLength(1);
    expect(runs[0]!.role).toBe("mark");
    for (const own of ["tipLength", "tipWidth", "taper", "fromEl", "toEl"])
      expect(t.element(id).data).not.toHaveProperty(own);
  });
});

// ---------------------------------------------------------------------------

describe("the tools", () => {
  it("draws a curved arrow with a drag, bent upwards, or the other way with Alt: one undo step", () => {
    const t = setup(undefined, undefined, "quick");
    const drawing = t.tool("galatsa.shape/sweep");
    drawing.pointerDown!(pointer(100, 200));
    drawing.pointerMove!(pointer(300, 200));
    const overlay = createRecordingDrawContext();
    drawing.drawOverlay!(overlay);
    expect(overlay.calls.filter((c) => c.op === "fill")).toHaveLength(1);
    expect(t.undo.undoStack).toHaveLength(0);
    drawing.pointerUp!(pointer(300, 200));
    expect(t.undo.undoStack).toHaveLength(1);
    const id = t.services.state.selection[0]!;
    const e = t.element(id);
    expect(e.data).toMatchObject({ kind: "sweep", strokeWidth: 20 });
    expect(e.rot).toBe(0);
    // A bow a fifth as high as it is long, from end to end.
    expect(e.pos).toMatchObject({ x: 100 });
    expect(e.pos.y).toBeCloseTo(160, 6);
    expect(e.size!.w).toBeCloseTo(200, 6);
    expect(e.size!.h).toBeCloseTo(40, 6);
    const [from, to] = t.points(id);
    expect(from).toMatchObject({ x: 100 });
    expect(from!.y).toBeCloseTo(200, 6);
    expect(to!.x).toBeCloseTo(300, 6);
    drag(
      t.tool("galatsa.shape/sweep"),
      { x: 100, y: 200 },
      { x: 300, y: 200 },
      { alt: true },
    );
    expect(t.element(t.services.state.selection[0]!).pos.y).toBeCloseTo(200, 6);
  });

  it("is as wide on screen at any zoom, and is made at a fixed size with a click", () => {
    const t = setup();
    t.services.state.camera = { ...t.services.state.camera, zoom: 4 };
    click(t.tool("galatsa.shape/sweep"), 50, 50);
    const e = t.element(t.services.state.selection[0]!);
    expect(e.data["strokeWidth"]).toBe(5);
    expect(e.size!.w).toBeCloseTo(25, 6);
    expect(e.size!.h).toBeCloseTo(5, 6);
  });

  it("draws a front straight with a drag", () => {
    const t = setup();
    drag(t.tool("galatsa.shape/front"), { x: 10, y: 10 }, { x: 110, y: 60 });
    const id = t.services.state.selection[0]!;
    expect(t.undo.undoStack).toHaveLength(1);
    const [from, to, ...rest] = t.points(id);
    expect(rest).toEqual([]);
    expect(from!.x).toBeCloseTo(10, 9);
    expect(from!.y).toBeCloseTo(10, 9);
    expect(to!.x).toBeCloseTo(110, 9);
    expect(to!.y).toBeCloseTo(60, 9);
    expect(from).not.toHaveProperty("out");
    expect(t.done()).toBe(1);
  });

  it("draws a front smoothly through the points clicked, ended with Enter or a click on the last: one undo step", () => {
    const t = setup();
    for (const end of ["Enter", "click"]) {
      const steps = t.undo.undoStack.length;
      const front = t.tool("galatsa.shape/front");
      click(front, 0, 100);
      expect(front.ownsPress!(pointer(0, 0))).toBe(true);
      click(front, 100, 0);
      click(front, 150, 150);
      expect(front.keyDown!(key("Backspace"))).toBe(true);
      click(front, 200, 100);
      front.pointerMove!(pointer(230, 100));
      const overlay = createRecordingDrawContext();
      front.drawOverlay!(overlay);
      expect(overlay.calls.length).toBeGreaterThan(0);
      expect(t.undo.undoStack).toHaveLength(steps);
      if (end === "Enter") expect(front.keyDown!(key("Enter"))).toBe(true);
      else click(front, 201, 100);
      expect(t.undo.undoStack).toHaveLength(steps + 1);
      const points = t.points(t.services.state.selection[0]!);
      expect(points).toHaveLength(3);
      // Level at the top: along the way from the point before to the one after.
      expect(points[1]!.x).toBeCloseTo(100, 6);
      expect(points[1]!.y).toBeCloseTo(0, 6);
      expect(points[1]!.out!.y).toBeCloseTo(0, 6);
      expect(points[1]!.in!.x).toBeLessThan(100);
    }
  });

  it("takes a double click to begin with as one point", () => {
    const t = setup();
    const front = t.tool("galatsa.shape/front");
    click(front, 0, 0);
    click(front, 1, 0);
    expect(front.keyDown!(key("Enter"))).toBe(true);
    expect(t.undo.undoStack).toHaveLength(0);
    click(front, 0, 0);
    click(front, 0, 0);
    click(front, 80, 0);
    expect(front.keyDown!(key("Enter"))).toBe(true);
    expect(t.points(t.services.state.selection[0]!)).toHaveLength(2);
  });

  it("drops a front being drawn with Escape, also during the drag, and writes nothing", () => {
    const t = setup();
    const front = t.tool("galatsa.shape/front");
    click(front, 0, 0);
    click(front, 50, 50);
    expect(front.keyDown!(key("Escape"))).toBe(true);
    front.pointerDown!(pointer(0, 0));
    front.pointerMove!(pointer(60, 60));
    expect(front.keyDown!(key("Escape"))).toBe(true);
    front.pointerUp!(pointer(60, 60));
    expect(front.ownsPress!(pointer(0, 0))).toBe(false);
    expect(t.undo.undoStack).toHaveLength(0);
  });

  it("keeps front lines out of quick mode, and curved arrows in it", () => {
    const quick = setup()
      .host.tools("quick")
      .map((tool) => tool.id);
    expect(quick).toContain("galatsa.shape/sweep");
    expect(quick).not.toContain("galatsa.shape/front");
  });
});

// ---------------------------------------------------------------------------

describe("the handles and the points", () => {
  /** A bow from (0, 100) to (200, 100), in a box of 200 by 40. */
  const bow = (t: T, kind = "sweep") => {
    drag(t.tool("galatsa.shape/sweep"), { x: 0, y: 100 }, { x: 200, y: 100 });
    const id = t.services.state.selection[0]!;
    if (kind !== "sweep") t.must(SHAPE_SET, { ids: [id], key: "kind", value: kind });
    t.undo.clear();
    return id;
  };

  it("bends an arrow of two points with the handle in its middle, in quick mode: one undo step", () => {
    const t = setup(undefined, undefined, "quick");
    const id = bow(t);
    const own = t.handles(id)!;
    expect(own.points).toHaveLength(3);
    expect(own.box).toBeUndefined();
    expect(own.points[2]!.x).toBeCloseTo(100, 6);
    expect(own.points[2]!.y).toBeCloseTo(0, 6);
    // Down past its ends: it bends the other way, its ends where they were.
    t.dragHandle(id, 2, 20, 120);
    expect(t.undo.undoStack).toHaveLength(1);
    const [from, to] = t.points(id);
    expect(from!.x).toBeCloseTo(0, 6);
    expect(from!.y).toBeCloseTo(100, 6);
    expect(to!.x).toBeCloseTo(200, 6);
    expect(to!.y).toBeCloseTo(100, 6);
    const middle = t.handles(id)!.points[2]!;
    const e = t.element(id);
    expect(e.pos.x + middle.x).toBeCloseTo(120, 6);
    expect(e.pos.y + middle.y).toBeCloseTo(180, 6);
    t.undo.undo();
    t.dragHandle(id, 2, 0, 50, false);
    expect(t.undo.undoStack).toHaveLength(0);
  });

  it("turns and scales an arrow of two points whole when an end is moved, and keeps the bend", () => {
    const t = setup(undefined, undefined, "quick");
    const id = bow(t);
    // From 200 to the right to 400 down.
    t.dragHandle(id, 1, -200, 400);
    expect(t.undo.undoStack).toHaveLength(1);
    const [from, to] = t.points(id);
    expect(from!.x).toBeCloseTo(0, 6);
    expect(from!.y).toBeCloseTo(100, 6);
    expect(to!.x).toBeCloseTo(0, 6);
    expect(to!.y).toBeCloseTo(500, 6);
    // Twice as long: twice as deep, still to the left of the way.
    expect(t.element(id).size!.w).toBeCloseTo(80, 6);
    expect(t.element(id).pos.x).toBeCloseTo(0, 6);
  });

  it("moves only the end of a line of more points, with its handle, and offers the box's handles too", () => {
    const t = setup();
    const id = insert(
      t,
      "front",
      course(
        { x: 0, y: 1 },
        { x: 0.5, y: 0, in: { x: 0.3, y: 0 }, out: { x: 0.7, y: 0 } },
        { x: 1, y: 1, in: { x: 0.9, y: 0.5 } },
      ),
      { x: 0, y: 0, w: 200, h: 100 },
    );
    const own = t.handles(id)!;
    expect(own.points).toHaveLength(2);
    expect(own.box).toBe(true);
    t.dragHandle(id, 1, 40, 30);
    const [a, b, c] = t.points(id);
    expect(a).toMatchObject({ x: 0, y: 100 });
    expect(b!.x).toBeCloseTo(100, 6);
    expect(b!.out!.x).toBeCloseTo(140, 6);
    expect(c!.x).toBeCloseTo(240, 6);
    expect(c!.y).toBeCloseTo(130, 6);
    expect(c!.in!.x).toBeCloseTo(220, 6);
    expect(c!.in!.y).toBeCloseTo(80, 6);
  });

  it("is edited with the point tool, which a double click opens, without becoming a free shape", () => {
    const t = setup();
    const id = bow(t);
    const editing = t.host.elementType(SHAPE_TYPE)!.editing!;
    expect(editing.openTool!(t.model(id) as never)).toBe(SHAPE_POINT_TOOL);
    const tool = t.tool(SHAPE_POINT_TOOL);
    expect(t.undo.undoStack).toHaveLength(0);
    // A click on the line puts a point there; a drag of it moves it.
    click(tool, 100, 60);
    expect(t.element(id).data["kind"]).toBe("sweep");
    expect(t.points(id)).toHaveLength(3);
    expect(t.undo.undoStack).toHaveLength(1);
    const now = Date.now;
    Date.now = () => now() + 1000;
    try {
      drag(tool, { x: 100, y: 60 }, { x: 100, y: 20 });
    } finally {
      Date.now = now;
    }
    expect(t.undo.undoStack).toHaveLength(2);
    expect(t.points(id)[1]!.y).toBeCloseTo(20, 6);
    expect(tool.keyDown!(key("Delete"))).toBe(true);
    expect(t.points(id)).toHaveLength(2);
  });

  it("switches the side of the teeth with one command, for several fronts at once, and only for teeth", () => {
    const t = setup();
    const a = bow(t, "front");
    const b = bow(t, "front");
    t.must(SHAPE_SET, { ids: [b], key: "tooth", value: "round" });
    t.undo.clear();
    t.services.selection.set([a, b]);
    expect(t.host.commands.isVisible(SHAPE_SWITCH_SIDE, t.env())).toBe(true);
    t.must(SHAPE_SWITCH_SIDE, { ids: [a, b] });
    expect(t.undo.undoStack).toHaveLength(1);
    expect(t.element(a).data["toothSide"]).toBe(-1);
    expect(t.element(b).data["toothSide"]).toBe(-1);
    t.must(SHAPE_SWITCH_SIDE, { ids: [a] });
    expect(t.element(a).data["toothSide"]).toBe(1);
    t.must(SHAPE_SET, { ids: [a], key: "tooth", value: "none" });
    expect(t.run(SHAPE_SWITCH_SIDE, { ids: [a] }).ok).toBe(false);
    const arrow = bow(t);
    t.services.selection.set([arrow]);
    expect(t.host.commands.isVisible(SHAPE_SWITCH_SIDE, t.env())).toBe(false);
  });

  it("is bent and moved exactly at zoom 2^20 in a frame far from the root", () => {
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
    const s = 2 ** -12;
    t.services.state.camera = { space: frame, cx: 0.25, cy: 0.25, zoom };
    const id = t.must<ElementId>(SHAPE_INSERT, {
      kind: "sweep",
      x: 0.25,
      y: 0.25,
      w: s,
      h: s / 4,
      parent: frame,
    });
    /** A pointer in the frame, whose place in the root is as far off as it is there. */
    const at = (x: number, y: number): ToolPointerEvent => ({
      // Mod held: the end is not fastened to the frame it is over.
      ...pointer(x * zoom, y * zoom, { mod: true }),
      world: { x: far + x, y: far + y },
      local: { space: frame, x, y },
    });
    const move = (index: number, dx: number, dy: number) => {
      const own = t.handles(id)!;
      const e = t.element(id);
      const p = own.points[index]!;
      const from = { x: e.pos.x + p.x, y: e.pos.y + p.y };
      const toolSession: ToolSession = {
        environment: t.env,
        run: (cmd, args) => t.host.commands.execute(cmd, t.env(), args),
        isEnabled: () => true,
        extensions: t.host,
        gesture: () => t.host.commands.beginGesture(t.env()),
        scale: () => zoom,
        requestOverlay: () => {},
        editText: () => {},
        setCursor: () => {},
        done: () => {},
      };
      const held = own.drag(toolSession, id, index, at(from.x, from.y));
      held.end(at(from.x + dx / zoom, from.y + dy / zoom));
      const after = t.handles(id)!.points[index]!;
      const f = t.element(id);
      // To within a hundredth of a screen pixel.
      expect(Math.abs((f.pos.x + after.x - from.x) * zoom - dx)).toBeLessThan(0.01);
      expect(Math.abs((f.pos.y + after.y - from.y) * zoom - dy)).toBeLessThan(0.01);
    };
    move(2, 7, -3);
    move(1, 5, 9);
  });
});

// ---------------------------------------------------------------------------

describe("fastened ends", () => {
  const rect = (t: T, x: number, y: number) =>
    t.must<ElementId>(SHAPE_INSERT, { kind: "rect", x, y, w: 100, h: 60 });

  it("fastens an arrow drawn from one element to another, and follows with its bend, in one undo step", () => {
    const t = setup();
    const a = rect(t, 0, 0);
    const b = rect(t, 400, 0);
    drag(t.tool("galatsa.shape/sweep"), { x: 50, y: 30 }, { x: 450, y: 30 });
    const id = t.services.state.selection[0]!;
    expect(t.element(id).data).toMatchObject({ fromEl: a, toEl: b });
    expect(t.element(id).refs).toEqual([a, b].sort());
    let [from, to] = t.points(id);
    expect(from!.x).toBeCloseTo(100, 6);
    expect(to!.x).toBeCloseTo(400, 6);
    expect(t.element(id).size!.h).toBeCloseTo(60, 6);
    const steps = t.undo.undoStack.length;
    t.must(BASICS.move, { ids: [b], dx: 300, dy: 0 });
    expect(t.undo.undoStack).toHaveLength(steps + 1);
    [from, to] = t.points(id);
    expect(from!.x).toBeCloseTo(100, 6);
    expect(to!.x).toBeCloseTo(700, 6);
    // Twice as long, twice as deep.
    expect(t.element(id).size!.h).toBeCloseTo(120, 6);
    t.undo.undo();
    expect(t.points(id)[1]!.x).toBeCloseTo(400, 6);
  });

  it("bends again when its ends have stood on the same point", () => {
    const t = setup();
    drag(t.tool("galatsa.shape/sweep"), { x: 0, y: 100 }, { x: 200, y: 100 });
    const id = t.services.state.selection[0]!;
    t.must(SHAPE_MOVE_END, { id, end: 1, x: 0, y: 100, to: null });
    t.must(SHAPE_MOVE_END, { id, end: 1, x: 100, y: 100, to: null });
    expect(t.element(id).size!.w).toBeCloseTo(100, 6);
    expect(t.element(id).size!.h).toBeCloseTo(20, 6);
  });

  it("writes nothing when the line and both its elements move together, and lets go when it is moved alone", () => {
    const t = setup();
    const a = rect(t, 0, 0);
    const b = rect(t, 400, 0);
    drag(t.tool("galatsa.shape/front"), { x: 50, y: 30 }, { x: 450, y: 30 });
    const id = t.services.state.selection[0]!;
    const before = t.element(id).data;
    t.must(BASICS.move, { ids: [a, b, id], dx: 10, dy: 10 });
    expect(t.element(id).data).toEqual(before);
    t.must(BASICS.move, { ids: [id], dx: 0, dy: 200 });
    expect(t.element(id).data).toMatchObject({ fromEl: null, toEl: null });
    expect(t.element(id).refs).toEqual([]);
  });

  it("lets go of an end that is moved off with the point tool", () => {
    const t = setup();
    const a = rect(t, 0, 0);
    drag(t.tool("galatsa.shape/front"), { x: 50, y: 30 }, { x: 450, y: 30 });
    const id = t.services.state.selection[0]!;
    expect(t.element(id).data["fromEl"]).toBe(a);
    t.must(SHAPE_SET_NODES, { id, nodes: course({ x: 60, y: 80 }, { x: 350, y: 0 }) });
    expect(t.element(id).data["fromEl"]).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe("changing the kind", () => {
  const kindOf = (t: T, id: ElementId, value: string) =>
    t.must(SHAPE_SET, { ids: [id], key: "kind", value });

  it("keeps a line's ends: a curved arrow bends between them, a front goes straight, and back", () => {
    const t = setup();
    const id = t.must<ElementId>(SHAPE_INSERT, {
      kind: "line",
      x: 0,
      y: 50,
      w: 200,
      h: 0,
    });
    kindOf(t, id, "sweep");
    expect(t.element(id).size!.h).toBeCloseTo(40, 6);
    expect(t.points(id)[1]!.x).toBeCloseTo(200, 6);
    kindOf(t, id, "line");
    expect(t.element(id).size).toEqual({ w: 200, h: 0 });
    expect(t.element(id).data).not.toHaveProperty(NODES_KEY);
    kindOf(t, id, "front");
    expect(t.points(id)).toEqual([
      { x: 0, y: 50 },
      { x: 200, y: 50 },
    ]);
    // A rectangle gets a square as long as the line.
    kindOf(t, id, "rect");
    expect(t.element(id).size).toEqual({ w: 200, h: 200 });
  });

  it("gives a line straight down that becomes a box a square too", () => {
    const t = setup();
    drag(t.tool("galatsa.shape/front"), { x: 50, y: 0 }, { x: 50, y: 80 });
    const id = t.services.state.selection[0]!;
    expect(t.element(id).size).toEqual({ w: 0, h: 80 });
    kindOf(t, id, "ellipse");
    expect(t.element(id).size).toEqual({ w: 80, h: 80 });
    expect(t.element(id).pos).toMatchObject({ x: 10, y: 0 });
  });

  it("keeps the points between a curved arrow, a front line and a line drawn with the pen", () => {
    const t = setup();
    const nodes = course(
      { x: 0, y: 1 },
      { x: 0.5, y: 0, in: { x: 0.3, y: 0 }, out: { x: 0.7, y: 0 } },
      { x: 1, y: 1 },
    );
    const id = insert(t, "path", nodes, { x: 30, y: 40, w: 200, h: 100 });
    const before = t.points(id);
    for (const kind of ["front", "sweep", "front"]) {
      kindOf(t, id, kind);
      t.points(id).forEach((p, i) => {
        expect(p.x).toBeCloseTo(before[i]!.x, 6);
        expect(p.y).toBeCloseTo(before[i]!.y, 6);
      });
    }
    expect(t.element(id).data).not.toHaveProperty("join");
    // A closed shape is opened, along its outline.
    const square = t.must<ElementId>(SHAPE_INSERT, {
      kind: "rect",
      x: 0,
      y: 0,
      w: 50,
      h: 50,
    });
    t.must(SHAPE_TO_PATH, { ids: [square] });
    kindOf(t, square, "front");
    expect(t.points(square)).toHaveLength(4);
    shapeView.read(t.element(square).data, 1, (p) => expect.fail(p));
  });

  it("draws a box that becomes a curved arrow as a bow that fills it", () => {
    const t = setup();
    const id = t.must<ElementId>(SHAPE_INSERT, {
      kind: "rect",
      x: 0,
      y: 0,
      w: 90,
      h: 50,
    });
    kindOf(t, id, "sweep");
    expect(t.element(id).size).toEqual({ w: 90, h: 50 });
    expect(t.points(id)[0]).toMatchObject({ x: 0, y: 50 });
  });
});

describe("kept in the library and put in again", () => {
  it.each(KINDS)("%s is the same shape from a copy of its data", (kind) => {
    const t = setup();
    const id = insert(
      t,
      kind,
      course({ x: 0, y: 1 }, { x: 0.3, y: 0 }, { x: 1, y: 0.5 }),
    );
    const kept = t.element(id);
    const other = setup();
    const again = other.add({
      type: kept.type,
      x: 5,
      y: 5,
      size: kept.size!,
      data: JSON.parse(JSON.stringify(kept.data)) as ElementData,
    });
    shapeView.read(other.element(again).data, 1, (p) => expect.fail(p));
    expect(other.model(again)).toEqual(t.model(id));
  });
});
