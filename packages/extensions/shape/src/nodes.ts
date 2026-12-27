// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The points of a free shape (the kind "path", docs/adr/0053): the data key
// `nodes`, how it is read and drawn, how any outline becomes points (arcs as
// cubic curves, as the SVG canvas makes them, docs/adr/0045), and the
// geometry the point tool needs: the extent of the curves, splitting a curve
// at a point, and handles that make a point smooth.
//
// In the data, every position is a fraction of the element's box, so that
// resizing never changes the data. The commands and tools work in the box's
// local units (from its top-left corner, unturned), where a box 0 high (a
// straight line) can still say where a point moved to; `fitNodes` turns
// local points back into a box and fractions of it.

import type { Path } from "@galatsa/extension-api";
import type { PathOp } from "./geometry.ts";
import { arcSweep, roundedRect } from "./geometry.ts";

/** A position: in the data a fraction of the box, in commands local units. */
export interface NodeXY {
  readonly x: number;
  readonly y: number;
}

/** A point of a free shape, with the handles of the curves into and out of it. */
export interface NodePoint {
  readonly x: number;
  readonly y: number;
  /** The second control point of the curve that ends here; none: the curve is straight at this end. */
  readonly in?: NodeXY;
  /** The first control point of the curve that starts here. */
  readonly out?: NodeXY;
}

/**
 * A run of points. A closed run is filled and stroked, an open one only
 * stroked. A run with the role "mark" is filled with the outline colour and
 * not stroked, as a kind's marks are (an arrowhead), and drawn only when the
 * shape has an outline.
 */
export interface SubPath {
  readonly closed: boolean;
  readonly points: readonly NodePoint[];
  readonly role?: "mark";
}

export type PathNodes = readonly SubPath[];

/**
 * The most points a free shape has, over all its runs: a trip wire, set from
 * a measurement (docs/adr/0053): drawing and hit testing a shape of this many
 * curved points stays within a frame. A shape with more, from a later version,
 * is drawn with its first MAX_POINTS points; commands write no more.
 */
export const MAX_POINTS = 10_000;

/**
 * The largest coordinate written, as a fraction of the box: a handle may
 * reach outside the box the curves fit in, but not without bound.
 */
export const MAX_FRACTION = 2 ** 20;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function readXY(value: unknown): NodeXY | undefined {
  if (!isRecord(value)) return undefined;
  const x = own(value, "x");
  const y = own(value, "y");
  return finite(x) && finite(y) ? { x, y } : undefined;
}

/** The form of a role, as of a choice: so that a later version's role can be kept. */
const ROLE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * Reads `nodes` for drawing, or undefined for a value of the wrong form. By
 * the growth rule (docs/adr/0010): keys this version does not know are left
 * alone, a role of the right form it does not know is drawn as a run of the
 * body, numbers beyond this version's range are drawn as they are, and points
 * beyond MAX_POINTS are left out of the drawing. Never throws.
 */
export function readNodes(value: unknown): PathNodes | undefined {
  if (!Array.isArray(value)) return undefined;
  const runs: SubPath[] = [];
  let count = 0;
  for (const run of value) {
    if (!isRecord(run)) return undefined;
    const closed = own(run, "closed");
    const points = own(run, "points");
    const role = own(run, "role");
    if (typeof closed !== "boolean" || !Array.isArray(points)) return undefined;
    if (role !== undefined && !(typeof role === "string" && ROLE_PATTERN.test(role)))
      return undefined;
    const read: NodePoint[] = [];
    if (isFlat(points)) {
      for (let i = 0; i < points.length; i += 2, count += 1)
        if (count < MAX_POINTS) read.push({ x: points[i]!, y: points[i + 1]! });
    } else
      for (const point of points) {
        if (!isRecord(point)) return undefined;
        const at = readXY(point);
        if (at === undefined) return undefined;
        const rawIn = own(point, "in");
        const rawOut = own(point, "out");
        const handleIn = rawIn === undefined ? undefined : readXY(rawIn);
        const handleOut = rawOut === undefined ? undefined : readXY(rawOut);
        if (
          (rawIn !== undefined && handleIn === undefined) ||
          (rawOut !== undefined && handleOut === undefined)
        )
          return undefined;
        if (count < MAX_POINTS)
          read.push({
            ...at,
            ...(handleIn !== undefined ? { in: handleIn } : {}),
            ...(handleOut !== undefined ? { out: handleOut } : {}),
          });
        count += 1;
      }
    runs.push({
      closed,
      points: read,
      ...(role === "mark" ? { role: "mark" as const } : {}),
    });
  }
  return runs;
}

/**
 * True for points without handles as one list of numbers, x and y in turn: how a long
 * run is stored (docs/adr/0084).
 */
const isFlat = (points: readonly unknown[]): points is number[] =>
  points.length > 0 && points.length % 2 === 0 && points.every(finite);

const fits = (v: number): boolean => Math.abs(v) <= MAX_FRACTION;
const xyFits = (p: NodeXY | undefined): boolean =>
  p === undefined || (fits(p.x) && fits(p.y));

/**
 * True if a command may write `value` as `nodes`: of the right form, with only
 * the keys this version writes, at least one run, at most MAX_POINTS points,
 * every number within MAX_FRACTION, and the role "mark" or none.
 */
export function allowsNodes(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  let count = 0;
  for (const run of value) {
    if (!isRecord(run)) return false;
    for (const key of Object.keys(run))
      if (key !== "closed" && key !== "points" && key !== "role") return false;
    const role = own(run, "role");
    if (role !== undefined && role !== "mark") return false;
    if (typeof own(run, "closed") !== "boolean") return false;
    const points = own(run, "points");
    if (!Array.isArray(points)) return false;
    if (isFlat(points)) {
      count += points.length / 2;
      continue;
    }
    for (const point of points) {
      if (!isRecord(point)) return false;
      for (const key of Object.keys(point))
        if (key !== "x" && key !== "y" && key !== "in" && key !== "out") return false;
      for (const key of ["in", "out"]) {
        const handle = own(point, key);
        if (handle === undefined) continue;
        if (!isRecord(handle) || Object.keys(handle).some((k) => k !== "x" && k !== "y"))
          return false;
      }
      count += 1;
    }
  }
  const read = readNodes(value);
  return (
    read !== undefined &&
    count <= MAX_POINTS &&
    read.every((run) =>
      run.points.every((p) => fits(p.x) && fits(p.y) && xyFits(p.in) && xyFits(p.out)),
    )
  );
}

/** A run with more points than this, none with a handle, is written as a list of numbers. */
export const LONG_RUN = 64;

/** Nodes as they are written: only the keys there are, in a fixed order. */
export function nodesJson(nodes: PathNodes) {
  const xy = (p: NodeXY) => ({ x: p.x, y: p.y });
  const isLong = (run: SubPath): boolean =>
    run.points.length > LONG_RUN && !hasHandles(run);
  return nodes.map((run) => ({
    closed: run.closed,
    points: isLong(run)
      ? run.points.flatMap(({ x, y }) => [x, y])
      : run.points.map((p) => ({
          x: p.x,
          y: p.y,
          ...(p.in !== undefined ? { in: xy(p.in) } : {}),
          ...(p.out !== undefined ? { out: xy(p.out) } : {}),
        })),
    ...(run.role === "mark" ? { role: "mark" } : {}),
  }));
}

/** A rectangle filling the box: what a free shape without `nodes` is. */
export const BOX_NODES: PathNodes = [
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

/** Where the drawing of a free shape goes: as ShapeOutline. */
export interface NodeTargets {
  /** Closed runs: filled and stroked. */
  readonly body: Path;
  /** Open runs: stroked only. */
  readonly lines: Path;
  /** Runs with the role "mark". */
  readonly marks: Path;
}

/** Draws one run, its points mapped by `map`, into `path`. */
export function traceRun(
  path: Pick<Path, "moveTo" | "lineTo" | "bezierCurveTo" | "closePath">,
  run: SubPath,
  map: (p: NodeXY) => NodeXY = (p) => p,
  least = 0,
): void {
  const points = run.points;
  const n = points.length;
  if (n === 0) return;
  if (least > 0 && n > LONG_RUN && !hasHandles(run)) {
    traceLong(path, run, map, least);
    return;
  }
  const first = map(points[0]!);
  path.moveTo(first.x, first.y);
  const segment = (a: NodePoint, b: NodePoint): void => {
    const to = map(b);
    if (a.out === undefined && b.in === undefined) {
      path.lineTo(to.x, to.y);
      return;
    }
    const c1 = map(a.out ?? a);
    const c2 = map(b.in ?? b);
    path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y);
  };
  for (let i = 1; i < n; i += 1) segment(points[i - 1]!, points[i]!);
  if (run.closed) {
    if (n > 1) segment(points[n - 1]!, points[0]!);
    path.closePath();
  }
}

const hasHandles = ({ points }: SubPath): boolean =>
  points.some((p) => p.in !== undefined || p.out !== undefined);

/** Draws a long run without the points that lie within `least` of the one drawn before. */
function traceLong(
  path: Pick<Path, "moveTo" | "lineTo" | "closePath">,
  { points, closed }: SubPath,
  map: (p: NodeXY) => NodeXY,
  least: number,
): void {
  let last = map(points[0]!);
  path.moveTo(last.x, last.y);
  for (let i = 1; i < points.length; i += 1) {
    const at = map(points[i]!);
    const isEnd = !closed && i === points.length - 1;
    if (!isEnd && Math.hypot(at.x - last.x, at.y - last.y) < least) continue;
    path.lineTo(at.x, at.y);
    last = at;
  }
  if (closed) path.closePath();
}

/**
 * Draws nodes (fractions of the box) in a box of `w` by `h`; long runs without the
 * points that lie nearer each other than `least`.
 */
export function traceNodes(
  out: NodeTargets,
  nodes: PathNodes,
  w: number,
  h: number,
  least = 0,
): void {
  const map = (p: NodeXY): NodeXY => ({ x: p.x * w, y: p.y * h });
  for (const run of nodes) {
    if (run.points.length === 0) continue;
    const path = run.role === "mark" ? out.marks : run.closed ? out.body : out.lines;
    traceRun(path, run, map, least);
  }
}

// ---------------------------------------------------------------------------
// From an outline to points
// ---------------------------------------------------------------------------

interface MutablePoint {
  x: number;
  y: number;
  in?: NodeXY;
  out?: NodeXY;
}

interface MutableRun {
  closed: boolean;
  points: MutablePoint[];
  role?: "mark";
}

/**
 * The cubic curves of an elliptic arc, as Canvas 2D sweeps it: pieces of at
 * most a quarter turn, each a cubic with handles 4/3 tan(θ/4) along the
 * tangents, as the SVG canvas makes them (docs/adr/0045).
 */
function arcCurves(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotation: number,
  start: number,
  end: number,
  ccw: boolean,
): { from: NodeXY; curves: [NodeXY, NodeXY, NodeXY][] } {
  const sweep = arcSweep(start, end, ccw);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const at = (a: number): NodeXY => {
    const ex = rx * Math.cos(a);
    const ey = ry * Math.sin(a);
    return { x: cx + ex * cos - ey * sin, y: cy + ex * sin + ey * cos };
  };
  const tangent = (a: number): NodeXY => {
    const dx = -rx * Math.sin(a);
    const dy = ry * Math.cos(a);
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  };
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / pieces;
  const k = (4 / 3) * Math.tan(step / 4);
  const curves: [NodeXY, NodeXY, NodeXY][] = [];
  for (let i = 0; i < pieces; i += 1) {
    const a0 = start + i * step;
    const a1 = a0 + step;
    const p0 = at(a0);
    const p1 = at(a1);
    const t0 = tangent(a0);
    const t1 = tangent(a1);
    curves.push([
      { x: p0.x + k * t0.x, y: p0.y + k * t0.y },
      { x: p1.x - k * t1.x, y: p1.y - k * t1.y },
      p1,
    ]);
  }
  return { from: at(start), curves };
}

/**
 * The points of recorded path calls, in the same units, following Canvas 2D
 * as `flatten` does: lineTo and curves without a current point start a run;
 * arcs join the current point with a line and become cubic curves; rect and
 * roundRect add a closed run and start a new one at their corner; closePath
 * closes the run and starts a new one at its first point. Quadratic curves
 * become the same curves as cubic ones. Points on top of each other are made
 * one, and so is a closed run's last point with its first. `role` marks every
 * run; `closed`, if given, is what every run is (as a fill takes them all).
 */
export function nodesFromOps(
  ops: readonly PathOp[],
  options: { readonly role?: "mark"; readonly closed?: boolean } = {},
): SubPath[] {
  const runs: MutableRun[] = [];
  let current: MutableRun | null = null;
  const role = options.role;
  const start = (x: number, y: number): MutableRun => {
    current = { closed: false, points: [{ x, y }], ...(role ? { role } : {}) };
    runs.push(current);
    return current;
  };
  const last = (): MutablePoint | undefined => {
    const run = current as MutableRun | null;
    return run?.points[run.points.length - 1];
  };
  const lineTo = (x: number, y: number): void => {
    if (current === null) start(x, y);
    else (current as MutableRun).points.push({ x, y });
  };
  const curveTo = (c1: NodeXY, c2: NodeXY, p: NodeXY): void => {
    if (current === null) start(c1.x, c1.y);
    const from = last()!;
    from.out = c1;
    (current as MutableRun | null)!.points.push({ x: p.x, y: p.y, in: c2 });
  };
  const arc = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotation: number,
    a0: number,
    a1: number,
    ccw: boolean,
  ): void => {
    const { from, curves } = arcCurves(cx, cy, rx, ry, rotation, a0, a1, ccw);
    lineTo(from.x, from.y);
    if (arcSweep(a0, a1, ccw) === 0) return;
    for (const [c1, c2, p] of curves) curveTo(c1, c2, p);
  };
  const closeRun = (): void => {
    const run = current as MutableRun | null;
    if (run === null) return;
    run.closed = true;
    const first = run.points[0]!;
    start(first.x, first.y);
  };
  for (const op of ops) {
    switch (op[0]) {
      case "M":
        start(op[1], op[2]);
        break;
      case "L":
        lineTo(op[1], op[2]);
        break;
      case "Q": {
        const [, qx, qy, x, y] = op;
        if (current === null) start(qx, qy);
        const p0 = last()!;
        curveTo(
          { x: p0.x + (2 / 3) * (qx - p0.x), y: p0.y + (2 / 3) * (qy - p0.y) },
          { x: x + (2 / 3) * (qx - x), y: y + (2 / 3) * (qy - y) },
          { x, y },
        );
        break;
      }
      case "C":
        curveTo({ x: op[1], y: op[2] }, { x: op[3], y: op[4] }, { x: op[5], y: op[6] });
        break;
      case "A":
        arc(op[1], op[2], op[3], op[3], 0, op[4], op[5], op[6]);
        break;
      case "E":
        arc(op[1], op[2], op[3], op[4], op[5], op[6], op[7], op[8]);
        break;
      case "R": {
        const [, x, y, w, h] = op;
        runs.push({
          closed: true,
          points: [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + h },
            { x, y: y + h },
          ],
          ...(role ? { role } : {}),
        });
        start(x, y);
        break;
      }
      case "RR": {
        const [, x, y, w, h, radius] = op;
        const r = Math.max(0, Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2));
        current = null;
        roundedRect(
          {
            moveTo: start,
            lineTo,
            arc: (cx, cy, rr, a0, a1) => arc(cx, cy, rr, rr, 0, a0, a1, false),
          },
          x,
          y,
          w,
          h,
          r,
        );
        closeRun();
        start(x, y);
        break;
      }
      case "Z":
        closeRun();
        break;
    }
  }
  return runs
    .map((run) =>
      tidyRun(options.closed === undefined ? run : { ...run, closed: options.closed }),
    )
    .filter((run) => run.points.length >= 2);
}

const same = (a: NodeXY, b: NodeXY): boolean => a.x === b.x && a.y === b.y;

/**
 * True if two points are one, but for rounding: within a billionth of
 * `scale` (the size of what they belong to), so that an arc that comes
 * back to where it started (sin 2π is not 0 in floating point) closes.
 */
const near = (a: NodeXY, b: NodeXY, scale: number): boolean =>
  Math.abs(a.x - b.x) <= scale * 1e-9 && Math.abs(a.y - b.y) <= scale * 1e-9;

/**
 * Makes points on top of each other one point (keeping the handle into the
 * first and out of the last), and a closed run's last point one with its
 * first when they are on top of each other. A run of one point is left out
 * by the caller.
 */
function tidyRun(run: MutableRun): SubPath {
  let scale = 0;
  for (const p of run.points) scale = Math.max(scale, Math.abs(p.x), Math.abs(p.y));
  const points: MutablePoint[] = [];
  for (const p of run.points) {
    const prev = points[points.length - 1];
    if (prev !== undefined && near(prev, p, scale)) {
      // A straight piece of no length: the two points are one.
      if (p.out !== undefined) prev.out = p.out;
      else delete prev.out;
      continue;
    }
    points.push({ ...p });
  }
  if (run.closed && points.length > 1) {
    const first = points[0]!;
    const lastPoint = points[points.length - 1]!;
    if (near(first, lastPoint, scale)) {
      if (lastPoint.in !== undefined) first.in = lastPoint.in;
      points.pop();
    }
  }
  return {
    closed: run.closed,
    points: points.map(clean),
    ...(run.role ? { role: run.role } : {}),
  };
}

/** A point without handles that sit on the point itself. */
function clean(p: MutablePoint): NodePoint {
  return {
    x: p.x,
    y: p.y,
    ...(p.in !== undefined && !same(p.in, p) ? { in: p.in } : {}),
    ...(p.out !== undefined && !same(p.out, p) ? { out: p.out } : {}),
  };
}

// ---------------------------------------------------------------------------
// Fitting the box
// ---------------------------------------------------------------------------

/** The four control points of a run's segment from point i to the next. */
export function segmentOf(
  run: SubPath,
  i: number,
): [NodeXY, NodeXY, NodeXY, NodeXY] | null {
  const n = run.points.length;
  if (n < 2) return null;
  if (i < 0 || i >= n || (!run.closed && i === n - 1)) return null;
  const a = run.points[i]!;
  const b = run.points[(i + 1) % n]!;
  return [a, a.out ?? a, b.in ?? b, b];
}

/** The number of segments of a run. */
export function segmentCount(run: SubPath): number {
  const n = run.points.length;
  if (n < 2) return 0;
  return run.closed ? n : n - 1;
}

/** The point at t on a cubic curve. */
export function cubicAt(
  [p0, p1, p2, p3]: readonly [NodeXY, NodeXY, NodeXY, NodeXY],
  t: number,
): NodeXY {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/** The values of t in (0, 1) where one coordinate of a cubic has a turning point. */
function turningPoints(a: number, b: number, c: number, d: number): number[] {
  // Derivative / 3: (b - a)(1-t)² + 2(c - b)(1-t)t + (d - c)t², as αt² + βt + γ.
  const alpha = -a + 3 * b - 3 * c + d;
  const beta = 2 * (a - 2 * b + c);
  const gamma = b - a;
  const out: number[] = [];
  const scale = Math.max(Math.abs(alpha), Math.abs(beta), Math.abs(gamma));
  if (scale === 0) return out;
  if (Math.abs(alpha) <= scale * 1e-12) {
    if (beta !== 0) out.push(-gamma / beta);
  } else {
    const disc = beta * beta - 4 * alpha * gamma;
    if (disc >= 0) {
      const root = Math.sqrt(disc);
      out.push((-beta + root) / (2 * alpha), (-beta - root) / (2 * alpha));
    }
  }
  return out.filter((t) => t > 0 && t < 1);
}

/** A rectangle by its corners. */
export interface Extent {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * The extent of the curves of nodes (not of their handles), or null when
 * there are no points.
 */
export function nodesExtent(nodes: PathNodes): Extent | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (p: NodeXY): void => {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  for (const run of nodes) {
    for (const p of run.points) add(p);
    for (let i = 0; i < segmentCount(run); i += 1) {
      const seg = segmentOf(run, i)!;
      if (seg[1] === seg[0] && seg[2] === seg[3]) continue;
      for (const t of [
        ...turningPoints(seg[0].x, seg[1].x, seg[2].x, seg[3].x),
        ...turningPoints(seg[0].y, seg[1].y, seg[2].y, seg[3].y),
      ])
        add(cubicAt(seg, t));
    }
  }
  return x0 <= x1 ? { x0, y0, x1, y1 } : null;
}

/** Maps every position of nodes. */
export function mapNodes(nodes: PathNodes, map: (p: NodeXY) => NodeXY): SubPath[] {
  return nodes.map((run) => ({
    closed: run.closed,
    points: run.points.map((p) => {
      const at = map(p);
      return {
        x: at.x,
        y: at.y,
        ...(p.in !== undefined ? { in: map(p.in) } : {}),
        ...(p.out !== undefined ? { out: map(p.out) } : {}),
      };
    }),
    ...(run.role === "mark" ? { role: "mark" as const } : {}),
  }));
}

/** Nodes in fractions of a box of `w` by `h`, in its local units. */
export function nodesToLocal(nodes: PathNodes, w: number, h: number): SubPath[] {
  return mapNodes(nodes, (p) => ({ x: p.x * w, y: p.y * h }));
}

/** A box: top-left corner of the unturned box in the parent's space, size, rotation about its centre. */
export interface NodeBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
}

/**
 * The box that fits points given in the local units of `box`, keeping them
 * where they are on the canvas (also for a turned box), and the points as
 * fractions of the new box. Along a side of no length (all points in a
 * line), fractions are 0. Null when there are no points.
 */
export function fitNodes(
  local: PathNodes,
  box: NodeBox,
): { box: NodeBox; nodes: SubPath[] } | null {
  const extent = nodesExtent(local);
  if (extent === null) return null;
  const w = extent.x1 - extent.x0;
  const h = extent.y1 - extent.y0;
  // The new box's centre, from the old one's, in the box's own turned frame.
  const dx = extent.x0 + w / 2 - box.w / 2;
  const dy = extent.y0 + h / 2 - box.h / 2;
  const cos = Math.cos(box.rot);
  const sin = Math.sin(box.rot);
  const cx = box.x + box.w / 2 + dx * cos - dy * sin;
  const cy = box.y + box.h / 2 + dx * sin + dy * cos;
  const fx = (v: number): number => (w > 0 ? (v - extent.x0) / w : 0);
  const fy = (v: number): number => (h > 0 ? (v - extent.y0) / h : 0);
  return {
    box: { x: cx - w / 2, y: cy - h / 2, w, h, rot: box.rot },
    nodes: mapNodes(local, (p) => ({ x: fx(p.x), y: fy(p.y) })),
  };
}

// ---------------------------------------------------------------------------
// Editing points
// ---------------------------------------------------------------------------

/** Splits a cubic at t (de Casteljau): the two curves, the same outline. */
export function splitCubic(
  [p0, p1, p2, p3]: readonly [NodeXY, NodeXY, NodeXY, NodeXY],
  t: number,
): [[NodeXY, NodeXY, NodeXY, NodeXY], [NodeXY, NodeXY, NodeXY, NodeXY]] {
  const lerp = (a: NodeXY, b: NodeXY): NodeXY => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  const a = lerp(p0, p1);
  const b = lerp(p1, p2);
  const c = lerp(p2, p3);
  const d = lerp(a, b);
  const e = lerp(b, c);
  const m = lerp(d, e);
  return [
    [p0, a, d, m],
    [m, e, c, p3],
  ];
}

/** The nearest point of a segment to `at`: its t and distance. */
export function nearestOnSegment(
  seg: readonly [NodeXY, NodeXY, NodeXY, NodeXY],
  at: NodeXY,
): { t: number; distance: number } {
  const straight = seg[1] === seg[0] && seg[2] === seg[3];
  if (straight) {
    const dx = seg[3].x - seg[0].x;
    const dy = seg[3].y - seg[0].y;
    const len2 = dx * dx + dy * dy;
    const t =
      len2 > 0
        ? Math.max(
            0,
            Math.min(1, ((at.x - seg[0].x) * dx + (at.y - seg[0].y) * dy) / len2),
          )
        : 0;
    const p = { x: seg[0].x + dx * t, y: seg[0].y + dy * t };
    return { t, distance: Math.hypot(at.x - p.x, at.y - p.y) };
  }
  const dist = (t: number): number => {
    const p = cubicAt(seg, t);
    return Math.hypot(at.x - p.x, at.y - p.y);
  };
  const STEPS = 64;
  let best = 0;
  let bestD = dist(0);
  for (let i = 1; i <= STEPS; i += 1) {
    const d = dist(i / STEPS);
    if (d < bestD) {
      bestD = d;
      best = i / STEPS;
    }
  }
  // Narrow it down around the best sample.
  let lo = Math.max(0, best - 1 / STEPS);
  let hi = Math.min(1, best + 1 / STEPS);
  for (let k = 0; k < 40; k += 1) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (dist(m1) < dist(m2)) hi = m2;
    else lo = m1;
  }
  const t = (lo + hi) / 2;
  return { t, distance: dist(t) };
}

/**
 * Nodes with a new point on segment `i` of run `r` at t, splitting the curve
 * so that the outline stays the same.
 */
export function insertPoint(
  nodes: PathNodes,
  r: number,
  i: number,
  t: number,
): SubPath[] {
  return nodes.map((run, k) => {
    if (k !== r) return run;
    const seg = segmentOf(run, i);
    if (seg === null) return run;
    const n = run.points.length;
    const j = (i + 1) % n;
    const a = run.points[i]!;
    const b = run.points[j]!;
    const points = [...run.points];
    if (a.out === undefined && b.in === undefined) {
      const p = cubicAt(seg, t);
      points.splice(i + 1, 0, { x: p.x, y: p.y });
      return { ...run, points };
    }
    const [left, right] = splitCubic(seg, t);
    const withOut = (p: NodePoint, out: NodeXY): NodePoint => ({ ...p, out });
    const withIn = (p: NodePoint, inn: NodeXY): NodePoint => ({ ...p, in: inn });
    points[i] = withOut(a, left[1]);
    points[j] = withIn(points[j]!, right[2]);
    points.splice(i + 1, 0, { x: left[3].x, y: left[3].y, in: left[2], out: right[1] });
    return { ...run, points: points.map((p) => clean(p as MutablePoint)) };
  });
}

/** A point, by its run and its index in the run. */
export interface PointRef {
  readonly run: number;
  readonly index: number;
}

/** True if a point's handles are on one line through it, pointing opposite ways: a smooth point. */
export function isSmooth(p: NodePoint): boolean {
  if (p.in === undefined || p.out === undefined) return false;
  const ax = p.in.x - p.x;
  const ay = p.in.y - p.y;
  const bx = p.out.x - p.x;
  const by = p.out.y - p.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la === 0 || lb === 0) return false;
  const cross = (ax * by - ay * bx) / (la * lb);
  const dot = (ax * bx + ay * by) / (la * lb);
  return dot < 0 && Math.abs(cross) < 1e-6;
}

/** A point made a corner: no handles. */
export function cornerPoint(p: NodePoint): NodePoint {
  return { x: p.x, y: p.y };
}

/**
 * A point made smooth, with handles along the line from the point before it
 * to the point after it, a third of the way to each (to the one neighbour of
 * an end point of an open run).
 */
export function smoothPoint(run: SubPath, index: number): NodePoint {
  const n = run.points.length;
  const p = run.points[index]!;
  const prev =
    index > 0 ? run.points[index - 1] : run.closed ? run.points[n - 1] : undefined;
  const next =
    index < n - 1 ? run.points[index + 1] : run.closed ? run.points[0] : undefined;
  const a = prev ?? p;
  const b = next ?? p;
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return cornerPoint(p);
  dx /= len;
  dy /= len;
  const la = prev ? Math.hypot(prev.x - p.x, prev.y - p.y) / 3 : 0;
  const lb = next ? Math.hypot(next.x - p.x, next.y - p.y) / 3 : 0;
  return {
    x: p.x,
    y: p.y,
    ...(la > 0 ? { in: { x: p.x - dx * la, y: p.y - dy * la } } : {}),
    ...(lb > 0 ? { out: { x: p.x + dx * lb, y: p.y + dy * lb } } : {}),
  };
}

/**
 * Nodes without the points in `remove`. A run left with fewer than two
 * points is removed; a closed run left with two straight points is opened.
 */
export function removePoints(nodes: PathNodes, remove: readonly PointRef[]): SubPath[] {
  const gone = new Set(remove.map((p) => `${p.run}:${p.index}`));
  const out: SubPath[] = [];
  nodes.forEach((run, r) => {
    const points = run.points.filter((_, i) => !gone.has(`${r}:${i}`));
    if (points.length < 2) return;
    const closed =
      run.closed &&
      (points.length > 2 ||
        points.some((p) => p.in !== undefined || p.out !== undefined));
    out.push({ ...run, closed, points });
  });
  return out;
}
