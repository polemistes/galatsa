// SPDX-License-Identifier: GPL-3.0-or-later

// Lines whose ends are fastened to elements (docs/adr/0063). A line keeps its
// place as every element does; after each command that moved what an end is
// fastened to, the end is put back on it in the same undo step
// (`settleEnds`, an AfterCommand), so one undo takes back both. A line moved
// on its own lets go of what it no longer touches. Everything is worked out
// in the line's parent space from the document as it is, so it is exact deep
// in a frame far from the root.

import {
  GROUP_TYPE,
  Resolver,
  type ElementData,
  type ElementId,
  type Json,
  type Point,
} from "@galatsa/core";
import {
  moveElement,
  resizeElement,
  rotateElement,
  roots,
  yLookup,
} from "@galatsa/core/ydoc";
import {
  capabilitiesOf,
  readData,
  updateElementData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import * as Y from "yjs";
import { nodesEditable } from "./convert.ts";
import type { ShapeKind } from "./kind.ts";
import { isCourse } from "./kinds/course.ts";
import {
  boxToParent,
  endsOf,
  END_KEYS,
  fastenings,
  fastenWrites,
  parentToBox,
  type EndAt,
  type EndsPlace,
  type Fastening,
} from "./kinds/ends.ts";
import { readShape, type KindTable, type ShapeModel } from "./model.ts";
import { SHAPE_TYPE } from "./view.ts";

/** A box in some space: top-left corner of the unturned box, size, rotation. */
export interface PlacedBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
}

/** Which way a line leaves a side it is fastened to: across ("h") or up and down ("v"). */
export type Leaving = "h" | "v";

/** The four points an end may be fastened at besides anywhere: the middles of the sides. */
export const SIDE_POINTS: readonly EndAt[] = [
  [0.5, 0],
  [1, 0.5],
  [0.5, 1],
  [0, 0.5],
];

const centreOf = (box: PlacedBox): Point => ({
  x: box.x + box.w / 2,
  y: box.y + box.h / 2,
});

/**
 * What an element an end may be fastened to is, in the space `space`: its
 * box, or a group's bounds. Undefined when it cannot hold an end: gone, not
 * in the document, the line itself, a group the line is in, or a line.
 */
export function targetBox(
  r: Resolver,
  target: ElementId,
  space: ElementId | null,
  line: ElementId,
  isLine: (id: ElementId) => boolean,
): PlacedBox | undefined {
  const element = r.get(target);
  if (element === undefined || target === line || r.isGone(target)) return undefined;
  if (element.type === GROUP_TYPE) {
    if (r.isWithin(line, target)) return undefined;
    const bounds = r.boundsIn(target, space);
    return bounds === null ? undefined : { ...bounds, rot: 0 };
  }
  if (isLine(target)) return undefined;
  const local = r.localPosition(target);
  const d = r.offset(r.parentOf(target), space);
  const size = element.size ?? { w: 0, h: 0 };
  return {
    x: local.x + d.x,
    y: local.y + d.y,
    w: size.w,
    h: size.h,
    rot: element.rot ?? 0,
  };
}

/**
 * The point an end fastened to `box` stands at, and which way the line
 * leaves it: at `at`, or (null) at the middle of the side that faces
 * `toward`, the other end.
 */
export function fastenPoint(
  box: PlacedBox,
  at: EndAt | null,
  toward: Point,
): { readonly point: Point; readonly leaving: Leaving } {
  const local = at !== null ? { x: at[0] * box.w, y: at[1] * box.h } : undefined;
  // Which side, from where the point (or the other end) is seen from the centre.
  const seen = local ?? parentToBox(box, toward);
  const dx = seen.x - box.w / 2;
  const dy = seen.y - box.h / 2;
  const across = Math.abs(dx) * box.h >= Math.abs(dy) * box.w;
  const leaving: Leaving = across ? "h" : "v";
  if (local !== undefined) return { point: boxToParent(box, local), leaving };
  const side = across
    ? { x: dx >= 0 ? box.w : 0, y: box.h / 2 }
    : { x: box.w / 2, y: dy >= 0 ? box.h : 0 };
  return { point: boxToParent(box, side), leaving };
}

/**
 * Where two ends stand: a fastened end on what it is fastened to (`boxes`),
 * a free one where it is (`points`). An end fastened to the middle of a side
 * faces the other end: its fastening point if it has one, the centre of
 * what it is fastened to, or where it is.
 */
export function resolveEnds(
  points: readonly [Point, Point],
  fast: readonly [Fastening | null, Fastening | null],
  boxes: readonly [PlacedBox | undefined, PlacedBox | undefined],
): { points: [Point, Point]; leaving: [Leaving | null, Leaving | null] } {
  const reference = (e: 0 | 1): Point => {
    const box = boxes[e];
    const f = fast[e];
    if (f === null || box === undefined) return points[e];
    return f.at !== null
      ? boxToParent(box, { x: f.at[0] * box.w, y: f.at[1] * box.h })
      : centreOf(box);
  };
  const out: [Point, Point] = [points[0], points[1]];
  const leaving: [Leaving | null, Leaving | null] = [null, null];
  for (const e of [0, 1] as const) {
    const box = boxes[e];
    const f = fast[e];
    if (f === null || box === undefined) continue;
    const found = fastenPoint(box, f.at, reference(e === 0 ? 1 : 0));
    out[e] = found.point;
    leaving[e] = found.leaving;
  }
  return { points: out, leaving };
}

/** A right-angle line's route for how its ends leave what they are fastened to. */
function routeFor(
  now: string,
  leaving: readonly [Leaving | null, Leaving | null],
): string {
  const first = leaving[0] ?? (now.startsWith("v") ? "v" : "h");
  const last = leaving[1] ?? (now.endsWith("v") ? "v" : "h");
  if (first === last) return first === "h" ? "hvh" : "vhv";
  return first + last;
}

/** The box, rotation and parameters of a line of `kind` with its ends at `points`. */
export function placeLine(
  kind: ShapeKind,
  params: ShapeModel["params"],
  now: PlacedBox,
  points: readonly [Point, Point],
  leaving: readonly [Leaving | null, Leaving | null],
): EndsPlace {
  const placed = endsOf(kind)!.place(points[0], points[1], {
    rot: now.rot,
    h: now.h,
    line: { box: now, params },
  });
  if (!(kind.params ?? []).some((p) => p.key === "route")) return placed;
  const route = routeFor(params["route"] as string, leaving);
  return route === params["route"]
    ? placed
    : { ...placed, params: { ...placed.params, route } };
}

/** Where a line's ends are now, in its parent's space. */
export function endsNow(
  kind: ShapeKind,
  model: ShapeModel,
  box: PlacedBox,
): [Point, Point] {
  const [a, b] = endsOf(kind)!.at(box.w, box.h, model.params);
  return [boxToParent(box, a), boxToParent(box, b)];
}

/** A line as the commands see it. */
export interface LineState {
  readonly id: ElementId;
  readonly kind: ShapeKind;
  readonly model: ShapeModel;
  readonly data: ElementData;
  readonly parent: ElementId | null;
  readonly box: PlacedBox;
}

/** The line `id` if it is a shape of a kind drawn from point to point. */
export function lineState(
  ctx: Pick<CommandContext, "doc">,
  r: Resolver,
  table: KindTable,
  id: ElementId,
): LineState | undefined {
  const element = r.get(id);
  if (element === undefined || element.type !== SHAPE_TYPE || element.size === undefined)
    return undefined;
  const data = readData(ctx, id);
  const model = readShape(table, data, () => {});
  const kind = table.kinds.get(model.kind);
  if (kind === undefined || endsOf(kind) === undefined) return undefined;
  // Points a later version wrote with more than this one writes are left alone.
  if (isCourse(kind) && !nodesEditable(data, kind)) return undefined;
  const at = r.localPosition(id);
  return {
    id,
    kind,
    model,
    data,
    parent: r.parentOf(id),
    box: {
      x: at.x,
      y: at.y,
      w: element.size.w,
      h: element.size.h,
      rot: element.rot ?? 0,
    },
  };
}

/** True if `id` is a shape drawn from point to point (nothing is fastened to one). */
export function isLineShape(
  ctx: Pick<CommandContext, "doc">,
  r: Resolver,
  table: KindTable,
  id: ElementId,
): boolean {
  if (r.get(id)?.type !== SHAPE_TYPE) return false;
  const kind = table.kinds.get(readShape(table, readData(ctx, id), () => {}).kind);
  return kind !== undefined && endsOf(kind) !== undefined;
}

/** The boxes of what the ends are fastened to, undefined where that is not there to hold it. */
export function boxesOf(
  ctx: Pick<CommandContext, "doc">,
  r: Resolver,
  table: KindTable,
  line: LineState,
  fast: readonly [Fastening | null, Fastening | null],
): [PlacedBox | undefined, PlacedBox | undefined] {
  const isLine = (id: ElementId) => isLineShape(ctx, r, table, id);
  const one = (f: Fastening | null) =>
    f === null ? undefined : targetBox(r, f.el, line.parent, line.id, isLine);
  return [one(fast[0]), one(fast[1])];
}

/** The writes that put a line where `place` says, and fasten its ends as `fast` says. */
export interface LineWrites {
  readonly box: PlacedBox;
  readonly data: Readonly<Record<string, Json>>;
}

/** The writes for a line placed and fastened so, or undefined when it is so already. */
export function lineWrites(
  line: LineState,
  place: EndsPlace,
  fast: readonly [Fastening | null, Fastening | null],
): LineWrites | undefined {
  const data: Record<string, Json> = { ...place.params };
  for (const e of [0, 1] as const) Object.assign(data, fastenWrites(e, fast[e]));
  for (const [key, value] of Object.entries(data))
    if (sameJson(line.data[key] ?? null, value)) delete data[key];
  const b = line.box;
  const tol = closeness(b, place);
  const same =
    Math.abs(b.x - place.x) <= tol &&
    Math.abs(b.y - place.y) <= tol &&
    Math.abs(b.w - place.w) <= tol &&
    Math.abs(b.h - place.h) <= tol &&
    sameAngle(b.rot, place.rot);
  if (same && Object.keys(data).length === 0) return undefined;
  return {
    box: same ? b : { x: place.x, y: place.y, w: place.w, h: place.h, rot: place.rot },
    data,
  };
}

/** Writes a line's new place and fastenings, through the operations every command uses. */
export function writeLine(
  ctx: CommandContext,
  line: LineState,
  writes: LineWrites,
): void {
  if (Object.keys(writes.data).length > 0) updateElementData(ctx, line.id, writes.data);
  const { box } = writes;
  if (box === line.box) return;
  resizeElement(ctx.doc, line.id, box.w, box.h);
  if (!sameAngle(line.box.rot, box.rot)) rotateElement(ctx.doc, line.id, box.rot);
  moveElement(ctx.doc, line.id, box.x, box.y);
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
    );
  }
  return false;
}

/** How far apart two numbers of a line's place may be and count as the same. */
function closeness(a: PlacedBox, b: EndsPlace): number {
  const size = Math.max(a.w, a.h, b.w, b.h);
  const far = Math.max(Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y));
  return Math.max(size * 1e-9, far * 4 * Number.EPSILON);
}

function sameAngle(a: number, b: number): boolean {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(d, 2 * Math.PI - d) <= 1e-9;
}

function near(a: Point, b: Point, tol: number): boolean {
  return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
}

/** True if `id` or a container it is in is among `moved`. */
function touched(r: Resolver, id: ElementId, moved: ReadonlySet<ElementId>): boolean {
  for (
    let at: ElementId | null = id, n = 0;
    at !== null && n < 1024;
    at = r.parentOf(at), n++
  )
    if (moved.has(at)) return true;
  return false;
}

/** The ids of the shapes that have references: the lines that may have fastened ends. */
function withReferences(doc: Y.Doc): ElementId[] {
  const out: ElementId[] = [];
  for (const [id, map] of roots(doc).elements) {
    if (map.get("type") !== SHAPE_TYPE) continue;
    const refs = map.get("refs");
    if (refs instanceof Y.Map && refs.size > 0) out.push(id);
  }
  return out;
}

/**
 * Puts the fastened ends of lines back on what they are fastened to, after a
 * command moved `moved` (`AfterCommand`):
 * - an end whose element (or a container it is in) moved goes to its
 *   fastening point again;
 * - a line the command itself moved (`byCommand`; or a container it is in) while
 *   what an end is fastened to did not, lets go of it where the end no longer
 *   stands on it (the user moved the line, or that end); one that only what
 *   comes after commands moved, with the map it is on, is put back on it;
 * - an end fastened to something gone stays where it is, still fastened, so
 *   that undo of the delete fastens it again;
 * - a line the user may not change (locked, hidden) is left as it is.
 */
export function settleEnds(
  ctx: CommandContext,
  table: KindTable,
  moved: ReadonlySet<ElementId>,
  byCommand: ReadonlySet<ElementId> = moved,
): void {
  const r = new Resolver(yLookup(ctx.doc));
  for (const id of withReferences(ctx.doc)) {
    if (r.isGone(id) || r.isLocked(id)) continue;
    const line = lineState(ctx, r, table, id);
    if (line === undefined) continue;
    let fast = fastenings(line.model.params);
    if (fast[0] === null && fast[1] === null) continue;
    let boxes = boxesOf(ctx, r, table, line, fast);
    if (boxes[0] === undefined && boxes[1] === undefined) continue;
    const lineMoved = touched(r, id, moved);
    const targetMoved = fast.map(
      (f, e) => f !== null && boxes[e] !== undefined && touched(r, f.el, moved),
    );
    if (!lineMoved && !targetMoved[0] && !targetMoved[1]) continue;
    if (!capabilitiesOf(ctx, id).editContent) continue;
    const now = endsNow(line.kind, line.model, line.box);
    let resolved = resolveEnds(now, fast, boxes);
    if (lineMoved && touched(r, id, byCommand)) {
      // An end the user moved off what it is fastened to lets go of it.
      const letGo = ([0, 1] as const).map((e) => {
        const f = fast[e];
        const box = boxes[e];
        if (f === null || box === undefined || targetMoved[e]) return false;
        const tol = Math.max(box.w, box.h, line.box.w, line.box.h) * 1e-6;
        if (near(now[e], resolved.points[e], tol)) return false;
        if (f.at === null)
          for (const at of SIDE_POINTS)
            if (
              near(now[e], boxToParent(box, { x: at[0] * box.w, y: at[1] * box.h }), tol)
            )
              return false;
        return true;
      });
      if (letGo[0] || letGo[1]) {
        fast = [letGo[0] ? null : fast[0], letGo[1] ? null : fast[1]];
        boxes = [letGo[0] ? undefined : boxes[0], letGo[1] ? undefined : boxes[1]];
        resolved = resolveEnds(now, fast, boxes);
      }
    }
    // An end fastened to something gone keeps its fastening as it is.
    const place = placeLine(
      line.kind,
      line.model.params,
      line.box,
      resolved.points,
      resolved.leaving,
    );
    const writes = lineWrites(line, place, fast);
    if (writes !== undefined) writeLine(ctx, line, writes);
  }
}

/** Arguments of the command that moves one end of a line (SHAPE_MOVE_END). */
export interface MoveEndArgs {
  readonly id: ElementId;
  /** 0: the start, 1: the end. */
  readonly end: 0 | 1;
  /** Where the end goes, in the line's parent space, when it is not fastened. */
  readonly x: number;
  readonly y: number;
  /** The element the end is fastened to, or null for none. */
  readonly to: ElementId | null;
  /** The fastening point, [u, v] of the element's box, or null (or absent) for the side facing the other end. */
  readonly at?: readonly [number, number] | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Move-end arguments, checked for their form. */
export function readMoveEnd(args: unknown): MoveEndArgs | undefined {
  if (!isRecord(args)) return undefined;
  const { id, end, x, y, to, at } = args;
  if (typeof id !== "string" || (end !== 0 && end !== 1)) return undefined;
  if (typeof x !== "number" || !Number.isFinite(x)) return undefined;
  if (typeof y !== "number" || !Number.isFinite(y)) return undefined;
  if (to !== null && typeof to !== "string") return undefined;
  let point: EndAt | null = null;
  if (at !== undefined && at !== null) {
    if (!Array.isArray(at) || at.length !== 2) return undefined;
    const [u, v] = at as unknown[];
    if (typeof u !== "number" || typeof v !== "number") return undefined;
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return undefined;
    point = [u, v];
  }
  return { id, end, x, y, to, at: point };
}

/**
 * What moving one end of a line does: its new place and fastenings, worked
 * out from the document as it is. The other end stays where it is, on what
 * it is fastened to (its side may change to face the moved end). Undefined
 * when the end cannot be fastened there (`to` cannot hold an end).
 */
export function planMoveEnd(
  ctx: Pick<CommandContext, "doc">,
  r: Resolver,
  table: KindTable,
  line: LineState,
  a: Omit<MoveEndArgs, "id">,
): { place: EndsPlace; fast: [Fastening | null, Fastening | null] } | undefined {
  const fast = [...fastenings(line.model.params)] as [Fastening | null, Fastening | null];
  fast[a.end] = a.to === null ? null : { el: a.to, at: a.at ?? null };
  const boxes = boxesOf(ctx, r, table, line, fast);
  if (a.to !== null && boxes[a.end] === undefined) return undefined;
  const now = endsNow(line.kind, line.model, line.box);
  now[a.end] = { x: a.x, y: a.y };
  // The other end is put on what it is fastened to only if that is there.
  const other = a.end === 0 ? 1 : 0;
  const keepOther = fast[other] !== null && boxes[other] === undefined;
  const resolved = resolveEnds(now, keepOther ? withNull(fast, other) : fast, boxes);
  const place = placeLine(
    line.kind,
    line.model.params,
    line.box,
    resolved.points,
    resolved.leaving,
  );
  return { place, fast };
}

function withNull(
  fast: readonly [Fastening | null, Fastening | null],
  e: 0 | 1,
): [Fastening | null, Fastening | null] {
  return e === 0 ? [null, fast[1]] : [fast[0], null];
}

/** The data keys of the fastenings, for `references`. */
export function fastenedIds(model: ShapeModel): string[] {
  const out: string[] = [];
  for (const keys of END_KEYS) {
    const el = model.params[keys.el];
    if (typeof el === "string") out.push(el);
  }
  return out;
}
