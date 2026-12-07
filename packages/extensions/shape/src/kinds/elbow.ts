// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Right-angle line: from one corner of its box to the opposite one, in
// pieces along the box's sides (docs/adr/0063). `start` says which corner it
// starts at; `route` whether it leaves and arrives along the width (h) or the
// height (v): "hvh" and "vhv" have three pieces, with the middle one at `mid`
// of the way; "hv" and "vh" two. It has the arrow's heads. Its ends are
// fastened as a line's are; where both are fastened to sides, the route
// follows the sides.

import type { Point } from "@galatsa/core";
import { defineShapeKind, shapeLabel, type DataParam, type ShapeParam } from "../kind.ts";
import { END_HEAD, headedRun, HEAD_SIZE, START_HEAD } from "./arrow.ts";
import { END_PARAMS, type EndsPlace, type KindEnds } from "./ends.ts";

/** The corner the line starts at: [0 or 1, 0 or 1], fractions of the box. */
const START: DataParam = {
  type: "data",
  key: "start",
  label: shapeLabel("param.start"),
  default: [0, 0],
  read: (value) =>
    Array.isArray(value) && value.length === 2 && value.every((n) => n === 0 || n === 1)
      ? [value[0] as number, value[1] as number]
      : undefined,
  allows: (value) =>
    Array.isArray(value) && value.length === 2 && value.every((n) => n === 0 || n === 1),
  sample: [1, 0],
};

export const ROUTES = ["hvh", "vhv", "hv", "vh"] as const;
export type Route = (typeof ROUTES)[number];

const ROUTE: ShapeParam = {
  type: "choice",
  key: "route",
  label: shapeLabel("param.route"),
  options: ROUTES.map((value) => ({ value, label: shapeLabel(`param.route.${value}`) })),
  default: "hvh",
};

const MID: ShapeParam = {
  type: "number",
  key: "mid",
  label: shapeLabel("param.mid"),
  min: 0,
  max: 1,
  step: 0.05,
  default: 0.5,
};

/** The corners of the line, in its local box, from start to end. */
export function elbowPoints(
  w: number,
  h: number,
  start: readonly [number, number],
  route: string,
  mid: number,
): Point[] {
  const s = { x: start[0] * w, y: start[1] * h };
  const e = { x: (1 - start[0]) * w, y: (1 - start[1]) * h };
  switch (route) {
    case "vhv": {
      const y = s.y + mid * (e.y - s.y);
      return [s, { x: s.x, y }, { x: e.x, y }, e];
    }
    case "hv":
      return [s, { x: e.x, y: s.y }, e];
    case "vh":
      return [s, { x: s.x, y: e.y }, e];
    default: {
      const x = s.x + mid * (e.x - s.x);
      return [s, { x, y: s.y }, { x, y: e.y }, e];
    }
  }
}

const ELBOW_ENDS: KindEnds = {
  at(w, h, params) {
    const [sx, sy] = params["start"] as [number, number];
    return [
      { x: sx * w, y: sy * h },
      { x: (1 - sx) * w, y: (1 - sy) * h },
    ];
  },
  place(a, b, now): EndsPlace {
    // In the box's own axes (it keeps its rotation): the box that has the
    // ends at opposite corners.
    const c = Math.cos(now.rot);
    const s = Math.sin(now.rot);
    const into = (p: Point) => ({ x: c * p.x + s * p.y, y: -s * p.x + c * p.y });
    const la = into(a);
    const lb = into(b);
    const w = Math.abs(lb.x - la.x);
    const h = Math.abs(lb.y - la.y);
    const mx = (la.x + lb.x) / 2;
    const my = (la.y + lb.y) / 2;
    // The centre back in the parent's axes.
    const cx = c * mx - s * my;
    const cy = s * mx + c * my;
    return {
      x: cx - w / 2,
      y: cy - h / 2,
      w,
      h,
      rot: now.rot,
      params: { start: [la.x > lb.x ? 1 : 0, la.y > lb.y ? 1 : 0] },
    };
  },
};

export const elbow = defineShapeKind({
  kind: "elbow",
  label: shapeLabel("kind.elbow"),
  shortcut: "j",
  // Advanced mode only, so that quick mode's toolbar keeps its width
  // (docs/adr/0063).
  quick: false,
  closed: false,
  drawing: "line",
  join: "miter",
  cap: "butt",
  params: [START, ROUTE, MID, START_HEAD, END_HEAD, HEAD_SIZE, ...END_PARAMS],
  ends: ELBOW_ENDS,
  outline(out, { w, h, strokeWidth, params }) {
    const points = elbowPoints(
      w,
      h,
      params["start"] as [number, number],
      params["route"] as string,
      params["mid"] as number,
    );
    headedRun(out, points, strokeWidth, params);
  },
});
