// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Free shape: runs of points joined by straight lines and cubic curves, each
// run open (stroked) or closed (filled and stroked), stored as fractions of
// the box under the data key `nodes` (docs/adr/0053). Made by the pen tool,
// or from any other kind by "Convert to free shape"; its points are edited
// with the point tool. Its joins and ends are parameters, so a rectangle
// made free keeps its sharp corners.

import { defineShapeKind, shapeLabel, type DataParam, type ShapeParam } from "../kind.ts";
import {
  allowsNodes,
  BOX_NODES,
  LONG_RUN,
  nodesJson,
  readNodes,
  traceNodes,
  type PathNodes,
} from "../nodes.ts";

/** The data key of a free shape's points. */
export const NODES_KEY = "nodes";
/** The form of `nodes`, which the kinds drawn along a line of points share (kinds/course.ts). */
export const NODES_FORM = "nodes";

const NODES: DataParam = {
  type: "data",
  key: NODES_KEY,
  form: NODES_FORM,
  label: shapeLabel("param.nodes"),
  default: nodesJson(BOX_NODES),
  read: readNodes,
  allows: allowsNodes,
  // A closed run with a curve and an open run beside it.
  sample: [
    {
      closed: true,
      points: [
        { x: 0, y: 1, out: { x: 0, y: 0.2 } },
        { x: 0.5, y: 0, in: { x: 0.1, y: 0 }, out: { x: 0.9, y: 0 } },
        { x: 1, y: 1, in: { x: 1, y: 0.2 } },
      ],
    },
    {
      closed: false,
      points: [
        { x: 0.3, y: 0.7 },
        { x: 0.5, y: 0.45, in: { x: 0.35, y: 0.45 } },
        { x: 0.7, y: 0.7 },
      ],
    },
  ],
};

const JOIN: ShapeParam = {
  type: "choice",
  key: "join",
  label: shapeLabel("param.join"),
  options: [
    { value: "round", label: shapeLabel("param.join.round") },
    { value: "miter", label: shapeLabel("param.join.miter") },
    { value: "bevel", label: shapeLabel("param.join.bevel") },
  ],
  default: "round",
};

const CAP: ShapeParam = {
  type: "choice",
  key: "cap",
  label: shapeLabel("param.cap"),
  options: [
    { value: "round", label: shapeLabel("param.cap.round") },
    { value: "butt", label: shapeLabel("param.cap.butt") },
    { value: "square", label: shapeLabel("param.cap.square") },
  ],
  default: "round",
};

export const path = defineShapeKind({
  kind: "path",
  label: shapeLabel("kind.path"),
  quick: false,
  closed: true,
  drawing: "none",
  params: [NODES, JOIN, CAP],
  strokeEnds: (params) => ({
    join: params["join"] as "round" | "miter" | "bevel",
    cap: params["cap"] as "round" | "butt" | "square",
  }),
  fills: (params) =>
    (params[NODES_KEY] as PathNodes).some((run) => run.closed && run.role !== "mark"),
  isDetailed: (params) =>
    (params[NODES_KEY] as PathNodes).some((run) => run.points.length > LONG_RUN),
  outline(out, { w, h, params, least }) {
    traceNodes(out, params[NODES_KEY] as PathNodes, w, h, least);
  },
});
