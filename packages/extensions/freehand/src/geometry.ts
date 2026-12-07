// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The geometry of a stroke (docs/adr/0062): the line through its points with
// a radius at each, smoothed when it is drawn (derived, not stored); how it
// is simplified when the pen is lifted; what it covers; and whether a point
// or the eraser's path touches it. Plain numbers, no DOM: the player, the
// exports and the tests use the same code.
//
// A line of varying width is filled as the union of a circle at each point
// and the band between each two neighbouring circles, every piece turning
// the same way, so the default (non-zero) fill rule fills it once without
// holes, also where it crosses itself, in the canvas, SVG and PDF alike.

import type { Point, Rect } from "@galatsa/core";
import type { DrawContext, Path } from "@galatsa/extension-api";
import {
  HIGHLIGHT_OPACITY,
  MAX_POINTS,
  POINT_VALUES,
  type StrokeKind,
  type StrokeModel,
} from "./model.ts";

/** The radius at pressure 0, as a part of the radius at 0.5; at 1 it is 2 − this. */
export const PRESSURE_LOW = 0.25;

/**
 * How far the smoothing reaches at smoothing 1, in line widths: the
 * standard deviation of the Gaussian the line is smoothed with. Chosen by
 * eye: at 0.5 it takes out the tremble of a hand without rounding letters.
 */
export const SMOOTH_REACH = 2;

/** At most this many samples are smoothed per stroke (the spacing grows beyond). */
export const MAX_SAMPLES = 4096;

/** The smoothed line is simplified to within this part of its width. */
const SMOOTH_TOLERANCE = 0.01;

/** The radius of a stroke of `width` at pressure `p` (a highlighter's is the same everywhere). */
export function radiusAt(width: number, kind: StrokeKind, p: number): number {
  if (kind === "highlight") return width / 2;
  const q = Math.min(1, Math.max(0, p));
  return (width / 2) * (PRESSURE_LOW + 2 * (1 - PRESSURE_LOW) * q);
}

/** A line with a radius at each point, in one space. */
export interface Line {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly rs: Float64Array;
}

const lineOf = (n: number): Line => ({
  xs: new Float64Array(n),
  ys: new Float64Array(n),
  rs: new Float64Array(n),
});

/**
 * The indices of a line's points that keep it within `tolerance` of what
 * it was (Ramer–Douglas–Peucker), counting the radius as a third distance
 * so that a change of pressure is kept as well as a bend. The first and the
 * last are always kept.
 */
export function simplifiedIndices(line: Line, tolerance: number): number[] {
  const n = line.xs.length;
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);
  const { xs, ys, rs } = line;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const dx = xs[b]! - xs[a]!;
    const dy = ys[b]! - ys[a]!;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      let t = len2 > 0 ? ((xs[i]! - xs[a]!) * dx + (ys[i]! - ys[a]!) * dy) / len2 : 0;
      t = Math.min(1, Math.max(0, t));
      const ex = xs[a]! + t * dx - xs[i]!;
      const ey = ys[a]! + t * dy - ys[i]!;
      const er = rs[a]! + t * (rs[b]! - rs[a]!) - rs[i]!;
      const e = Math.max(Math.hypot(ex, ey), Math.abs(er));
      if (e > worst) {
        worst = e;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i] === 1) out.push(i);
  return out;
}

function pick(line: Line, indices: readonly number[]): Line {
  const out = lineOf(indices.length);
  indices.forEach((i, j) => {
    out.xs[j] = line.xs[i]!;
    out.ys[j] = line.ys[i]!;
    out.rs[j] = line.rs[i]!;
  });
  return out;
}

/** The line resampled every `step` along its length, the first and last points kept. */
function resample(line: Line, step: number): Line {
  const { xs, ys, rs } = line;
  const n = xs.length;
  let length = 0;
  for (let i = 1; i < n; i++)
    length += Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!);
  const count = Math.max(2, Math.ceil(length / step) + 1);
  const spacing = length / (count - 1);
  const out = lineOf(count);
  let seg = 0;
  let segStart = 0;
  let segLen = n > 1 ? Math.hypot(xs[1]! - xs[0]!, ys[1]! - ys[0]!) : 0;
  for (let k = 0; k < count; k++) {
    const at = k === count - 1 ? length : k * spacing;
    while (seg < n - 2 && segStart + segLen < at) {
      segStart += segLen;
      seg++;
      segLen = Math.hypot(xs[seg + 1]! - xs[seg]!, ys[seg + 1]! - ys[seg]!);
    }
    const t = segLen > 0 ? Math.min(1, Math.max(0, (at - segStart) / segLen)) : 0;
    out.xs[k] = xs[seg]! + t * (xs[seg + 1]! - xs[seg]!);
    out.ys[k] = ys[seg]! + t * (ys[seg + 1]! - ys[seg]!);
    out.rs[k] = rs[seg]! + t * (rs[seg + 1]! - rs[seg]!);
  }
  out.xs[count - 1] = xs[n - 1]!;
  out.ys[count - 1] = ys[n - 1]!;
  out.rs[count - 1] = rs[n - 1]!;
  return out;
}

/**
 * The line smoothed: resampled evenly, then each sample the Gaussian
 * average of its neighbours (standard deviation `sigma`), over a window
 * that shrinks towards the ends so that the ends stay where the pen was.
 */
export function smoothLine(line: Line, sigma: number): Line {
  const n = line.xs.length;
  if (n < 3 || !(sigma > 0) || !Number.isFinite(sigma)) return line;
  let length = 0;
  for (let i = 1; i < n; i++)
    length += Math.hypot(line.xs[i]! - line.xs[i - 1]!, line.ys[i]! - line.ys[i - 1]!);
  if (!(length > 0)) return line;
  const step = Math.max(sigma / 3, length / (MAX_SAMPLES - 1));
  const even = resample(line, step);
  const m = even.xs.length;
  const reach = Math.max(1, Math.ceil((3 * sigma) / step));
  const weights = new Float64Array(reach + 1);
  for (let j = 0; j <= reach; j++)
    weights[j] = Math.exp(-((j * step) ** 2) / (2 * sigma * sigma));
  const out = lineOf(m);
  for (let i = 0; i < m; i++) {
    const k = Math.min(reach, i, m - 1 - i);
    let sx = 0;
    let sy = 0;
    let sr = 0;
    let sw = 0;
    for (let j = -k; j <= k; j++) {
      const w = weights[Math.abs(j)]!;
      sx += w * even.xs[i + j]!;
      sy += w * even.ys[i + j]!;
      sr += w * even.rs[i + j]!;
      sw += w;
    }
    out.xs[i] = sx / sw;
    out.ys[i] = sy / sw;
    out.rs[i] = sr / sw;
  }
  return out;
}

/**
 * A stroke's line in its box of `w` by `h`, as it is drawn: the points
 * placed in the box, with their radii, smoothed by the stroke's smoothing,
 * and simplified to within a hundredth of the width.
 */
export function strokeLine(model: StrokeModel, w: number, h: number): Line {
  const n = Math.floor(model.points.length / POINT_VALUES);
  const raw = lineOf(n);
  for (let i = 0; i < n; i++) {
    raw.xs[i] = model.points[i * POINT_VALUES]! * w;
    raw.ys[i] = model.points[i * POINT_VALUES + 1]! * h;
    raw.rs[i] = radiusAt(model.width, model.kind, model.points[i * POINT_VALUES + 2]!);
  }
  return finishedLine(raw, model.width, model.smoothing);
}

/**
 * A line of points as it is drawn: smoothed by `smoothing` for a stroke of
 * `width`, and simplified to within a hundredth of the width. The same for
 * a stroke and for the line being drawn, so the stroke does not move when
 * the pen is lifted.
 */
export function finishedLine(raw: Line, width: number, smoothing: number): Line {
  if (raw.xs.length < 3 || !(smoothing > 0)) return raw;
  const smooth = smoothLine(raw, smoothing * width * SMOOTH_REACH);
  return pick(smooth, simplifiedIndices(smooth, width * SMOOTH_TOLERANCE));
}

/** A line of flat x, y, pressure points, with the radius of each. */
export function rawLine(
  points: readonly number[],
  width: number,
  kind: StrokeKind,
): Line {
  const n = Math.floor(points.length / POINT_VALUES);
  const out = lineOf(n);
  for (let i = 0; i < n; i++) {
    out.xs[i] = points[i * POINT_VALUES]!;
    out.ys[i] = points[i * POINT_VALUES + 1]!;
    out.rs[i] = radiusAt(width, kind, points[i * POINT_VALUES + 2]!);
  }
  return out;
}

/**
 * A line is drawn simplified to within this many device pixels for the
 * size it is shown at: zoomed out, a stroke needs few of its points.
 */
export const DETAIL_PX = 0.25;

/**
 * What was worked out from a stroke's points: the line for a box and a
 * look, and the line simplified for each level of detail drawn. Kept by
 * the list of points, which is the data's own (readStroke): a drawing
 * reads the data with every frame, and the list stays the same until the
 * stroke changes.
 */
interface Worked {
  readonly w: number;
  readonly h: number;
  readonly width: number;
  readonly kind: StrokeKind;
  readonly smoothing: number;
  readonly line: Line;
  readonly levels: Map<number, Line>;
}

const worked = new WeakMap<readonly number[], Worked>();

function entryOf(model: StrokeModel, w: number, h: number): Worked {
  const kept = worked.get(model.points);
  if (
    kept !== undefined &&
    kept.w === w &&
    kept.h === h &&
    kept.width === model.width &&
    kept.kind === model.kind &&
    kept.smoothing === model.smoothing
  )
    return kept;
  const entry: Worked = {
    w,
    h,
    width: model.width,
    kind: model.kind,
    smoothing: model.smoothing,
    line: strokeLine(model, w, h),
    levels: new Map(),
  };
  worked.set(model.points, entry);
  return entry;
}

/** `strokeLine`, kept for the model until it is asked for another box. */
export function cachedLine(model: StrokeModel, w: number, h: number): Line {
  return entryOf(model, w, h).line;
}

/**
 * The line to draw at `scale` device pixels per unit, and how far from the
 * full line it may be (in the box's units): simplified to within DETAIL_PX,
 * by levels of powers of two, each kept once worked out.
 */
export function lineAt(
  model: StrokeModel,
  w: number,
  h: number,
  scale: number,
): { line: Line; tolerance: number } {
  const entry = entryOf(model, w, h);
  if (!(scale > 0) || !Number.isFinite(scale)) return { line: entry.line, tolerance: 0 };
  const level = Math.max(-60, Math.min(60, Math.ceil(Math.log2(scale))));
  const tolerance = DETAIL_PX / 2 ** level;
  if (tolerance <= model.width * SMOOTH_TOLERANCE || entry.line.xs.length <= 2)
    return { line: entry.line, tolerance: 0 };
  let line = entry.levels.get(level);
  if (line === undefined) {
    line = pick(entry.line, simplifiedIndices(entry.line, tolerance));
    entry.levels.set(level, line);
  }
  return { line, tolerance };
}

/** The area a line covers, its radii included; null for none. */
export function lineBounds(line: Line): Rect | null {
  const n = line.xs.length;
  if (n === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const r = line.rs[i]!;
    x0 = Math.min(x0, line.xs[i]! - r);
    y0 = Math.min(y0, line.ys[i]! - r);
    x1 = Math.max(x1, line.xs[i]! + r);
    y1 = Math.max(y1, line.ys[i]! + r);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The bounds of a stroke in its box: the box, and the ink where it reaches beyond. */
export function strokeBounds(model: StrokeModel, box: { w: number; h: number }): Rect {
  const ink = lineBounds(cachedLine(model, box.w, box.h));
  if (ink === null) return { x: 0, y: 0, w: box.w, h: box.h };
  const x = Math.min(0, ink.x);
  const y = Math.min(0, ink.y);
  return {
    x,
    y,
    w: Math.max(box.w, ink.x + ink.w) - x,
    h: Math.max(box.h, ink.y + ink.h) - y,
  };
}

/** Distance from p to the segment a–b, and where along it the nearest point is (0 to 1). */
function toSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { d: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.min(1, Math.max(0, t));
  return { d: Math.hypot(ax + t * dx - px, ay + t * dy - py), t };
}

/** Whether `point` is on the line's ink, within `tolerance`. */
export function lineHit(line: Line, point: Point, tolerance: number): boolean {
  const { xs, ys, rs } = line;
  const n = xs.length;
  if (n === 1)
    return Math.hypot(point.x - xs[0]!, point.y - ys[0]!) <= rs[0]! + tolerance;
  for (let i = 1; i < n; i++) {
    const { d, t } = toSegment(point.x, point.y, xs[i - 1]!, ys[i - 1]!, xs[i]!, ys[i]!);
    if (d <= rs[i - 1]! + t * (rs[i]! - rs[i - 1]!) + tolerance) return true;
  }
  return false;
}

/** Whether `point` (in the box) is on the stroke's ink, within `tolerance`. */
export function hitStroke(
  model: StrokeModel,
  point: Point,
  box: { w: number; h: number },
  tolerance: number,
): boolean {
  return lineHit(cachedLine(model, box.w, box.h), point, tolerance);
}

/** The distance between the segments a–b and c–d. */
export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  // They cross: 0.
  const cross = (o: Point, p: Point, q: Point) =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  )
    return 0;
  return Math.min(
    toSegment(a.x, a.y, c.x, c.y, d.x, d.y).d,
    toSegment(b.x, b.y, c.x, c.y, d.x, d.y).d,
    toSegment(c.x, c.y, a.x, a.y, b.x, b.y).d,
    toSegment(d.x, d.y, a.x, a.y, b.x, b.y).d,
  );
}

/**
 * Whether the eraser, moved from `a` to `b` with radius `radius` (all in
 * the line's space), touches the line's ink.
 */
export function sweepTouches(line: Line, a: Point, b: Point, radius: number): boolean {
  const { xs, ys, rs } = line;
  const n = xs.length;
  if (n === 0) return false;
  if (n === 1) {
    const p = { x: xs[0]!, y: ys[0]! };
    return segmentDistance(p, p, a, b) <= rs[0]! + radius;
  }
  for (let i = 1; i < n; i++) {
    const p = { x: xs[i - 1]!, y: ys[i - 1]! };
    const q = { x: xs[i]!, y: ys[i]! };
    if (segmentDistance(p, q, a, b) <= Math.max(rs[i - 1]!, rs[i]!) + radius) return true;
  }
  return false;
}

/** Whether the radii of the line differ by no more than `tolerance` (a mouse, a highlighter, no pressure). */
function evenWidth(line: Line, tolerance: number): boolean {
  let lo = Infinity;
  let hi = 0;
  for (const r of line.rs) {
    lo = Math.min(lo, r);
    hi = Math.max(hi, r);
  }
  return hi - lo <= Math.max(hi * 1e-6, tolerance);
}

/**
 * Up to this radius on the screen, in device pixels, a line of varying
 * width is drawn as runs of one width each, its width stepping by no more
 * than DETAIL_PX; above it, as one shape of bands (bandsPath). Measured:
 * the runs take about a sixth of the time (tests/e2e/freehand-measure.spec.ts),
 * and a line this thin shows no steps.
 */
const RUNS_PX = 4;

/** Whether a colour as a field stores it has no transparency of its own. */
function opaque(color: string): boolean {
  const lower = color.toLowerCase();
  if (lower.startsWith("#")) return lower.length === 7 || lower.endsWith("ff");
  const slash = lower.indexOf("/");
  return slash < 0 || lower.endsWith("/ff");
}

function maxRadius(line: Line): number {
  let hi = 0;
  for (const r of line.rs) hi = Math.max(hi, r);
  return hi;
}

/**
 * Draws a line of varying width as runs of polylines, each stroked with
 * round ends in one width: a segment whose radius changes by more than
 * `tolerance` is cut into pieces that change by less, and a run ends where
 * the radius has moved by more than `tolerance` from where it began. Only
 * for opaque ink: where two runs meet, their ends overlap.
 */
function drawRuns(ctx: DrawContext, line: Line, color: string, tolerance: number): void {
  const { xs, ys, rs } = line;
  const n = xs.length;
  let path = ctx.createPath();
  path.moveTo(xs[0]!, ys[0]!);
  let lo = rs[0]!;
  let hi = rs[0]!;
  const end = (x: number, y: number, r: number): void => {
    ctx.stroke(path, { color, width: lo + hi, join: "round", cap: "round" });
    path = ctx.createPath();
    path.moveTo(x, y);
    lo = r;
    hi = r;
  };
  for (let i = 1; i < n; i++) {
    const x0 = xs[i - 1]!;
    const y0 = ys[i - 1]!;
    const r0 = rs[i - 1]!;
    const dr = rs[i]! - r0;
    const pieces = Math.max(1, Math.ceil(Math.abs(dr) / tolerance));
    for (let k = 1; k <= pieces; k++) {
      const t = k / pieces;
      const x = x0 + t * (xs[i]! - x0);
      const y = y0 + t * (ys[i]! - y0);
      const r = r0 + t * dr;
      if (Math.max(hi, r) - Math.min(lo, r) > tolerance) {
        const tp = (k - 1) / pieces;
        end(x0 + tp * (xs[i]! - x0), y0 + tp * (ys[i]! - y0), r0 + tp * dr);
      }
      path.lineTo(x, y);
      lo = Math.min(lo, r);
      hi = Math.max(hi, r);
    }
  }
  ctx.stroke(path, { color, width: lo + hi, join: "round", cap: "round" });
}

/** Adds a circle, turning with increasing angle (as every band below). */
function circle(path: Path, x: number, y: number, r: number): void {
  path.moveTo(x + r, y);
  path.arc(x, y, r, 0, 2 * Math.PI);
  path.closePath();
}

/** The union of circles and bands that is a line of varying width. */
function bandsPath(ctx: DrawContext, line: Line): Path {
  const { xs, ys, rs } = line;
  const n = xs.length;
  const path = ctx.createPath();
  // The normals of each band's two sides, for the joints.
  let prev: { lx: number; ly: number; rx: number; ry: number } | null = null;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    const y = ys[i]!;
    const r = rs[i]!;
    let next: { lx: number; ly: number; rx: number; ry: number } | null = null;
    if (i < n - 1) {
      const x2 = xs[i + 1]!;
      const y2 = ys[i + 1]!;
      const r2 = rs[i + 1]!;
      const d = Math.hypot(x2 - x, y2 - y);
      if (d > Math.abs(r - r2) && d > 0) {
        // The outer tangents of the two circles.
        const ux = (x2 - x) / d;
        const uy = (y2 - y) / d;
        const k = (r - r2) / d;
        const s = Math.sqrt(Math.max(0, 1 - k * k));
        const lx = k * ux - s * uy;
        const ly = k * uy + s * ux;
        const rx = k * ux + s * uy;
        const ry = k * uy - s * ux;
        // Turning with increasing angle, as the circles: left side forward
        // when that is so, else the other way round.
        const ax = x + r * lx;
        const ay = y + r * ly;
        const bx = x2 + r2 * lx;
        const by = y2 + r2 * ly;
        const cx = x2 + r2 * rx;
        const cy = y2 + r2 * ry;
        const qx = x + r * rx;
        const qy = y + r * ry;
        const area =
          ax * by -
          bx * ay +
          (bx * cy - cx * by) +
          (cx * qy - qx * cy) +
          (qx * ay - ax * qy);
        if (area >= 0) {
          path.moveTo(ax, ay);
          path.lineTo(bx, by);
          path.lineTo(cx, cy);
          path.lineTo(qx, qy);
        } else {
          path.moveTo(qx, qy);
          path.lineTo(cx, cy);
          path.lineTo(bx, by);
          path.lineTo(ax, ay);
        }
        path.closePath();
        next = { lx, ly, rx, ry };
      }
    }
    // A circle at every point but where the line goes straight on in one
    // width: even a slight turn leaves a wedge between two bands' ends, and
    // a change of width a gap, each seen as a thin line across a thick one.
    const straight =
      prev !== null &&
      next !== null &&
      prev.lx === next.lx &&
      prev.ly === next.ly &&
      prev.rx === next.rx &&
      prev.ry === next.ry;
    if (!straight) circle(path, x, y, r);
    prev = next;
  }
  return path;
}

/** Draws a stroke in its box: its ink in its colour, a highlighter's see-through. */
export function drawStroke(
  model: StrokeModel,
  ctx: DrawContext,
  box: { w: number; h: number },
): void {
  const { line, tolerance } = lineAt(model, box.w, box.h, ctx.scale);
  drawLine(ctx, line, model.color, model.kind, tolerance);
}

/** Draws a line of a stroke (also the one being drawn, before it is a stroke). */
export function drawLine(
  ctx: DrawContext,
  line: Line,
  color: string,
  kind: StrokeKind,
  tolerance = 0,
): void {
  const n = line.xs.length;
  if (n === 0) return;
  const ink = (): void => {
    if (n === 1) {
      const path = ctx.createPath();
      circle(path, line.xs[0]!, line.ys[0]!, line.rs[0]!);
      ctx.fill(path, color);
    } else if (evenWidth(line, tolerance) || ctx.detail === "box") {
      // One width, or widths within what is not seen at this size.
      const path = ctx.createPath();
      path.moveTo(line.xs[0]!, line.ys[0]!);
      for (let i = 1; i < n; i++) path.lineTo(line.xs[i]!, line.ys[i]!);
      let lo = Infinity;
      let hi = 0;
      for (const r of line.rs) {
        lo = Math.min(lo, r);
        hi = Math.max(hi, r);
      }
      ctx.stroke(path, { color, width: lo + hi, join: "round", cap: "round" });
    } else if (
      tolerance > 0 &&
      kind === "pen" &&
      opaque(color) &&
      maxRadius(line) <= RUNS_PX * (tolerance / DETAIL_PX)
    ) {
      // Thin on the screen: runs of one width each (far cheaper to draw).
      drawRuns(ctx, line, color, tolerance);
    } else ctx.fill(bandsPath(ctx, line), color);
  };
  if (kind === "highlight") ctx.withOpacity(HIGHLIGHT_OPACITY, ink);
  else ink();
}

/** A drawn line made a stroke: its box in the line's space, and its points as fractions of it. */
export interface FittedStroke {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Flat x, y, pressure; x and y fractions of the box, rounded. */
  readonly points: number[];
}

/** Fractions are kept to this many decimals: a millionth of the box. */
const DECIMALS = 1e6;
/** Pressures to a thousandth. */
const PRESSURE_DECIMALS = 1e3;

/**
 * The box of a line drawn in a container's space (flat x, y, pressure),
 * with the ink in it (`radius`: the largest radius of the line), and its
 * points as fractions of that box. Null for no points.
 */
export function fitStroke(
  points: readonly number[],
  radius: number,
): FittedStroke | null {
  const n = Math.floor(points.length / POINT_VALUES);
  if (n === 0 || n > MAX_POINTS) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = points[i * POINT_VALUES]!;
    const y = points[i * POINT_VALUES + 1]!;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const pad = Math.max(radius, 0);
  const x = x0 - pad;
  const y = y0 - pad;
  const w = x1 - x0 + 2 * pad;
  const h = y1 - y0 + 2 * pad;
  if (!(w > 0) || !(h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  const out = new Array<number>(n * POINT_VALUES);
  for (let i = 0; i < n; i++) {
    out[i * POINT_VALUES] =
      Math.round(((points[i * POINT_VALUES]! - x) / w) * DECIMALS) / DECIMALS;
    out[i * POINT_VALUES + 1] =
      Math.round(((points[i * POINT_VALUES + 1]! - y) / h) * DECIMALS) / DECIMALS;
    out[i * POINT_VALUES + 2] =
      Math.round(
        Math.min(1, Math.max(0, points[i * POINT_VALUES + 2]!)) * PRESSURE_DECIMALS,
      ) / PRESSURE_DECIMALS;
  }
  return { x, y, w, h, points: out };
}
