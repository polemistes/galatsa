// SPDX-License-Identifier: GPL-3.0-or-later

// A frame's look (docs/adr/0022): its data read with defaults, what may be
// written, and outlines that stay inside the frame's box, so a slide that
// shows the box shows all of it.

import { describe, expect, it } from "vitest";
import type { Path } from "./draw.ts";
import {
  BRACKET_SHARE,
  frameDataProblems,
  frameShape,
  frameStroke,
  frameValueProblem,
  insideFrameShape,
  readFrameLook,
  type FrameLook,
} from "./frame.ts";

/** A path that keeps the points it passes through (an ellipse by its extremes). */
class PointPath implements Path {
  points: { x: number; y: number }[] = [];
  moves = 0;
  ellipses = 0;
  moveTo(x: number, y: number): void {
    this.moves++;
    this.points.push({ x, y });
  }
  lineTo(x: number, y: number): void {
    this.points.push({ x, y });
  }
  quadraticCurveTo(): void {
    throw new Error("not used");
  }
  bezierCurveTo(): void {
    throw new Error("not used");
  }
  arc(): void {
    throw new Error("not used");
  }
  ellipse(cx: number, cy: number, rx: number, ry: number): void {
    this.ellipses++;
    this.points.push(
      { x: cx - rx, y: cy },
      { x: cx + rx, y: cy },
      { x: cx, y: cy - ry },
      { x: cx, y: cy + ry },
    );
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.moves++;
    this.points.push({ x, y }, { x: x + w, y: y + h });
  }
  roundRect(): void {
    throw new Error("not used");
  }
  closePath(): void {}
}

const look = (over: Partial<FrameLook>): FrameLook => ({
  ...readFrameLook({}),
  stroke: "#000000",
  strokeWidth: 4,
  ...over,
});

describe("a frame's look", () => {
  it("reads its data with defaults for what is missing or not a value of the key", () => {
    expect(readFrameLook(undefined)).toEqual({
      style: "none",
      fill: null,
      stroke: null,
      strokeWidth: 0,
      strokeDash: "solid",
      clip: false,
    });
    expect(
      readFrameLook({
        style: "ellipse",
        fill: { kind: "radial", from: "#000000", to: "#ffffff" },
        stroke: "#112233",
        strokeWidth: 3,
        strokeDash: "dash",
        clip: true,
      }),
    ).toEqual({
      style: "ellipse",
      fill: { kind: "radial", from: "#000000", to: "#ffffff" },
      stroke: "#112233",
      strokeWidth: 3,
      strokeDash: "dash",
      clip: true,
    });
    // Colours of the palette (docs/adr/0059), in the fill and the outline.
    expect(
      readFrameLook({
        style: "rect",
        fill: {
          kind: "pattern",
          pattern: "hatch",
          color: "palette:2",
          background: null,
          scale: 8,
          angle: 45,
        },
        stroke: "palette:0/80",
      }),
    ).toMatchObject({
      fill: {
        kind: "pattern",
        pattern: "hatch",
        color: "palette:2",
        background: null,
        scale: 8,
        angle: 45,
      },
      stroke: "palette:0/80",
    });
    expect(
      readFrameLook({
        style: "round",
        fill: "red",
        stroke: 4,
        strokeWidth: -1,
        strokeDash: "wavy",
        clip: 1,
      }),
    ).toEqual(readFrameLook({}));
  });

  it("says what may not be written", () => {
    expect(
      frameDataProblems({
        style: "brackets",
        clip: false,
        fill: null,
        stroke: null,
        strokeWidth: 0,
      }),
    ).toEqual([]);
    expect(frameValueProblem("style", "round")).toMatch(/^style/);
    expect(frameValueProblem("stroke", "red")).toMatch(/^stroke/);
    expect(frameValueProblem("strokeWidth", Infinity)).toMatch(/^strokeWidth/);
    expect(frameValueProblem("fill", { kind: "conic" })).toMatch(/^fill/);
    expect(frameValueProblem("clip", "yes")).toMatch(/^clip/);
    expect(frameValueProblem("strokeDash", "wavy")).toMatch(/^strokeDash/);
    expect(frameValueProblem("strokeDash", "dot")).toBeNull();
    expect(frameValueProblem("stroke", "palette:8")).toMatch(/^stroke/);
    expect(frameValueProblem("stroke", "palette:7")).toBeNull();
    expect(frameDataProblems({ background: "#ffffff" })).toEqual([
      "background: not a key of a frame",
    ]);
  });
});

describe("a frame's outlines", () => {
  const W = 160;
  const H = 90;

  /** Every point a stroke of the path covers lies within the box. */
  function inBox(path: PointPath, width: number): void {
    expect(path.points.length).toBeGreaterThan(0);
    for (const p of path.points) {
      expect(p.x - width / 2).toBeGreaterThanOrEqual(-1e-9);
      expect(p.y - width / 2).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x + width / 2).toBeLessThanOrEqual(W + 1e-9);
      expect(p.y + width / 2).toBeLessThanOrEqual(H + 1e-9);
    }
  }

  it("draws nothing for an invisible frame, or one without an outline", () => {
    expect(frameStroke(new PointPath(), look({ style: "none" }), W, H)).toBeNull();
    expect(
      frameStroke(new PointPath(), look({ style: "rect", stroke: null }), W, H),
    ).toBeNull();
    expect(
      frameStroke(new PointPath(), look({ style: "rect", strokeWidth: 0 }), W, H),
    ).toBeNull();
  });

  it("keeps the outline of every style inside the box, its outer edge on the box", () => {
    for (const style of ["rect", "ellipse", "brackets"] as const) {
      const path = new PointPath();
      const stroke = frameStroke(path, look({ style }), W, H);
      expect(stroke).toEqual({ width: 4 });
      inBox(path, 4);
      // The outer edge touches each side of the box.
      expect(Math.min(...path.points.map((p) => p.x)) - 2).toBeCloseTo(0);
      expect(Math.max(...path.points.map((p) => p.y)) + 2).toBeCloseTo(H);
    }
  });

  it("draws an ellipse as one ellipse, and brackets as four corners with arms of a share of the shorter side", () => {
    const ellipse = new PointPath();
    frameStroke(ellipse, look({ style: "ellipse" }), W, H);
    expect(ellipse.ellipses).toBe(1);
    const brackets = new PointPath();
    frameStroke(brackets, look({ style: "brackets", strokeWidth: 2 }), W, H);
    expect(brackets.moves).toBe(4);
    expect(brackets.points).toHaveLength(12);
    // The first corner: from down the left side, to the corner, along the top.
    const arm = BRACKET_SHARE * H;
    expect(brackets.points.slice(0, 3)).toEqual([
      { x: 1, y: arm },
      { x: 1, y: 1 },
      { x: arm, y: 1 },
    ]);
  });

  it("keeps an outline wider than the frame within it", () => {
    const path = new PointPath();
    const stroke = frameStroke(path, look({ style: "ellipse", strokeWidth: 500 }), W, H);
    expect(stroke).toEqual({ width: H });
    inBox(path, H);
  });

  it("keeps corner brackets showing however thick their line, and growing with it", () => {
    let last = 0;
    for (const width of [1, 10, 20, 40, 89, 90, 100, 300]) {
      const path = new PointPath();
      const stroke = frameStroke(
        path,
        look({ style: "brackets", strokeWidth: width }),
        W,
        H,
      )!;
      expect(stroke.width).toBe(Math.min(width, H / 4));
      inBox(path, stroke.width);
      // Each corner's arms reach out of it: no arm is of length 0.
      const [a, corner, b] = path.points.slice(0, 3) as [
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
      ];
      expect(Math.abs(a.y - corner.y)).toBeGreaterThan(stroke.width);
      expect(b.x - corner.x).toBeGreaterThan(stroke.width);
      // The arms never get shorter as the line gets thicker.
      expect(b.x - corner.x + stroke.width / 2).toBeGreaterThanOrEqual(last);
      last = b.x - corner.x + stroke.width / 2;
    }
  });

  it("fills and clips to the ellipse for an ellipse, to the box otherwise", () => {
    const ellipse = new PointPath();
    frameShape(ellipse, "ellipse", W, H);
    expect(ellipse.ellipses).toBe(1);
    expect(ellipse.points).toContainEqual({ x: 0, y: H / 2 });
    expect(ellipse.points).toContainEqual({ x: W / 2, y: H });
    for (const style of ["none", "rect", "brackets"] as const) {
      const box = new PointPath();
      frameShape(box, style, W, H);
      expect(box.points).toEqual([
        { x: 0, y: 0 },
        { x: W, y: H },
      ]);
    }
  });

  it("tells whether a point is inside the shape", () => {
    expect(insideFrameShape("ellipse", W, H, W / 2, H / 2)).toBe(true);
    expect(insideFrameShape("ellipse", W, H, 1, 1)).toBe(false);
    expect(insideFrameShape("rect", W, H, 1, 1)).toBe(true);
    expect(insideFrameShape("ellipse", W, H, 0, H / 2)).toBe(true);
    expect(insideFrameShape("ellipse", W, H, -1, H / 2)).toBe(false);
    expect(insideFrameShape("ellipse", W, H, -1, H / 2, 2)).toBe(true);
    expect(insideFrameShape("brackets", W, H, W + 1, 0)).toBe(false);
  });
});
