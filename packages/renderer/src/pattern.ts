// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Pattern fills (docs/adr/0059): stripes, dots, a grid or hatching, drawn
// into the path being filled.
//
// Not with the canvas's own patterns (createPattern): those are tiles placed
// by the canvas's transform in 32-bit floats, which comes apart at deep zoom,
// as gradients did (docs/adr/0021). Here the lines and dots are worked out in
// float64, in device pixels, for the part of the path that is seen, and the
// path clips them. Where the repeats are smaller than a few pixels, the
// pattern is drawn as the colour it averages to: what it looks like from
// far away, and no more work than a colour.

import { PATTERN_SHARE, type PatternFill } from "@galatsa/extension-api";
import type { CanvasState } from "./canvas.ts";
import { averageColor } from "./paint.ts";
import type { Matrix } from "./transform.ts";

/**
 * Repeats closer than this many device pixels are drawn as the average
 * colour: below it, lines and dots blur into it anyway, and there would be
 * many of them. A snubletråd (E29), set by eye.
 */
export const PATTERN_MIN_PX = 4;
/** Dots closer than this many device pixels are drawn as the average colour (a snubletråd, E29). */
export const DOTS_MIN_PX = 8;
/**
 * At most this many lines and dots for one fill; more are drawn as the
 * average colour, so that no fill can take long (a snubletråd, E29).
 */
export const PATTERN_MAX_PIECES = 100_000;

/** A point in device pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Fills the path built on the canvas (device pixels, under the identity) with
 * a pattern whose colours are plain. `m` maps the element's local units to
 * device pixels (it turns, scales evenly and moves); `region` is the part
 * of the screen the path can cover [x0, y0, x1, y1].
 */
export function fillPattern(
  state: CanvasState,
  fill: PatternFill,
  m: Matrix,
  region: readonly number[],
): void {
  const ctx = state.ctx;
  state.identity();
  const k = Math.hypot(m.a, m.b);
  const period = fill.scale * k;
  const [x0, y0, x1, y1] = region as [number, number, number, number];
  const pieces = plan(fill, period, x1 - x0, y1 - y0);
  if (pieces === null) {
    state.fill(averageColor(fill));
    ctx.fill();
    return;
  }
  if (fill.background !== null) {
    state.fill(fill.background);
    ctx.fill();
  }
  state.save();
  ctx.clip();
  ctx.beginPath();
  // The pattern's two directions in device pixels: `n` across its lines
  // (where `angle` points: 0 up, clockwise), `u` along them.
  const a = (fill.angle * Math.PI) / 180;
  const nx = Math.sin(a);
  const ny = -Math.cos(a);
  const n = { x: (m.a * nx + m.c * ny) / k, y: (m.b * nx + m.d * ny) / k };
  const u = { x: -n.y, y: n.x };
  const origin = { x: m.e, y: m.f };
  const corners: Point[] = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  const share = PATTERN_SHARE[fill.pattern];
  if (fill.pattern === "dots") dots(ctx, corners, origin, n, u, period, share * period);
  else {
    bands(ctx, corners, origin, n, period, share * period);
    if (fill.pattern === "grid") bands(ctx, corners, origin, u, period, share * period);
  }
  state.fill(fill.color);
  ctx.fill("nonzero");
  state.restore();
}

/**
 * Whether the pattern is drawn piece by piece over a region of this size:
 * null where it is drawn as its average colour instead.
 */
function plan(fill: PatternFill, period: number, w: number, h: number): true | null {
  const min = fill.pattern === "dots" ? DOTS_MIN_PX : PATTERN_MIN_PX;
  if (!(period >= min) || !Number.isFinite(period)) return null;
  const across = Math.hypot(w, h) / period + 2;
  const count =
    fill.pattern === "dots"
      ? (w / period + 2) * (h / period + 2)
      : fill.pattern === "grid"
        ? 2 * across
        : across;
  return count <= PATTERN_MAX_PIECES ? true : null;
}

/** Where the corners fall along `d` from `origin`: the least and the most. */
function span(
  corners: readonly Point[],
  origin: Point,
  d: Point,
): { readonly low: number; readonly high: number } {
  let low = Infinity;
  let high = -Infinity;
  for (const p of corners) {
    const s = (p.x - origin.x) * d.x + (p.y - origin.y) * d.y;
    low = Math.min(low, s);
    high = Math.max(high, s);
  }
  return { low, high };
}

/**
 * Bands across `n`, one every `period` pixels from `origin`, each `width`
 * wide (from where it starts), as polygons: the region cut to each band.
 */
function bands(
  ctx: CanvasState["ctx"],
  corners: readonly Point[],
  origin: Point,
  n: Point,
  period: number,
  width: number,
): void {
  const { low, high } = span(corners, origin, n);
  const first = Math.floor(low / period);
  const last = Math.floor(high / period);
  for (let i = first; i <= last; i++) {
    const start = i * period;
    let poly: Point[] = [...corners];
    poly = cut(poly, origin, n, start, 1);
    poly = cut(poly, origin, n, start + width, -1);
    if (poly.length < 3) continue;
    ctx.moveTo(poly[0]!.x, poly[0]!.y);
    for (let j = 1; j < poly.length; j++) ctx.lineTo(poly[j]!.x, poly[j]!.y);
    ctx.closePath();
  }
}

/**
 * The part of a convex polygon on one side of the line where the distance
 * along `n` from `origin` is `at`: beyond it (`side` 1) or before it (-1).
 */
function cut(
  poly: readonly Point[],
  origin: Point,
  n: Point,
  at: number,
  side: 1 | -1,
): Point[] {
  const out: Point[] = [];
  const value = (p: Point): number =>
    side * ((p.x - origin.x) * n.x + (p.y - origin.y) * n.y - at);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const vp = value(p);
    const vq = value(q);
    if (vp >= 0) out.push(p);
    if ((vp >= 0) !== (vq >= 0)) {
      const t = vp / (vp - vq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

/** Dots of `radius` pixels, one every `period` along `n` and `u` from `origin`. */
function dots(
  ctx: CanvasState["ctx"],
  corners: readonly Point[],
  origin: Point,
  n: Point,
  u: Point,
  period: number,
  radius: number,
): void {
  // Dots stand in the middle of each repeat, so a dot is whole in the
  // repeat at the origin.
  const across = span(corners, origin, n);
  const along = span(corners, origin, u);
  const half = period / 2;
  const fromI = Math.floor((across.low - radius - half) / period);
  const toI = Math.ceil((across.high + radius - half) / period);
  const fromJ = Math.floor((along.low - radius - half) / period);
  const toJ = Math.ceil((along.high + radius - half) / period);
  for (let i = fromI; i <= toI; i++) {
    const a = i * period + half;
    for (let j = fromJ; j <= toJ; j++) {
      const b = j * period + half;
      const x = origin.x + n.x * a + u.x * b;
      const y = origin.y + n.y * a + u.y * b;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, 2 * Math.PI);
    }
  }
}
