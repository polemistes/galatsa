// SPDX-License-Identifier: GPL-3.0-or-later

// Free shapes (docs/adr/0053): the four standing tests for the new data key
// `nodes` (a total reader, two users at once, a copy to share without what
// was removed; saving and opening is in packages/format), converting every
// kind to a free shape without changing how it looks, the commands that
// change points (each one undo step, the box fitted so what did not move
// stays put), the point tool and the pen tool, and exactness at zoom 2^20 in
// a frame far from the root.

import {
  FRAME_TYPE,
  type ElementData,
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
import { textExtension } from "@galatsa/extension-text";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { recorded } from "./draw.ts";
import { flatten, insideFill, outlineDistance, type Polyline } from "./geometry.ts";
import {
  MAX_POINTS,
  NODES_KEY,
  nodesExtent,
  readNodes,
  shapeAsPoints,
  SHAPE_CLOSE_PATH,
  SHAPE_INSERT,
  SHAPE_KINDS,
  SHAPE_OPEN_PATH,
  SHAPE_PEN_TOOL,
  SHAPE_POINT_TOOL,
  SHAPE_SET,
  SHAPE_SET_NODES,
  SHAPE_TO_PATH,
  SHAPE_TYPE,
  shapeExtension,
  shapeGallery,
  shapeKinds,
  shapeView,
  strokeEndsOf,
  type PathNodes,
  type ShapeModel,
} from "./index.ts";

function setup(doc = new Y.Doc(), init = true) {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  const problems = host.load([basicsExtension, textExtension, shapeExtension]);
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
  /** Adds an element outside the undo history, as a document opened with it would have. */
  const add = (init: Parameters<typeof addElement>[1]): ElementId => {
    const id = addElement(doc, init);
    undo.clear();
    return id;
  };
  const model = (id: ElementId): ShapeModel =>
    shapeView.read(element(id).data, 1, () => {});
  const nodes = (id: ElementId) => model(id).params[NODES_KEY] as PathNodes;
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
    nodes,
    tool,
    done: () => done,
  };
}

type Setup = ReturnType<typeof setup>;

const NO_KEYS = { shift: false, alt: false, ctrl: false, meta: false, mod: false };

/** A pointer at a point of root space, at the camera's zoom (screen = world × zoom). */
function pointer(
  t: Setup,
  x: number,
  y: number,
  options: { shift?: boolean; alt?: boolean; local?: ToolPointerEvent["local"] } = {},
): ToolPointerEvent {
  const zoom = t.services.state.camera.zoom;
  return {
    screen: { x: x * zoom, y: y * zoom },
    world: { x, y },
    ...(options.local ? { local: options.local } : {}),
    pointerType: "mouse",
    button: 0,
    pressure: 0.5,
    modifiers: { ...NO_KEYS, shift: options.shift ?? false, alt: options.alt ?? false },
  };
}

function key(k: string, mod = false) {
  return { key: k, modifiers: { ...NO_KEYS, mod }, repeat: false };
}

/** A free shape in the root, its box (x, y, w, h), turned by `rot`. */
function addPath(
  t: Setup,
  nodes: unknown,
  box = { x: 100, y: 100, w: 100, h: 100 },
  rot = 0,
  parent: ElementId | null = null,
): ElementId {
  return t.add({
    type: SHAPE_TYPE,
    x: box.x,
    y: box.y,
    size: { w: box.w, h: box.h },
    rot,
    ...(parent !== null ? { parent } : {}),
    data: {
      kind: "path",
      fill: "#93c5fd",
      stroke: "#1e3a8a",
      strokeWidth: 2,
      cornerRadius: 0,
      opacity: 1,
      [NODES_KEY]: nodes as never,
      join: "round",
      cap: "round",
    },
  });
}

const SQUARE = [
  {
    closed: true,
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
  },
];

/** A random number generator with a seed, for repeatable junk. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Random JSON, deep and odd, with values near the right form. */
function junk(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * (depth > 3 ? 5 : 9));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return next() * 4 - 2;
    case 2:
      return [Infinity, NaN, -0, 1e300, 2 ** 21, "1", true][Math.floor(next() * 7)];
    case 3:
      return ["mark", "body", "Bad Role", "__proto__", "", "x"][Math.floor(next() * 6)];
    case 4:
      return next() < 0.5;
    case 5:
      return Array.from({ length: Math.floor(next() * 4) }, () => junk(next, depth + 1));
    case 6:
      return { closed: junk(next, depth + 1), points: junk(next, depth + 1) };
    case 7:
      return {
        x: junk(next, depth + 1),
        y: junk(next, depth + 1),
        in: junk(next, depth + 1),
        out: junk(next, depth + 1),
      };
    default:
      return {
        closed: next() < 0.5,
        points: [junk(next, depth + 1)],
        role: junk(next, depth + 1),
      };
  }
}

describe("the data key nodes", () => {
  it("is read totally: any JSON gives a model and reports, never an error", () => {
    const next = random(7);
    let reported = 0;
    for (let i = 0; i < 3000; i += 1) {
      const value = junk(next);
      const reports: string[] = [];
      let model: ShapeModel | undefined;
      expect(() => {
        model = shapeView.read({ kind: "path", [NODES_KEY]: value as never }, 1, (path) =>
          reports.push(path),
        );
      }).not.toThrow();
      expect(model!.kind).toBe("path");
      // What is drawn is always well formed.
      const drawn = model!.params[NODES_KEY] as PathNodes;
      for (const run of drawn)
        for (const p of run.points) {
          expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
        }
      expect(() =>
        shapeView.draw(model!, createRecordingDrawContext(), { id: "x", w: 50, h: 40 }),
      ).not.toThrow();
      expect(() => shapeView.bounds!(model!, { id: "x", w: 50, h: 40 })).not.toThrow();
      if (reports.length > 0) {
        reported += 1;
        expect(reports).toEqual([NODES_KEY]);
      }
    }
    // Most junk is reported; a missing key and well-formed values are not.
    expect(reported).toBeGreaterThan(1000);
    expect(shapeView.read({ kind: "path" }, 1, () => expect.fail("reported")).kind).toBe(
      "path",
    );
  });

  it("keeps what a later version may write: other keys, other roles, more points than this version draws", () => {
    const value = [
      {
        closed: false,
        role: "glow",
        points: [
          { x: 0, y: 0, weight: 2 },
          { x: 1, y: 1 },
        ],
        extra: 1,
      },
    ];
    const reports: string[] = [];
    const model = shapeView.read({ kind: "path", [NODES_KEY]: value }, 1, (p) =>
      reports.push(p),
    );
    expect(reports).toEqual([]);
    expect(model.params[NODES_KEY]).toEqual([
      {
        closed: false,
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ]);
    const many = [
      {
        closed: false,
        points: Array.from({ length: MAX_POINTS + 5 }, (_, i) => ({
          x: i / MAX_POINTS,
          y: 0,
        })),
      },
    ];
    const read = readNodes(many)!;
    expect(read[0]!.points).toHaveLength(MAX_POINTS);
  });

  it("is merged without loss when two users change a free shape at once: other keys kept, the points whole", () => {
    const a = setup();
    const id = addPath(a, SQUARE);
    const b = setup(forkDoc(a.doc, 2), false);
    // A moves a point, B changes the fill: both are kept.
    a.must(SHAPE_SET_NODES, {
      id,
      nodes: [
        {
          closed: true,
          points: [
            { x: 0, y: 0 },
            { x: 150, y: 0 },
            { x: 100, y: 100 },
            { x: 0, y: 100 },
          ],
        },
      ],
    });
    b.must(SHAPE_SET, { ids: [id], key: "fill", value: "#ff0000" });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    expect(a.model(id).fill).toBe("#ff0000");
    expect(a.element(id).size).toEqual({ w: 150, h: 100 });
    // Both change the points: the copies end alike, with one user's points whole.
    const pa = [
      {
        closed: true,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 50, y: 80 },
        ],
      },
    ];
    const pb = [
      {
        closed: false,
        points: [
          { x: 0, y: 0 },
          { x: 60, y: 60 },
        ],
      },
    ];
    a.must(SHAPE_SET_NODES, { id, nodes: pa });
    b.must(SHAPE_SET_NODES, { id, nodes: pb });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    const runs = a.nodes(id);
    expect(runs).toHaveLength(1);
    expect([3, 2]).toContain(runs[0]!.points.length);
    expect(runs[0]!.closed).toBe(runs[0]!.points.length === 3);
  });

  it("holds no removed point in a copy to share", () => {
    const t = setup();
    const id = addPath(t, [
      {
        closed: true,
        points: [
          { x: 0, y: 0 },
          { x: 0.123456789, y: 0.987654321 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ],
      },
    ]);
    const local = t.nodes(id)[0]!.points.map((p) => ({ x: p.x * 100, y: p.y * 100 }));
    t.must(SHAPE_SET_NODES, {
      id,
      nodes: [{ closed: true, points: [local[0], local[2], local[3]] }],
    });
    expect(JSON.stringify(toSnapshot(t.doc))).not.toContain("123456");
    const copy = independentCopy(t.doc, { purge: true });
    expect(String.fromCharCode(...Y.encodeStateAsUpdate(copy))).not.toContain("123456");
  });

  it("is written only in the form this version writes", () => {
    const t = setup();
    const id = addPath(t, SQUARE);
    const refused = [
      [],
      [{ closed: true, points: [{ x: NaN, y: 0 }] }],
      [{ closed: true, points: [{ x: 0, y: 0 }] }],
      [{ closed: "yes", points: [] }],
      [
        {
          closed: false,
          points: Array.from({ length: MAX_POINTS + 1 }, (_, i) => ({ x: i, y: i % 2 })),
        },
      ],
      "square",
    ];
    for (const nodes of refused)
      expect(
        t.run(SHAPE_SET_NODES, { id, nodes }).ok,
        JSON.stringify(nodes).slice(0, 60),
      ).toBe(false);
    // The field command does not write the points.
    expect(t.run(SHAPE_SET, { ids: [id], key: NODES_KEY, value: SQUARE }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------

/** Polylines of a recorded outline, by part. */
function outlineParts(data: ElementData, box: { w: number; h: number }, dx = 0, dy = 0) {
  const model = shapeView.read(data, 1, () => {});
  const kind = shapeKinds.kinds.get(model.kind)!;
  const parts = recorded(kind, model, box);
  const shift = (lines: readonly Polyline[]): Polyline[] =>
    lines.map((l) => ({
      closed: l.closed,
      points: l.points.map((v, i) => v + (i % 2 === 0 ? dx : dy)),
    }));
  const flat = (p: { ops: never[] } | null) =>
    p === null ? [] : shift(flatten(p.ops, 0.002).lines);
  return {
    model,
    kind,
    body: flat(parts.body as never),
    lines: flat(parts.lines as never),
    marks: flat(parts.marks as never),
  };
}

/** The largest distance from a point of `a` to the outline `b`. */
function reach(a: readonly Polyline[], b: readonly Polyline[]): number {
  let worst = 0;
  for (const line of a)
    for (let i = 0; i < line.points.length; i += 2)
      worst = Math.max(worst, outlineDistance(b, line.points[i]!, line.points[i + 1]!));
  return worst;
}

describe("converting to a free shape", () => {
  const kinds = SHAPE_KINDS.filter((k) => k.kind !== "path");

  it.each(kinds.map((k) => [k.kind, k] as const))(
    "keeps how a %s looks in every gallery case: the same outline, fill and strokes",
    (_name, kind) => {
      for (const c of shapeGallery(shapeKinds, kind).cases) {
        const box = { w: c.w, h: c.h };
        const shape = shapeAsPoints(shapeKinds, c.data, box)!;
        const extent = nodesExtent(shape.nodes)!;
        const t = setup();
        const id = t.add({
          type: SHAPE_TYPE,
          x: 0,
          y: 0,
          size: box,
          rot: c.rot,
          data: c.data,
        });
        t.must(SHAPE_TO_PATH, { ids: [id] });
        const after = t.element(id);
        expect(after.data["kind"], c.name).toBe("path");
        const a = outlineParts(c.data, box);
        const b = outlineParts(after.data, after.size!, extent.x0, extent.y0);
        // Within 3/10 000 of the box (the error of a quarter circle as a cubic
        // curve), and the flattening's: a third of a pixel on a shape 1000 pixels across.
        const tolerance = 3e-4 * Math.max(box.w, box.h) + 0.005;
        const all = (p: typeof a) => [...p.body, ...p.lines];
        expect(reach(all(a), all(b)), `${c.name}: outline`).toBeLessThan(tolerance);
        expect(reach(all(b), all(a)), `${c.name}: outline back`).toBeLessThan(tolerance);
        expect(reach(a.marks, b.marks), `${c.name}: marks`).toBeLessThan(tolerance);
        expect(reach(b.marks, a.marks), `${c.name}: marks back`).toBeLessThan(tolerance);
        // Stroked the same way, filled the same way.
        expect(strokeEndsOf(b.kind, b.model.params), c.name).toEqual(
          strokeEndsOf(a.kind, a.model.params),
        );
        expect(b.model.stroke).toBe(a.model.stroke);
        expect(b.model.strokeWidth).toBe(a.model.strokeWidth);
        const filled = (p: typeof a) =>
          p.kind.closed &&
          p.model.fill !== null &&
          (p.kind.fills?.(p.model.params) ?? true);
        expect(filled(b), c.name).toBe(filled(a));
        if (filled(a)) {
          const next = random(3);
          for (let i = 0; i < 300; i += 1) {
            const x = -20 + next() * (box.w + 40);
            const y = -20 + next() * (box.h + 40);
            if (outlineDistance(a.body, x, y) < 0.05) continue;
            expect(insideFill(b.body, x, y), `${c.name}: inside at ${x}, ${y}`).toBe(
              insideFill(a.body, x, y),
            );
          }
        }
      }
    },
  );

  it("keeps the element and where it is on the canvas, turned, as one undo step", () => {
    const t = setup();
    const id = t.add({
      type: SHAPE_TYPE,
      x: 40,
      y: 60,
      size: { w: 120, h: 80 },
      rot: 0.7,
      data: {
        kind: "speech-bubble",
        fill: "#ffffff",
        stroke: "#000000",
        strokeWidth: 4,
        cornerRadius: 10,
        opacity: 1,
        tailX: 0.2,
        tailY: 1.6,
      },
    });
    /** Where a point of the element's box (local units) is in its parent. */
    const where = (lx: number, ly: number) => {
      const e = t.element(id);
      const c = { x: e.pos.x + e.size!.w / 2, y: e.pos.y + e.size!.h / 2 };
      const dx = lx - e.size!.w / 2;
      const dy = ly - e.size!.h / 2;
      const r = e.rot!;
      return {
        x: c.x + dx * Math.cos(r) - dy * Math.sin(r),
        y: c.y + dx * Math.sin(r) + dy * Math.cos(r),
      };
    };
    // The tail's tip, before: at (0.2, 1.6) of the box.
    const tip = where(0.2 * 120, 1.6 * 80);
    t.must(SHAPE_TO_PATH, { ids: [id] });
    expect(t.undo.undoStack).toHaveLength(1);
    // After: the lowest point of the outline, which is the tip.
    const e = t.element(id);
    const runs = t.nodes(id);
    const lowest = runs[0]!.points.reduce((a, b) => (b.y > a.y ? b : a));
    const moved = where(lowest.x * e.size!.w, lowest.y * e.size!.h);
    expect(moved.x).toBeCloseTo(tip.x, 9);
    expect(moved.y).toBeCloseTo(tip.y, 9);
    const data = t.element(id).data;
    expect(data["kind"]).toBe("path");
    expect(data).not.toHaveProperty("tailX");
    expect(data).not.toHaveProperty("tailY");
    expect(t.element(id).rot).toBeCloseTo(0.7, 12);
    // The tail is inside the new box: the box fits the outline.
    expect(t.element(id).size!.h).toBeGreaterThan(80);
    // A second time is not offered.
    expect(t.run(SHAPE_TO_PATH, { ids: [id] }).ok).toBe(false);
    t.undo.undo();
    expect(t.element(id).data["kind"]).toBe("speech-bubble");
  });

  it("is what choosing the free shape in the Shape field does", () => {
    const t = setup();
    const id = t.add({
      type: SHAPE_TYPE,
      x: 0,
      y: 0,
      size: { w: 50, h: 50 },
      data: { kind: "ellipse" },
    });
    t.must(SHAPE_SET, { ids: [id], key: "kind", value: "path" });
    const runs = t.nodes(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.closed).toBe(true);
    expect(runs[0]!.points).toHaveLength(4);
    // And back: another kind drops the points.
    t.must(SHAPE_SET, { ids: [id], key: "kind", value: "rect" });
    expect(t.element(id).data).not.toHaveProperty(NODES_KEY);
  });

  it("is offered from the properties panel and the command search only where it can be done", () => {
    const t = setup();
    const rect = t.add({
      type: SHAPE_TYPE,
      x: 0,
      y: 0,
      size: { w: 50, h: 50 },
      data: { kind: "rect" },
    });
    const free = addPath(t, SQUARE);
    t.services.selection.set([free]);
    expect(t.host.commands.isVisible(SHAPE_TO_PATH, t.env())).toBe(false);
    t.services.selection.set([rect]);
    expect(t.host.commands.isVisible(SHAPE_TO_PATH, t.env())).toBe(true);
    expect(t.host.elementType(SHAPE_TYPE)!.editing!.actions).toContain(SHAPE_TO_PATH);
  });
});

// ---------------------------------------------------------------------------

describe("changing points", () => {
  it("fits the box and keeps what did not move where it was, in a turned box", () => {
    const t = setup();
    const id = addPath(t, SQUARE, { x: 100, y: 100, w: 100, h: 100 }, Math.PI / 6);
    const world = (lx: number, ly: number) => {
      const e = t.element(id);
      const c = { x: e.pos.x + e.size!.w / 2, y: e.pos.y + e.size!.h / 2 };
      const dx = lx - e.size!.w / 2;
      const dy = ly - e.size!.h / 2;
      const r = e.rot!;
      return {
        x: c.x + dx * Math.cos(r) - dy * Math.sin(r),
        y: c.y + dx * Math.sin(r) + dy * Math.cos(r),
      };
    };
    const corner = world(0, 0);
    // The far corner pulled out to (150, 130) in the box's units.
    t.must(SHAPE_SET_NODES, {
      id,
      nodes: [
        {
          closed: true,
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 150, y: 130 },
            { x: 0, y: 100 },
          ],
        },
      ],
    });
    expect(t.undo.undoStack).toHaveLength(1);
    expect(t.element(id).size).toEqual({ w: 150, h: 130 });
    const moved = world(0, 0);
    expect(moved.x).toBeCloseTo(corner.x, 9);
    expect(moved.y).toBeCloseTo(corner.y, 9);
    expect(t.nodes(id)[0]!.points[2]).toEqual({ x: 1, y: 1 });
  });

  it("closes and opens a shape, one undo step each, only where there is something to do", () => {
    const t = setup();
    const id = addPath(t, [
      {
        closed: false,
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ]);
    expect(t.run(SHAPE_OPEN_PATH, { ids: [id] }).ok).toBe(false);
    t.must(SHAPE_CLOSE_PATH, { ids: [id] });
    expect(t.nodes(id)[0]!.closed).toBe(true);
    expect(t.run(SHAPE_CLOSE_PATH, { ids: [id] }).ok).toBe(false);
    t.must(SHAPE_OPEN_PATH, { ids: [id] });
    expect(t.nodes(id)[0]!.closed).toBe(false);
    expect(t.undo.undoStack).toHaveLength(2);
  });

  it("leaves alone points a later version wrote with more than this version understands", () => {
    const later = [
      {
        closed: false,
        role: "glow",
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ];
    const t = setup();
    const id = addPath(t, later);
    const before = JSON.parse(JSON.stringify(t.element(id).data)) as unknown;
    expect(t.run(SHAPE_CLOSE_PATH, { ids: [id] }).ok).toBe(false);
    expect(
      t.run(SHAPE_SET_NODES, {
        id,
        nodes: [
          {
            closed: true,
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 50 },
            ],
          },
        ],
      }).ok,
    ).toBe(false);
    // The point tool does not take it up, nor does a press on a point change it.
    t.services.selection.set([id]);
    const tool = t.tool(SHAPE_POINT_TOOL);
    tool.pointerDown!(pointer(t, 100, 100));
    tool.pointerMove!(pointer(t, 130, 130));
    tool.pointerUp!(pointer(t, 130, 130));
    expect(t.element(id).data).toEqual(before);
    expect(t.undo.undoStack).toHaveLength(0);
  });

  it("draws open runs stroked only, closed runs filled, marks in the outline colour", () => {
    const t = setup();
    const id = addPath(t, [
      {
        closed: false,
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ],
      },
      {
        closed: true,
        points: [
          { x: 0, y: 0.5 },
          { x: 1, y: 0.5 },
          { x: 0.5, y: 1 },
        ],
      },
      {
        closed: true,
        role: "mark",
        points: [
          { x: 0, y: 1 },
          { x: 0.1, y: 1 },
          { x: 0, y: 0.9 },
        ],
      },
    ]);
    const ctx = createRecordingDrawContext();
    shapeView.draw(t.model(id), ctx, { id, w: 100, h: 100 });
    const ops = ctx.calls.map((c) => c.op);
    expect(ops.filter((o) => o === "fill")).toHaveLength(2);
    expect(ops.filter((o) => o === "stroke")).toHaveLength(2);
    // A free shape of open runs only has nothing to fill: no fill field.
    const open = addPath(t, [
      {
        closed: false,
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ]);
    const fill = t.host.properties(SHAPE_TYPE, "advanced").find((f) => f.key === "fill")!;
    expect(fill.applies!(t.model(open))).toBe(false);
    expect(fill.applies!(t.model(id))).toBe(true);
  });

  it("survives being kept in the library and put in again (a copy of its data)", () => {
    const t = setup();
    const nodes = [
      {
        closed: true,
        points: [
          { x: 0, y: 0, out: { x: 0.5, y: -0.2 } },
          { x: 1, y: 0, in: { x: 0.8, y: -0.2 } },
          { x: 0.5, y: 1 },
        ],
      },
    ];
    const id = addPath(t, nodes);
    const fragment = toSnapshot(t.doc).elements[id] as ExtensionElement;
    const copy = setup();
    const again = copy.add({
      type: fragment.type,
      x: 0,
      y: 0,
      size: fragment.size!,
      data: fragment.data,
    });
    expect(copy.nodes(again)).toEqual(t.nodes(id));
    let clean = true;
    shapeView.read(copy.element(again).data, 1, () => (clean = false));
    expect(clean).toBe(true);
  });

  it("inserts a free shape with its points, checked", () => {
    const t = setup();
    const id = t.must<ElementId>(SHAPE_INSERT, {
      kind: "path",
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      params: { [NODES_KEY]: SQUARE },
    });
    expect(t.nodes(id)).toEqual(SQUARE);
    expect(
      t.run(SHAPE_INSERT, {
        kind: "path",
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        params: { [NODES_KEY]: [] },
      }).ok,
    ).toBe(false);
    expect(
      t.run(SHAPE_INSERT, {
        kind: "rect",
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        params: { [NODES_KEY]: SQUARE },
      }).ok,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe("the point tool", () => {
  /** A free shape square at (100, 100), 100 across, selected, and the point tool on it. */
  function editing(nodes: unknown = SQUARE) {
    const t = setup();
    const id = addPath(t, nodes);
    t.services.selection.set([id]);
    const tool = t.tool(SHAPE_POINT_TOOL);
    return { t, id, tool };
  }

  it("moves a point with a drag: a preview, then one undo step", () => {
    const { t, id, tool } = editing();
    tool.pointerDown!(pointer(t, 200, 200));
    tool.pointerMove!(pointer(t, 230, 210));
    expect(t.undo.undoStack).toHaveLength(0);
    expect(t.services.state.preview).not.toBeNull();
    tool.pointerUp!(pointer(t, 230, 210));
    expect(t.undo.undoStack).toHaveLength(1);
    expect(t.element(id).size).toEqual({ w: 130, h: 110 });
    expect(t.element(id).pos).toMatchObject({ x: 100, y: 100 });
  });

  it("puts a point on an edge with a click, without changing the outline", () => {
    const { t, id, tool } = editing([
      {
        closed: true,
        points: [
          { x: 0, y: 1, out: { x: 0, y: 0 } },
          { x: 1, y: 1, in: { x: 1, y: 0 } },
        ],
      },
    ]);
    const before = outlineParts(t.element(id).data, t.element(id).size!);
    // The curve's top is at y = 100 + 25 (3/4 of the way up from the bottom at 200).
    tool.pointerDown!(pointer(t, 150, 125));
    tool.pointerUp!(pointer(t, 150, 125));
    expect(t.undo.undoStack).toHaveLength(1);
    expect(t.nodes(id)[0]!.points).toHaveLength(3);
    const e = t.element(id);
    const after = outlineParts(e.data, e.size!, e.pos.x - 100, e.pos.y - 100);
    expect(reach(after.body, before.body)).toBeLessThan(0.01);
    expect(reach(before.body, after.body)).toBeLessThan(0.01);
  });

  it("makes a point smooth and a corner again with a double click, one step each", () => {
    const { t, id, tool } = editing();
    tool.pointerDown!(pointer(t, 200, 100));
    tool.pointerUp!(pointer(t, 200, 100));
    tool.pointerDown!(pointer(t, 200, 100));
    tool.pointerUp!(pointer(t, 200, 100));
    expect(t.undo.undoStack).toHaveLength(1);
    const p = t.nodes(id)[0]!.points[1]!;
    expect(p.in).toBeDefined();
    expect(p.out).toBeDefined();
    // Wait out the double click, then twice again.
    const later = Date.now() + 1000;
    const now = Date.now;
    Date.now = () => later;
    try {
      const e = t.element(id);
      const at = { x: e.pos.x + p.x * e.size!.w, y: e.pos.y + p.y * e.size!.h };
      tool.pointerDown!(pointer(t, at.x, at.y));
      tool.pointerUp!(pointer(t, at.x, at.y));
      tool.pointerDown!(pointer(t, at.x, at.y));
      tool.pointerUp!(pointer(t, at.x, at.y));
    } finally {
      Date.now = now;
    }
    expect(t.undo.undoStack).toHaveLength(2);
    const q = t.nodes(id)[0]!.points[1]!;
    expect(q.in).toBeUndefined();
    expect(q.out).toBeUndefined();
  });

  it("turns the other handle of a smooth point with the one dragged, and not with Alt", () => {
    const { t, id, tool } = editing([
      {
        closed: false,
        points: [
          { x: 0, y: 1 },
          { x: 0.5, y: 0.5, in: { x: 0.25, y: 0.5 }, out: { x: 0.75, y: 0.5 } },
          { x: 1, y: 1 },
        ],
      },
    ]);
    // Pick the middle point, then drag its handle out up.
    tool.pointerDown!(pointer(t, 150, 150));
    tool.pointerUp!(pointer(t, 150, 150));
    const e = t.element(id);
    const handle = { x: e.pos.x + 0.75 * e.size!.w, y: e.pos.y + 0.5 * e.size!.h };
    const now = Date.now;
    Date.now = () => now() + 1000;
    try {
      tool.pointerDown!(pointer(t, handle.x, handle.y));
      tool.pointerMove!(pointer(t, handle.x, handle.y - 25));
      tool.pointerUp!(pointer(t, handle.x, handle.y - 25));
    } finally {
      Date.now = now;
    }
    expect(t.undo.undoStack).toHaveLength(1);
    const local = (q: { x: number; y: number }) => {
      const f = t.element(id);
      return { x: f.pos.x + q.x * f.size!.w, y: f.pos.y + q.y * f.size!.h };
    };
    const p = t.nodes(id)[0]!.points[1]!;
    const at = local(p);
    const inn = local(p.in!);
    const out = local(p.out!);
    // Opposite ways, the other handle as long as before (25).
    expect(Math.hypot(inn.x - at.x, inn.y - at.y)).toBeCloseTo(25, 6);
    const cross = (inn.x - at.x) * (out.y - at.y) - (inn.y - at.y) * (out.x - at.x);
    expect(Math.abs(cross)).toBeLessThan(1e-6);
  });

  it("removes the picked points with Delete, and the shape with its last points", () => {
    const { t, id, tool } = editing();
    tool.pointerDown!(pointer(t, 200, 200));
    tool.pointerUp!(pointer(t, 200, 200));
    expect(tool.keyDown!(key("Delete"))).toBe(true);
    expect(t.undo.undoStack).toHaveLength(1);
    expect(t.nodes(id)[0]!.points).toHaveLength(3);
    expect(tool.keyDown!(key("a", true))).toBe(true);
    expect(tool.keyDown!(key("Backspace"))).toBe(true);
    expect(t.undo.undoStack).toHaveLength(2);
    expect(t.element(id).deleted).toBeTruthy();
    expect(t.done()).toBe(1);
  });

  it("makes a selected shape of another kind a free shape when picked, one undo step", () => {
    const t = setup();
    const id = t.add({
      type: SHAPE_TYPE,
      x: 0,
      y: 0,
      size: { w: 60, h: 40 },
      data: { kind: "rect" },
    });
    t.services.selection.set([id]);
    t.tool(SHAPE_POINT_TOOL);
    expect(t.element(id).data["kind"]).toBe("path");
    expect(t.undo.undoStack).toHaveLength(1);
  });

  it("is opened by a double click on a free shape, and not on another kind", () => {
    const t = setup();
    const free = addPath(t, SQUARE);
    const rect = t.add({
      type: SHAPE_TYPE,
      x: 0,
      y: 0,
      size: { w: 60, h: 40 },
      data: { kind: "rect" },
    });
    const editing = t.host.elementType(SHAPE_TYPE)!.editing!;
    expect(editing.openTool!(t.model(free) as never)).toBe(SHAPE_POINT_TOOL);
    expect(editing.openTool!(t.model(rect) as never)).toBeNull();
  });

  it("moves points exactly at zoom 2^20 in a frame far from the root", () => {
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
    // A shape a few hundred pixels across on screen, deep in the frame.
    const s = 2 ** -12;
    const id = addPath(t, SQUARE, { x: 0.25, y: 0.25, w: s, h: s }, 0, frame);
    t.services.selection.set([id]);
    t.services.state.camera = { space: frame, cx: 0.25, cy: 0.25, zoom };
    const tool = t.tool(SHAPE_POINT_TOOL);
    /** A pointer at a point of the frame's space; the world position is as far off as root space is there. */
    const at = (x: number, y: number) => ({
      screen: { x: x * zoom, y: y * zoom },
      world: { x: far + x, y: far + y },
      local: { space: frame, x, y },
      pointerType: "mouse" as const,
      button: 0,
      pressure: 0.5,
      modifiers: NO_KEYS,
    });
    const corner = 0.25 + s;
    // Move the far corner by 7 screen pixels right and 3 down.
    tool.pointerDown!(at(corner, corner));
    tool.pointerMove!(at(corner + 7 / zoom, corner + 3 / zoom));
    tool.pointerUp!(at(corner + 7 / zoom, corner + 3 / zoom));
    expect(t.undo.undoStack).toHaveLength(1);
    const e = t.element(id);
    // To within a hundredth of a screen pixel.
    expect(Math.abs((e.size!.w - s) * zoom - 7)).toBeLessThan(0.01);
    expect(Math.abs((e.size!.h - s) * zoom - 3)).toBeLessThan(0.01);
    expect(Math.abs((e.pos.x - 0.25) * zoom)).toBeLessThan(0.01);
  });
});

// ---------------------------------------------------------------------------

describe("the pen tool", () => {
  it("draws corners with clicks and a curve with a drag, and closes on the first point: one undo step", () => {
    const t = setup();
    const pen = t.tool(SHAPE_PEN_TOOL);
    pen.pointerDown!(pointer(t, 100, 100));
    pen.pointerUp!(pointer(t, 100, 100));
    pen.pointerDown!(pointer(t, 200, 100));
    pen.pointerMove!(pointer(t, 220, 140));
    pen.pointerUp!(pointer(t, 220, 140));
    pen.pointerDown!(pointer(t, 150, 200));
    pen.pointerUp!(pointer(t, 150, 200));
    const overlay = createRecordingDrawContext();
    pen.drawOverlay!(overlay);
    expect(overlay.calls.length).toBeGreaterThan(0);
    expect(t.undo.undoStack).toHaveLength(0);
    pen.pointerDown!(pointer(t, 101, 101));
    expect(t.undo.undoStack).toHaveLength(1);
    expect(t.done()).toBe(1);
    const id = t.services.state.selection[0]!;
    const runs = t.nodes(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.closed).toBe(true);
    expect(runs[0]!.points).toHaveLength(3);
    expect(runs[0]!.points[0]!.in).toBeUndefined();
    expect(runs[0]!.points[1]!.out).toBeDefined();
    expect(runs[0]!.points[1]!.in).toBeDefined();
  });

  it("finishes an open shape with Enter or a click on the last point, and drops it with Escape", () => {
    const t = setup();
    let pen = t.tool(SHAPE_PEN_TOOL);
    for (const [x, y] of [
      [0, 0],
      [50, 0],
      [50, 50],
    ] as const) {
      pen.pointerDown!(pointer(t, x, y));
      pen.pointerUp!(pointer(t, x, y));
    }
    expect(pen.keyDown!(key("Backspace"))).toBe(true);
    expect(pen.keyDown!(key("Enter"))).toBe(true);
    const id = t.services.state.selection[0]!;
    expect(t.nodes(id)[0]).toMatchObject({ closed: false });
    expect(t.nodes(id)[0]!.points).toHaveLength(2);
    expect(t.element(id).size).toEqual({ w: 50, h: 0 });
    pen = t.tool(SHAPE_PEN_TOOL);
    pen.pointerDown!(pointer(t, 0, 0));
    pen.pointerUp!(pointer(t, 0, 0));
    pen.pointerDown!(pointer(t, 30, 30));
    pen.pointerUp!(pointer(t, 30, 30));
    expect(pen.keyDown!(key("Escape"))).toBe(true);
    expect(t.undo.undoStack).toHaveLength(1);
  });
});
