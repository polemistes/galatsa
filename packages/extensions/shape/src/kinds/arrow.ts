// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Arrow: a line drawn from point to point, as the line kind is, with an
// arrowhead at the end, at the start, at both or at neither. The shaft is
// stroked with flat ends that meet the heads, so that it never shows through
// a tip, even half transparent; an end without a head gets a round end as a
// mark instead, so that it looks like the line's.

import type { Point } from "@galatsa/core";
import {
  defineShapeKind,
  shapeLabel,
  type ShapeGeometry,
  type ShapeOutline,
  type ShapeParam,
} from "../kind.ts";
import { END_PARAMS } from "./ends.ts";

export const START_HEAD: ShapeParam = {
  type: "choice",
  key: "startHead",
  label: shapeLabel("param.startHead"),
  options: [
    { value: "none", label: shapeLabel("param.startHead.none") },
    { value: "arrow", label: shapeLabel("param.startHead.arrow") },
  ],
  default: "none",
};

export const END_HEAD: ShapeParam = {
  type: "choice",
  key: "endHead",
  label: shapeLabel("param.endHead"),
  options: [
    { value: "none", label: shapeLabel("param.endHead.none") },
    { value: "arrow", label: shapeLabel("param.endHead.arrow") },
  ],
  default: "arrow",
};

/**
 * The size of the heads: a head is this many times the outline width plus
 * HEAD_BASE world units long, so that a thin arrow's heads are still seen.
 */
export const HEAD_SIZE: ShapeParam = {
  type: "number",
  key: "headSize",
  label: shapeLabel("param.headSize"),
  min: 1,
  max: 6,
  step: 0.5,
  default: 3,
};

/** World units added to the outline width for a head's length (see HEAD_SIZE). */
const HEAD_BASE = 3;
/** A head's half width, as a fraction of its length. */
const HEAD_SPREAD = 0.5;

/**
 * Strokes a run of points (at least two) into `body`, with heads or round
 * ends as marks: the arrow's two points, a right-angle line's corners. The
 * first and the last piece are shortened where a head sits, so the shaft
 * never shows through a tip.
 */
export function headedRun(
  { body, marks }: Pick<ShapeOutline, "body" | "marks">,
  run: readonly Point[],
  strokeWidth: number,
  params: ShapeGeometry["params"],
): void {
  // A piece of no length (a right-angle line with a side of 0) has no direction.
  const points = run.filter(
    (p, i) => i === 0 || p.x !== run[i - 1]!.x || p.y !== run[i - 1]!.y,
  );
  if (points.length < 2) points.push(run[run.length - 1]!);
  const n = points.length;
  const start = params["startHead"] === "arrow";
  const end = params["endHead"] === "arrow";
  const heads = (start ? 1 : 0) + (end ? 1 : 0);
  // Heads share the length of the piece they sit on when it is too short for them.
  const size = (params["headSize"] as number) * (strokeWidth + HEAD_BASE);
  const piece = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  const room = n === 2 ? piece(points[0]!, points[1]!) / Math.max(1, heads) : Infinity;
  const first = piece(points[0]!, points[1]!);
  const last = piece(points[n - 2]!, points[n - 1]!);
  const startLength = start
    ? Math.max(0, Math.min(size, room, n === 2 ? room : first))
    : 0;
  const endLength = end ? Math.max(0, Math.min(size, room, n === 2 ? room : last)) : 0;
  /** The point `length` along from `a` towards `b`, and the unit direction. */
  const along = (a: Point, b: Point, length: number) => {
    const d = piece(a, b);
    const ux = d > 0 ? (b.x - a.x) / d : 1;
    const uy = d > 0 ? (b.y - a.y) / d : 0;
    return { x: a.x + ux * length, y: a.y + uy * length, ux, uy };
  };
  const s = along(points[0]!, points[1]!, startLength);
  const e = along(points[n - 1]!, points[n - 2]!, endLength);
  body.moveTo(s.x, s.y);
  for (let i = 1; i < n - 1; i++) body.lineTo(points[i]!.x, points[i]!.y);
  body.lineTo(e.x, e.y);
  const radius = strokeWidth / 2;
  const tip = (
    at: Point,
    u: { ux: number; uy: number },
    has: boolean,
    length: number,
  ) => {
    // `u` points from the tip into the line.
    if (has) {
      const spread = length * HEAD_SPREAD;
      const bx = at.x + u.ux * length;
      const by = at.y + u.uy * length;
      marks.moveTo(at.x, at.y);
      marks.lineTo(bx - u.uy * spread, by + u.ux * spread);
      marks.lineTo(bx + u.uy * spread, by - u.ux * spread);
      marks.closePath();
    } else if (radius > 0) {
      const angle = Math.atan2(u.uy, u.ux);
      marks.moveTo(
        at.x + Math.cos(angle + Math.PI / 2) * radius,
        at.y + Math.sin(angle + Math.PI / 2) * radius,
      );
      marks.arc(at.x, at.y, radius, angle + Math.PI / 2, angle + (3 * Math.PI) / 2);
      marks.closePath();
    }
  };
  tip(points[0]!, s, start, startLength);
  tip(points[n - 1]!, e, end, endLength);
}

export const arrow = defineShapeKind({
  kind: "arrow",
  label: shapeLabel("kind.arrow"),
  shortcut: "a",
  closed: false,
  drawing: "line",
  cap: "butt",
  params: [START_HEAD, END_HEAD, HEAD_SIZE, ...END_PARAMS],
  outline(out, { w, h, strokeWidth, params }) {
    const y = h / 2;
    headedRun(
      out,
      [
        { x: 0, y },
        { x: w, y },
      ],
      strokeWidth,
      params,
    );
  },
});
