// SPDX-License-Identifier: GPL-3.0-or-later

import type { Rect } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { guidesFor, snapMove, snapScale, snapValue, type SnapTargets } from "./snap.ts";

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const targets = (rects: Rect[], frame: Rect | null = null): SnapTargets => ({
  rects,
  frame,
});
const moved = (r: Rect, d: { dx: number; dy: number }): Rect => ({
  ...r,
  x: r.x + d.dx,
  y: r.y + d.dy,
});

describe("snapMove", () => {
  // The same layout at every scale: a unit `u` is one screen pixel at its zoom.
  for (const u of [1, 2 ** -20, 2 ** 10, 2 ** -40]) {
    it(`snaps edges and centres within the distance, not beyond it (unit ${u})`, () => {
      const t = targets([rect(0, 0, 100 * u, 50 * u)]);
      const tol = 6 * u;
      // Left edge 5 px right of the target's right edge: snaps onto it.
      const near = rect(105 * u, 200 * u, 40 * u, 40 * u);
      expect(snapMove(near, t, tol).dx).toBeCloseTo(-5 * u, 9);
      // 7 px away: no snap.
      expect(snapMove(rect(107 * u, 200 * u, 40 * u, 40 * u), t, tol).dx).toBe(0);
      // Centre on the centre (50): a box 20 wide at 43 has its centre at 53.
      expect(snapMove(rect(43 * u, 200 * u, 20 * u, 20 * u), t, tol).dx).toBeCloseTo(
        -3 * u,
        9,
      );
    });
  }

  it("takes the nearest place, and an alignment over a spacing as near", () => {
    const t = targets([rect(0, 0, 10, 10), rect(14, 100, 10, 10)]);
    // Left edge at 11: 1 from the first's right edge (10); right edge at 12,
    // 2 from the second's left (14).
    expect(snapMove(rect(11, 50, 1, 1), t, 6).dx).toBe(-1);
    // Between A (0..10) and B (30..40) in a row, a box of no width is midway
    // at 20, 1.5 away; no edge or centre is within 6 of it.
    const row = targets([rect(0, 0, 10, 10), rect(30, 0, 10, 10)]);
    expect(snapMove(rect(21.5, 0, 0, 10), row, 6).dx).toBe(-1.5);
    // A place as near as the spacing wins: at 18.5, a target's edge at 17 is
    // 1.5 one way and midway (20) 1.5 the other.
    const tie = targets([rect(0, 0, 10, 10), rect(30, 0, 10, 10), rect(17, 50, 0, 0)]);
    expect(snapMove(rect(18.5, 0, 0, 10), tie, 6).dx).toBe(-1.5);
  });

  it("snaps to the edges and centre of the frame", () => {
    const t = targets([], rect(0, 0, 400, 300));
    expect(snapMove(rect(395 - 50, 10, 50, 50), t, 6).dx).toBe(5);
    expect(snapMove(rect(173, 123, 50, 50), t, 6)).toEqual({ dx: 2, dy: 2 });
  });

  it("snaps only the axes asked for", () => {
    const t = targets([rect(0, 0, 100, 100)]);
    expect(snapMove(rect(103, 103, 10, 10), t, 6, { x: false, y: true })).toEqual({
      dx: 0,
      dy: -3,
    });
  });

  it("snaps midway between two neighbours in a row", () => {
    // A at 0..100, B at 300..400; a box 60 wide is midway at 170.
    const t = targets([rect(0, 0, 100, 50), rect(300, 0, 100, 50)]);
    const box = rect(174, 10, 60, 30);
    const d = snapMove(box, t, 6);
    expect(d.dx).toBe(-4);
    const guides = guidesFor(moved(box, d), t, 1e-6);
    const gaps = guides.filter((g) => g.kind === "gap" && g.axis === "x");
    expect(gaps).toEqual([
      { kind: "gap", axis: "x", from: 100, to: 170, at: 25 },
      { kind: "gap", axis: "x", from: 230, to: 300, at: 25 },
    ]);
  });

  it("continues a spacing from the neighbours, on either side", () => {
    // A 0..100, B 150..250 (gap 50): a box after B snaps 50 after it.
    const t = targets([rect(0, 0, 100, 50), rect(150, 0, 100, 50)]);
    expect(snapMove(rect(303, 0, 40, 50), t, 6).dx).toBe(-3);
    // and before A, 50 before it.
    expect(snapMove(rect(-92, 0, 40, 50), t, 6).dx).toBe(2);
    // Not in the row (no overlap across the axis): no spacing.
    expect(snapMove(rect(303, 60, 40, 50), t, 6).dx).toBe(0);
  });

  it("snaps a spacing in a column, along y", () => {
    const t = targets([rect(0, 0, 50, 100), rect(0, 300, 50, 100)]);
    expect(snapMove(rect(10, 168, 30, 60), t, 6).dy).toBe(2);
  });

  it("does not snap at all with no targets", () => {
    expect(snapMove(rect(1, 2, 3, 4), targets([]), 6)).toEqual({ dx: 0, dy: 0 });
  });
});

describe("snapValue", () => {
  it("snaps a dragged edge to places, and to a target's size from the fixed edge", () => {
    const t = targets([rect(0, 0, 120, 40), rect(500, 500, 80, 30)]);
    // An edge at 123 snaps to the target's right edge, 120.
    expect(snapValue(123, "x", t, 6)).toBe(-3);
    // From a fixed edge at 300, a right edge at 377 snaps to a width of 80.
    expect(snapValue(377, "x", t, 6, { from: 300, scale: 1 })).toBe(3);
    // Leftwards too.
    expect(snapValue(223, "x", t, 6, { from: 300, scale: 1 })).toBe(-3);
    // About the centre: both edges move, so the half length counts.
    expect(snapValue(338, "x", t, 6, { from: 300, scale: 2 })).toBe(2);
    expect(snapValue(390, "x", t, 6, { from: 300, scale: 1 })).toBe(0);
  });
});

describe("snapScale", () => {
  it("snaps a scaling to put the moving edge on a target", () => {
    const t = targets([rect(0, 0, 210, 10)]);
    // A 100 x 100 box at 0..100 scaled about (0, 0) by 2.07: its right edge
    // is at 207, 3 from the target's right edge (210).
    expect(
      snapScale(rect(0, 20, 100, 100), { x: 0, y: 20 }, 2.07, t, 6, 0.01),
    ).toBeCloseTo(2.1, 12);
  });

  it("snaps a scaling to a target's size", () => {
    const t = targets([rect(500, 500, 150, 150)]);
    // About its centre: 100 wide by 1.52 is 152, near 150.
    expect(
      snapScale(rect(0, 0, 100, 100), { x: 50, y: 50 }, 1.52, t, 6, 0.01),
    ).toBeCloseTo(1.5, 12);
    // Not when no edge moves within the distance.
    expect(snapScale(rect(0, 0, 100, 100), { x: 0, y: 0 }, 1.6, t, 6, 0.01)).toBe(1.6);
  });

  it("never gives a factor below the minimum", () => {
    // Scaled by 0.05 about (0, 0), the box's centre is at 2.5 and its right
    // edge at 5; the target's right edge (0.5) is 2 from the centre (factor
    // 0.01) and 4.5 from the right edge (factor 0.005).
    const t = targets([rect(-50, 500, 50.5, 1)]);
    const box = rect(0, 0, 100, 100);
    expect(snapScale(box, { x: 0, y: 0 }, 0.05, t, 6, 0.001)).toBeCloseTo(0.01, 12);
    // With a minimum of 0.02 neither is taken.
    expect(snapScale(box, { x: 0, y: 0 }, 0.05, t, 6, 0.02)).toBe(0.05);
  });
});

describe("guidesFor", () => {
  it("draws a line for each shared edge or centre, across the boxes it joins", () => {
    const t = targets([rect(0, 0, 100, 50), rect(0, 200, 30, 30)]);
    const guides = guidesFor(rect(100, 100, 40, 40), t, 1e-6);
    // The box's left edge is the first target's right edge.
    expect(guides).toContainEqual({ kind: "line", axis: "x", at: 100, from: 0, to: 140 });
    // Its left edge is not the second's (0 or 30), nor its centre (120).
    expect(guides.filter((g) => g.kind === "line")).toHaveLength(1);
  });

  it("joins every target that shares the place in one line", () => {
    const t = targets([rect(0, 0, 100, 50), rect(60, 300, 40, 30)]);
    const guides = guidesFor(rect(100, 100, 40, 40), t, 1e-6);
    expect(guides).toContainEqual({ kind: "line", axis: "x", at: 100, from: 0, to: 330 });
  });

  it("shows a size equal to the nearest target's, only along the axes asked for", () => {
    const t = targets([rect(0, 0, 80, 20), rect(1000, 0, 80, 40)]);
    const box = rect(200, 0, 80, 60);
    expect(guidesFor(box, t, 1e-6).filter((g) => g.kind === "size")).toEqual([]);
    expect(
      guidesFor(box, t, 1e-6, { sizes: { x: true, y: false } }).filter(
        (g) => g.kind === "size",
      ),
    ).toEqual([
      { kind: "size", axis: "x", from: 200, to: 280, at: 60 },
      { kind: "size", axis: "x", from: 0, to: 80, at: 20 },
    ]);
  });

  it("shows nothing for a box near, but not on, its targets", () => {
    const t = targets([rect(0, 0, 100, 50), rect(300, 0, 100, 50)]);
    expect(guidesFor(rect(171, 200, 60, 30), t, 1e-6)).toEqual([]);
  });
});

describe("the user's own guides and the grid (docs/adr/0060)", () => {
  for (const u of [1, 2 ** -20, 2 ** 20]) {
    it(`snap to a guide within the distance, not beyond it (unit ${u})`, () => {
      const t: SnapTargets = { rects: [], frame: null, lines: { x: [300 * u], y: [] } };
      const tol = 6 * u;
      // Right edge 6 px left of the guide: snaps; 7 px: not.
      expect(snapMove(rect(254 * u, 0, 40 * u, 40 * u), t, tol).dx).toBeCloseTo(6 * u, 9);
      expect(snapMove(rect(253 * u, 0, 40 * u, 40 * u), t, tol).dx).toBe(0);
      // Only along x: a horizontal move is free.
      expect(snapMove(rect(254 * u, 3 * u, 40 * u, 40 * u), t, tol).dy).toBe(0);
      // A guide shows as a line where the box meets it.
      const on = rect(260 * u, 0, 40 * u, 40 * u);
      expect(guidesFor(on, t, 1e-3 * u)).toEqual([
        { kind: "line", axis: "x", at: 300 * u, from: 0, to: 40 * u },
      ]);
    });

    it(`snap to the nearest line of the grid (unit ${u})`, () => {
      const t: SnapTargets = {
        rects: [],
        frame: null,
        grid: { step: 20 * u, x: 5 * u, y: 0 },
      };
      const tol = 6 * u;
      // Lines at 5, 25, 45 …: a box at 23 moves to 25, one at 36 (centre 46) to 35.
      expect(snapMove(rect(23 * u, 0, 10 * u, 10 * u), t, tol).dx).toBeCloseTo(2 * u, 9);
      expect(snapMove(rect(36 * u, 0, 20 * u, 20 * u), t, tol).dx).toBeCloseTo(-1 * u, 9);
      // A dragged edge, and a scaling that puts the far edge on a line.
      expect(snapValue(67 * u, "x", t, tol)).toBeCloseTo(-2 * u, 9);
      const f = snapScale(
        rect(5 * u, 0, 20 * u, 20 * u),
        { x: 5 * u, y: 0 },
        1.95,
        t,
        tol,
        0,
      );
      expect(f).toBeCloseTo(2, 9);
      // No guide is drawn for the grid.
      expect(guidesFor(rect(25 * u, 0, 10 * u, 10 * u), t, 1e-3 * u)).toEqual([]);
    });
  }

  it("prefer what is nearer: an element's edge over a line of the grid further away", () => {
    const t: SnapTargets = {
      rects: [rect(0, 100, 31, 10)],
      frame: null,
      grid: { step: 20, x: 0, y: 0 },
    };
    // Left edge at 32: 1 from the element's edge (31), 8 from the grid (40).
    expect(snapMove(rect(32, 0, 5, 5), t, 6).dx).toBeCloseTo(-1, 9);
  });
});

describe("cost", () => {
  it("snaps a box among 2,000 targets quickly", () => {
    const rects: Rect[] = [];
    for (let i = 0; i < 2000; i++)
      rects.push(rect((i % 50) * 37, Math.floor(i / 50) * 41, 30, 30));
    const t = targets(rects);
    const started = Date.now();
    for (let i = 0; i < 120; i++) {
      const box = rect(10 + i * 3.3, 20 + i * 2.1, 30, 30);
      const d = snapMove(box, t, 6);
      guidesFor(moved(box, d), t, 1e-6);
    }
    const perMove = (Date.now() - started) / 120;
    // Well within a frame (16 ms) per pointer move, with room for a slow machine.
    expect(perMove).toBeLessThan(4);
  });
});
