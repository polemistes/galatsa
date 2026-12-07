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
// - a pattern (docs/adr/0059): stripes, dots, a grid or hatching in one
//   colour over another, repeated every `scale` units of the element, turned
//   by `angle` degrees clockwise.
//
// Any colour of a fill may be a colour of the presentation's palette,
// "palette:<n>" (docs/adr/0059): it follows the palette, and is looked up
// when it is drawn (`resolveColor`, `resolveFill`).

import type { Color } from "./draw.ts";

/** A colour as fills store it: "#rrggbb" or "#rrggbbaa", hexadecimal. */
export type FillColor = Color;

/**
 * Since 1.35. A colour of the presentation's palette, which follows it when the palette
 * changes (docs/adr/0059): "palette:<n>", n from 0 to 7, or
 * "palette:<n>/<aa>" with a transparency of its own (two hexadecimal digits,
 * as the last two of "#rrggbbaa").
 */
export type PaletteColor = string;

/** A colour as a field stores it: a colour, or a colour of the palette. */
export type ColorValue = FillColor | PaletteColor;

// Type aliases rather than interfaces, so that a fill is a JSON value (`Json`).
export type LinearGradient = {
  readonly kind: "linear";
  readonly from: ColorValue;
  readonly to: ColorValue;
  /** Direction in degrees: 0 up, 90 right, clockwise, as in CSS. Kept within [0, 360). */
  readonly angle: number;
};

export type RadialGradient = {
  readonly kind: "radial";
  /** The colour in the centre. */
  readonly from: ColorValue;
  /** The colour at the edge (and beyond, in the corners). */
  readonly to: ColorValue;
};

export type Gradient = LinearGradient | RadialGradient;

/** Since 1.35. The patterns a pattern fill draws (docs/adr/0059). */
export type PatternKind = "stripes" | "dots" | "grid" | "hatch";
/** Every pattern, in the order they are offered. */
export const PATTERNS: readonly PatternKind[] = ["stripes", "dots", "grid", "hatch"];

/**
 * Since 1.35. A pattern repeated over the area: `color` drawn over `background` (null:
 * nothing behind it). One repeat is `scale` units of the element across
 * (more than 0); the pattern is turned by `angle` degrees clockwise, kept
 * within [0, 360). Its lines and dots are placed from the element's own
 * origin, so the pattern moves with the element.
 */
export type PatternFill = {
  readonly kind: "pattern";
  readonly pattern: PatternKind;
  readonly color: ColorValue;
  readonly background: ColorValue | null;
  readonly scale: number;
  readonly angle: number;
};

/**
 * A fill: a colour, a gradient between two colours, or a pattern. "None" is
 * null where a field allows it.
 */
export type Fill = ColorValue | Gradient | PatternFill;

/** How far apart a new pattern's repeats are, in the element's units. */
export const DEFAULT_PATTERN_SCALE = 16;
/**
 * The share of a repeat a pattern's line covers across (stripes, the grid's
 * and the hatching's lines), and a dot's radius as a share of a repeat.
 * Shared by the renderer and the swatches, so that both draw the same.
 */
export const PATTERN_SHARE: { readonly [K in PatternKind]: number } = {
  stripes: 0.5,
  hatch: 0.15,
  grid: 0.12,
  dots: 0.25,
};

/** The share of the area a pattern covers with its colour: for the colour it averages to. */
export function patternCoverage(pattern: PatternKind): number {
  const share = PATTERN_SHARE[pattern];
  switch (pattern) {
    case "stripes":
    case "hatch":
      return share;
    case "grid":
      return 1 - (1 - share) * (1 - share);
    case "dots":
      return Math.PI * share * share;
  }
}

const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const PALETTE_PATTERN = /^palette:([0-7])(?:\/([0-9a-fA-F]{2}))?$/;

/** True if `value` is a colour as fills store it (either case). Not a palette colour. */
export function isFillColor(value: unknown): value is FillColor {
  return typeof value === "string" && COLOR_PATTERN.test(value);
}

/** True if `value` is a colour of the palette, "palette:<n>" or "palette:<n>/<aa>". */
export function isPaletteColor(value: unknown): value is PaletteColor {
  return typeof value === "string" && PALETTE_PATTERN.test(value);
}

/** True if `value` is a colour a field may store: a colour, or a colour of the palette. */
export function isColorValue(value: unknown): value is ColorValue {
  return isFillColor(value) || isPaletteColor(value);
}

/**
 * The palette colour `index` as a field stores it, with a transparency
 * (`alpha`, 0 to 1) of its own where that rounds to less than opaque.
 */
export function paletteColor(index: number, alpha = 1): PaletteColor {
  const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  const byte = Math.round(a * 255);
  return byte === 255
    ? `palette:${index}`
    : `palette:${index}/${byte.toString(16).padStart(2, "0")}`;
}

/**
 * Which palette colour a value is, and its own transparency (0 to 1); null
 * when it is not a colour of the palette.
 */
export function paletteRef(
  value: unknown,
): { readonly index: number; readonly alpha: number } | null {
  if (typeof value !== "string") return null;
  const match = PALETTE_PATTERN.exec(value);
  if (match === null) return null;
  const alpha = match[2] === undefined ? 1 : parseInt(match[2], 16) / 255;
  return { index: Number(match[1]), alpha };
}

/**
 * The colour to draw for a colour a field stores: a palette colour looked up
 * in `palette` (its transparency and the palette colour's multiplied), any
 * other colour as it is.
 */
export function resolveColor(color: string, palette: readonly FillColor[]): string {
  const ref = paletteRef(color);
  if (ref === null) return color;
  const base = palette[ref.index] ?? DEFAULT_PALETTE[ref.index] ?? "#000000";
  if (ref.alpha === 1) return base;
  const own = base.length === 9 ? parseInt(base.slice(7, 9), 16) / 255 : 1;
  const byte = Math.round(own * ref.alpha * 255);
  return byte === 255
    ? base.slice(0, 7)
    : `${base.slice(0, 7)}${byte.toString(16).padStart(2, "0")}`;
}

/** The fill with every colour of the palette looked up in `palette`: plain colours only. */
export function resolveFill(fill: Fill, palette: readonly FillColor[]): Fill {
  if (typeof fill === "string") return resolveColor(fill, palette);
  if (fill.kind === "pattern")
    return {
      ...fill,
      color: resolveColor(fill.color, palette),
      background:
        fill.background === null ? null : resolveColor(fill.background, palette),
    };
  return {
    ...fill,
    from: resolveColor(fill.from, palette),
    to: resolveColor(fill.to, palette),
  };
}

/** Whether a fill has a colour of the palette in it. */
export function fillUsesPalette(fill: Fill | null): boolean {
  if (fill === null) return false;
  if (typeof fill === "string") return isPaletteColor(fill);
  if (fill.kind === "pattern")
    return isPaletteColor(fill.color) || isPaletteColor(fill.background);
  return isPaletteColor(fill.from) || isPaletteColor(fill.to);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Reads a fill from stored JSON: a colour, or a gradient with exactly the keys
 * of its kind. Undefined when the value is not a fill (null included).
 */
export function readFill(value: unknown): Fill | undefined {
  if (isColorValue(value)) return value;
  if (!isRecord(value)) return undefined;
  if (value["kind"] === "pattern") return readPattern(value);
  const { kind, from, to } = value;
  if (!isColorValue(from) || !isColorValue(to)) return undefined;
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

/** A pattern with exactly its keys; undefined when it is not one. */
function readPattern(value: Record<string, unknown>): PatternFill | undefined {
  const { pattern, color, background, scale, angle } = value;
  if (!PATTERNS.includes(pattern as PatternKind)) return undefined;
  if (!isColorValue(color)) return undefined;
  if (background !== null && !isColorValue(background)) return undefined;
  if (typeof scale !== "number" || !Number.isFinite(scale) || !(scale > 0))
    return undefined;
  if (typeof angle !== "number" || !Number.isFinite(angle)) return undefined;
  if (Object.keys(value).length !== 6) return undefined;
  return {
    kind: "pattern",
    pattern: pattern as PatternKind,
    color,
    background,
    scale,
    angle: normalizeAngle(angle),
  };
}

/** True if a command may write `value` as a fill: a fill as `readFill` reads it, with its angle in [0, 360). */
export function isFill(value: unknown): value is Fill {
  const read = readFill(value);
  if (read === undefined) return false;
  if (typeof read === "object" && (read.kind === "linear" || read.kind === "pattern"))
    return (value as LinearGradient | PatternFill).angle === read.angle;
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
  if (fill.kind === "pattern")
    return {
      kind: "pattern",
      pattern: fill.pattern,
      color: fill.color.toLowerCase(),
      background: fill.background === null ? null : fill.background.toLowerCase(),
      scale: fill.scale,
      angle: normalizeAngle(fill.angle),
    };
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

/** The first colour of a fill: the colour itself, a gradient's `from`, a pattern's colour. */
export function fillColor(fill: Fill): ColorValue {
  if (typeof fill === "string") return fill;
  return fill.kind === "pattern" ? fill.color : fill.from;
}

/**
 * The fill as a CSS background, for a swatch in the page, its palette
 * colours looked up in `palette`. A pattern is drawn with one repeat every
 * `repeat` CSS pixels (6 when not given), whatever its scale.
 */
export function fillCss(
  fill: Fill,
  palette: readonly FillColor[] = DEFAULT_PALETTE,
  repeat = 6,
): string {
  const plain = resolveFill(fill, palette);
  if (typeof plain === "string") return plain;
  if (plain.kind === "linear")
    return `linear-gradient(${plain.angle}deg, ${plain.from}, ${plain.to})`;
  if (plain.kind === "radial") return `radial-gradient(${plain.from}, ${plain.to})`;
  return patternCss(plain, repeat);
}

/** A pattern as CSS backgrounds, one repeat every `repeat` CSS pixels. */
function patternCss(fill: PatternFill, repeat: number): string {
  const share = PATTERN_SHARE[fill.pattern];
  const on = fill.color;
  const off = fill.background ?? "transparent";
  const px = (n: number): string => `${Math.round(n * 100) / 100}px`;
  // Lines across the direction `angle` points to (a stripe at 0 degrees runs
  // from left to right, as the canvas draws it).
  const lines = (angle: number): string =>
    `repeating-linear-gradient(${angle}deg, ${on} 0 ${px(repeat * share)}, transparent ${px(repeat * share)} ${px(repeat)})`;
  const back = fill.background === null ? "" : `, ${off}`;
  switch (fill.pattern) {
    case "stripes":
    case "hatch":
      return `${lines(fill.angle)}${back}`;
    case "grid":
      return `${lines(fill.angle)}, ${lines(fill.angle + 90)}${back}`;
    case "dots":
      return `radial-gradient(circle, ${on} ${px(repeat * share)}, transparent ${px(repeat * share + 0.5)}) 0 0 / ${px(repeat)} ${px(repeat)}${back}`;
  }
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

/**
 * The canvas's background from the document's settings, or null for the
 * default (white): a colour or a gradient, not a pattern.
 */
export function backgroundOf(settings: { readonly [key: string]: unknown }): Fill | null {
  const value = Object.hasOwn(settings, BACKGROUND_SETTING)
    ? settings[BACKGROUND_SETTING]
    : undefined;
  const fill = readFill(value) ?? null;
  // A pattern belongs to an area, not to the screen (docs/adr/0059).
  return fill !== null && typeof fill !== "string" && fill.kind === "pattern"
    ? null
    : fill;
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
