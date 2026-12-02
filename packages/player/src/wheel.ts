// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// What a wheel event does to the view, the same in the editor and in a
// presentation. The program does not guess whether a wheel event comes from a
// mouse or from two fingers on a trackpad; the user's setting says which
// they navigate with:
//
// - "mouse" (the default): the wheel zooms about the pointer, with or without
//   Ctrl or Cmd. Shift and the wheel move the view sideways, and a wheel that
//   only moves sideways (a tilted wheel) moves the view sideways.
// - "trackpad": two fingers move the view (Shift turns a mouse wheel
//   sideways); with Ctrl or Cmd, which is also what browsers send for a pinch
//   on a trackpad, they zoom about the pointer.

/** How the user navigates with the wheel. */
export type Navigation = "mouse" | "trackpad";

export const NAVIGATIONS: readonly Navigation[] = ["mouse", "trackpad"];

/** One wheel "line" in pixels, for wheels that report lines. */
const LINE = 16;
/** Zoom per pixel of wheel movement (e^0.01 per pixel). */
const ZOOM_PER_PIXEL = 0.01;
/**
 * The most wheel movement one event zooms by, in pixels. A mouse wheel's
 * notch is 100 pixels in Chromium and 3 lines (48 pixels) in Firefox; capped,
 * a notch zooms by e^0.25 (about 1.28) in both, while the small steps of a
 * trackpad (a few pixels each) pass unchanged.
 */
const MAX_ZOOM_PIXELS = 25;

/** The zoom factor for wheel movement `dy` in pixels (down zooms out). */
export function wheelZoomFactor(dy: number): number {
  const capped = Math.max(-MAX_ZOOM_PIXELS, Math.min(MAX_ZOOM_PIXELS, dy));
  return Math.exp(-capped * ZOOM_PER_PIXEL);
}

/** The facts of a DOM wheel event that decide what it does. */
export interface WheelFacts {
  readonly deltaX: number;
  readonly deltaY: number;
  /** 0 pixels, 1 lines, 2 pages. */
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * A wheel event's movement in pixels. Wheels may report lines (16 pixels
 * each) or pages: a page is the width of the view across and its height down.
 */
export function wheelPixels(
  e: Pick<WheelFacts, "deltaX" | "deltaY" | "deltaMode">,
  width: number,
  height: number,
): { dx: number; dy: number } {
  if (e.deltaMode === 2) return { dx: e.deltaX * width, dy: e.deltaY * height };
  const line = e.deltaMode === 1 ? LINE : 1;
  return { dx: e.deltaX * line, dy: e.deltaY * line };
}

/** What a wheel event does: zoom about the pointer by `factor`, or move the view by (dx, dy) screen pixels. */
export type WheelAction =
  | { readonly kind: "zoom"; readonly factor: number }
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number }
  | { readonly kind: "none" };

/** What a wheel event does to the view, for the user's way of navigating. */
export function wheelAction(
  e: WheelFacts,
  navigation: Navigation,
  width: number,
  height: number,
): WheelAction {
  let { dx, dy } = wheelPixels(e, width, height);
  if (e.ctrlKey || e.metaKey) {
    // With Shift too, browsers may turn the wheel sideways: that zooms as well.
    const d = dy !== 0 ? dy : dx;
    return d === 0 ? { kind: "none" } : { kind: "zoom", factor: wheelZoomFactor(d) };
  }
  // Shift and a mouse wheel move the view sideways; most browsers already
  // turn the movement, some do not.
  if (e.shiftKey && dx === 0) [dx, dy] = [dy, 0];
  if (navigation === "mouse" && !e.shiftKey && dy !== 0)
    return { kind: "zoom", factor: wheelZoomFactor(dy) };
  if (dx === 0 && dy === 0) return { kind: "none" };
  // The view moves the other way: the canvas follows the fingers.
  return { kind: "pan", dx: -dx, dy: -dy };
}
