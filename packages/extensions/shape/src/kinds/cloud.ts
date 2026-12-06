// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Cloud: bumps around the middle of the box, each an arc of a circle, joined
// where neighbouring circles cross, stretched to fill the box. The circles
// are fixed: the outline is worked out once, in a unit square, and each
// shape draws it scaled to its box (circles become ellipses in a box that
// is not square).

import { defineShapeKind, shapeLabel } from "../kind.ts";

/** One bump: its circle's centre and radius in the unit square, and the angles its arc runs between. */
interface Bump {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly from: number;
  readonly to: number;
}

/** The bumps' radii, clockwise from the top; their centres are on an ellipse around the middle. */
const RADII = [0.2, 0.16, 0.19, 0.15, 0.18, 0.16, 0.2, 0.15, 0.18];

function bumps(): { bumps: Bump[]; x0: number; y0: number; x1: number; y1: number } {
  const n = RADII.length;
  const circles = RADII.map((r, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return { cx: 0.5 + 0.33 * Math.cos(angle), cy: 0.5 + 0.28 * Math.sin(angle), r };
  });
  /** Where circles a and b cross, on the outside. */
  const crossing = (a: (typeof circles)[number], b: (typeof circles)[number]) => {
    const dx = b.cx - a.cx;
    const dy = b.cy - a.cy;
    const d = Math.hypot(dx, dy);
    const along = (a.r * a.r - b.r * b.r + d * d) / (2 * d);
    const off = Math.sqrt(Math.max(0, a.r * a.r - along * along));
    const mx = a.cx + (along * dx) / d;
    const my = a.cy + (along * dy) / d;
    const p = { x: mx - (off * dy) / d, y: my + (off * dx) / d };
    const q = { x: mx + (off * dy) / d, y: my - (off * dx) / d };
    const far = (s: { x: number; y: number }) => Math.hypot(s.x - 0.5, s.y - 0.5);
    return far(p) > far(q) ? p : q;
  };
  const out: Bump[] = circles.map((c, i) => {
    const before = crossing(circles[(i + n - 1) % n]!, c);
    const after = crossing(c, circles[(i + 1) % n]!);
    return {
      ...c,
      from: Math.atan2(before.y - c.cy, before.x - c.cx),
      to: Math.atan2(after.y - c.cy, after.x - c.cx),
    };
  });
  // The extent of the arcs: their ends, and the circles' sides they pass.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of out) {
    let sweep = b.to - b.from;
    while (sweep < 0) sweep += 2 * Math.PI;
    const angles = [b.from, b.to];
    for (let k = -4; k <= 4; k += 1) {
      const a = (k * Math.PI) / 2;
      let rel = a - b.from;
      while (rel < 0) rel += 2 * Math.PI;
      while (rel >= 2 * Math.PI) rel -= 2 * Math.PI;
      if (rel <= sweep) angles.push(a);
    }
    for (const a of angles) {
      const x = b.cx + b.r * Math.cos(a);
      const y = b.cy + b.r * Math.sin(a);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return { bumps: out, x0, y0, x1, y1 };
}

const CLOUD = bumps();

export const cloud = defineShapeKind({
  kind: "cloud",
  label: shapeLabel("kind.cloud"),
  quick: false,
  closed: true,
  outline({ body }, { w, h }) {
    const sx = w / (CLOUD.x1 - CLOUD.x0);
    const sy = h / (CLOUD.y1 - CLOUD.y0);
    let first = true;
    for (const b of CLOUD.bumps) {
      const cx = (b.cx - CLOUD.x0) * sx;
      const cy = (b.cy - CLOUD.y0) * sy;
      if (first) {
        body.moveTo(cx + b.r * sx * Math.cos(b.from), cy + b.r * sy * Math.sin(b.from));
        first = false;
      }
      body.ellipse(cx, cy, b.r * sx, b.r * sy, 0, b.from, b.to, false);
    }
    body.closePath();
  },
});
