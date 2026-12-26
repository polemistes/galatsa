// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The geometry of the kinds drawn along a line of points (the curved arrow
// and the front line, docs/adr/0076): the length of the line and the point
// at a distance along it (`Course`), and the area a pen of a given width
// covers as it goes along it (`band`), as one outline of cubic curves.
//
// The two sides of a band are the line moved out by half the width. Where the
// line turns more sharply than half its width, the inner side runs backwards
// for a stretch and crosses itself; the loop that makes is cut off where it
// crosses (`cutLoops`), so the outline is clean, also when the shape is made a
// free shape, and no loop cancels out and leaves a hole in the fill.

import type { Path } from "@galatsa/extension-api";
import { cubicAt, segmentCount, segmentOf, type NodeXY, type SubPath } from "./nodes.ts";

type Cubic = readonly [NodeXY, NodeXY, NodeXY, NodeXY];

/** A point of a course: where it is, the unit direction there, and how fast it turns. */
export interface CoursePoint extends NodeXY {
  readonly tx: number;
  readonly ty: number;
}

/** A course point with what the band's sides are worked out from. */
interface Rib extends CoursePoint {
  /** Length per step of the segment's own parameter. */
  readonly speed: number;
  /** Turn (radians, positive clockwise on screen) per step of the parameter. */
  readonly turn: number;
}

interface Segment {
  readonly curve: Cubic;
  readonly straight: boolean;
  /** The distance along the course where it starts, and its own length. */
  readonly from: number;
  readonly length: number;
  /** Lengths from its start to each of `steps + 1` even steps of the parameter. */
  readonly table: readonly number[];
}

/** Five-point Gauss–Legendre quadrature on [-1, 1]. */
const GAUSS: readonly (readonly [number, number])[] = [
  [0, 0.5688888888888889],
  [-0.5384693101056831, 0.47862867049936647],
  [0.5384693101056831, 0.47862867049936647],
  [-0.906179845938664, 0.23692688505618908],
  [0.906179845938664, 0.23692688505618908],
];

/** The derivative of a cubic at t. */
function velocity([p0, p1, p2, p3]: Cubic, t: number): NodeXY {
  const u = 1 - t;
  const a = 3 * u * u;
  const b = 6 * u * t;
  const c = 3 * t * t;
  return {
    x: a * (p1.x - p0.x) + b * (p2.x - p1.x) + c * (p3.x - p2.x),
    y: a * (p1.y - p0.y) + b * (p2.y - p1.y) + c * (p3.y - p2.y),
  };
}

/** The second derivative of a cubic at t. */
function acceleration([p0, p1, p2, p3]: Cubic, t: number): NodeXY {
  const u = 1 - t;
  return {
    x: 6 * (u * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x)),
    y: 6 * (u * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y)),
  };
}

/** The length of a cubic from t0 to t1, for a piece short enough to be smooth. */
function arcLength(curve: Cubic, t0: number, t1: number): number {
  const half = (t1 - t0) / 2;
  const mid = (t0 + t1) / 2;
  let sum = 0;
  for (const [x, w] of GAUSS) {
    const v = velocity(curve, mid + half * x);
    sum += w * Math.hypot(v.x, v.y);
  }
  return sum * half;
}

/** The size of a cubic: the length of its control polygon. */
function sizeOf([a, b, c, d]: Cubic): number {
  return (
    Math.hypot(b.x - a.x, b.y - a.y) +
    Math.hypot(c.x - b.x, c.y - b.y) +
    Math.hypot(d.x - c.x, d.y - c.y)
  );
}

/**
 * The unit direction of a cubic at t. Where it stands still (an end whose
 * handle is on the point itself), the direction it leaves or arrives in.
 */
function direction(curve: Cubic, t: number, size: number): NodeXY {
  const v = velocity(curve, t);
  const speed = Math.hypot(v.x, v.y);
  if (speed > size * 1e-9) return { x: v.x / speed, y: v.y / speed };
  const [p0, p1, p2, p3] = curve;
  // Towards (or from) the first control point that is somewhere else.
  const ahead = t < 0.5;
  const at = ahead ? p0 : p3;
  for (const q of ahead ? [p1, p2, p3] : [p2, p1, p0]) {
    const dx = ahead ? q.x - at.x : at.x - q.x;
    const dy = ahead ? q.y - at.y : at.y - q.y;
    const d = Math.hypot(dx, dy);
    if (d > size * 1e-9) return { x: dx / d, y: dy / d };
  }
  return { x: 1, y: 0 };
}

/** How many steps a segment's length is tabled in, for a course of `count` segments. */
function tableSteps(count: number): number {
  return Math.max(4, Math.min(32, Math.ceil(2048 / count)));
}

/** A run of points as a line with a length, in the units of its points. */
export class Course {
  readonly length: number;
  readonly #segments: Segment[] = [];

  constructor(run: SubPath) {
    let from = 0;
    const count = segmentCount(run);
    const steps = tableSteps(count);
    for (let i = 0; i < count; i += 1) {
      const curve = segmentOf(run, i)!;
      const straight = curve[1] === curve[0] && curve[2] === curve[3];
      const table = [0];
      if (straight)
        table.push(Math.hypot(curve[3].x - curve[0].x, curve[3].y - curve[0].y));
      else
        for (let k = 0; k < steps; k += 1)
          table.push(table[k]! + arcLength(curve, k / steps, (k + 1) / steps));
      const length = table[table.length - 1]!;
      // Two points on top of each other: no way between them.
      if (!(length > 0) || !Number.isFinite(length)) continue;
      this.#segments.push({ curve, straight, from, length, table });
      from += length;
    }
    this.length = from;
  }

  /**
   * The point `s` along the course. Before `from` and after `to` (its start
   * and its end, or two corners of it), the course goes on straight.
   */
  at(s: number, from = 0, to = this.length): CoursePoint {
    if (this.#segments.length === 0) return { x: 0, y: 0, tx: 1, ty: 0 };
    const inside = Math.max(from, Math.min(to, s));
    let index = this.#indexAt(inside);
    // At its end, the way it arrives, not the way it goes on.
    if (inside === to && index > 0 && this.#segments[index]!.from === to) index -= 1;
    const segment = this.#segments[index]!;
    const p = ribAt(segment, parameterAt(segment, inside - segment.from));
    const beyond = s - inside;
    if (beyond === 0) return p;
    return { ...p, x: p.x + p.tx * beyond, y: p.y + p.ty * beyond };
  }

  /**
   * Where the course turns by more than `angle` at a point of it, seen over
   * the distance `scale` to each side too (so that a jagged line's small
   * corners do not count), no two nearer each other than `scale`.
   */
  sharpCorners(angle: number, scale: number): number[] {
    const out: number[] = [];
    const least = Math.cos(angle);
    for (let i = 1; i < this.#segments.length; i += 1) {
      const s = this.#segments[i]!.from;
      if (s < scale || s > this.length - scale) continue;
      if (out.length > 0 && s - out[out.length - 1]! < scale) continue;
      const before = ribAt(this.#segments[i - 1]!, 1);
      const p = ribAt(this.#segments[i]!, 0);
      if (before.tx * p.tx + before.ty * p.ty > least) continue;
      const a = this.at(s - scale);
      const b = this.at(s + scale);
      const ax = p.x - a.x;
      const ay = p.y - a.y;
      const bx = b.x - p.x;
      const by = b.y - p.y;
      const size = Math.hypot(ax, ay) * Math.hypot(bx, by);
      if (size > 0 && ax * bx + ay * by <= least * size) out.push(s);
    }
    return out;
  }

  /** The distances along the course of its points between `a` and `b`, both left out. */
  corners(a: number, b: number): number[] {
    const out: number[] = [];
    for (let i = this.#indexAt(a) + 1; i < this.#segments.length; i += 1) {
      const s = this.#segments[i]!.from;
      if (s >= b) break;
      if (s > a) out.push(s);
    }
    return out;
  }

  /** The index of the segment a distance along the course is in. */
  #indexAt(s: number): number {
    let lo = 0;
    let hi = this.#segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.#segments[mid]!.from <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The segments from the start to `end`, with the parameter each is used to. */
  *upTo(end: number): Generator<{ readonly segment: Segment; readonly to: number }> {
    for (const segment of this.#segments) {
      if (segment.from >= end) return;
      const rest = end - segment.from;
      yield { segment, to: rest >= segment.length ? 1 : parameterAt(segment, rest) };
    }
  }
}

/** The parameter of a segment at a length from its start. */
function parameterAt(segment: Segment, s: number): number {
  const { table, curve } = segment;
  if (segment.straight) return Math.max(0, Math.min(1, s / segment.length));
  const steps = table.length - 1;
  let lo = 0;
  let hi = steps - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (table[mid]! <= s) lo = mid;
    else hi = mid - 1;
  }
  const t0 = lo / steps;
  const t1 = (lo + 1) / steps;
  const whole = table[lo + 1]! - table[lo]!;
  if (!(whole > 0)) return t0;
  let t = t0 + ((s - table[lo]!) / whole) * (t1 - t0);
  for (let i = 0; i < 3; i += 1) {
    const v = velocity(curve, t);
    const speed = Math.hypot(v.x, v.y);
    if (!(speed > 0)) break;
    const off = table[lo]! + arcLength(curve, t0, t) - s;
    t = Math.max(t0, Math.min(t1, t - off / speed));
  }
  return t;
}

/** The length from a segment's start to its parameter `t`. */
function lengthTo(segment: Segment, t: number): number {
  if (segment.straight) return t * segment.length;
  const steps = segment.table.length - 1;
  const k = Math.min(steps - 1, Math.floor(t * steps));
  return segment.table[k]! + arcLength(segment.curve, k / steps, t);
}

function ribAt(segment: Segment, t: number): Rib {
  const { curve } = segment;
  if (segment.straight) {
    const [a, , , b] = curve;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return {
      x: a.x + dx * t,
      y: a.y + dy * t,
      tx: dx / segment.length,
      ty: dy / segment.length,
      speed: segment.length,
      turn: 0,
    };
  }
  const p = cubicAt(curve, t);
  const size = sizeOf(curve);
  const v = velocity(curve, t);
  const a = acceleration(curve, t);
  const d = direction(curve, t, size);
  const speed = Math.hypot(v.x, v.y);
  const turn = speed > size * 1e-9 ? (v.x * a.y - v.y * a.x) / (speed * speed) : 0;
  return { ...p, tx: d.x, ty: d.y, speed, turn };
}

// ---------------------------------------------------------------------------
// The band
// ---------------------------------------------------------------------------

/** A piece of a band's side: a cubic curve, or a straight line. */
interface Piece {
  readonly curve: Cubic;
  readonly line: boolean;
  /** It runs backwards: the inner side of a turn sharper than half the width. */
  readonly back: boolean;
}

/** A band's two sides, from its start to its end. */
export interface Band {
  /** On the right of the way along the course, as seen on screen. */
  readonly right: readonly Piece[];
  /** On its left. */
  readonly left: readonly Piece[];
}

/** 1: the right side (as seen on screen, y down); -1: the left. */
type Side = 1 | -1;

/** The most times a segment is halved to follow its band's sides. */
const MAX_DEPTH = 9;
/** The largest turn within one piece of a side, as the cosine of it (45 degrees). */
const PIECE_TURN = Math.SQRT1_2;

/** Where a side is at a rib, and how it moves per step of the segment's parameter. */
interface SidePoint extends NodeXY {
  readonly dx: number;
  readonly dy: number;
  /** Its speed along the course's direction: below 0 where it runs backwards. */
  readonly along: number;
}

/**
 * The band `half(s)` wide to each side of the first `end` of a course, where
 * `half` changes evenly by `slope` per length; `width` is its largest whole
 * width, which how closely the curves are followed is measured by.
 */
export function band(
  course: Course,
  end: number,
  half: (s: number) => number,
  slope: number,
  width: number,
): Band {
  const right: Piece[] = [];
  const left: Piece[] = [];
  const tolerance = width / 250;

  const sideAt = (side: Side, rib: Rib, s: number): SidePoint => {
    const h = half(s);
    // The normal on the right of the way: the direction turned clockwise.
    const nx = -rib.ty * side;
    const ny = rib.tx * side;
    const along = rib.speed - side * h * rib.turn;
    const out = slope * rib.speed;
    return {
      x: rib.x + nx * h,
      y: rib.y + ny * h,
      dx: along * rib.tx + out * nx,
      dy: along * rib.ty + out * ny,
      along,
    };
  };

  interface Station {
    readonly t: number;
    readonly rib: Rib;
    readonly right: SidePoint;
    readonly left: SidePoint;
  }
  const station = (segment: Segment, t: number): Station => {
    const rib = ribAt(segment, t);
    const s = segment.from + lengthTo(segment, t);
    return { t, rib, right: sideAt(1, rib, s), left: sideAt(-1, rib, s) };
  };

  const pieceBetween = (a: SidePoint, b: SidePoint, dt: number): Cubic => [
    a,
    { x: a.x + (a.dx * dt) / 3, y: a.y + (a.dy * dt) / 3 },
    { x: b.x - (b.dx * dt) / 3, y: b.y - (b.dy * dt) / 3 },
    b,
  ];

  const follow = (segment: Segment, a: Station, b: Station, depth: number): void => {
    const dt = b.t - a.t;
    const sides = [
      { key: "right", pieces: right },
      { key: "left", pieces: left },
    ] as const;
    const curves = sides.map(({ key }) => pieceBetween(a[key], b[key], dt));
    const inner = [0.25, 0.5, 0.75].map((f) => station(segment, a.t + f * dt));
    if (depth < MAX_DEPTH) {
      let close = a.rib.tx * b.rib.tx + a.rib.ty * b.rib.ty >= PIECE_TURN;
      sides.forEach(({ key }, i) => {
        if (!close) return;
        const back = a[key].along <= 0;
        for (const at of inner) {
          const p = cubicAt(curves[i]!, (at.t - a.t) / dt);
          if (Math.hypot(p.x - at[key].x, p.y - at[key].y) > tolerance) close = false;
          if (at[key].along <= 0 !== back) close = false;
        }
        if (b[key].along <= 0 !== back) close = false;
      });
      if (!close) {
        follow(segment, a, inner[1]!, depth + 1);
        follow(segment, inner[1]!, b, depth + 1);
        return;
      }
    }
    sides.forEach(({ key, pieces }, i) => {
      pieces.push({
        curve: curves[i]!,
        line: false,
        back: a[key].along <= 0 || b[key].along <= 0 || inner[1]![key].along <= 0,
      });
    });
  };

  let before: Station | null = null;
  for (const { segment, to } of course.upTo(end)) {
    const a = station(segment, 0);
    const b = station(segment, to);
    if (before !== null) corner(right, left, before.rib, a.rib, half(segment.from));
    if (segment.straight) {
      right.push({ curve: straight(a.right, b.right), line: true, back: false });
      left.push({ curve: straight(a.left, b.left), line: true, back: false });
    } else follow(segment, a, b, 0);
    before = b;
  }
  return { right: cutLoops(right, 1, width / 2), left: cutLoops(left, -1, width / 2) };
}

/** A straight line as a cubic that goes along it evenly. */
const straight = (a: NodeXY, b: NodeXY): Cubic => [
  a,
  { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 },
  { x: b.x - (b.x - a.x) / 3, y: b.y - (b.y - a.y) / 3 },
  b,
];

/** The band's sides around a corner of the course: rounded on the outside, a jump back on the inside. */
function corner(right: Piece[], left: Piece[], a: Rib, b: Rib, h: number): void {
  const turn = Math.atan2(a.tx * b.ty - a.ty * b.tx, a.tx * b.tx + a.ty * b.ty);
  if (Math.abs(turn) < 1e-6 || !(h > 0)) return;
  const outer: Side = turn > 0 ? -1 : 1;
  const on = (side: Side, tx: number, ty: number): NodeXY => ({
    x: b.x - ty * side * h,
    y: b.y + tx * side * h,
  });
  const pieces = Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9);
  const step = turn / pieces;
  const k = (4 / 3) * Math.tan(step / 4) * h;
  const round = outer === 1 ? right : left;
  for (let i = 0; i < pieces; i += 1) {
    const [t0, t1] = [i * step, (i + 1) * step].map((angle) => ({
      x: a.tx * Math.cos(angle) - a.ty * Math.sin(angle),
      y: a.tx * Math.sin(angle) + a.ty * Math.cos(angle),
    })) as [NodeXY, NodeXY];
    const p0 = on(outer, t0.x, t0.y);
    const p1 = on(outer, t1.x, t1.y);
    // The outside goes forwards round the corner, along the turning direction.
    round.push({
      curve: [
        p0,
        { x: p0.x + Math.abs(k) * t0.x, y: p0.y + Math.abs(k) * t0.y },
        { x: p1.x - Math.abs(k) * t1.x, y: p1.y - Math.abs(k) * t1.y },
        p1,
      ],
      line: false,
      back: false,
    });
  }
  const inside: Side = outer === 1 ? -1 : 1;
  (inside === 1 ? right : left).push({
    curve: straight(on(inside, a.tx, a.ty), on(inside, b.tx, b.ty)),
    line: true,
    back: true,
  });
}

// ---------------------------------------------------------------------------
// Cutting off the loops of an inner side
// ---------------------------------------------------------------------------

/** How many pieces away from a stretch that runs backwards its crossing is looked for. */
const CROSSING_REACH = 48;

/**
 * A side without the loops it makes where it runs backwards: the piece before
 * such a stretch and the piece after it are cut where they cross. A stretch at
 * the very start or end is left out. Where nothing crosses (the line beside the
 * turn is shorter than the band is wide), the side goes straight across.
 */
function cutLoops(pieces: readonly Piece[], side: Side, reach: number): Piece[] {
  const done: Piece[] = [];
  let k = 0;
  /** What is left of piece `k` after a cut. */
  let rest: Piece | null = null;
  while (k < pieces.length) {
    const piece: Piece = rest ?? pieces[k]!;
    rest = null;
    if (!piece.back) {
      done.push(piece);
      k += 1;
      continue;
    }
    let end = k;
    while (end + 1 < pieces.length && pieces[end + 1]!.back) end += 1;
    if (done.length === 0 || end === pieces.length - 1) {
      k = end + 1;
      continue;
    }
    const cut = nearestCrossing(done, pieces, k, end, side, reach);
    if (cut !== null) {
      done.length = cut.a + 1;
      done[cut.a] = cutPiece(done[cut.a]!, 0, cut.ta);
      k = cut.b;
      rest = cutPiece(pieces[cut.b]!, cut.tb, 1);
      continue;
    }
    done.push({
      curve: straight(piece.curve[0], pieces[end]!.curve[3]),
      line: true,
      back: false,
    });
    k = end + 1;
  }
  return done;
}

interface Crossing {
  /** The piece before the loop (an index of `done`) and where it is cut. */
  readonly a: number;
  readonly ta: number;
  /** The piece after it (an index of `pieces`) and where it is cut. */
  readonly b: number;
  readonly tb: number;
}

/** The crossing nearest to the stretch `from`..`to` that cuts off the loop it makes. */
function nearestCrossing(
  done: readonly Piece[],
  pieces: readonly Piece[],
  from: number,
  to: number,
  side: Side,
  reach: number,
): Crossing | null {
  const most = Math.min(CROSSING_REACH, done.length);
  const mostAfter = Math.min(CROSSING_REACH, pieces.length - 1 - to);
  const at = pieces[from]!.curve[0];
  for (let sum = 0; sum <= most + mostAfter - 2; sum += 1)
    for (let i = Math.max(0, sum - mostAfter + 1); i <= Math.min(sum, most - 1); i += 1) {
      const a = done.length - 1 - i;
      const b = to + 1 + (sum - i);
      const before = done[a]!;
      const after = pieces[b]!;
      if (after.back) continue;
      const hit = crossing(before.curve, after.curve);
      if (hit === null) continue;
      const x = cubicAt(before.curve, hit.ta);
      // The loop turns against the side it is on; a line that crosses itself
      // further along turns the other way, and is not cut.
      const loop: NodeXY[] = [x, before.curve[3]];
      for (let j = a + 1; j < done.length; j += 1) loop.push(done[j]!.curve[3]);
      for (let j = from; j < b; j += 1) loop.push(pieces[j]!.curve[3]);
      if (signedArea(loop) * side >= 0) continue;
      // Not further away than the sides of a corner this sharp meet.
      const d0 = direction(before.curve, hit.ta, sizeOf(before.curve));
      const d1 = direction(after.curve, hit.tb, sizeOf(after.curve));
      const cos = d0.x * d1.x + d0.y * d1.y;
      const lean = Math.sqrt(Math.max(0, 1 - cos) / Math.max(1e-9, 1 + cos));
      if (Math.hypot(x.x - at.x, x.y - at.y) > 3 * reach * (1 + lean)) continue;
      return { a, ta: hit.ta, b, tb: hit.tb };
    }
  return null;
}

/** Twice the area of a polygon, positive when it goes clockwise on screen. */
function signedArea(points: readonly NodeXY[]): number {
  let sum = 0;
  const o = points[0]!;
  for (let i = 1; i + 1 < points.length; i += 1) {
    const p = points[i]!;
    const q = points[i + 1]!;
    sum += (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  }
  return sum;
}

/** The part of a piece from t0 to t1. */
function cutPiece(piece: Piece, t0: number, t1: number): Piece {
  if (t0 === 0 && t1 === 1) return piece;
  const [p0, , , p3] = piece.curve;
  const v0 = velocity(piece.curve, t0);
  const v1 = velocity(piece.curve, t1);
  const a = t0 === 0 ? p0 : cubicAt(piece.curve, t0);
  const b = t1 === 1 ? p3 : cubicAt(piece.curve, t1);
  const k = (t1 - t0) / 3;
  return {
    ...piece,
    curve: [
      a,
      { x: a.x + v0.x * k, y: a.y + v0.y * k },
      { x: b.x - v1.x * k, y: b.y - v1.y * k },
      b,
    ],
  };
}

/** Where two curves cross, looked for between chords of both and then made exact. */
function crossing(a: Cubic, b: Cubic): { ta: number; tb: number } | null {
  if (!boxesMeet(a, b)) return null;
  const CHORDS = 6;
  const chords = (c: Cubic) =>
    Array.from({ length: CHORDS + 1 }, (_, i) => cubicAt(c, i / CHORDS));
  const pa = chords(a);
  const pb = chords(b);
  // From the end of `a` and the start of `b`: the crossing nearest to the loop.
  for (let sum = 0; sum <= 2 * CHORDS - 2; sum += 1)
    for (let j = Math.max(0, sum - CHORDS + 1); j <= Math.min(sum, CHORDS - 1); j += 1) {
      const i = CHORDS - 1 - (sum - j);
      const hit = chordsCross(pa[i]!, pa[i + 1]!, pb[j]!, pb[j + 1]!);
      if (hit === null) continue;
      return refined(a, b, (i + hit.u) / CHORDS, (j + hit.v) / CHORDS);
    }
  return null;
}

function boxesMeet(a: Cubic, b: Cubic): boolean {
  for (const k of ["x", "y"] as const) {
    const aLow = Math.min(a[0][k], a[1][k], a[2][k], a[3][k]);
    const aHigh = Math.max(a[0][k], a[1][k], a[2][k], a[3][k]);
    const bLow = Math.min(b[0][k], b[1][k], b[2][k], b[3][k]);
    const bHigh = Math.max(b[0][k], b[1][k], b[2][k], b[3][k]);
    if (aHigh < bLow || bHigh < aLow) return false;
  }
  return true;
}

function chordsCross(
  a: NodeXY,
  b: NodeXY,
  c: NodeXY,
  d: NodeXY,
): { u: number; v: number } | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const cross = rx * sy - ry * sx;
  if (cross === 0) return null;
  const u = ((c.x - a.x) * sy - (c.y - a.y) * sx) / cross;
  const v = ((c.x - a.x) * ry - (c.y - a.y) * rx) / cross;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { u, v } : null;
}

/** Newton's method on a(ta) = b(tb), from a near guess. */
function refined(a: Cubic, b: Cubic, ta: number, tb: number): { ta: number; tb: number } {
  const clamp = (t: number) => Math.max(0, Math.min(1, t));
  let best = { ta: clamp(ta), tb: clamp(tb) };
  const gap = (at: { ta: number; tb: number }) => {
    const p = cubicAt(a, at.ta);
    const q = cubicAt(b, at.tb);
    return { x: q.x - p.x, y: q.y - p.y };
  };
  let off = gap(best);
  for (let i = 0; i < 12; i += 1) {
    const va = velocity(a, best.ta);
    const vb = velocity(b, best.tb);
    const det = -va.x * vb.y + va.y * vb.x;
    if (det === 0) break;
    const next = {
      ta: clamp(best.ta + (-off.x * vb.y + off.y * vb.x) / det),
      tb: clamp(best.tb + (va.x * off.y - va.y * off.x) / det),
    };
    const nextOff = gap(next);
    if (!(Math.hypot(nextOff.x, nextOff.y) < Math.hypot(off.x, off.y))) break;
    best = next;
    off = nextOff;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Drawing the sides
// ---------------------------------------------------------------------------

/** Where a side starts, or undefined for one with nothing in it. */
export function sideStart(pieces: readonly Piece[]): NodeXY | undefined {
  return pieces[0]?.curve[0];
}

/** Where a side ends. */
export function sideEnd(pieces: readonly Piece[]): NodeXY | undefined {
  return pieces[pieces.length - 1]?.curve[3];
}

/** Draws a side on from its start, which the path is at. */
export function drawAlong(path: Path, pieces: readonly Piece[]): void {
  for (const { curve, line } of pieces) {
    const [, c1, c2, to] = curve;
    if (line) path.lineTo(to.x, to.y);
    else path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y);
  }
}

/** Draws a side back from its end, which the path is at, to its start. */
export function drawBack(path: Path, pieces: readonly Piece[]): void {
  for (let i = pieces.length - 1; i >= 0; i -= 1) {
    const { curve, line } = pieces[i]!;
    const [to, c1, c2] = curve;
    if (line) path.lineTo(to.x, to.y);
    else path.bezierCurveTo(c2.x, c2.y, c1.x, c1.y, to.x, to.y);
  }
}
