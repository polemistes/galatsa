// SPDX-License-Identifier: GPL-3.0-or-later

// Fills on the canvas (docs/adr/0021): a colour, or a gradient over a box.
//
// Paths reach the canvas in device pixels, under the identity transform
// (path.ts). The canvas places a gradient by the transform in force when
// `fill()` is called, not when the path was built, so a gradient is placed
// here after the path is built and just before it is filled:
//
// - straight: the gradient line's two ends are mapped to device pixels, in
//   float64, and the gradient is made there, under the identity. Element
//   matrices only turn, scale evenly and move, so the line's ends are all
//   that is needed.
// - round: an ellipse with the box's proportions, so the transform is set to
//   the one that takes the unit circle to that ellipse on the device, and the
//   gradient is the unit circle's.

import {
  linearGradientLine,
  radialGradientEllipse,
  type Fill,
} from "@galatsa/extension-api";
import type { Rect } from "@galatsa/core";
import type { CanvasState } from "./canvas.ts";
import { apply, type Matrix } from "./transform.ts";

/**
 * Sets the fill style for a fill over `box` (local coordinates of `m`), and
 * the transform it needs: the identity for a colour and a straight gradient,
 * the ellipse's for a round one. The path must already be built.
 */
export function setFill(state: CanvasState, fill: Fill, box: Rect, m: Matrix): void {
  if (typeof fill === "string") {
    state.identity();
    state.fill(fill);
    return;
  }
  const ctx = state.ctx;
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
    const gradient = makeGradient(() => ctx.createLinearGradient(a.x, a.y, b.x, b.y));
    if (gradient === null) {
      state.fill(fill.from);
      return;
    }
    gradient.addColorStop(0, fill.from);
    gradient.addColorStop(1, fill.to);
    state.fillGradient(gradient);
    return;
  }
  const e = radialGradientEllipse(box);
  // The unit circle to the ellipse, then the box to the device.
  const t = {
    a: m.a * e.rx,
    b: m.b * e.rx,
    c: m.c * e.ry,
    d: m.d * e.ry,
    e: m.a * e.cx + m.c * e.cy + m.e,
    f: m.b * e.cx + m.d * e.cy + m.f,
  };
  if (!(e.rx > 0 && e.ry > 0) || !finite(t.a, t.b, t.c, t.d, t.e, t.f)) {
    state.identity();
    state.fill(fill.to);
    return;
  }
  const gradient = makeGradient(() => ctx.createRadialGradient(0, 0, 0, 0, 0, 1));
  if (gradient === null) {
    state.identity();
    state.fill(fill.from);
    return;
  }
  gradient.addColorStop(0, fill.from);
  gradient.addColorStop(1, fill.to);
  state.fillGradient(gradient);
  state.transform(t.a, t.b, t.c, t.d, t.e, t.f);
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
): void {
  const box = { x: 0, y: 0, w: width, h: height };
  const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  state.identity();
  state.ctx.beginPath();
  state.ctx.moveTo(0, 0);
  state.ctx.lineTo(width, 0);
  state.ctx.lineTo(width, height);
  state.ctx.lineTo(0, height);
  state.ctx.closePath();
  setFill(state, fill, box, identity);
  state.ctx.fill();
  state.identity();
}
