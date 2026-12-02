// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Fills: one colour, or a gradient between two colours, straight (at an angle)
// or round. One value for every field that fills an area (a shape's fill, a
// frame's background, the canvas's background), so that the renderer, the
// colour picker and the file format treat them alike. The value is plain JSON
// and is stored as it is in element data and in document settings. See
// docs/adr/0021-colours-and-the-canvas-background.md.
//
// Gradients follow CSS (CSS Images Module Level 3,
// https://www.w3.org/TR/css-images-3/#gradients), so that a swatch in the page
// and the canvas show the same:
//
// - straight ("linear"): `angle` in degrees, 0 pointing up and turning
//   clockwise (90 to the right, 180 down), as `linear-gradient(<angle>, from,
//   to)`. The gradient line runs through the centre of the box and is just long
//   enough that the corners take the two colours.
// - round ("radial"): `from` in the centre, `to` at the edge of the ellipse
//   through the box's corners, with the box's proportions, as
//   `radial-gradient(from, to)` (an ellipse, "farthest-corner").

import type { Color } from "./draw.ts";

/** A colour as fills store it: "#rrggbb" or "#rrggbbaa", hexadecimal. */
export type FillColor = Color;

// Type aliases rather than interfaces, so that a fill is a JSON value (`Json`).
export type LinearGradient = {
  readonly kind: "linear";
  readonly from: FillColor;
  readonly to: FillColor;
  /** Direction in degrees: 0 up, 90 right, clockwise, as in CSS. Kept within [0, 360). */
  readonly angle: number;
};

export type RadialGradient = {
  readonly kind: "radial";
  /** The colour in the centre. */
  readonly from: FillColor;
  /** The colour at the edge (and beyond, in the corners). */
  readonly to: FillColor;
};

export type Gradient = LinearGradient | RadialGradient;

/** A fill: a colour, or a gradient between two colours. "None" is null where a field allows it. */
export type Fill = FillColor | Gradient;

const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** True if `value` is a colour as fills store it (either case). */
export function isFillColor(value: unknown): value is FillColor {
  return typeof value === "string" && COLOR_PATTERN.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Reads a fill from stored JSON: a colour, or a gradient with exactly the keys
 * of its kind. Undefined when the value is not a fill (null included).
 */
export function readFill(value: unknown): Fill | undefined {
  if (isFillColor(value)) return value;
  if (!isRecord(value)) return undefined;
  const { kind, from, to } = value;
  if (!isFillColor(from) || !isFillColor(to)) return undefined;
  if (kind === "linear") {
    const angle = value["angle"];
    if (typeof angle !== "number" || !Number.isFinite(angle)) return undefined;
    if (Object.keys(value).length !== 4) return undefined;
    return { kind, from, to, angle: normalizeAngle(angle) };
  }
  if (kind === "radial") {
    if (Object.keys(value).length !== 3) return undefined;
    return { kind, from, to };
  }
  return undefined;
}

/** True if a command may write `value` as a fill: a fill as `readFill` reads it, with its angle in [0, 360). */
export function isFill(value: unknown): value is Fill {
  const read = readFill(value);
  if (read === undefined) return false;
  if (typeof read === "object" && read.kind === "linear")
    return (value as LinearGradient).angle === read.angle;
  return true;
}

/** An angle in degrees within [0, 360). */
export function normalizeAngle(angle: number): number {
  const turned = angle % 360;
  const within = turned < 0 ? turned + 360 : turned;
  // -0 and 360 - tiny both come out as 0.
  return within >= 360 || Object.is(within, -0) ? 0 : within;
}

/** A fill as it is written: colours in lower case, the angle within [0, 360). */
export function normalizeFill(fill: Fill): Fill {
  if (typeof fill === "string") return fill.toLowerCase();
  if (fill.kind === "linear")
    return {
      kind: "linear",
      from: fill.from.toLowerCase(),
      to: fill.to.toLowerCase(),
      angle: normalizeAngle(fill.angle),
    };
  return { kind: "radial", from: fill.from.toLowerCase(), to: fill.to.toLowerCase() };
}

/** Whether two fills are the same (colours compared in any case). */
export function sameFill(a: Fill | null, b: Fill | null): boolean {
  if (a === null || b === null) return a === b;
  return JSON.stringify(normalizeFill(a)) === JSON.stringify(normalizeFill(b));
}

/** The first colour of a fill: the colour itself, or a gradient's `from`. */
export function fillColor(fill: Fill): FillColor {
  return typeof fill === "string" ? fill : fill.from;
}

/** The fill as a CSS background image or colour, for a swatch in the page. */
export function fillCss(fill: Fill): string {
  if (typeof fill === "string") return fill;
  if (fill.kind === "linear")
    return `linear-gradient(${fill.angle}deg, ${fill.from}, ${fill.to})`;
  return `radial-gradient(${fill.from}, ${fill.to})`;
}

/** A point of a box. */
interface At {
  readonly x: number;
  readonly y: number;
}

/**
 * The gradient line of a straight gradient over a box (x, y, w, h), as CSS
 * draws it: its start, where `from` is, and its end, where `to` is.
 */
export function linearGradientLine(
  angle: number,
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): { readonly start: At; readonly end: At } {
  const a = (normalizeAngle(angle) * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const half = (Math.abs(box.w * dx) + Math.abs(box.h * dy)) / 2;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return {
    start: { x: cx - dx * half, y: cy - dy * half },
    end: { x: cx + dx * half, y: cy + dy * half },
  };
}

/**
 * The ellipse of a round gradient over a box: its centre and radii, through
 * the box's corners with the box's proportions (CSS "farthest-corner").
 */
export function radialGradientEllipse(box: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}): {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
} {
  return {
    cx: box.x + box.w / 2,
    cy: box.y + box.h / 2,
    rx: (Math.abs(box.w) / 2) * Math.SQRT2,
    ry: (Math.abs(box.h) / 2) * Math.SQRT2,
  };
}

// ---------------------------------------------------------------------------
// The document's colours: the palette and the canvas's background
// ---------------------------------------------------------------------------

/**
 * The document setting of the canvas's background: a fill, painted over the
 * whole screen behind everything, whatever the zoom; missing (or not a
 * fill) for white.
 */
export const BACKGROUND_SETTING = "core.background";
/**
 * The document settings of the palette, the colours offered first in every
 * colour picker: one setting per colour, "core.palette.0" to
 * "core.palette.7", so that two users changing two colours at once both
 * keep their change, and undo takes back one colour.
 */
export function paletteSetting(index: number): string {
  return `core.palette.${index}`;
}
/** The element `ext` slot that marks an element as a background (an image used as a background). */
export { BACKGROUND_SLOT } from "@galatsa/core";

/** The canvas's colour where the document sets none. */
export const DEFAULT_BACKGROUND: FillColor = "#ffffff";
/** How many colours the palette has. */
export const PALETTE_SIZE = 8;
/** The palette of a new presentation. */
export const DEFAULT_PALETTE: readonly FillColor[] = [
  "#1e293b",
  "#ffffff",
  "#2563eb",
  "#16a34a",
  "#facc15",
  "#f97316",
  "#dc2626",
  "#9333ea",
];

/** The canvas's background from the document's settings, or null for the default (white). */
export function backgroundOf(settings: { readonly [key: string]: unknown }): Fill | null {
  const value = Object.hasOwn(settings, BACKGROUND_SETTING)
    ? settings[BACKGROUND_SETTING]
    : undefined;
  return readFill(value) ?? null;
}

/**
 * The palette from the document's settings: `PALETTE_SIZE` colours, each read
 * from its setting where that is a colour and the default's otherwise.
 */
export function readPalette(setting: (key: string) => unknown): FillColor[] {
  return DEFAULT_PALETTE.map((color, i) => {
    const own = setting(paletteSetting(i));
    return isFillColor(own) ? own.toLowerCase() : color;
  });
}
