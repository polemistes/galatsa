// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Curved arrow: an arrow along a curve, narrow where it starts and wide where
// it ends, for movements (docs/adr/0076). Its outline width is the width of
// the arrow at the tip's foot, and its outline colour the arrow's colour; it
// is one area, so nothing shows through where its parts meet. The tip and how
// much it narrows are measured in that width, so they stay right when the
// arrow is stretched. An arrow too short for its tip is drawn smaller, whole.

import { band, Course, drawAlong, drawBack, sideEnd, sideStart } from "../band.ts";
import { defineShapeKind, shapeLabel, type ShapeParam } from "../kind.ts";
import { nodesToLocal, type PathNodes } from "../nodes.ts";
import { BOW, COURSE_NODES, courseEnds } from "./course.ts";
import { END_PARAMS } from "./ends.ts";
import { NODES_KEY } from "./path.ts";

/** The tip's length, in widths of the arrow. */
const TIP_LENGTH: ShapeParam = {
  type: "number",
  key: "tipLength",
  label: shapeLabel("param.tipLength"),
  min: 0.5,
  max: 5,
  step: 0.1,
  default: 1.6,
};

/** The tip's width, in widths of the arrow. */
const TIP_WIDTH: ShapeParam = {
  type: "number",
  key: "tipWidth",
  label: shapeLabel("param.tipWidth"),
  min: 1,
  max: 5,
  step: 0.1,
  default: 2.2,
};

/** How much narrower it is where it starts: 0 not at all, 1 down to a point. */
const TAPER: ShapeParam = {
  type: "number",
  key: "taper",
  label: shapeLabel("param.taper"),
  min: 0,
  max: 1,
  step: 0.05,
  default: 0.7,
};

/** The tip takes at most this part of the arrow's length. */
const MOST_TIP = 0.6;

export const sweep = defineShapeKind({
  kind: "sweep",
  label: shapeLabel("kind.sweep"),
  description: shapeLabel("sweep.description"),
  shortcut: "u",
  closed: false,
  solid: true,
  drawing: "line",
  // Much wider than a line's: it is an area, not a line.
  defaults: { strokeWidth: 20 },
  params: [COURSE_NODES, TIP_LENGTH, TIP_WIDTH, TAPER, ...END_PARAMS],
  ends: courseEnds(BOW),
  outline({ marks }, { w, h, strokeWidth, params }) {
    if (!(strokeWidth > 0)) return;
    const course = new Course(nodesToLocal(params[NODES_KEY] as PathNodes, w, h)[0]!);
    if (!(course.length > 0)) return;
    const long = (params["tipLength"] as number) * strokeWidth;
    const scale = Math.min(1, (course.length * MOST_TIP) / long);
    const width = strokeWidth * scale;
    const foot = course.length - long * scale;
    const narrow = 1 - (params["taper"] as number);
    const half = (s: number) =>
      (width / 2) * (narrow + (1 - narrow) * Math.min(1, s / foot));
    const { right, left } = band(
      course,
      foot,
      half,
      ((width / 2) * (1 - narrow)) / foot,
      width,
    );
    // The tip points from its foot to the end of the course.
    const base = course.at(foot);
    const end = course.at(course.length);
    let ux = end.x - base.x;
    let uy = end.y - base.y;
    const d = Math.hypot(ux, uy);
    if (d > course.length * 1e-6) {
      ux /= d;
      uy /= d;
    } else {
      ux = end.tx;
      uy = end.ty;
    }
    const spread = ((params["tipWidth"] as number) * width) / 2;
    const start = sideStart(left) ?? base;
    marks.moveTo(start.x, start.y);
    drawAlong(marks, left);
    marks.lineTo(base.x + uy * spread, base.y - ux * spread);
    marks.lineTo(end.x, end.y);
    marks.lineTo(base.x - uy * spread, base.y + ux * spread);
    const back = sideEnd(right);
    if (back !== undefined) marks.lineTo(back.x, back.y);
    drawBack(marks, right);
    marks.closePath();
  },
});
