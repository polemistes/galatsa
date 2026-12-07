// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Fills on the canvas (docs/adr/0021): a colour, or a gradient over a box.
//
// Paths reach the canvas in device pixels, under the identity transform
// (path.ts). The canvas places a gradient by the transform in force when
// `fill()` is called, not when the path was built, so a gradient is placed
// here after the path is built and just before it is filled.
//
// Gradients are worked out in float64 and handed to the canvas in numbers of
// about the size of the screen, so that they hold at any zoom: the canvas
// works in 32-bit floats, and a gradient a hundred billion pixels across, or
// centred that far away, comes apart there (a round one is not drawn at all).
//
// - straight: the gradient line's two ends are mapped to device pixels.
//   Element matrices only turn, scale evenly and move, so the ends are all
//   that is needed. Where the line reaches far beyond the screen, only the
//   part of it across the screen is given, with the colours at its ends.
// - round: in the "circle space" of the ellipse (its centre at the origin,
//   turned and squeezed so that the ellipse is a circle of its radius in
//   device pixels). Where that circle is no larger than a limit, it is the
//   gradient, under a transform that only turns and squeezes. Larger, with
//   the screen near its centre, a circle as far out as the screen reaches is
//   given, with the colour there. Larger, with the screen far from the
//   centre, the rings across the screen are straight to well under a
//   pixel's worth of colour, and a straight gradient across the screen
//   stands in for them.

import {
  linearGradientLine,
  patternCoverage,
  radialGradientEllipse,
  resolveFill,
  type Fill,
  type FillColor,
  type PatternFill,
} from "@galatsa/extension-api";
import type { Rect } from "@galatsa/core";
import type { CanvasState } from "./canvas.ts";
import { apply, type Matrix } from "./transform.ts";

/** Gradients reaching further than this many device pixels are given in part. */
const LIMIT = 2 ** 20;

/** A point in device pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Sets the fill style for a fill over `box` (local coordinates of `m`), and
 * the transform it needs, for what is seen in `view` ([x0, y0, x1, y1] in
 * device pixels). The path must already be built.
 */
export function setFill(
  state: CanvasState,
  stored: Fill,
  box: Rect,
  m: Matrix,
  view: readonly number[],
): void {
  // Colours of the palette are looked up; a pattern here is its average colour
  // (patterns are drawn by pattern.ts, which calls this for that colour).
  const plain = resolveFill(stored, state.palette);
  const fill =
    typeof plain !== "string" && plain.kind === "pattern" ? averageColor(plain) : plain;
  if (typeof fill === "string") {
    state.identity();
    state.fill(fill);
    return;
  }
  const corners: Point[] = [
    { x: view[0]!, y: view[1]! },
    { x: view[2]!, y: view[1]! },
    { x: view[2]!, y: view[3]! },
    { x: view[0]!, y: view[3]! },
  ];
  if (fill.kind === "linear") {
    const line = linearGradientLine(fill.angle, box);
    const a = apply(m, line.start.x, line.start.y);
    const b = apply(m, line.end.x, line.end.y);
    state.identity();
    // A box of no size has no line: the colour at its end fills it.
    if (!(a.x !== b.x || a.y !== b.y) || !finite(a.x, a.y, b.x, b.y)) {
      state.fill(fill.to);
      return;
    }
    straight(state, a, b, fill.from, fill.to, corners);
    return;
  }
  const e = radialGradientEllipse(box);
  // Circle space: x along the box's x axis, y along its y axis squeezed so
  // that the ellipse is a circle of `radius` device pixels about the origin.
  const kx = Math.hypot(m.a, m.b);
  const ky = Math.hypot(m.c, m.d);
  const radius = e.rx * kx;
  const squeeze = (e.ry * ky) / radius;
  const t: Matrix = {
    a: m.a / kx,
    b: m.b / kx,
    c: (m.c / ky) * squeeze,
    d: (m.d / ky) * squeeze,
    e: m.a * e.cx + m.c * e.cy + m.e,
    f: m.b * e.cx + m.d * e.cy + m.f,
  };
  if (
    !(e.rx > 0 && e.ry > 0 && kx > 0 && ky > 0 && radius > 0 && squeeze > 0) ||
    !finite(t.a, t.b, t.c, t.d, t.e, t.f, radius)
  ) {
    state.identity();
    state.fill(fill.to);
    return;
  }
  if (radius <= LIMIT) {
    round(state, t, radius, fill.from, fill.to);
    return;
  }
  // The screen in circle space, and how far its corners are from the centre.
  const det = t.a * t.d - t.b * t.c;
  const inCircle = (p: Point): Point => {
    const x = p.x - t.e;
    const y = p.y - t.f;
    return { x: (t.d * x - t.c * y) / det, y: (-t.b * x + t.a * y) / det };
  };
  const seen = corners.map(inCircle);
  const far = Math.max(...seen.map((q) => Math.hypot(q.x, q.y)));
  if (far <= LIMIT) {
    // The screen near the centre: a circle as far as the screen reaches.
    const reach = far * (1 + 2 ** -20) + 1;
    round(state, t, reach, fill.from, mix(fill.from, fill.to, reach / radius));
    return;
  }
  // The screen far from the centre: a straight gradient along the direction
  // from the centre to the middle of the screen, with the colours of the
  // rings there.
  const middle = inCircle({
    x: (view[0]! + view[2]!) / 2,
    y: (view[1]! + view[3]!) / 2,
  });
  const distance = Math.hypot(middle.x, middle.y);
  const n = { x: middle.x / distance, y: middle.y / distance };
  const along = seen.map((q) => (q.x - middle.x) * n.x + (q.y - middle.y) * n.y);
  const low = Math.min(...along);
  const high = Math.max(...along);
  const toDevice = (s: number): Point => {
    const x = middle.x + n.x * s;
    const y = middle.y + n.y * s;
    return { x: t.a * x + t.c * y + t.e, y: t.b * x + t.d * y + t.f };
  };
  const colourAt = (s: number): FillColor =>
    mix(fill.from, fill.to, (distance + s) / radius);
  state.identity();
  const a = toDevice(low);
  const b = toDevice(high);
  if (!(high > low) || !finite(a.x, a.y, b.x, b.y)) {
    state.fill(colourAt(0));
    return;
  }
  straight(state, a, b, colourAt(low), colourAt(high), corners);
}

/**
 * A straight gradient from `a` to `b` (device pixels, under the identity).
 * A line reaching far beyond the screen is cut to the part across it, with
 * the colours at the cuts.
 */
function straight(
  state: CanvasState,
  a: Point,
  b: Point,
  from: FillColor,
  to: FillColor,
  corners: readonly Point[],
): void {
  let start = a;
  let end = b;
  let first = from;
  let last = to;
  if (!corners.every((p) => near(p, a) && near(p, b))) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length2 = dx * dx + dy * dy;
    // Where the screen's corners fall along the line, as shares of it.
    const shares = corners.map((p) => ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2);
    const low = Math.max(0, Math.min(...shares));
    const high = Math.min(1, Math.max(...shares));
    if (!(high > low)) {
      // The screen lies wholly before or after the line: one colour.
      state.fill(high <= 0 ? from : low >= 1 ? to : mix(from, to, low));
      return;
    }
    start = { x: a.x + dx * low, y: a.y + dy * low };
    end = { x: a.x + dx * high, y: a.y + dy * high };
    first = mix(from, to, low);
    last = mix(from, to, high);
  }
  const gradient = makeGradient(() =>
    state.ctx.createLinearGradient(start.x, start.y, end.x, end.y),
  );
  if (gradient === null) {
    state.fill(first);
    return;
  }
  gradient.addColorStop(0, first);
  gradient.addColorStop(1, last);
  state.fillGradient(gradient);
}

/** Whether two points are within the limit of each other on both axes. */
function near(p: Point, q: Point): boolean {
  return Math.abs(p.x - q.x) <= LIMIT && Math.abs(p.y - q.y) <= LIMIT;
}

/** A round gradient of `radius` device pixels under the transform of circle space. */
function round(
  state: CanvasState,
  t: Matrix,
  radius: number,
  from: FillColor,
  to: FillColor,
): void {
  const gradient = makeGradient(() =>
    state.ctx.createRadialGradient(0, 0, 0, 0, 0, radius),
  );
  if (gradient === null) {
    state.identity();
    state.fill(from);
    return;
  }
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  state.fillGradient(gradient);
  state.transform(t.a, t.b, t.c, t.d, t.e, t.f);
}

/** "#rrggbb" or "#rrggbbaa" as red, green, blue (0 to 255) and alpha (0 to 1). */
function rgba(color: FillColor): [number, number, number, number] {
  const hex = color.slice(1);
  const byte = (i: number): number => parseInt(hex.slice(i, i + 2), 16);
  return [byte(0), byte(2), byte(4), hex.length >= 8 ? byte(6) / 255 : 1];
}

/**
 * The colour a share of the way from one colour to the other, as the canvas
 * mixes the colours of a gradient (premultiplied by their alpha).
 */
export function mix(from: FillColor, to: FillColor, share: number): FillColor {
  const s = Math.min(1, Math.max(0, share));
  if (s === 0) return from;
  if (s === 1) return to;
  const a = rgba(from);
  const b = rgba(to);
  const alpha = a[3] * (1 - s) + b[3] * s;
  const channel = (i: number): number =>
    alpha === 0 ? 0 : (a[i]! * a[3] * (1 - s) + b[i]! * b[3] * s) / alpha;
  const hex = (n: number): string =>
    Math.min(255, Math.max(0, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  const rgb = `#${hex(channel(0))}${hex(channel(1))}${hex(channel(2))}`;
  return alpha >= 1 ? rgb : `${rgb}${hex(alpha * 255)}`;
}

/**
 * The colour a pattern averages to (its colours plain): what it looks like
 * from far away, drawn where its repeats are smaller than the pixels.
 */
export function averageColor(fill: PatternFill): FillColor {
  return mix(fill.background ?? "#00000000", fill.color, patternCoverage(fill.pattern));
}

function finite(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

/** A gradient from the context, or null where it gives none (a stand-in context). */
function makeGradient(make: () => CanvasGradient | undefined): CanvasGradient | null {
  try {
    const gradient = make();
    return gradient !== undefined &&
      gradient !== null &&
      typeof gradient.addColorStop === "function"
      ? gradient
      : null;
  } catch {
    return null;
  }
}

/**
 * Paints a fill over the whole drawing area, in device pixels: the canvas's
 * background (docs/adr/0021). It belongs to the screen, not to the canvas, so
 * it looks the same at every zoom and wherever the camera is.
 */
export function paintScreen(
  state: CanvasState,
  fill: Fill,
  width: number,
  height: number,
  /** Where the gradient spans, when not the drawing area (a tile of a larger picture). */
  span?: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  },
): void {
  const box = span ?? { x: 0, y: 0, w: width, h: height };
  const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  state.identity();
  state.ctx.beginPath();
  state.ctx.moveTo(0, 0);
  state.ctx.lineTo(width, 0);
  state.ctx.lineTo(width, height);
  state.ctx.lineTo(0, height);
  state.ctx.closePath();
  setFill(state, fill, box, identity, [0, 0, width, height]);
  state.ctx.fill();
  state.identity();
}
