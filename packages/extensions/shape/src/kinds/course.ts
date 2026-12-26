// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// What the kinds drawn along a line of points share (the curved arrow and the
// front line, docs/adr/0076): the data key `nodes`, holding one open run of
// points; where their ends are, and how the points follow when an end is
// moved or fastened to something else (docs/adr/0063); and the bend of a line
// of two points, which has a handle of its own.

import type { Json, Point } from "@galatsa/core";
import { Course, drawAreas, simplified, type Area } from "../band.ts";
import {
  shapeLabel,
  type DataParam,
  type ShapeGeometry,
  type ShapeKind,
  type ShapeOutline,
} from "../kind.ts";
import {
  allowsNodes,
  cubicAt,
  fitNodes,
  nodesExtent,
  nodesJson,
  nodesToLocal,
  readNodes,
  segmentOf,
  traceRun,
  type NodePoint,
  type NodeXY,
  type PathNodes,
  type SubPath,
} from "../nodes.ts";
import { parentToBox, type EndsPlace, type KindEnds } from "./ends.ts";
import { NODES_FORM, NODES_KEY } from "./path.ts";

/**
 * The run a course is drawn along, of whatever points there are: the first
 * run of two points or more that is not a mark, as an open one. Undefined
 * when there is none.
 */
export function courseRun(nodes: PathNodes): SubPath | undefined {
  const run = nodes.find((r) => r.role !== "mark" && r.points.length > 1);
  return run && { closed: false, points: run.points };
}

/** How far along the way the handles of a new bow stand, as a circle's do for a bow this deep. */
const BOW_HANDLE = 0.28;
/** How deep a new curved arrow bends: the height of its bow, as a fraction of its length. */
export const BOW = 0.2;

/**
 * The two points of a bow from `a` to `b`, `bow` of the way between them deep:
 * to the left of the way (upwards for one drawn to the right), or to the right
 * for a negative one. Straight for 0.
 */
export function bowPoints(a: NodeXY, b: NodeXY, bow: number): SubPath {
  const from = { x: a.x, y: a.y };
  const to = { x: b.x, y: b.y };
  if (bow === 0) return { closed: false, points: [from, to] };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // The middle of the curve is three quarters of the way out to its handles.
  const out = (4 / 3) * bow;
  const handle = (along: number): NodeXY => ({
    x: a.x + dx * along + dy * out,
    y: a.y + dy * along - dx * out,
  });
  return {
    closed: false,
    points: [
      { ...from, out: handle(BOW_HANDLE) },
      { ...to, in: handle(1 - BOW_HANDLE) },
    ],
  };
}

/** A bow that fills the box: what a course without `nodes` is. */
const BOX_COURSE: PathNodes = [
  {
    closed: false,
    points: [
      { x: 0, y: 1, out: { x: BOW_HANDLE, y: -1 / 3 } },
      { x: 1, y: 1, in: { x: 1 - BOW_HANDLE, y: -1 / 3 } },
    ],
  },
];

const isObject = (value: unknown): value is object =>
  value !== null && typeof value === "object";
/** Lines read already, by the value they were read from. */
const lines = new WeakMap<object, PathNodes>();
/** What a line is drawn as, by the line, with what else it depends on. */
const drawn = new WeakMap<PathNodes, { readonly from: string; readonly areas: Area[] }>();

/**
 * Draws a shape along a course as areas in the outline's colour. `areas` works
 * them out from the course in the box, and from nothing but `shape`: they are
 * kept for the next time the same line is drawn in the same box and style, since
 * the renderer draws with every frame, and asks for the bounds and hits besides.
 * Without a colour or a width, nothing is seen, but the line itself is drawn as
 * the body, which a solid kind does not stroke, so that it can still be clicked.
 */
export function drawCourse(
  out: ShapeOutline,
  shape: ShapeGeometry,
  areas: (course: Course) => Area[],
): void {
  const { w, h, strokeWidth, params } = shape;
  const nodes = params[NODES_KEY] as PathNodes;
  if (!(strokeWidth > 0)) {
    traceRun(out.body, nodesToLocal(nodes, w, h)[0]!);
    return;
  }
  const own = Object.values(params).filter((value) => value !== nodes);
  const from = JSON.stringify([w, h, strokeWidth, own]);
  let kept = drawn.get(nodes);
  if (kept?.from !== from) {
    const run = simplified(nodesToLocal(nodes, w, h)[0]!, strokeWidth * FINEST);
    const course = new Course(run);
    kept = { from, areas: course.length > 0 ? areas(course) : [] };
    drawn.set(nodes, kept);
  }
  drawAreas(out.marks, kept.areas);
}

/** The points of a line of straight pieces closer to it than this are left out, in widths of the line. */
const FINEST = 1 / 40;

/**
 * The points of a course: `nodes`, as a free shape's (docs/adr/0053), but one
 * open run of at least two points. More runs, or a closed one, as a later
 * version might write, are drawn as `courseRun` takes them.
 */
export const COURSE_NODES: DataParam = {
  type: "data",
  key: NODES_KEY,
  form: NODES_FORM,
  label: shapeLabel("param.nodes"),
  default: nodesJson(BOX_COURSE),
  read(value) {
    // Read once per value: a changed line is a new value.
    const known = isObject(value) ? lines.get(value) : undefined;
    if (known !== undefined) return known;
    const nodes = readNodes(value);
    const run = nodes && courseRun(nodes);
    if (run !== undefined && isObject(value)) lines.set(value, [run]);
    return run && [run];
  },
  allows(value) {
    if (!allowsNodes(value)) return false;
    const nodes = value as PathNodes;
    const run = nodes[0]!;
    return (
      nodes.length === 1 && !run.closed && run.role === undefined && run.points.length > 1
    );
  },
  // A curve, a sharp corner and a straight piece.
  sample: [
    {
      closed: false,
      points: [
        { x: 0, y: 0.9, out: { x: 0.1, y: 0.1 } },
        { x: 0.45, y: 0.2, in: { x: 0.35, y: -0.1 }, out: { x: 0.55, y: 0.5 } },
        { x: 0.6, y: 1, in: { x: 0.45, y: 0.9 } },
        { x: 1, y: 0.1 },
      ],
    },
  ],
};

/** True for a kind drawn along one open run of points: a course. */
export function isCourse(kind: ShapeKind): boolean {
  return kind.params?.includes(COURSE_NODES) === true;
}

/** The parts of a line's place the points of a course follow. */
type Moved = readonly [Point, Point];

/**
 * The points of a course with its ends at other places, all in local units.
 * A line of two points keeps its form: it is turned and scaled whole. With
 * more points, only the end that moved goes, with its handle, and the points
 * between stay where the user put them; when both ends move alike, everything
 * moves with them.
 */
function withEnds(run: SubPath, to: Moved): SubPath {
  const n = run.points.length;
  const first = run.points[0]!;
  const last = run.points[n - 1]!;
  const cx = last.x - first.x;
  const cy = last.y - first.y;
  const chord = cx * cx + cy * cy;
  const mapPoint = (p: NodePoint, f: (q: NodeXY) => NodeXY): NodePoint => ({
    ...f(p),
    ...(p.in !== undefined ? { in: f(p.in) } : {}),
    ...(p.out !== undefined ? { out: f(p.out) } : {}),
  });
  if (n === 2 && chord > 0) {
    // As complex numbers: (to1 - to0) / (last - first), the turn and the scale.
    const dx = to[1].x - to[0].x;
    const dy = to[1].y - to[0].y;
    const re = (dx * cx + dy * cy) / chord;
    const im = (dy * cx - dx * cy) / chord;
    const f = (q: NodeXY): NodeXY => {
      const x = q.x - first.x;
      const y = q.y - first.y;
      return { x: to[0].x + re * x - im * y, y: to[0].y + im * x + re * y };
    };
    return { closed: false, points: run.points.map((p) => mapPoint(p, f)) };
  }
  const by = (at: NodeXY, p: Point) => ({ x: p.x - at.x, y: p.y - at.y });
  const d0 = by(first, to[0]);
  const d1 = by(last, to[1]);
  const shift = (d: NodeXY) => (q: NodeXY) => ({ x: q.x + d.x, y: q.y + d.y });
  const far = Math.max(Math.abs(d0.x), Math.abs(d0.y), Math.abs(d1.x), Math.abs(d1.y));
  const alike = Math.hypot(d1.x - d0.x, d1.y - d0.y) <= far * 1e-9;
  return {
    closed: false,
    points: run.points.map((p, i) =>
      i === 0
        ? mapPoint(p, shift(d0))
        : i === n - 1
          ? mapPoint(p, shift(d1))
          : alike
            ? mapPoint(p, shift(d0))
            : p,
    ),
  };
}

/**
 * The ends of a course: its first and last points. A new one is a bow `bow`
 * deep (0: straight).
 */
export function courseEnds(bow: number): KindEnds {
  return {
    at(w, h, params) {
      const points = (params[NODES_KEY] as PathNodes)[0]!.points;
      const at = (p: NodeXY): Point => ({ x: p.x * w, y: p.y * h });
      return [at(points[0]!), at(points[points.length - 1]!)];
    },
    place(a, b, now): EndsPlace {
      const placed = (fitted: ReturnType<typeof fitNodes>): EndsPlace => {
        const { box, nodes } = fitted!;
        return { ...box, params: { [NODES_KEY]: nodesJson(nodes) as Json } };
      };
      const line = now.line;
      if (line === undefined)
        return placed(
          fitNodes([bowPoints(a, b, now.flip === true ? -bow : bow)], {
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            rot: 0,
          }),
        );
      const nodes = line.params[NODES_KEY] as PathNodes;
      const to: Moved = [parentToBox(line.box, a), parentToBox(line.box, b)];
      const [p, q] = this.at(line.box.w, line.box.h, line.params);
      // Standing there already: nothing to write.
      const size = Math.max(line.box.w, line.box.h);
      const far = Math.max(Math.abs(line.box.x), Math.abs(line.box.y));
      const near = (u: Point, v: Point) =>
        Math.hypot(u.x - v.x, u.y - v.y) <= size * 1e-9 + far * 4 * Number.EPSILON;
      if (near(p, to[0]) && near(q, to[1]))
        return { ...line.box, params: { [NODES_KEY]: nodesJson(nodes) as Json } };
      const local = nodesToLocal(nodes, line.box.w, line.box.h)[0]!;
      // A line whose ends came to stand on each other has no form left: a new one.
      const extent = nodesExtent([local])!;
      const gone = extent.x0 === extent.x1 && extent.y0 === extent.y1;
      const next = gone ? bowPoints(to[0], to[1], bow) : withEnds(local, to);
      return placed(fitNodes([next], line.box));
    },
  };
}

/**
 * Where the handle that bends a course of two points stands, in the units of
 * its points: the middle of the curve. Undefined with more points, which are
 * changed one by one.
 */
export function bendPoint(run: SubPath): NodeXY | undefined {
  if (run.points.length !== 2) return undefined;
  const curve = segmentOf(run, 0)!;
  const straight = curve[1] === curve[0] && curve[2] === curve[3];
  return straight
    ? { x: (curve[0].x + curve[3].x) / 2, y: (curve[0].y + curve[3].y) / 2 }
    : cubicAt(curve, 0.5);
}

/** A course of two points bent so that its middle is at `to`. */
export function bentTo(run: SubPath, to: NodeXY): SubPath {
  const [a, b] = run.points as [NodePoint, NodePoint];
  const at = bendPoint(run)!;
  // The middle moves three quarters as far as both handles do.
  const dx = ((to.x - at.x) * 4) / 3;
  const dy = ((to.y - at.y) * 4) / 3;
  const along = (f: number): NodeXY => ({
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
  });
  const straight = a.out === undefined && b.in === undefined;
  const c1 = straight ? along(BOW_HANDLE) : (a.out ?? a);
  const c2 = straight ? along(1 - BOW_HANDLE) : (b.in ?? b);
  return {
    closed: false,
    points: [
      { ...a, out: { x: c1.x + dx, y: c1.y + dy } },
      { ...b, in: { x: c2.x + dx, y: c2.y + dy } },
    ],
  };
}
