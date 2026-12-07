// SPDX-License-Identifier: GPL-3.0-or-later

// The program's colour picker (docs/adr/0021), as plain TypeScript, tested in
// Node; ColorPicker.svelte draws it. The picker edits a fill: one colour, a
// gradient between two (straight, at an angle, or round), or a pattern in one
// colour over another (docs/adr/0059), and for a field that allows it, none.
// It edits one colour at a time: the fill's own, one end of a gradient
// ("from" or "to"), or a pattern's colour ("from") or background ("to"),
// through the palette, a square of saturation and brightness, a hue slider
// and a colour code. A colour chosen from the palette follows the palette
// ("palette:<n>", docs/adr/0059) until it is detached.

import {
  DEFAULT_PATTERN_SCALE,
  normalizeAngle,
  paletteColor,
  paletteRef,
  resolveColor,
  type ColorValue,
  type Fill,
  type FillColor,
  type LinearGradient,
  type PatternFill,
  type PatternKind,
} from "@galatsa/extension-api";

/** What a picker edits: a colour only, or a fill (a colour, a gradient or a pattern). */
export type PickerKind = "color" | "fill";

/** How a fill fills: one colour, a gradient, or a pattern. */
export type FillMode = "solid" | "linear" | "radial" | "pattern";

/** Which colour of the fill is being edited: a gradient's ends, a pattern's colour ("from") and background ("to"). */
export type Stop = "from" | "to";

/** Hue in degrees [0, 360), saturation and value in [0, 1]. */
export interface Hsv {
  readonly h: number;
  readonly s: number;
  readonly v: number;
}

/** The angle a new straight gradient gets: downwards, as CSS's default. */
export const DEFAULT_ANGLE = 180;

/** The mode of a fill (a colour: solid; none counts as solid). */
export function modeOf(fill: Fill | null): FillMode {
  if (fill === null || typeof fill === "string") return "solid";
  return fill.kind;
}

/** The angle a new pattern gets: stripes leaning to the right. */
export const DEFAULT_PATTERN_ANGLE = 45;

/**
 * The colour being edited, as stored (a colour of the palette is
 * "palette:<n>"): the fill's own, one end of a gradient, or a pattern's
 * colour or background. Null for none (a pattern without a background).
 */
export function colorAt(fill: Fill | null, stop: Stop): ColorValue | null {
  if (fill === null) return null;
  if (typeof fill === "string") return fill;
  if (fill.kind === "pattern") return stop === "from" ? fill.color : fill.background;
  return stop === "from" ? fill.from : fill.to;
}

/** The fill with the colour being edited replaced. */
export function withColor(fill: Fill | null, stop: Stop, color: ColorValue): Fill {
  if (fill === null || typeof fill === "string") return color;
  if (fill.kind === "pattern")
    return stop === "from" ? { ...fill, color } : { ...fill, background: color };
  return stop === "from" ? { ...fill, from: color } : { ...fill, to: color };
}

/** A pattern without a background (null), or a fill as it was. */
export function withoutBackground(fill: Fill): Fill {
  return typeof fill !== "string" && fill.kind === "pattern"
    ? { ...fill, background: null }
    : fill;
}

/** A colour that stands apart from `color`, for the other end of a new gradient. */
function contrasting(color: FillColor): FillColor {
  const { v, s } = hexToHsv(color);
  return v > 0.6 && s < 0.5 ? "#1e293b" : "#ffffff";
}

/**
 * The fill in another mode: a colour becomes a gradient from it to a colour
 * that stands apart from it (white, or dark for a light colour), or stripes
 * of it over that colour; a gradient or a pattern becomes its first colour;
 * a gradient of the other kind keeps both colours, and so does a pattern
 * made from a gradient, or a gradient from a pattern with a background. A
 * straight gradient keeps its angle, or gets the default one. `palette`
 * looks up a colour of the palette, to find the one that stands apart.
 */
export function withMode(
  fill: Fill | null,
  mode: FillMode,
  palette: readonly FillColor[] = [],
): Fill {
  const first = colorAt(fill, "from") ?? "#000000";
  if (mode === "solid") return first;
  const second =
    fill !== null && typeof fill !== "string"
      ? colorAt(fill, "to")
      : null;
  const to = second ?? contrasting(opaque(resolveColor(first, palette)));
  if (mode === "pattern") {
    if (fill !== null && typeof fill !== "string" && fill.kind === "pattern") return fill;
    return {
      kind: "pattern",
      pattern: "stripes",
      color: first,
      background: to,
      scale: DEFAULT_PATTERN_SCALE,
      angle: DEFAULT_PATTERN_ANGLE,
    };
  }
  if (mode === "linear")
    return {
      kind: "linear",
      from: first,
      to,
      angle:
        fill !== null && typeof fill !== "string" && fill.kind === "linear"
          ? fill.angle
          : DEFAULT_ANGLE,
    };
  return { kind: "radial", from: first, to };
}

/** A straight gradient or a pattern at another angle (whole degrees within [0, 360)). */
export function withAngle<F extends LinearGradient | PatternFill>(fill: F, angle: number): F {
  if (!Number.isFinite(angle)) return fill;
  return { ...fill, angle: normalizeAngle(Math.round(angle)) };
}

/** A pattern of another kind. */
export function withPattern(fill: PatternFill, pattern: PatternKind): PatternFill {
  return { ...fill, pattern };
}

/** The smallest and largest repeat the picker offers, in the element's units. */
export const PATTERN_SCALE_MIN = 2;
export const PATTERN_SCALE_MAX = 200;

/**
 * A pattern repeated at another distance, kept within what the picker
 * offers and rounded to a tenth; the pattern as it was for a number that is
 * not one.
 */
export function withScale(fill: PatternFill, scale: number): PatternFill {
  if (!Number.isFinite(scale)) return fill;
  const kept = Math.min(PATTERN_SCALE_MAX, Math.max(PATTERN_SCALE_MIN, scale));
  return { ...fill, scale: Math.round(kept * 10) / 10 };
}

/**
 * The colour of the palette a stored colour follows, and the colour it stands
 * for now: null where it is a plain colour.
 */
export function followed(
  color: ColorValue | null,
  palette: readonly FillColor[],
): { readonly index: number; readonly color: FillColor } | null {
  const ref = paletteRef(color);
  if (ref === null || color === null) return null;
  return { index: ref.index, color: resolveColor(color, palette) };
}

/**
 * A palette colour chosen for a colour that has a transparency (0 to 1):
 * the palette colour, followed, with that transparency.
 */
export function chosenFromPalette(index: number, alpha: number): ColorValue {
  return paletteColor(index, alpha);
}

const HEX_LONG = /^#?([0-9a-f]{6}|[0-9a-f]{8})$/i;
const HEX_SHORT = /^#?([0-9a-f]{3,4})$/i;

/**
 * A colour typed as a code: "#rrggbb", "#rrggbbaa", "#rgb" or "#rgba", with
 * or without "#", in any case, with spaces around; null when it is none of
 * those. A colour that is opaque is given without its alpha part.
 */
export function parseHex(text: string): FillColor | null {
  const trimmed = text.trim();
  const long = HEX_LONG.exec(trimmed);
  const short = HEX_SHORT.exec(trimmed);
  const digits =
    long !== null
      ? long[1]!
      : short !== null
        ? [...short[1]!].map((d) => d + d).join("")
        : null;
  if (digits === null) return null;
  const color = `#${digits.toLowerCase()}`;
  return color.length === 9 && color.endsWith("ff") ? color.slice(0, 7) : color;
}

/** How opaque a colour is, from 0 (not at all) to 1 (its alpha part, or 1 without one). */
export function alphaOf(color: FillColor): number {
  if (color.length !== 9) return 1;
  const byte = parseInt(color.slice(7, 9), 16);
  return Number.isFinite(byte) ? byte / 255 : 1;
}

/**
 * A colour with another opacity (0 to 1): "#rrggbb" when it rounds to fully
 * opaque, else "#rrggbbaa".
 */
export function withAlpha(color: FillColor, alpha: number): FillColor {
  const hex = opaque(color);
  const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  const byte = Math.round(a * 255);
  return byte === 255 ? hex : `${hex}${byte.toString(16).padStart(2, "0")}`;
}

/** The colour's "#rrggbb" part, in lower case (an alpha part is dropped). */
export function opaque(color: FillColor): FillColor {
  return color.slice(0, 7).toLowerCase();
}

/** A colour's hue, saturation and value. */
export function hexToHsv(color: FillColor): Hsv {
  const hex = opaque(color);
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  if (![r, g, b].every(Number.isFinite)) return { h: 0, s: 0, v: 0 };
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/** The "#rrggbb" colour of a hue, saturation and value. */
export function hsvToHex({ h, s, v }: Hsv): FillColor {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.min(1, Math.max(0, s));
  const val = Math.min(1, Math.max(0, v));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  const [r, g, b] =
    hue < 60
      ? [c, x, 0]
      : hue < 120
        ? [x, c, 0]
        : hue < 180
          ? [0, c, x]
          : hue < 240
            ? [0, x, c]
            : hue < 300
              ? [x, 0, c]
              : [c, 0, x];
  const byte = (n: number): string =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

/**
 * The hue, saturation and value to show for a colour, keeping those shown
 * now where the colour does not decide them: a grey has no hue, and black
 * no saturation either. So dragging to black and back keeps the hue.
 */
export function hsvFor(color: FillColor, shown: Hsv): Hsv {
  if (hsvToHex(shown) === opaque(color)) return shown;
  const next = hexToHsv(color);
  if (next.v === 0) return { h: shown.h, s: shown.s, v: 0 };
  if (next.s === 0) return { h: shown.h, s: 0, v: next.v };
  return next;
}

/** A point in the square of saturation (across) and value (up), from its size and a pointer. */
export function shadeAt(
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  x: number,
  y: number,
): { readonly s: number; readonly v: number } {
  const s = rect.width > 0 ? (x - rect.left) / rect.width : 0;
  const v = rect.height > 0 ? 1 - (y - rect.top) / rect.height : 0;
  return { s: Math.min(1, Math.max(0, s)), v: Math.min(1, Math.max(0, v)) };
}

/**
 * The square's arrow keys: left and right change the saturation, up and down
 * the brightness, by 1 % (10 % with Shift); Home and End the saturation to
 * 0 % and 100 %, Page Up and Page Down the brightness. Null for other keys.
 */
export function shadeKey(key: string, shift: boolean, hsv: Hsv): Hsv | null {
  const step = shift ? 0.1 : 0.01;
  const clamp = (n: number): number =>
    Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
  switch (key) {
    case "ArrowLeft":
      return { ...hsv, s: clamp(hsv.s - step) };
    case "ArrowRight":
      return { ...hsv, s: clamp(hsv.s + step) };
    case "ArrowUp":
      return { ...hsv, v: clamp(hsv.v + step) };
    case "ArrowDown":
      return { ...hsv, v: clamp(hsv.v - step) };
    case "Home":
      return { ...hsv, s: 0 };
    case "End":
      return { ...hsv, s: 1 };
    case "PageUp":
      return { ...hsv, v: 1 };
    case "PageDown":
      return { ...hsv, v: 0 };
    default:
      return null;
  }
}

/** The next palette swatch for an arrow key in a row of `count` (wrapping), or null. */
export function paletteKey(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case "ArrowLeft":
    case "ArrowUp":
      return (at - 1 + count) % count;
    case "ArrowRight":
    case "ArrowDown":
      return (at + 1) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * Where a popup of a size stands by its trigger (both in CSS pixels of the
 * window): below it, else above, else wherever it fits best; kept 8 pixels
 * inside the window across.
 */
export function placePopup(
  trigger: { readonly left: number; readonly top: number; readonly bottom: number },
  size: { readonly width: number; readonly height: number },
  window: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } {
  const gap = 4;
  const margin = 8;
  const x = Math.max(margin, Math.min(window.width - margin - size.width, trigger.left));
  const below = trigger.bottom + gap;
  if (below + size.height <= window.height - margin) return { x, y: below };
  const above = trigger.top - gap - size.height;
  if (above >= margin) return { x, y: above };
  return { x, y: Math.max(margin, window.height - margin - size.height) };
}
