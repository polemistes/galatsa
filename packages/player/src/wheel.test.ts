// SPDX-License-Identifier: GPL-3.0-or-later

// What the wheel does with each setting of "Navigation", and the size of its
// zoom steps.

import { describe, expect, it } from "vitest";
import { wheelAction, wheelPixels, wheelZoomFactor, type WheelFacts } from "./wheel.ts";

const wheel = (dx: number, dy: number, keys: Partial<WheelFacts> = {}): WheelFacts => ({
  deltaX: dx,
  deltaY: dy,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...keys,
});

describe("the wheel", () => {
  it("zooms by the same step for a notch of every browser's mouse wheel, and finely for a pinch", () => {
    // Chromium: 100 pixels a notch; Firefox: 3 lines of 16 pixels.
    expect(wheelZoomFactor(-100)).toBeCloseTo(Math.exp(0.25), 12);
    expect(wheelZoomFactor(-48)).toBeCloseTo(Math.exp(0.25), 12);
    expect(wheelZoomFactor(100)).toBeCloseTo(Math.exp(-0.25), 12);
    // A trackpad pinch: small steps, as they come.
    expect(wheelZoomFactor(-4)).toBeCloseTo(Math.exp(0.04), 12);
  });

  it("reads pixels, lines and pages, a page across being the canvas's width", () => {
    expect(wheelPixels({ deltaX: 3, deltaY: -5, deltaMode: 0 }, 1000, 800)).toEqual({
      dx: 3,
      dy: -5,
    });
    expect(wheelPixels({ deltaX: 1, deltaY: 3, deltaMode: 1 }, 1000, 800)).toEqual({
      dx: 16,
      dy: 48,
    });
    expect(wheelPixels({ deltaX: 1, deltaY: -1, deltaMode: 2 }, 1000, 800)).toEqual({
      dx: 1000,
      dy: -800,
    });
  });
});

describe("what the wheel does", () => {
  const zoom = (dy: number) => ({ kind: "zoom", factor: wheelZoomFactor(dy) });
  const pan = (dx: number, dy: number) => ({ kind: "pan", dx, dy });

  it("zooms with the mouse setting, with Ctrl or Cmd and without", () => {
    expect(wheelAction(wheel(0, -100), "mouse", 1000, 800)).toEqual(zoom(-100));
    expect(wheelAction(wheel(0, 100, { ctrlKey: true }), "mouse", 1000, 800)).toEqual(
      zoom(100),
    );
    expect(wheelAction(wheel(0, 100, { metaKey: true }), "mouse", 1000, 800)).toEqual(
      zoom(100),
    );
    // Two fingers on a trackpad that also move a little sideways: only the zoom.
    expect(wheelAction(wheel(5, -10), "mouse", 1000, 800)).toEqual(zoom(-10));
  });

  it("moves the view sideways with Shift or a sideways wheel, with the mouse setting", () => {
    expect(wheelAction(wheel(0, 100, { shiftKey: true }), "mouse", 1000, 800)).toEqual(
      pan(-100, -0),
    );
    expect(wheelAction(wheel(100, 0, { shiftKey: true }), "mouse", 1000, 800)).toEqual(
      pan(-100, -0),
    );
    expect(wheelAction(wheel(40, 0), "mouse", 1000, 800)).toEqual(pan(-40, -0));
  });

  it("moves the view with the trackpad setting, and zooms with Ctrl or Cmd", () => {
    expect(wheelAction(wheel(30, 100), "trackpad", 1000, 800)).toEqual(pan(-30, -100));
    expect(wheelAction(wheel(0, 3, { deltaMode: 1 }), "trackpad", 1000, 800)).toEqual(
      pan(-0, -48),
    );
    expect(wheelAction(wheel(0, 100, { shiftKey: true }), "trackpad", 1000, 800)).toEqual(
      pan(-100, -0),
    );
    expect(wheelAction(wheel(0, -4, { ctrlKey: true }), "trackpad", 1000, 800)).toEqual(
      zoom(-4),
    );
  });

  it("zooms with Ctrl and Shift, which browsers may turn sideways", () => {
    for (const navigation of ["mouse", "trackpad"] as const)
      expect(
        wheelAction(
          wheel(-100, 0, { ctrlKey: true, shiftKey: true }),
          navigation,
          1000,
          800,
        ),
      ).toEqual(zoom(-100));
  });

  it("does nothing for an event without movement", () => {
    expect(wheelAction(wheel(0, 0), "mouse", 1000, 800)).toEqual({ kind: "none" });
    expect(wheelAction(wheel(0, 0), "trackpad", 1000, 800)).toEqual({ kind: "none" });
    expect(wheelAction(wheel(0, 0, { ctrlKey: true }), "mouse", 1000, 800)).toEqual({
      kind: "none",
    });
  });
});
