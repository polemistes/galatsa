// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The ends of the kinds drawn from point to point (the line, the arrow, the
// right-angle line), and where they are fastened (docs/adr/0063). The four
// keys are part of the file format: `fromEl` and `toEl` hold the id of the
// element an end is fastened to (listed in the envelope's `refs`), or null;
// `fromAt` and `toAt` the point it is fastened at, as a fraction [u, v] of
// that element's box, or null for the middle of the side that faces the
// other end. They do not change how the shape is drawn: the line's box is
// written where its ends are, as for every element.

import type { Json, Point } from "@galatsa/core";
import { shapeLabel, type DataParam, type ParamValue, type ShapeKind } from "../kind.ts";

/** The form of an element id (docs/adr/0001, section 3.1). */
const ID = /^(?!__proto__$)[A-Za-z0-9_-]{1,64}$/;

/** A fastening point: [u, v], fractions of the box, within reach of it. */
export type EndAt = readonly [number, number];

/** How far outside its box a fastening point may be, as a fraction of it. */
const AT_REACH = 4;

function readId(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && ID.test(value) ? value : undefined;
}

function readAt(value: unknown): EndAt | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const [u, v] = value as unknown[];
  if (typeof u !== "number" || typeof v !== "number") return undefined;
  if (!Number.isFinite(u) || !Number.isFinite(v)) return undefined;
  // Lenient for growth: drawn as the nearest point within reach.
  const clamp = (n: number) => Math.min(AT_REACH, Math.max(-AT_REACH, n));
  return [clamp(u), clamp(v)];
}

function allowsAt(value: unknown): boolean {
  const at = readAt(value);
  return (
    at === null ||
    (at !== undefined && Array.isArray(value) && value[0] === at[0] && value[1] === at[1])
  );
}

function elementParam(key: "fromEl" | "toEl"): DataParam {
  return {
    type: "data",
    key,
    label: shapeLabel(`param.${key}`),
    default: null,
    read: readId,
    allows: (value) => readId(value) !== undefined,
    sample: "fastened",
    drawn: false,
  };
}

function atParam(key: "fromAt" | "toAt"): DataParam {
  return {
    type: "data",
    key,
    label: shapeLabel(`param.${key}`),
    default: null,
    read: readAt,
    allows: allowsAt,
    sample: [0.5, 0],
    drawn: false,
  };
}

export const FROM_EL = elementParam("fromEl");
export const TO_EL = elementParam("toEl");
export const FROM_AT = atParam("fromAt");
export const TO_AT = atParam("toAt");

/** The four parameters every kind drawn from point to point lists. */
export const END_PARAMS: readonly DataParam[] = [FROM_EL, FROM_AT, TO_EL, TO_AT];

/** The keys of an end's fastening: 0 is the start, 1 the end. */
export const END_KEYS = [
  { el: "fromEl", at: "fromAt" },
  { el: "toEl", at: "toAt" },
] as const;

/** Where an end is fastened, as read: the element and the point, or null when it is free. */
export interface Fastening {
  readonly el: string;
  readonly at: EndAt | null;
}

/** The fastenings of a shape's two ends, from its parameters. */
export function fastenings(
  params: Readonly<Record<string, ParamValue>>,
): readonly [Fastening | null, Fastening | null] {
  const one = (end: 0 | 1): Fastening | null => {
    const el = params[END_KEYS[end].el];
    if (typeof el !== "string") return null;
    const at = params[END_KEYS[end].at];
    return { el, at: Array.isArray(at) ? (at as unknown as EndAt) : null };
  };
  return [one(0), one(1)];
}

/** The data writes that fasten an end (or free it: `to` null). */
export function fastenWrites(end: 0 | 1, to: Fastening | null): Record<string, Json> {
  const keys = END_KEYS[end];
  return {
    [keys.el]: to?.el ?? null,
    [keys.at]: to?.at === null || to === null ? null : [to.at[0], to.at[1]],
  };
}

/**
 * Where a kind drawn from point to point has its ends, and how a box is made
 * for two ends. Points are in the element's local box (unturned, origin at
 * its top-left corner) for `at`, and in its parent's space for `place`.
 */
export interface KindEnds {
  at(w: number, h: number, params: Readonly<Record<string, ParamValue>>): [Point, Point];
  /**
   * The box (top-left corner of the unturned box, size), rotation and
   * parameter writes that put the ends at `a` and `b`; `now` is how it
   * is before.
   */
  place(a: Point, b: Point, now: EndsNow): EndsPlace;
}

/** What a line is like before its ends are put somewhere else. */
export interface EndsNow {
  /** The element's rotation and height (0 and 0 for a new line). */
  readonly rot: number;
  readonly h: number;
  /** The line itself, for a kind whose form follows its ends; none for a new line. */
  readonly line?: {
    readonly box: LineBox;
    readonly params: Readonly<Record<string, ParamValue>>;
  };
  /** For a new line that bends: to the other side than usual. */
  readonly flip?: boolean;
}

/** A line's box in its parent's space: top-left corner of the unturned box, size, rotation. */
export interface LineBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
}

export interface EndsPlace {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
  readonly params: Readonly<Record<string, Json>>;
}

const TAU = 2 * Math.PI;

function normalized(rot: number): number {
  const r = ((rot % TAU) + TAU) % TAU;
  return r === TAU ? 0 : r;
}

/**
 * The ends of a line along the middle of its box, from left to right; the
 * element's rotation is its direction (docs/adr/0010). Its height is kept.
 */
export const STRAIGHT_ENDS: KindEnds = {
  at: (w, h) => [
    { x: 0, y: h / 2 },
    { x: w, y: h / 2 },
  ],
  place(a, b, now) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const w = Math.hypot(dx, dy);
    const rot = w > 0 ? normalized(Math.atan2(dy, dx)) : now.rot;
    const h = now.h;
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    return { x: cx - w / 2, y: cy - h / 2, w, h, rot, params: {} };
  },
};

/** A point of the local box (w, h) in the parent's space, for a box at (x, y) turned by `rot`. */
export function boxToParent(box: LineBox, p: Point): Point {
  const cx = box.w / 2;
  const cy = box.h / 2;
  const c = Math.cos(box.rot);
  const s = Math.sin(box.rot);
  const dx = p.x - cx;
  const dy = p.y - cy;
  return { x: box.x + cx + c * dx - s * dy, y: box.y + cy + s * dx + c * dy };
}

/** The inverse of boxToParent. */
export function parentToBox(box: LineBox, p: Point): Point {
  const cx = box.w / 2;
  const cy = box.h / 2;
  const c = Math.cos(box.rot);
  const s = Math.sin(box.rot);
  const dx = p.x - box.x - cx;
  const dy = p.y - box.y - cy;
  return { x: cx + c * dx + s * dy, y: cy - s * dx + c * dy };
}

/** The ends of a kind drawn from point to point; undefined for other kinds. */
export function endsOf(kind: ShapeKind): KindEnds | undefined {
  return kind.drawing === "line" ? (kind.ends ?? STRAIGHT_ENDS) : undefined;
}
