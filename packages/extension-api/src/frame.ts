// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// How a frame looks (docs/adr/0022-frame-styles.md): its style (none, a
// rectangle, an ellipse or corner brackets), its fill, its outline and
// whether it clips what is in it. A frame is a core element type, so its
// data is read here, once, for the renderer, the editor's fields and the
// clipboard; and its outlines are built here, so that everything that draws
// a frame (the renderer, later the exports) draws the same.
//
// Everything a frame draws lies inside its box: the outline is drawn inside
// the edge, never across it. So a slide that shows the frame's box shows the
// whole frame, and the frame's bounds are its box.

import { FRAME_STYLES, type FrameStyle } from "@galatsa/core";
import type { Path } from "./draw.ts";
import {
  isColorValue,
  isFill,
  readFill,
  type ColorValue,
  type Fill,
  type FillColor,
} from "./fill.ts";
import { isStrokeDash, type StrokeDash } from "./stroke-dash.ts";

/** A frame's look, read from its data with the defaults filled in. */
export interface FrameLook {
  readonly style: FrameStyle;
  /** The fill, or null for none. Drawn only in a visible style. */
  readonly fill: Fill | null;
  /**
   * The outline's colour (a colour of the palette is "palette:<n>",
   * docs/adr/0059), or null for none. Drawn only in a visible style.
   */
  readonly stroke: ColorValue | null;
  /** The outline's width in the frame's units (0 or more). */
  readonly strokeWidth: number;
  /** Solid, dashed or dotted outline (docs/adr/0059). */
  readonly strokeDash: StrokeDash;
  /** Whether what is in the frame is drawn only inside its shape. */
  readonly clip: boolean;
}

/** The outline colour of a new frame: the first colour of the default palette. */
export const DEFAULT_FRAME_STROKE: FillColor = "#1e293b";
/** The outline width of a new frame, in screen pixels at the zoom it is made at. */
export const FRAME_STROKE_PIXELS = 2;
/** The widest outline a frame may have, in its units (the precision budget, docs/adr/0001 section 7). */
export const MAX_FRAME_STROKE_WIDTH = 2 ** 46;
/** The length of a bracket's arms, as a share of the frame's shorter side. */
export const BRACKET_SHARE = 0.15;

/** The widest line of corner brackets, as a share of the frame's shorter side. */
export const BRACKET_MAX_WIDTH = 0.25;

/** True if `value` is a frame style. */
export function isFrameStyle(value: unknown): value is FrameStyle {
  return (FRAME_STYLES as readonly unknown[]).includes(value);
}

/** True if a frame in this look draws anything of its own. */
export function frameIsVisible(look: FrameLook): boolean {
  return look.style !== "none";
}

/**
 * True if a frame in this look draws nothing on the canvas: invisible, or in
 * a visible style without a fill and without an outline (none, or of width
 * 0). The editor shows such a frame as it shows an invisible one.
 */
export function frameDrawsNothing(look: FrameLook): boolean {
  if (look.style === "none") return true;
  return look.fill === null && (look.stroke === null || !(look.strokeWidth > 0));
}

type DataLike = { readonly [key: string]: unknown };

function own(data: DataLike, key: string): unknown {
  return Object.hasOwn(data, key) ? data[key] : undefined;
}

/**
 * A frame's look from its data (the plain JSON form). A value that is
 * missing or not one the key takes reads as the default: no style, no fill,
 * no outline, width 0, no clipping.
 */
export function readFrameLook(data: DataLike | null | undefined): FrameLook {
  const d = data ?? {};
  const style = own(d, "style");
  const stroke = own(d, "stroke");
  const width = own(d, "strokeWidth");
  const dash = own(d, "strokeDash");
  return {
    style: isFrameStyle(style) ? style : "none",
    fill: readFill(own(d, "fill")) ?? null,
    stroke: isColorValue(stroke) ? stroke : null,
    strokeWidth: isFrameStrokeWidth(width) ? width : 0,
    strokeDash: isStrokeDash(dash) ? dash : "solid",
    clip: own(d, "clip") === true,
  };
}

/** True if `value` can be a frame's outline width. */
export function isFrameStrokeWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_FRAME_STROKE_WIDTH
  );
}

/**
 * What is wrong with a value for one key of a frame's data, or null when
 * it may be written: `style` a frame style, `clip` a boolean, `fill` a fill
 * or null, `stroke` a colour or null, `strokeWidth` a width, `strokeDash` a
 * kind of line. Any other key is not a frame's.
 */
export function frameValueProblem(key: string, value: unknown): string | null {
  switch (key) {
    case "style":
      return isFrameStyle(value)
        ? null
        : `style: must be one of ${FRAME_STYLES.join(", ")}`;
    case "clip":
      return typeof value === "boolean" ? null : "clip: must be a boolean";
    case "fill":
      return value === null || isFill(value)
        ? null
        : "fill: must be a colour, a gradient, a pattern or null";
    case "stroke":
      return value === null || isColorValue(value)
        ? null
        : "stroke: must be a colour or null";
    case "strokeDash":
      return isStrokeDash(value) ? null : 'strokeDash: must be "solid", "dash" or "dot"';
    case "strokeWidth":
      return isFrameStrokeWidth(value)
        ? null
        : `strokeWidth: must be a number from 0 to ${MAX_FRAME_STROKE_WIDTH}`;
    default:
      return `${key}: not a key of a frame`;
  }
}

/** What is wrong with a frame's data (FrameData in @galatsa/core); empty when nothing is. */
export function frameDataProblems(data: DataLike): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(data)) {
    const problem = frameValueProblem(key, data[key]);
    if (problem !== null) problems.push(problem);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Outlines, in the frame's own space: its box is (0, 0, w, h)
// ---------------------------------------------------------------------------

/**
 * The frame's shape, for its fill and for clipping: the ellipse inside the
 * box for "ellipse", the box for every other style.
 */
export function frameShape(path: Path, style: FrameStyle, w: number, h: number): void {
  if (style === "ellipse") ellipseIn(path, 0, 0, w, h);
  else path.rect(0, 0, w, h);
}

function ellipseIn(path: Path, x: number, y: number, w: number, h: number): void {
  path.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
  path.closePath();
}

/** The outline to stroke, and the width to stroke it with. */
export interface FrameStroke {
  /** The line width: the frame's, but never more than its shorter side. */
  readonly width: number;
}

/**
 * Builds the outline of a visible style, inside the box: the line's centre
 * runs half its width in from the edge, so the line's outer edge is the
 * box's (`frameShape`). Brackets are the four corners of that rectangle,
 * each with two arms of BRACKET_SHARE of the shorter side (at least twice the
 * width, so a thick line still shows a corner, and at most half the side);
 * their line is at most BRACKET_MAX_WIDTH of the shorter side, so the arms
 * always reach out of the corner. A rectangle's or an ellipse's line may be
 * as wide as the shorter side.
 * Returns the width to stroke it with (with joins "miter" and caps "butt"),
 * or null when there is nothing to stroke.
 */
export function frameStroke(
  path: Path,
  look: FrameLook,
  w: number,
  h: number,
): FrameStroke | null {
  if (look.style === "none" || look.stroke === null) return null;
  const side = Math.min(w, h);
  const width = Math.min(
    look.strokeWidth,
    look.style === "brackets" ? side * BRACKET_MAX_WIDTH : side,
  );
  if (!(width > 0) || !(side > 0)) return null;
  const i = width / 2;
  const iw = w - width;
  const ih = h - width;
  switch (look.style) {
    case "rect":
      path.rect(i, i, iw, ih);
      break;
    case "ellipse":
      ellipseIn(path, i, i, iw, ih);
      break;
    case "brackets": {
      const arm = Math.min(Math.max(BRACKET_SHARE * side, 2 * width), side / 2);
      const reach = Math.max(0, arm - i);
      const right = w - i;
      const bottom = h - i;
      path.moveTo(i, i + reach);
      path.lineTo(i, i);
      path.lineTo(i + reach, i);
      path.moveTo(right - reach, i);
      path.lineTo(right, i);
      path.lineTo(right, i + reach);
      path.moveTo(right, bottom - reach);
      path.lineTo(right, bottom);
      path.lineTo(right - reach, bottom);
      path.moveTo(i + reach, bottom);
      path.lineTo(i, bottom);
      path.lineTo(i, bottom - reach);
      break;
    }
  }
  return { width };
}

/** Whether a point of the frame's space lies inside its shape (`frameShape`), the edge included. */
export function insideFrameShape(
  style: FrameStyle,
  w: number,
  h: number,
  x: number,
  y: number,
  tolerance = 0,
): boolean {
  if (x < -tolerance || y < -tolerance || x > w + tolerance || y > h + tolerance)
    return false;
  if (style !== "ellipse") return true;
  const rx = w / 2 + tolerance;
  const ry = h / 2 + tolerance;
  if (!(rx > 0) || !(ry > 0)) return false;
  const dx = (x - w / 2) / rx;
  const dy = (y - h / 2) / ry;
  return dx * dx + dy * dy <= 1;
}
