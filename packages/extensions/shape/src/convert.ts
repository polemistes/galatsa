// SPDX-License-Identifier: GPL-3.0-or-later

// Making any shape a free shape (docs/adr/0053), without replacing the
// element: its outline, as the kind draws it now, becomes points (arcs as
// cubic curves), its box is fitted to them, and the keys only the old kind
// had are removed. And the writes that change a free shape's points, with
// the box fitted again, so that what did not move stays where it was on the
// canvas, also in a turned box.

import type { ElementData, Json } from "@galatsa/core";
import { recorded } from "./draw.ts";
import {
  fillsOf,
  strokeEndsOf,
  type ShapeKind,
  type ShapeParam,
  type StrokeEnds,
} from "./kind.ts";
import { courseRun } from "./kinds/course.ts";
import { NODES_KEY } from "./kinds/path.ts";
import { allowsParam, readShape, type KindTable } from "./model.ts";
import {
  allowsNodes,
  fitNodes,
  nodesFromOps,
  nodesJson,
  nodesToLocal,
  readNodes,
  type NodeBox,
  type PathNodes,
  type SubPath,
} from "./nodes.ts";

/** The kind every shape can become. */
export const PATH_KIND = "path";

/** A shape's outline as points in its box's local units, and how it is stroked. */
export interface ShapeAsPoints {
  readonly nodes: SubPath[];
  readonly ends: StrokeEnds;
  /**
   * The fill must be taken away: an open kind stroked a closed run, which a
   * free shape would fill.
   */
  readonly unfill: boolean;
}

/**
 * The outline of shape data in a box of `w` by `h` as points, in the box's
 * local units: the body's runs (all closed, as the fill takes them, in a kind
 * that fills), the runs only stroked as open runs, and the marks as runs with
 * the role "mark". Undefined for a kind this version does not know.
 */
export function shapeAsPoints(
  table: KindTable,
  data: ElementData,
  box: { readonly w: number; readonly h: number },
): ShapeAsPoints | undefined {
  const model = readShape(table, data, () => {});
  const kind = table.kinds.get(model.kind);
  if (kind === undefined) return undefined;
  const { body, lines, marks } = recorded(kind, model, box);
  const fills = fillsOf(kind, model.params);
  const bodyRuns = nodesFromOps(body.ops, fills ? { closed: true } : {});
  const lineRuns = lines === null ? [] : nodesFromOps(lines.ops, { closed: false });
  const markRuns =
    marks === null ? [] : nodesFromOps(marks.ops, { role: "mark", closed: true });
  return {
    nodes: [...bodyRuns, ...lineRuns, ...markRuns],
    ends: strokeEndsOf(kind, model.params),
    unfill: !fills && bodyRuns.some((run) => run.closed),
  };
}

/** What a change of a shape writes: data keys, keys removed, and its new box. */
export interface ShapeRewrite {
  readonly writes: ElementData;
  readonly removed: string[];
  readonly box: NodeBox;
}

/**
 * The change that makes a shape in `box` a free shape: its kind, points,
 * joins and ends; the old kind's keys removed; the box fitted to the points.
 * Undefined for a free shape already, a kind this version does not know, or
 * an outline with no points to keep (a line of no length).
 */
export function toPathRewrite(
  table: KindTable,
  data: ElementData,
  box: NodeBox,
): ShapeRewrite | undefined {
  const model = readShape(table, data, () => {});
  const from = table.kinds.get(model.kind);
  if (from === undefined || from.kind === PATH_KIND) return undefined;
  const to = table.kinds.get(PATH_KIND);
  if (to === undefined) return undefined;
  const shape = shapeAsPoints(table, data, box);
  if (shape === undefined || shape.nodes.length === 0) return undefined;
  const fitted = fitNodes(shape.nodes, box);
  if (fitted === null) return undefined;
  const nodes = nodesJson(fitted.nodes);
  if (!allowsNodes(nodes)) return undefined;
  const writes: Record<string, Json> = {
    kind: PATH_KIND,
    [NODES_KEY]: nodes,
    join: shape.ends.join,
    cap: shape.ends.cap,
  };
  if (shape.unfill) writes["fill"] = null;
  const keep = new Set((to.params ?? []).map((p) => p.key));
  const removed = (from.params ?? [])
    .map((p) => p.key)
    .filter((key) => !keep.has(key) && Object.hasOwn(data, key));
  return { writes: writes as ElementData, removed, box: fitted.box };
}

/** The parameter that holds a kind's points: a free shape's and a course's; undefined for other kinds. */
export function nodesParam(kind: ShapeKind | undefined): ShapeParam | undefined {
  return kind?.params?.find((param) => param.key === NODES_KEY);
}

/**
 * True if this version can rewrite a shape's points without losing any
 * of them: none are stored (the default) or they are of the form it writes
 * itself. Points a later version wrote with more (a role it does not know,
 * keys of its own, more than MAX_POINTS) are drawn as far as they are
 * understood, but not changed here, so that nothing of them is lost.
 */
export function nodesEditable(data: ElementData, kind: ShapeKind | undefined): boolean {
  const param = nodesParam(kind);
  if (param === undefined) return false;
  const stored = data[NODES_KEY];
  return stored === undefined || allowsParam(param, stored);
}

/**
 * The change that gives a shape of `kind` in `box` the points `local`, in the
 * box's local units: the points as fractions of the box fitted to them.
 * Undefined if they are not points this version writes in that kind (too
 * many, not finite, none at all; for a course, more than one open run).
 */
export function nodesRewrite(
  local: PathNodes,
  box: NodeBox,
  kind: ShapeKind,
): ShapeRewrite | undefined {
  const param = nodesParam(kind);
  if (param === undefined) return undefined;
  const read = readNodes(local);
  if (read === undefined || read.length !== local.length) return undefined;
  if (read.some((run, i) => run.points.length !== local[i]!.points.length))
    return undefined;
  const runs = read.filter((run) => run.points.length > 0);
  // A shape of single points would show nothing.
  if (!runs.some((run) => run.points.length > 1)) return undefined;
  const fitted = fitNodes(runs, box);
  if (fitted === null) return undefined;
  const nodes = nodesJson(fitted.nodes);
  if (!allowsParam(param, nodes)) return undefined;
  return { writes: { [NODES_KEY]: nodes } as ElementData, removed: [], box: fitted.box };
}

/**
 * The points and the box a shape with points in `box` gets when it becomes a
 * course `to` (a drawn line made a front, a curved arrow made one): its first
 * line, where it is, open. Undefined for a shape without points of its own.
 */
export function courseRewrite(
  from: ShapeKind,
  data: ElementData,
  nodes: PathNodes,
  box: NodeBox,
  to: ShapeKind,
): ShapeRewrite | undefined {
  if (!nodesEditable(data, from)) return undefined;
  const run = courseRun(nodesToLocal(nodes, box.w, box.h));
  return run && nodesRewrite([run], box, to);
}
