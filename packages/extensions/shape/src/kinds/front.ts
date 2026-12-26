// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Front line: a line with teeth along one side, triangles or half circles, as
// a front is drawn on a map (docs/adr/0076). The teeth stand evenly along the
// line, on the same side all the way, also round sharp corners: a tooth points
// straight out from the piece of the line it stands on. The line and its teeth
// are one area in the outline's colour. The teeth are measured in the line's
// width, so they stay the same when the line is stretched, and there are more
// or fewer of them.

import type { Path } from "@galatsa/extension-api";
import {
  band,
  Course,
  drawAlong,
  drawBack,
  sideEnd,
  sideStart,
  type CoursePoint,
} from "../band.ts";
import { defineShapeKind, shapeLabel, type DataParam, type ShapeParam } from "../kind.ts";
import {
  nodesToLocal,
  traceRun,
  type NodePoint,
  type NodeXY,
  type PathNodes,
} from "../nodes.ts";
import { COURSE_NODES, courseEnds } from "./course.ts";
import { END_PARAMS } from "./ends.ts";
import { NODES_KEY } from "./path.ts";

export const TEETH = ["triangle", "round", "none"] as const;

const TOOTH: ShapeParam = {
  type: "choice",
  key: "tooth",
  label: shapeLabel("param.tooth"),
  options: TEETH.map((value) => ({ value, label: shapeLabel(`param.tooth.${value}`) })),
  default: "triangle",
};

/** How wide a tooth is along the line, in widths of the line. */
const TOOTH_SIZE: ShapeParam = {
  type: "number",
  key: "toothSize",
  label: shapeLabel("param.toothSize"),
  min: 1,
  max: 20,
  step: 0.5,
  default: 5,
};

/** The space between two teeth, in widths of a tooth. 0: side by side. */
const TOOTH_GAP: ShapeParam = {
  type: "number",
  key: "toothGap",
  label: shapeLabel("param.toothGap"),
  min: 0,
  max: 10,
  step: 0.25,
  default: 1,
};

/** The data key of the side the teeth are on, which "Switch side" changes. */
export const TOOTH_SIDE_KEY = "toothSide";

/** The side the teeth are on: 1 on the left of the way from start to end, -1 on the right. */
const TOOTH_SIDE: DataParam = {
  type: "data",
  key: TOOTH_SIDE_KEY,
  label: shapeLabel("param.toothSide"),
  default: 1,
  read: (value) => (value === 1 || value === -1 ? value : undefined),
  allows: (value) => value === 1 || value === -1,
  sample: -1,
};

/** A corner that turns more than this (60 degrees) is a sharp one, which no tooth stands on. */
const SHARP = Math.PI / 3;
/** A triangle's height, as a fraction of its width. */
const TRIANGLE_HEIGHT = 0.8;
/**
 * The most teeth drawn: a trip wire against a long line with tiny teeth, which
 * would take too long to draw. Beyond it, they stand further apart.
 */
const MOST_TEETH = 2000;
/** The handles of a quarter circle, as a fraction of its radius. */
const QUARTER = (4 / 3) * Math.tan(Math.PI / 8);

export const front = defineShapeKind({
  kind: "front",
  label: shapeLabel("kind.front"),
  description: shapeLabel("front.description"),
  shortcut: "w",
  quick: false,
  closed: false,
  solid: true,
  drawing: "line",
  pointByPoint: true,
  defaults: { strokeWidth: 4 },
  params: [COURSE_NODES, TOOTH, TOOTH_SIZE, TOOTH_GAP, TOOTH_SIDE, ...END_PARAMS],
  // Straight, as other lines; points and handles bend it.
  ends: courseEnds(0),
  outline({ marks }, { w, h, strokeWidth, params }) {
    if (!(strokeWidth > 0)) return;
    const course = new Course(nodesToLocal(params[NODES_KEY] as PathNodes, w, h)[0]!);
    if (!(course.length > 0)) return;
    const radius = strokeWidth / 2;
    drawLine(marks, course, radius);
    const tooth = params["tooth"] as (typeof TEETH)[number];
    if (tooth === "none") return;
    // A line shorter than a tooth has one, as wide as the line is long.
    const wanted = (params["toothSize"] as number) * strokeWidth;
    const size = Math.min(wanted, course.length);
    const pitch = size * (1 + (params["toothGap"] as number));
    const count = Math.min(
      MOST_TEETH,
      Math.max(1, Math.floor(course.length / pitch + 1e-9)),
    );
    const side = params[TOOTH_SIDE_KEY] as number;
    for (const place of places(course, size, count))
      drawTooth(marks, course, {
        ...place,
        size,
        radius,
        side,
        round: tooth === "round",
      });
  },
});

/** Where a tooth stands: its middle along the course, on the part of it from `from` to `to`. */
interface Place {
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

/**
 * Where `count` teeth stand: evenly along the course. A sharp corner parts it,
 * and the teeth that would stand on each part stand evenly there, so that none
 * is squeezed together on the corner itself.
 */
function places(course: Course, size: number, count: number): Place[] {
  const pitch = course.length / count;
  const ends = [0, ...course.sharpCorners(SHARP, size), course.length];
  const out: Place[] = [];
  let before = 0;
  for (let i = 0; i + 1 < ends.length; i += 1) {
    const from = ends[i]!;
    const to = ends[i + 1]!;
    // The teeth whose even places are before the end of this part.
    const upTo = i + 2 === ends.length ? count : Math.round(to / pitch);
    const here = Math.min(upTo - before, Math.floor((to - from) / size + 1e-9));
    before = upTo;
    for (let k = 0; k < here; k += 1)
      out.push({ at: from + ((k + 0.5) * (to - from)) / here, from, to });
  }
  return out;
}

/** The line itself, with round ends, as one area. */
function drawLine(path: Path, course: Course, radius: number): void {
  const { right, left } = band(course, course.length, () => radius, 0, 2 * radius);
  const a = course.at(0);
  const b = course.at(course.length);
  const start = sideStart(left) ?? a;
  path.moveTo(start.x, start.y);
  drawAlong(path, left);
  cap(path, b, radius, 1);
  const back = sideEnd(right);
  if (back !== undefined) path.lineTo(back.x, back.y);
  drawBack(path, right);
  cap(path, a, radius, -1);
  path.closePath();
}

/** A half circle round an end of the line: from its left to its right at the end, back at the start. */
function cap(path: Path, p: CoursePoint, radius: number, way: 1 | -1): void {
  const angle = Math.atan2(p.ty, p.tx) - (way * Math.PI) / 2;
  path.arc(p.x, p.y, radius, angle, angle + Math.PI);
}

interface Tooth extends Place {
  readonly size: number;
  /** Half the line's width: the tooth stands on the line's edge. */
  readonly radius: number;
  readonly side: number;
  readonly round: boolean;
}

/**
 * One tooth. Its foot is on the middle of the line, under the line's own
 * area, so there is no seam between them; what shows is `size` wide at the
 * line's edge.
 */
function drawTooth(path: Path, course: Course, tooth: Tooth): void {
  const { at, from, to, size, radius, side, round } = tooth;
  const high = round ? size / 2 : size * TRIANGLE_HEIGHT;
  // A triangle's sides go on in under the edge to the middle of the line.
  const reach = round ? size / 2 : (size / 2) * ((high + radius) / high);
  const a = course.at(at - reach, from, to);
  const b = course.at(at + reach, from, to);
  const m = course.at(at);
  // It points straight out from the piece of the line between its feet.
  let ux = b.x - a.x;
  let uy = b.y - a.y;
  const d = Math.hypot(ux, uy);
  if (d > reach * 1e-6) {
    ux /= d;
    uy /= d;
  } else {
    // The line turns right back under it.
    ux = a.tx;
    uy = a.ty;
  }
  // Out on the left of the way for side 1, on the right for -1.
  const nx = uy * side;
  const ny = -ux * side;
  const off = (p: NodeXY, along: number, out: number): NodeXY => ({
    x: p.x + ux * along + nx * out,
    y: p.y + uy * along + ny * out,
  });
  const tip = off(m, 0, radius + high);
  const foot = footOf(course, tooth, reach, a, b, radius / 2);
  // What is over the foot: a corner, or a half circle standing on the edge.
  const k = (size / 2) * QUARTER;
  const right = off(b, 0, radius);
  const left = off(a, 0, radius);
  const over: NodePoint[] = round
    ? [
        { ...right, out: off(right, 0, k) },
        { ...tip, in: off(tip, k, 0), out: off(tip, -k, 0) },
        { ...left, in: off(left, 0, k) },
      ]
    : [tip];
  const middle = round ? off(m, 0, radius) : tip;
  const pieces = foot.slice(1).map((q, i) => [foot[i]!, q, middle] as const);
  // The foot of a tooth on a sharp corner may fold: then each part by itself,
  // since parts that turn different ways would cancel out.
  if (pieces.every((part) => turnOf(part) * side <= 0)) area(path, [...foot, ...over]);
  else {
    for (const part of pieces) area(path, part);
    if (round) area(path, over);
  }
}

/** Twice the area of a polygon, positive when it goes clockwise on screen. */
function turnOf(points: readonly NodeXY[]): number {
  const o = points[0]!;
  let sum = 0;
  for (let i = 1; i + 1 < points.length; i += 1) {
    const p = points[i]!;
    const q = points[i + 1]!;
    sum += (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  }
  return sum;
}

/** Adds an area that turns clockwise, as the line's own does, so that they add up in the fill. */
function area(path: Path, points: readonly NodePoint[]): void {
  const turn = turnOf(points);
  if (turn === 0) return;
  traceRun(path, {
    closed: true,
    points:
      turn > 0
        ? points
        : points.toReversed().map((p) => ({
            x: p.x,
            y: p.y,
            ...(p.out !== undefined ? { in: p.out } : {}),
            ...(p.in !== undefined ? { out: p.in } : {}),
          })),
  });
}

/**
 * The course under a tooth, from `a` to `b`: straight across where the line
 * is within `slack` of that, else along the line, with its corners.
 */
function footOf(
  course: Course,
  { at, from, to }: Place,
  reach: number,
  a: CoursePoint,
  b: CoursePoint,
  slack: number,
): NodePoint[] {
  const start = Math.max(from, at - reach);
  const end = Math.min(to, at + reach);
  const between = [
    ...course.corners(start, end),
    at - reach / 2,
    at,
    at + reach / 2,
  ].filter((s) => s > start && s < end);
  const points = [...new Set(between)].sort((x, y) => x - y).map((s) => course.at(s));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  const off = (p: NodeXY) =>
    chord > 0
      ? Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / chord
      : Math.hypot(p.x - a.x, p.y - a.y);
  const along = points.every((p) => off(p) <= slack) ? [] : points;
  return [a, ...along, b].map((p) => ({ x: p.x, y: p.y }));
}
