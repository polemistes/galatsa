// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// How a line or an outline is drawn: solid, dashed or dotted (since 1.35,
// docs/adr/0059). Stored as a word in a shape's or a frame's data
// (`strokeDash`); the dashes are worked out from the line's width when it is
// drawn, so they keep their proportions whatever the width.

import type { StrokeStyle } from "./draw.ts";

/** Solid, dashed or dotted. */
export type StrokeDash = "solid" | "dash" | "dot";
/** Every kind of line, in the order they are offered. */
export const STROKE_DASHES: readonly StrokeDash[] = ["solid", "dash", "dot"];

/** True if `value` is a kind of line. */
export function isStrokeDash(value: unknown): value is StrokeDash {
  return STROKE_DASHES.includes(value as StrokeDash);
}

/**
 * A dash, then a gap, in widths of the line. A dot is square, as long as the
 * line is wide: dashes of no length with round ends are not drawn alike by
 * every browser, nor by the renderer's very wide strokes.
 */
const PATTERNS: { readonly [K in Exclude<StrokeDash, "solid">]: readonly number[] } = {
  dash: [4, 3],
  dot: [1, 1],
};

/** The dashes of a kind of line, in the units of `width`; nothing for a solid line. */
export function dashStyle(dash: StrokeDash, width: number): Pick<StrokeStyle, "dash"> {
  if (dash === "solid" || !(width > 0)) return {};
  return { dash: PATTERNS[dash].map((n) => n * width) };
}
