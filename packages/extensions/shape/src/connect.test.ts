// SPDX-License-Identifier: GPL-3.0-or-later

// Lines whose ends are fastened to elements (docs/adr/0063): the reader of
// the four keys, references, the work that ends every command, the command
// that moves an end, the drawing tool, copying, deleting, undo, two copies
// merged, and a long run of random commands on fastened elements, their
// groups and frames, after each of which (and after undo and redo) every
// end stands on its fastening point.

import {
  FRAME_TYPE,
  Resolver,
  type ElementId,
  type ExtensionElement,
  type Point,
} from "@galatsa/core";
import {
  addElement,
  createUndoManager,
  resizeElement,
  initDocument,
  syncDocs,
  toSnapshot,
  yLookup,
} from "@galatsa/core/ydoc";
import { BASICS, basicsExtension } from "@galatsa/extension-basics";
import {
  EditorHost,
  type CommandEnvironment,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { startSelectTool } from "@galatsa/extension-select";
import { textExtension } from "@galatsa/extension-text";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  boxesOf,
  endsNow,
  lineState,
  resolveEnds,
  fastenPoint,
  type PlacedBox,
} from "./connect.ts";
import { fastenings } from "./kinds/ends.ts";
import {
  SHAPE_INSERT,
  SHAPE_MOVE_END,
  SHAPE_SET,
  SHAPE_TYPE,
  shapeExtension,
  shapeView,
  shapeViewParts,
} from "./index.ts";

function setup(other?: Y.Doc) {
  const doc = other ?? new Y.Doc();
  if (other === undefined) initDocument(doc);
  const undo = createUndoManager(doc);
  const host = new EditorHost();
  const problems = host.load([basicsExtension, textExtension, shapeExtension]);
  const services = createTestServices(doc, { mode: "advanced" });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = <R = unknown>(id: string, args?: unknown) =>
    host.commands.execute<R>(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = run<R>(id, args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const element = (id: ElementId) => toSnapshot(doc).elements[id] as ExtensionElement;
  const rect = (x: number, y: number, w = 100, h = 60, parent: ElementId | null = null) =>
    must<ElementId>(SHAPE_INSERT, { kind: "rect", x, y, w, h, parent });
  const line = (
    kind: string,
    from: ElementId | null,
    to: ElementId | null,
    extra: Record<string, unknown> = {},
    parent: ElementId | null = null,
  ) =>
    must<ElementId>(SHAPE_INSERT, {
      kind,
      x: 0,
      y: 0,
      w: 10,
      h: 0,
      parent,
      params: {
        ...(from !== null ? { fromEl: from } : {}),
        ...(to !== null ? { toEl: to } : {}),
        ...extra,
      },
    });
  return { doc, undo, host, problems, services, env, run, must, element, rect, line };
}

type T = ReturnType<typeof setup>;

const resolver = (t: T) => new Resolver(yLookup(t.doc));

/** Where a line's ends are now, in its parent space. */
function ends(t: T, id: ElementId): [Point, Point] {
  const line = lineState(t.env(), resolver(t), shapeViewParts.table, id)!;
  return endsNow(line.kind, line.model, line.box);
}

/**
 * The ends of every line with a fastened end whose element is there, and
 * where they should stand: [where they are, where their fastenings say].
 */
function misplaced(t: T): string[] {
  const out: string[] = [];
  const r = resolver(t);
  for (const [id, el] of Object.entries(toSnapshot(t.doc).elements)) {
    if (el.type !== SHAPE_TYPE || r.isGone(id)) continue;
    const line = lineState(t.env(), r, shapeViewParts.table, id);
    if (line === undefined) continue;
    const fast = fastenings(line.model.params);
    if (fast[0] === null && fast[1] === null) continue;
    const boxes = boxesOf(t.env(), r, shapeViewParts.table, line, fast);
    const now = endsNow(line.kind, line.model, line.box);
    const want = resolveEnds(now, fast, boxes).points;
    const size = Math.max(line.box.w, line.box.h, 1e-300);
    for (const e of [0, 1] as const) {
      if (fast[e] === null || boxes[e] === undefined) continue;
      const d = Math.hypot(now[e].x - want[e].x, now[e].y - want[e].y);
      if (d > size * 1e-9 + 1e-9 * Math.max(Math.abs(want[e].x), Math.abs(want[e].y)))
        out.push(
          `${id} end ${e}: at ${JSON.stringify(now[e])}, should be ${JSON.stringify(want[e])}`,
        );
    }
  }
  return out;
}

const close = (a: Point, b: Point, tol = 1e-9) => {
  expect(a.x).toBeCloseTo(b.x, -Math.log10(tol));
  expect(a.y).toBeCloseTo(b.y, -Math.log10(tol));
};

describe("the reader of the fastenings", () => {
  const read = (data: Record<string, unknown>) => {
    const reports: string[] = [];
    const model = shapeView.read({ kind: "line", ...data } as never, 1, (p, problem) =>
      reports.push(`${p}: ${problem}`),
    );
    return { model, reports };
  };

  it("reads ids and points, and null for none", () => {
    const { model, reports } = read({
      fromEl: "a1",
      toEl: null,
      fromAt: [0.5, 0],
      toAt: null,
    });
    expect(reports).toEqual([]);
    expect(model.params).toMatchObject({
      fromEl: "a1",
      toEl: null,
      fromAt: [0.5, 0],
      toAt: null,
    });
  });

  it("never throws, whatever the data holds: only defaults and reports", () => {
    const values: unknown[] = [
      undefined,
      null,
      true,
      0,
      -1,
      NaN,
      Infinity,
      "",
      "__proto__",
      "x".repeat(65),
      "ok-id_9",
      [],
      [1],
      [1, 2, 3],
      ["a", "b"],
      [NaN, 0],
      [1e300, -1e300],
      {},
      { 0: 1, 1: 2 },
      [[0, 0]],
    ];
    for (const key of ["fromEl", "toEl", "fromAt", "toAt", "start", "route", "mid"])
      for (const value of values)
        for (const kind of ["line", "arrow", "elbow", "rect"]) {
          const data = value === undefined ? { kind } : { kind, [key]: value };
          expect(() => shapeView.read(data as never, 1, () => {})).not.toThrow();
        }
    // A point far outside the box is kept, drawn at the reach.
    expect(read({ fromAt: [1e300, -1e300] }).model.params["fromAt"]).toEqual([4, -4]);
    expect(read({ fromEl: "__proto__" }).reports).toEqual(["fromEl: is not of its form"]);
  });
});

describe("fastening points", () => {
  const box: PlacedBox = { x: 0, y: 0, w: 100, h: 50, rot: 0 };

  it("takes the middle of the side that faces the other end", () => {
    expect(fastenPoint(box, null, { x: 500, y: 30 })).toEqual({
      point: { x: 100, y: 25 },
      leaving: "h",
    });
    expect(fastenPoint(box, null, { x: -500, y: 30 }).point).toEqual({ x: 0, y: 25 });
    expect(fastenPoint(box, null, { x: 60, y: 400 })).toEqual({
      point: { x: 50, y: 50 },
      leaving: "v",
    });
    expect(fastenPoint(box, null, { x: 40, y: -400 }).point).toEqual({ x: 50, y: 0 });
  });

  it("takes a given point of the box, turned with it", () => {
    const turned: PlacedBox = { ...box, rot: Math.PI / 2 };
    const p = fastenPoint(turned, [1, 0.5], { x: 0, y: 0 }).point;
    close(p, { x: 50, y: 75 });
  });
});

describe("a line drawn between two elements", () => {
  it("stands on both, lists them in its references, and follows each when it moves, in the same undo step", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 50);
    const l = t.line("arrow", a, b);
    expect(t.element(l).refs).toEqual([a, b].sort());
    // From the right side of a to the left side of b.
    let [s, e] = ends(t, l);
    close(s, { x: 100, y: 30 });
    close(e, { x: 400, y: 80 });
    const depth = t.undo.undoStack.length;
    t.must(BASICS.move, { ids: [b], dx: 50, dy: 100 });
    [s, e] = ends(t, l);
    close(s, { x: 100, y: 30 });
    close(e, { x: 450, y: 180 });
    expect(t.undo.undoStack.length).toBe(depth + 1);
    // One undo takes back the move and the line.
    t.undo.undo();
    close(ends(t, l)[1], { x: 400, y: 80 });
    expect(t.element(b).pos.x).toBe(400);
    t.undo.redo();
    close(ends(t, l)[1], { x: 450, y: 180 });
    // Further down, the ends turn to the sides that face each other.
    t.must(BASICS.move, { ids: [b], dx: 0, dy: 400 });
    [s, e] = ends(t, l);
    close(s, { x: 50, y: 60 });
    close(e, { x: 500, y: 550 });
    expect(misplaced(t)).toEqual([]);
  });

  it("writes nothing when the line moves with both elements", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 200);
    const l = t.line("line", a, b);
    const before = ends(t, l);
    t.must(BASICS.move, { ids: [a, b, l], dx: 10, dy: 20 });
    const after = ends(t, l);
    close(after[0], { x: before[0].x + 10, y: before[0].y + 20 });
    expect(t.element(l).data["fromEl"]).toBe(a);
    expect(t.element(l).data["toEl"]).toBe(b);
  });

  it("lets go of both when it is moved on its own, and the references go with them", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 200);
    const l = t.line("line", a, b);
    t.must(BASICS.move, { ids: [l], dx: 0, dy: 300 });
    expect(t.element(l).data["fromEl"]).toBeNull();
    expect(t.element(l).data["toEl"]).toBeNull();
    // Nothing of the fastening is left in the file.
    expect(t.element(l).refs).toEqual([]);
    t.undo.undo();
    expect(t.element(l).data["fromEl"]).toBe(a);
    expect(t.element(l).refs).toEqual([a, b].sort());
  });

  it("keeps its fastenings when only its look changes, also after what it is fastened to grew outside a command", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 50);
    const l = t.line("line", a, b);
    // As a text box grows while it is typed in: not a command.
    resizeElement(t.doc, b, 100, 300);
    t.must(SHAPE_SET, { ids: [l], key: "stroke", value: "#ff0000" });
    expect(t.element(l).data["toEl"]).toBe(b);
    // The next command that moves b puts the end back on it.
    t.must(BASICS.move, { ids: [b], dx: 1, dy: 0 });
    expect(misplaced(t)).toEqual([]);
  });

  it("follows a group or a frame it is fastened in", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 200);
    const c = t.rect(400, 400);
    const l = t.line("line", a, b);
    const g = t.must<ElementId>(BASICS.group, { ids: [b, c] });
    const before = ends(t, l)[1];
    t.must(BASICS.move, { ids: [g], dx: -30, dy: 70 });
    expect(misplaced(t)).toEqual([]);
    // The end moved with b (to the side that faces a now).
    expect(ends(t, l)[1]).not.toEqual(before);
    t.must(BASICS.scale, { ids: [g], anchor: { x: 370, y: 270 }, factor: 2 });
    expect(misplaced(t)).toEqual([]);
    expect(t.element(l).data["toEl"]).toBe(b);
  });

  it("keeps its end and its fastening when what it is fastened to is deleted; undo fastens it again", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 200);
    const l = t.line("line", a, b);
    const before = ends(t, l);
    t.must(BASICS.delete, { ids: [b] });
    expect(t.element(l).data["toEl"]).toBe(b);
    close(ends(t, l)[1], before[1]);
    // Moving the other end's element still leaves this end where it is.
    t.must(BASICS.move, { ids: [a], dx: 0, dy: -50 });
    close(ends(t, l)[1], before[1]);
    t.undo.undo();
    t.undo.undo();
    expect(t.element(l).data["toEl"]).toBe(b);
    t.must(BASICS.move, { ids: [b], dx: 10, dy: 0 });
    expect(misplaced(t)).toEqual([]);
  });

  it("is copied with new references when both elements are copied, and lets go when copied alone", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 200);
    const l = t.line("line", a, b);
    const made = t.must<{ ids: ElementId[] }>(BASICS.duplicate, {
      ids: [a, b, l],
      dx: 0,
      dy: 500,
    });
    const copy = made.ids.find((id) => t.element(id).size?.h === 0)!;
    const data = t.element(copy).data;
    expect(data["fromEl"]).not.toBe(a);
    expect(data["toEl"]).not.toBe(b);
    expect(t.element(copy).refs).toEqual([data["fromEl"], data["toEl"]].sort());
    expect(misplaced(t)).toEqual([]);
    const alone = t.must<{ ids: ElementId[] }>(BASICS.duplicate, {
      ids: [l],
      dx: 0,
      dy: 100,
    });
    const one = alone.ids[0]!;
    expect(t.element(one).data["fromEl"]).toBeNull();
    expect(t.element(one).data["toEl"]).toBeNull();
  });

  it("keeps its ends when it becomes another kind drawn from point to point", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 200);
    const l = t.line("line", a, b);
    const before = ends(t, l);
    t.must(SHAPE_SET, { ids: [l], key: "kind", value: "elbow" });
    const after = ends(t, l);
    close(after[0], before[0]);
    close(after[1], before[1]);
    expect(t.element(l).rot ?? 0).toBe(0);
    expect(t.element(l).data["route"]).toBe("hvh");
    expect(misplaced(t)).toEqual([]);
    // And a rectangle has no ends to fasten: the keys and references go.
    t.must(SHAPE_SET, { ids: [l], key: "kind", value: "rect" });
    expect(t.element(l).data["fromEl"]).toBeUndefined();
    expect(t.element(l).refs).toEqual([]);
  });

  it("routes a right-angle line by the sides its ends leave", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const below = t.rect(30, 400);
    const l = t.line("elbow", a, below);
    expect(t.element(l).data["route"]).toBe("vhv");
    const [s, e] = ends(t, l);
    close(s, { x: 50, y: 60 });
    close(e, { x: 80, y: 400 });
    const right = t.rect(600, 200);
    t.must(SHAPE_MOVE_END, { id: l, end: 1, x: 0, y: 0, to: right });
    expect(t.element(l).data["route"]).toBe("hvh");
    close(ends(t, l)[1], { x: 600, y: 230 });
  });
});

describe("moving one end", () => {
  it("fastens it, lets it go, and keeps the other end on its element", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 0);
    const l = t.line("line", a, null);
    t.must(SHAPE_MOVE_END, { id: l, end: 1, x: 300, y: 300, to: null });
    close(ends(t, l)[1], { x: 300, y: 300 });
    // The start now faces down to the free end.
    close(ends(t, l)[0], { x: 50, y: 60 });
    t.must(SHAPE_MOVE_END, { id: l, end: 1, x: 0, y: 0, to: b, at: [0.5, 1] });
    expect(t.element(l).data["toAt"]).toEqual([0.5, 1]);
    close(ends(t, l)[1], { x: 450, y: 60 });
    expect(t.element(l).refs).toEqual([a, b].sort());
    t.must(SHAPE_MOVE_END, { id: l, end: 0, x: -50, y: -50, to: null });
    expect(t.element(l).data["fromEl"]).toBeNull();
    expect(t.element(l).refs).toEqual([b]);
    expect(misplaced(t)).toEqual([]);
  });

  it("is refused onto the line itself, another line, or something gone", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const l = t.line("line", a, null);
    const other = t.line("line", null, null);
    expect(t.run(SHAPE_MOVE_END, { id: l, end: 1, x: 0, y: 0, to: l }).ok).toBe(false);
    expect(t.run(SHAPE_MOVE_END, { id: l, end: 1, x: 0, y: 0, to: other }).ok).toBe(
      false,
    );
    t.must(BASICS.delete, { ids: [a] });
    expect(t.run(SHAPE_MOVE_END, { id: l, end: 1, x: 0, y: 0, to: a }).ok).toBe(false);
    expect(
      t.run(SHAPE_INSERT, { kind: "line", x: 0, y: 0, w: 1, h: 0, params: { toEl: a } })
        .ok,
    ).toBe(false);
  });
});

describe("two copies merged", () => {
  it("keep both users' fastenings when they fasten different ends at the same time", () => {
    const one = setup();
    const a = one.rect(0, 0);
    const b = one.rect(400, 0);
    const c = one.rect(0, 400);
    const l = one.line("line", null, null);
    const otherDoc = new Y.Doc();
    syncDocs(one.doc, otherDoc);
    const two = setup(otherDoc);
    one.must(SHAPE_MOVE_END, { id: l, end: 0, x: 0, y: 0, to: a });
    two.must(SHAPE_MOVE_END, { id: l, end: 1, x: 0, y: 0, to: b });
    syncDocs(one.doc, two.doc);
    for (const t of [one, two]) {
      expect(t.element(l).data["fromEl"]).toBe(a);
      expect(t.element(l).data["toEl"]).toBe(b);
      expect(t.element(l).refs).toEqual([a, b].sort());
    }
    expect(toSnapshot(one.doc)).toEqual(toSnapshot(two.doc));
    // One moves c, the other fastens to it: both writes survive.
    one.must(BASICS.move, { ids: [c], dx: 5, dy: 0 });
    two.must(SHAPE_MOVE_END, { id: l, end: 1, x: 0, y: 0, to: c });
    syncDocs(one.doc, two.doc);
    expect(toSnapshot(one.doc)).toEqual(toSnapshot(two.doc));
    expect(one.element(l).data["toEl"]).toBe(c);
  });
});

describe("deep in a frame far from the root", () => {
  it("puts ends on their elements exactly", () => {
    const t = setup();
    const far = 2 ** 40;
    const unit = 2 ** -20;
    const frame = addElement(t.doc, {
      type: FRAME_TYPE,
      x: far,
      y: far,
      size: { w: 1000 * unit, h: 1000 * unit },
    });
    const a = t.rect(10 * unit, 10 * unit, 100 * unit, 60 * unit, frame);
    const b = t.rect(700 * unit, 100 * unit, 100 * unit, 60 * unit, frame);
    const l = t.line("arrow", a, b, {}, frame);
    t.must(BASICS.move, { ids: [b], dx: 3 * unit, dy: 7 * unit });
    // To a millionth of a pixel at a zoom where a unit is a pixel.
    const [s, e] = ends(t, l);
    const at = (p: Point, x: number, y: number) => {
      expect(Math.abs(p.x - x * unit)).toBeLessThan(unit * 1e-6);
      expect(Math.abs(p.y - y * unit)).toBeLessThan(unit * 1e-6);
    };
    at(s, 110, 40);
    at(e, 703, 137);
    expect(misplaced(t)).toEqual([]);
  });
});

/** mulberry32: a small deterministic random number generator. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = state;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

describe("random commands on fastened elements, their groups and frames", () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it(`leave every end on its fastening point, also after undo and redo (seed ${seed})`, () => {
      const t = setup();
      const rnd = random(seed);
      const pick = <X>(list: readonly X[]): X => list[Math.floor(rnd() * list.length)]!;
      const frame = addElement(t.doc, {
        type: FRAME_TYPE,
        x: 1000,
        y: 0,
        size: { w: 800, h: 800 },
      });
      t.undo.clear();
      const boxes = [
        t.rect(0, 0),
        t.rect(300, 100, 80, 120),
        t.rect(100, 400, 60, 60),
        t.rect(1100, 100, 100, 60, frame),
        t.rect(1400, 500, 50, 90, frame),
      ];
      const lines = [
        t.line("line", boxes[0]!, boxes[1]!),
        t.line("arrow", boxes[1]!, boxes[3]!, { fromAt: [1, 0.5] }),
        t.line("elbow", boxes[2]!, boxes[4]!),
        t.line("elbow", boxes[3]!, boxes[4]!, { toAt: [0.5, 0] }, frame),
        t.line("line", boxes[0]!, null),
      ];
      const live = () => {
        const r = resolver(t);
        return [...boxes, ...lines, frame].filter((id) => !r.isGone(id));
      };
      const groups: ElementId[] = [];
      const steps: string[] = [];
      for (let i = 0; i < 60; i++) {
        const ids = live();
        const some = [...new Set([pick(ids), pick(ids)])];
        const choice = Math.floor(rnd() * 12);
        let outcome: { ok: boolean } = { ok: true };
        let what = "";
        switch (choice) {
          case 0:
          case 1:
            what = `move ${some.join(",")}`;
            outcome = t.run(BASICS.move, {
              ids: some,
              dx: rnd() * 200 - 100,
              dy: rnd() * 200 - 100,
            });
            break;
          case 2:
            what = `resize ${some[0]}`;
            outcome = t.run(BASICS.resize, {
              id: some[0],
              w: 20 + rnd() * 200,
              h: 20 + rnd() * 200,
            });
            break;
          case 3:
            what = `rotate ${some.join(",")}`;
            outcome = t.run(BASICS.rotate, { ids: some, by: rnd() * 2 });
            break;
          case 4:
            what = `scale ${some.join(",")}`;
            outcome = t.run(BASICS.scale, {
              ids: some,
              anchor: { x: rnd() * 500, y: rnd() * 500 },
              factor: 0.5 + rnd(),
            });
            break;
          case 5: {
            what = `group ${some.join(",")}`;
            const made = t.run<ElementId>(BASICS.group, { ids: some });
            outcome = made;
            if (made.ok) groups.push(made.value);
            break;
          }
          case 6:
            if (groups.length > 0) {
              const g = pick(groups);
              what = `move group ${g}`;
              outcome = t.run(BASICS.move, {
                ids: [g],
                dx: rnd() * 100,
                dy: rnd() * 100,
              });
            }
            break;
          case 7:
            what = `move frame`;
            outcome = t.run(BASICS.move, {
              ids: [frame],
              dx: rnd() * 100 - 50,
              dy: rnd() * 100 - 50,
            });
            break;
          case 8:
            what = `delete ${some[0]}`;
            outcome = t.run(BASICS.delete, { ids: [some[0]] });
            break;
          case 9:
            what = "undo";
            t.undo.undo();
            break;
          case 10:
            what = "redo";
            t.undo.redo();
            break;
          case 11:
            what = `into frame ${some.join(",")}`;
            outcome = t.run(BASICS.moveIntoFrame, { ids: some, target: frame });
            break;
        }
        steps.push(`${what}${outcome.ok ? "" : " (refused)"}`);
        const wrong = misplaced(t);
        if (wrong.length > 0)
          throw new Error(`After ${steps.join("; ")}:\n${wrong.join("\n")}`);
      }
      // Back to the start and forward again, checking each step.
      while (t.undo.canUndo()) {
        t.undo.undo();
        expect(misplaced(t)).toEqual([]);
      }
      while (t.undo.canRedo()) {
        t.undo.redo();
        expect(misplaced(t)).toEqual([]);
      }
    });
  }
});

describe("the drawing tool", () => {
  it("fastens the ends of a line drawn from one element to another", () => {
    const t = setup();
    const a = t.rect(0, 0);
    const b = t.rect(400, 200);
    const tool = t.host.tools("advanced").find((x) => x.id === "galatsa.shape/arrow")!;
    let done = false;
    const session: ToolSession = {
      environment: t.env,
      run: (command, args) => t.host.commands.execute(command, t.env(), args),
      isEnabled: (command, args) => t.host.commands.isEnabled(command, t.env(), args),
      extensions: t.host,
      gesture: () => t.host.commands.beginGesture(t.env()),
      scale: () => 1,
      requestOverlay: () => {},
      editText: () => {},
      setCursor: () => {},
      done: () => (done = true),
    };
    const handler = tool.definition.start(session);
    const at = (x: number, y: number): ToolPointerEvent => ({
      screen: { x, y },
      world: { x, y },
      pointerType: "mouse",
      button: 0,
      pressure: 0.5,
      modifiers: { shift: false, alt: false, ctrl: false, meta: false, mod: false },
    });
    handler.pointerDown!(at(50, 30));
    handler.pointerMove!(at(200, 100));
    handler.pointerUp!(at(450, 230));
    expect(done).toBe(true);
    const l = t.services.selection.get()[0]!;
    expect(t.element(l).data["fromEl"]).toBe(a);
    expect(t.element(l).data["toEl"]).toBe(b);
    close(ends(t, l)[0], { x: 100, y: 30 });
    close(ends(t, l)[1], { x: 400, y: 230 });
    // With Mod held, nothing is fastened.
    const again = tool.definition.start(session);
    const mod = (e: ToolPointerEvent): ToolPointerEvent => ({
      ...e,
      modifiers: { ...e.modifiers, mod: true, ctrl: true },
    });
    again.pointerDown!(mod(at(50, 30)));
    again.pointerUp!(mod(at(450, 230)));
    const free = t.services.selection.get()[0]!;
    expect(free).not.toBe(l);
    expect(t.element(free).data["fromEl"]).toBeNull();
    // On from where the first one ends: it lies over what is meant.
    const on = tool.definition.start(session);
    on.pointerDown!(at(402, 228));
    on.pointerUp!(at(50, 30));
    const next = t.element(t.services.selection.get()[0]!).data;
    expect([next["fromEl"], next["toEl"]]).toEqual([b, a]);
  });
});

describe("the handles on a line's ends, in the selection tool", () => {
  it("let go of an element off it, fasten to another dropped on, and not with Mod held", () => {
    const t = setup();
    const a = t.rect(-400, -200, 120, 80);
    const b = t.rect(150, -150, 120, 80);
    const c = t.rect(-100, 150, 120, 80);
    const l = t.line("arrow", a, b);
    t.services.selection.set([l]);
    const session: ToolSession = {
      environment: t.env,
      run: (command, args) => t.host.commands.execute(command, t.env(), args),
      isEnabled: (command, args) => t.host.commands.isEnabled(command, t.env(), args),
      extensions: t.host,
      gesture: () => t.host.commands.beginGesture(t.env()),
      scale: () => 1,
      requestOverlay: () => {},
      editText: () => {},
      setCursor: () => {},
      done: () => {},
    };
    const handler = startSelectTool(session);
    const at = (x: number, y: number, mod = false): ToolPointerEvent => ({
      screen: { x, y },
      world: { x, y },
      pointerType: "mouse",
      button: 0,
      pressure: 0.5,
      modifiers: { shift: false, alt: false, ctrl: mod, meta: false, mod },
    });
    const drag = (from: Point, to: Point, mod = false) => {
      handler.pointerDown!(at(from.x, from.y, mod));
      handler.pointerMove!(at((from.x + to.x) / 2, (from.y + to.y) / 2, mod));
      handler.pointerMove!(at(to.x, to.y, mod));
      handler.pointerUp!(at(to.x, to.y, mod));
    };
    // The end stands on b's left side.
    close(ends(t, l)[1], { x: 150, y: -110 });
    drag({ x: 150, y: -110 }, { x: 400, y: 300 });
    expect(t.element(l).data["toEl"]).toBeNull();
    close(ends(t, l)[1], { x: 400, y: 300 });
    expect(t.element(l).data["fromEl"]).toBe(a);
    drag({ x: 400, y: 300 }, { x: -40, y: 190 });
    expect(t.element(l).data["toEl"]).toBe(c);
    const onC = ends(t, l)[1];
    drag(onC, { x: 210, y: -110 }, true);
    expect(t.element(l).data["toEl"]).toBeNull();
  });
});
