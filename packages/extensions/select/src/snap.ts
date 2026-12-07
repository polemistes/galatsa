// SPDX-License-Identifier: GPL-3.0-or-later

// Snapping and guides (docs/adr/0025-guides-and-snapping.md): where a box
// that is moved, resized, scaled or drawn comes to rest near other elements,
// and the lines that show why. Plain functions over rectangles in one space
// (the local space of the container the elements are in), so that they are
// exact at any zoom and tested alone. Distances (`tolerance`) are in the
// units of that space: the snapping distance on screen divided by the zoom.
//
// A box snaps along each axis to:
// - the edges and the centre of the other elements, and of the frame it is in;
// - an equal spacing: midway between its neighbours in a row (or a column),
//   or as far from a neighbour as that neighbour is from the next;
// - while its size changes (a resize, a scaling, a drawing), the width or
//   height of another element;
// - the user's own guides (docs/adr/0060), as places like an edge;
// - the grid, when it is shown: its nearest line, as a place.

import type { Rect } from "@galatsa/core";

export type Axis = "x" | "y";

/** What a box can snap to, in the space the snapping is computed in. */
export interface SnapTargets {
  /** The other elements' bounds. */
  readonly rects: readonly Rect[];
  /** The box of the frame the elements are in, whose edges and centre are targets too. */
  readonly frame: Rect | null;
  /** The user's own guides (docs/adr/0060): places along x (vertical lines) and y. */
  readonly lines?: { readonly x: readonly number[]; readonly y: readonly number[] };
  /** The grid: lines at `x + k × step` and `y + k × step`. */
  readonly grid?: {
    readonly step: number;
    readonly x: number;
    readonly y: number;
  } | null;
}

/**
 * A line to draw, in the space of the snapping:
 * - "line": an alignment, across the axis: for axis "x" the vertical line
 *   x = at from y = from to y = to;
 * - "gap": one of two equal spaces, along the axis: for axis "x" the
 *   horizontal stretch from x = from to x = to at y = at;
 * - "size": a width (axis "x") or a height (axis "y") equal to another's,
 *   drawn along the box's edge: for axis "x" from x = from to x = to,
 *   just below y = at.
 */
export interface Guide {
  readonly kind: "line" | "gap" | "size";
  readonly axis: Axis;
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

/** What may snap: per axis, and whether a size may match another's. */
export interface SnapAxes {
  readonly x: boolean;
  readonly y: boolean;
}

const lo = (r: Rect, a: Axis): number => (a === "x" ? r.x : r.y);
const size = (r: Rect, a: Axis): number => (a === "x" ? r.w : r.h);
const hi = (r: Rect, a: Axis): number => lo(r, a) + size(r, a);
const mid = (r: Rect, a: Axis): number => lo(r, a) + size(r, a) / 2;
const across = (a: Axis): Axis => (a === "x" ? "y" : "x");

/** The three places along an axis a rectangle offers: its edges and its centre. */
function places(r: Rect, a: Axis): [number, number, number] {
  return [lo(r, a), mid(r, a), hi(r, a)];
}

/**
 * The targets' places and sizes along each axis, sorted, so that the nearest
 * to a value is found by bisection: a drag among thousands of elements looks
 * up a few values per pointer move. Worked out once per set of targets.
 */
interface Index {
  readonly places: { readonly x: Float64Array; readonly y: Float64Array };
  readonly sizes: { readonly x: Float64Array; readonly y: Float64Array };
}

const indexes = new WeakMap<SnapTargets, Index>();

function indexOf(targets: SnapTargets): Index {
  let index = indexes.get(targets);
  if (index !== undefined) return index;
  const placesAlong = (a: Axis): Float64Array => {
    const lines = targets.lines?.[a] ?? [];
    const out = new Float64Array(
      targets.rects.length * 3 + (targets.frame ? 3 : 0) + lines.length,
    );
    let i = 0;
    for (const v of lines) out[i++] = v;
    for (const r of targets.rects) {
      out[i++] = lo(r, a);
      out[i++] = mid(r, a);
      out[i++] = hi(r, a);
    }
    if (targets.frame !== null) for (const v of places(targets.frame, a)) out[i++] = v;
    return out.sort();
  };
  const sizesAlong = (a: Axis): Float64Array =>
    Float64Array.from(targets.rects, (r) => size(r, a)).sort();
  index = {
    places: { x: placesAlong("x"), y: placesAlong("y") },
    sizes: { x: sizesAlong("x"), y: sizesAlong("y") },
  };
  indexes.set(targets, index);
  return index;
}

/** The value of a sorted array nearest to `v`, or NaN when it is empty. */
function nearest(sorted: Float64Array, v: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const m = (low + high) >>> 1;
    if (sorted[m]! < v) low = m + 1;
    else high = m;
  }
  const after = low < sorted.length ? sorted[low]! : NaN;
  const before = low > 0 ? sorted[low - 1]! : NaN;
  if (Number.isNaN(after)) return before;
  if (Number.isNaN(before)) return after;
  return v - before <= after - v ? before : after;
}

/**
 * The place nearest to `v` along an axis: of the targets' edges, centres and
 * guides, or a line of the grid; NaN when there is none.
 */
function nearestPlace(targets: SnapTargets, index: Index, axis: Axis, v: number): number {
  const place = nearest(index.places[axis], v);
  const grid = targets.grid;
  if (grid === null || grid === undefined || !(grid.step > 0)) return place;
  const origin = grid[axis];
  const line = origin + Math.round((v - origin) / grid.step) * grid.step;
  if (!Number.isFinite(line)) return place;
  return Number.isNaN(place) || Math.abs(line - v) < Math.abs(place - v) ? line : place;
}

/** Whether two rectangles overlap across the axis (they stand in one row for axis "x"). */
function inRow(a: Rect, b: Rect, axis: Axis): boolean {
  const c = across(axis);
  return lo(a, c) < hi(b, c) && lo(b, c) < hi(a, c);
}

/** The nearest of `rects` before `edge` along the axis (wholly before it, within `slack`), in a row with `row`. */
function nearestBefore(
  rects: readonly Rect[],
  row: Rect,
  edge: number,
  axis: Axis,
  slack: number,
  skip?: Rect,
): Rect | null {
  let best: Rect | null = null;
  for (const r of rects) {
    if (r === skip || !inRow(r, row, axis) || hi(r, axis) > edge + slack) continue;
    if (best === null || hi(r, axis) > hi(best, axis)) best = r;
  }
  return best;
}

/** The nearest of `rects` after `edge` along the axis, in a row with `row`. */
function nearestAfter(
  rects: readonly Rect[],
  row: Rect,
  edge: number,
  axis: Axis,
  slack: number,
  skip?: Rect,
): Rect | null {
  let best: Rect | null = null;
  for (const r of rects) {
    if (r === skip || !inRow(r, row, axis) || lo(r, axis) < edge - slack) continue;
    if (best === null || lo(r, axis) < lo(best, axis)) best = r;
  }
  return best;
}

/** The neighbours of a box in its row along an axis, and theirs. */
interface Row {
  readonly before: Rect | null;
  readonly beforeThat: Rect | null;
  readonly after: Rect | null;
  readonly afterThat: Rect | null;
}

function rowOf(box: Rect, rects: readonly Rect[], axis: Axis, slack: number): Row {
  const before = nearestBefore(rects, box, lo(box, axis), axis, slack);
  const after = nearestAfter(rects, box, hi(box, axis), axis, slack);
  return {
    before,
    beforeThat:
      before === null
        ? null
        : nearestBefore(rects, box, lo(before, axis), axis, 0, before),
    after,
    afterThat:
      after === null ? null : nearestAfter(rects, box, hi(after, axis), axis, 0, after),
  };
}

/**
 * Where the box's near edge (its start along the axis) would give an equal
 * spacing: midway between its neighbours, or as far from a neighbour as the
 * neighbour is from the next one.
 */
function spacingStarts(
  box: Rect,
  rects: readonly Rect[],
  axis: Axis,
  slack: number,
): number[] {
  const { before, beforeThat, after, afterThat } = rowOf(box, rects, axis, slack);
  const length = size(box, axis);
  const out: number[] = [];
  if (before !== null && after !== null) {
    const start = (hi(before, axis) + lo(after, axis) - length) / 2;
    if (start >= hi(before, axis)) out.push(start);
  }
  if (before !== null && beforeThat !== null) {
    const gap = lo(before, axis) - hi(beforeThat, axis);
    if (gap >= 0) out.push(hi(before, axis) + gap);
  }
  if (after !== null && afterThat !== null) {
    const gap = lo(afterThat, axis) - hi(after, axis);
    if (gap >= 0) out.push(lo(after, axis) - gap - length);
  }
  return out;
}

/**
 * How far a box that is moved should go further to snap, along each axis
 * that may snap: to the nearest place (an edge or the centre of a target,
 * matched by an edge or the centre of the box) or equal spacing within
 * `tolerance`. An alignment wins over a spacing as near. Zero where nothing
 * is near enough.
 */
export function snapMove(
  box: Rect,
  targets: SnapTargets,
  tolerance: number,
  axes: SnapAxes = { x: true, y: true },
): { readonly dx: number; readonly dy: number } {
  const index = indexOf(targets);
  const along = (axis: Axis): number => {
    let best = Infinity;
    for (const m of places(box, axis)) {
      const d = nearestPlace(targets, index, axis, m) - m;
      if (Math.abs(d) <= tolerance && Math.abs(d) < Math.abs(best)) best = d;
    }
    for (const start of spacingStarts(box, targets.rects, axis, tolerance)) {
      const d = start - lo(box, axis);
      if (Math.abs(d) <= tolerance && Math.abs(d) < Math.abs(best)) best = d;
    }
    return Number.isFinite(best) ? best : 0;
  };
  return { dx: axes.x ? along("x") : 0, dy: axes.y ? along("y") : 0 };
}

/**
 * How far one moving value along an axis (an edge being dragged, a corner
 * being drawn) should go further to snap: to a place of a target and, with
 * `sized`, to where the length `scale × |value − from|` equals a target's
 * size along the axis (`from` is the edge that stays; `scale` is 2 when both
 * edges move about the centre). Zero where nothing is within `tolerance`.
 */
export function snapValue(
  value: number,
  axis: Axis,
  targets: SnapTargets,
  tolerance: number,
  sized?: { readonly from: number; readonly scale: number },
): number {
  const index = indexOf(targets);
  let best = Infinity;
  const consider = (t: number): void => {
    const d = t - value;
    if (Math.abs(d) <= tolerance && Math.abs(d) < Math.abs(best)) best = d;
  };
  consider(nearestPlace(targets, index, axis, value));
  if (sized !== undefined && sized.scale > 0) {
    // The size nearest to the length now gives the nearest edge.
    const sign = value >= sized.from ? 1 : -1;
    const length = sized.scale * Math.abs(value - sized.from);
    consider(sized.from + (sign * nearest(index.sizes[axis], length)) / sized.scale);
  }
  return Number.isFinite(best) ? best : 0;
}

/**
 * The factor of a scaling of `box` about `anchor` nearest to `factor` that
 * puts an edge or the centre of the box on a place of a target, or gives the
 * box a target's width or height, where the box's edge moves at most
 * `tolerance` for it; `factor` when there is none. Factors below `min` are
 * not taken.
 */
export function snapScale(
  box: Rect,
  anchor: { readonly x: number; readonly y: number },
  factor: number,
  targets: SnapTargets,
  tolerance: number,
  min: number,
  axes: SnapAxes = { x: true, y: true },
): number {
  let best = factor;
  let distance = Infinity;
  const consider = (f: number, d: number): void => {
    if (!(f >= min) || !Number.isFinite(f) || d > tolerance || d >= distance) return;
    best = f;
    distance = d;
  };
  const index = indexOf(targets);
  for (const axis of ["x", "y"] as const) {
    if (!axes[axis]) continue;
    const a = anchor[axis];
    const own = places(box, axis).filter(
      (e) => Math.abs(e - a) > 1e-12 * (1 + Math.abs(a)),
    );
    if (own.length === 0) continue;
    for (const e0 of own) {
      const now = a + factor * (e0 - a);
      const t = nearestPlace(targets, index, axis, now);
      consider((t - a) / (e0 - a), Math.abs(t - now));
    }
    const length = size(box, axis);
    if (length > 0) {
      const reach = Math.max(...own.map((e) => Math.abs(e - a)));
      const f = nearest(index.sizes[axis], factor * length) / length;
      consider(f, Math.abs(f - factor) * reach);
    }
  }
  return best;
}

/** The middle of the overlap of two rectangles across the axis (where a gap between them is drawn). */
function overlapMiddle(a: Rect, b: Rect, axis: Axis): number {
  const c = across(axis);
  const from = Math.max(lo(a, c), lo(b, c));
  const to = Math.min(hi(a, c), hi(b, c));
  return (from + to) / 2;
}

/**
 * The guides that apply to a box where it is: the alignments of its edges
 * and centre with the targets, the equal spacings it makes in its row and
 * column, and, along an axis in `sizes`, a target of the same width or
 * height (the nearest). Values within `epsilon` count as equal: a box that
 * was snapped is on its targets up to rounding.
 */
export function guidesFor(
  box: Rect,
  targets: SnapTargets,
  epsilon: number,
  options: { readonly axes?: SnapAxes; readonly sizes?: SnapAxes } = {},
): Guide[] {
  const axes = options.axes ?? { x: true, y: true };
  const out: Guide[] = [];
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= epsilon;
  for (const axis of ["x", "y"] as const) {
    if (!axes[axis]) continue;
    // Alignments: each place of the box that a target shares.
    const sorted = indexOf(targets).places[axis];
    const c = across(axis);
    const shares = (r: Rect, m: number): boolean =>
      near(lo(r, axis), m) || near(mid(r, axis), m) || near(hi(r, axis), m);
    for (const m of places(box, axis)) {
      if (!near(nearest(sorted, m), m)) continue;
      if (out.some((g) => g.kind === "line" && g.axis === axis && near(g.at, m)))
        continue;
      // Across everything that shares it: the box and those targets.
      let from = lo(box, c);
      let to = hi(box, c);
      for (const r of targets.rects)
        if (shares(r, m)) {
          from = Math.min(from, lo(r, c));
          to = Math.max(to, hi(r, c));
        }
      if (targets.frame !== null && shares(targets.frame, m)) {
        from = Math.min(from, lo(targets.frame, c));
        to = Math.max(to, hi(targets.frame, c));
      }
      out.push({ kind: "line", axis, at: m, from, to });
    }
    // Equal spacings in the box's row.
    const { before, beforeThat, after, afterThat } = rowOf(
      box,
      targets.rects,
      axis,
      epsilon,
    );
    const gap = (a: Rect, b: Rect): Guide => ({
      kind: "gap",
      axis,
      from: hi(a, axis),
      to: lo(b, axis),
      at: overlapMiddle(a, b, axis),
    });
    const gaps: Guide[] = [];
    const add = (a: Rect, b: Rect): void => {
      const g = gap(a, b);
      if (!gaps.some((o) => near(o.from, g.from) && near(o.to, g.to))) gaps.push(g);
    };
    const beforeGap = before === null ? null : lo(box, axis) - hi(before, axis);
    const afterGap = after === null ? null : lo(after, axis) - hi(box, axis);
    if (
      before !== null &&
      after !== null &&
      beforeGap! > epsilon &&
      near(beforeGap!, afterGap!)
    ) {
      add(before, box);
      add(box, after);
    }
    if (
      before !== null &&
      beforeThat !== null &&
      beforeGap! > epsilon &&
      near(beforeGap!, lo(before, axis) - hi(beforeThat, axis))
    ) {
      add(beforeThat, before);
      add(before, box);
    }
    if (
      after !== null &&
      afterThat !== null &&
      afterGap! > epsilon &&
      near(afterGap!, lo(afterThat, axis) - hi(after, axis))
    ) {
      add(box, after);
      add(after, afterThat);
    }
    out.push(...gaps);
    // The same size as another element: the nearest such.
    if (options.sizes?.[axis] === true && size(box, axis) > epsilon) {
      let same: Rect | null = null;
      let distance = Infinity;
      for (const r of targets.rects) {
        if (!near(size(r, axis), size(box, axis))) continue;
        const d = Math.hypot(mid(r, "x") - mid(box, "x"), mid(r, "y") - mid(box, "y"));
        if (d < distance) {
          same = r;
          distance = d;
        }
      }
      if (same !== null)
        for (const r of [box, same])
          out.push({
            kind: "size",
            axis,
            from: lo(r, axis),
            to: hi(r, axis),
            at: hi(r, across(axis)),
          });
    }
  }
  return out;
}
