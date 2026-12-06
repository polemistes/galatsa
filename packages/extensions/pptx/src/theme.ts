// SPDX-License-Identifier: GPL-3.0-or-later

// Colours and font names of a PowerPoint file (docs/adr/0055): a colour is
// given as RGB, a preset name, a system colour or a colour of the theme
// (ECMA-376 part 1, 20.1.2.3); a theme colour goes through the master's
// colour map ("bg1" is "lt1") to the theme's colour scheme. Variants of a
// colour (lighter, darker, transparent) are applied in the order given. Font
// names may name the theme's heading or body font ("+mj-lt", "+mn-lt"). The
// theme's fills and lines are what shapes' styles refer to.

import type { XmlElement } from "@galatsa/extension-svg/xml";
import { attr, child, children, intAttr, local, path } from "./package.ts";

export interface Theme {
  /** The scheme's colours by name ("dk1", "accent1"), as "#rrggbb". */
  readonly colors: ReadonlyMap<string, string>;
  /** The heading and body fonts ("+mj-lt" and "+mn-lt"). */
  readonly major: string | undefined;
  readonly minor: string | undefined;
  /**
   * The theme's fills, lines and background fills (fmtScheme), which a
   * shape's style and a background refer to by number from 1; drawn in the
   * colour the reference gives (phClr).
   */
  readonly fills: readonly XmlElement[];
  readonly lines: readonly XmlElement[];
  readonly backgrounds: readonly XmlElement[];
}

export const NO_THEME: Theme = {
  colors: new Map(),
  major: undefined,
  minor: undefined,
  fills: [],
  lines: [],
  backgrounds: [],
};

/** The colour map of a master: "bg1" to "lt1" and so on. */
export type ColorMap = ReadonlyMap<string, string>;

const DEFAULT_COLOR_MAP: ColorMap = new Map([
  ["bg1", "lt1"],
  ["tx1", "dk1"],
  ["bg2", "lt2"],
  ["tx2", "dk2"],
]);

/** A few preset colours by name (ECMA-376 part 1, 20.1.10.47); others read as unknown. */
const PRESET: { readonly [name: string]: string } = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  gray: "#808080",
  grey: "#808080",
  darkGray: "#a9a9a9",
  lightGray: "#d3d3d3",
  orange: "#ffa500",
  purple: "#800080",
  navy: "#000080",
};

function hex(value: string | undefined): string | undefined {
  return value !== undefined && /^[0-9a-fA-F]{6}$/.test(value)
    ? `#${value.toLowerCase()}`
    : undefined;
}

function byte(v: number): string {
  return Math.round(Math.min(255, Math.max(0, v)))
    .toString(16)
    .padStart(2, "0");
}

/** A colour as it is worked on: sRGB channels and alpha, each 0 to 1. */
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function fromHex(value: string): Rgba {
  const n = parseInt(value.slice(1, 7), 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
    a: 1,
  };
}

/** The colour as "#rrggbb", or "#rrggbbaa" where it is not opaque: rounded once, here. */
function toHex(c: Rgba): string {
  const out = `#${byte(c.r * 255)}${byte(c.g * 255)}${byte(c.b * 255)}`;
  const alpha = byte(c.a * 255);
  return alpha === "ff" ? out : `${out}${alpha}`;
}

/** The sRGB transfer curve (IEC 61966-2-1): sRGB to linear light and back. */
function toLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
function fromLinear(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

const unit = (v: number) => Math.min(1, Math.max(0, v));

/** Hue (0 to 360), saturation and lightness (0 to 1) of an sRGB colour. */
function toHsl(c: Rgba): { h: number; s: number; l: number } {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6 : 0);
  else if (max === c.g) h = (c.b - c.r) / d + 2;
  else h = (c.r - c.g) / d + 4;
  return { h: h * 60, s, l };
}

function fromHsl(h: number, s: number, l: number, a: number): Rgba {
  if (s === 0) return { r: l, g: l, b: l, a };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const k = ((t % 1) + 1) % 1;
    if (k < 1 / 6) return p + (q - p) * 6 * k;
    if (k < 1 / 2) return q;
    if (k < 2 / 3) return p + (q - p) * (2 / 3 - k) * 6;
    return p;
  };
  const hue = h / 360;
  return { r: channel(hue + 1 / 3), g: channel(hue), b: channel(hue - 1 / 3), a };
}

/**
 * Applies a colour's variants, in the order the file gives them (ECMA-376
 * part 1, 20.1.2.3). Tints and shades mix with white and black in linear
 * light, as Office does (accent 4472C4 shaded 50 % is 2F528F); luminance,
 * saturation and hue are changed in HSL. Returns whether a variant this
 * reader does not know was met.
 */
function applyVariants(color: Rgba, variants: readonly XmlElement[]): boolean {
  let unknown = false;
  let c = color;
  const linear = (f: (v: number) => number) => {
    c = {
      r: fromLinear(unit(f(toLinear(c.r)))),
      g: fromLinear(unit(f(toLinear(c.g)))),
      b: fromLinear(unit(f(toLinear(c.b)))),
      a: c.a,
    };
  };
  const hsl = (f: (v: { h: number; s: number; l: number }) => void) => {
    const v = toHsl(c);
    f(v);
    c = fromHsl(((v.h % 360) + 360) % 360, unit(v.s), unit(v.l), c.a);
  };
  for (const variant of variants) {
    const raw = intAttr(variant, "val");
    const v = (raw ?? 0) / 100000;
    switch (local(variant)) {
      case "tint":
        linear((x) => 1 - (1 - x) * unit(v));
        break;
      case "shade":
        linear((x) => x * unit(v));
        break;
      case "inv":
        linear((x) => 1 - x);
        break;
      case "gamma":
        c = { r: toLinear(c.r), g: toLinear(c.g), b: toLinear(c.b), a: c.a };
        break;
      case "invGamma":
        c = { r: fromLinear(c.r), g: fromLinear(c.g), b: fromLinear(c.b), a: c.a };
        break;
      case "gray": {
        const y = c.r * 0.22 + c.g * 0.72 + c.b * 0.06;
        c = { r: y, g: y, b: y, a: c.a };
        break;
      }
      case "comp":
        hsl((x) => {
          x.h += 180;
        });
        break;
      case "lumMod":
        hsl((x) => {
          x.l *= v;
        });
        break;
      case "lumOff":
        hsl((x) => {
          x.l += v;
        });
        break;
      case "lum":
        hsl((x) => {
          x.l = v;
        });
        break;
      case "satMod":
        hsl((x) => {
          x.s *= v;
        });
        break;
      case "satOff":
        hsl((x) => {
          x.s += v;
        });
        break;
      case "sat":
        hsl((x) => {
          x.s = v;
        });
        break;
      case "hueMod":
        hsl((x) => {
          x.h *= v;
        });
        break;
      case "hueOff":
        // In 60 000ths of a degree.
        hsl((x) => {
          x.h += (raw ?? 0) / 60000;
        });
        break;
      case "hue":
        hsl((x) => {
          x.h = (raw ?? 0) / 60000;
        });
        break;
      case "alpha":
        c = { ...c, a: unit(v) };
        break;
      case "alphaMod":
        c = { ...c, a: unit(c.a * v) };
        break;
      case "alphaOff":
        c = { ...c, a: unit(c.a + v) };
        break;
      case "red":
      case "green":
      case "blue":
      case "redMod":
      case "greenMod":
      case "blueMod":
      case "redOff":
      case "greenOff":
      case "blueOff": {
        // In linear light, one channel.
        const name = local(variant);
        const key = name.startsWith("red") ? "r" : name.startsWith("green") ? "g" : "b";
        const lin = toLinear(c[key]);
        const next = name.endsWith("Mod") ? lin * v : name.endsWith("Off") ? lin + v : v;
        c = { ...c, [key]: fromLinear(unit(next)) };
        break;
      }
      default:
        unknown = true;
    }
  }
  Object.assign(color, c);
  return unknown;
}

/** A colour element's own value, without the scheme (srgbClr, sysClr, prstClr, scrgbClr, hslClr). */
function plainColor(element: XmlElement): string | undefined {
  switch (local(element)) {
    case "srgbClr":
      return hex(attr(element, "val"));
    case "sysClr":
      return (
        hex(attr(element, "lastClr")) ??
        (attr(element, "val") === "window" ? "#ffffff" : "#000000")
      );
    case "prstClr":
      return PRESET[attr(element, "val") ?? ""];
    case "scrgbClr": {
      // Linear percentages (1000ths), turned into sRGB.
      const channel = (name: string) =>
        byte(fromLinear(unit(Number(attr(element, name) ?? 0) / 100000)) * 255);
      return `#${channel("r")}${channel("g")}${channel("b")}`;
    }
    case "hslClr": {
      const c = fromHsl(
        ((((intAttr(element, "hue") ?? 0) / 60000) % 360) + 360) % 360,
        unit((intAttr(element, "sat") ?? 0) / 100000),
        unit((intAttr(element, "lum") ?? 0) / 100000),
        1,
      );
      return toHex(c);
    }
    default:
      return undefined;
  }
}

/** Reads a theme part. */
export function readTheme(root: XmlElement | null): Theme {
  if (root === null) return NO_THEME;
  const elements = child(root, "themeElements");
  const colors = new Map<string, string>();
  const scheme = child(elements, "clrScheme");
  for (const entry of scheme === null ? [] : children(scheme)) {
    const value = children(entry)[0];
    const color = value === undefined ? undefined : plainColor(value);
    if (color !== undefined) colors.set(local(entry), color);
  }
  const fonts = child(elements, "fontScheme");
  const format = child(elements, "fmtScheme");
  const list = (name: string) => {
    const element = child(format, name);
    return element === null ? [] : children(element);
  };
  return {
    colors,
    major: attr(path(fonts, "majorFont", "latin"), "typeface") || undefined,
    minor: attr(path(fonts, "minorFont", "latin"), "typeface") || undefined,
    fills: list("fillStyleLst"),
    lines: list("lnStyleLst"),
    backgrounds: list("bgFillStyleLst"),
  };
}

/** Reads a master's colour map (p:clrMap). */
export function readColorMap(element: XmlElement | null): ColorMap {
  if (element === null) return DEFAULT_COLOR_MAP;
  return new Map(element.attributes);
}

/** What colours are read with. */
export interface ColorContext {
  readonly theme: Theme;
  readonly map: ColorMap;
  /** The colour "phClr" stands for: the one a style reference gives. */
  readonly placeholder?: string | undefined;
}

/** A colour read, and whether it had a variant this reader does not know. */
export interface ColorResult {
  /** "#rrggbb", or "#rrggbbaa" where it is not opaque. */
  readonly color: string;
  readonly varied: boolean;
}

/** The colour of a scheme colour's name, through the colour map. */
function schemeColor(value: string, context: ColorContext): string | undefined {
  if (value === "phClr") return context.placeholder;
  const mapped = context.map.get(value) ?? value;
  return context.theme.colors.get(mapped);
}

/**
 * The colour of a colour element (srgbClr, schemeClr, ...), or of the first
 * one in a fill (solidFill), with its variants applied. Undefined if it
 * names nothing known.
 */
export function readColor(
  element: XmlElement | null | undefined,
  context: ColorContext,
): ColorResult | undefined {
  if (element == null) return undefined;
  const name = local(element);
  if (name === "solidFill") {
    const inner = children(element)[0];
    return inner === undefined ? undefined : readColor(inner, context);
  }
  const base =
    name === "schemeClr"
      ? schemeColor(attr(element, "val") ?? "", context)
      : plainColor(element);
  if (base === undefined) return undefined;
  const color = fromHex(base);
  if (base.length === 9) color.a = parseInt(base.slice(7), 16) / 255;
  const varied = applyVariants(color, children(element));
  return { color: toHex(color), varied };
}

/** A font name with the theme's names resolved ("+mj-lt" is the heading font). */
export function fontName(typeface: string | undefined, theme: Theme): string | undefined {
  if (typeface === undefined || typeface === "") return undefined;
  if (typeface.startsWith("+mj")) return theme.major;
  if (typeface.startsWith("+mn")) return theme.minor;
  return typeface;
}
