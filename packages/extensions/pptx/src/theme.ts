// SPDX-License-Identifier: GPL-3.0-or-later

// Colours and font names of a PowerPoint file (docs/adr/0055): a colour is
// given as RGB, a preset name, a system colour or a colour of the theme
// (ECMA-376 part 1, 20.1.2.3); a theme colour goes through the master's
// colour map ("bg1" is "lt1") to the theme's colour scheme. Font names may
// name the theme's heading or body font ("+mj-lt", "+mn-lt"). Variants of a
// colour (lighter, darker, transparent) are part 2 of the importer: here a
// theme colour is taken as the scheme has it.

import type { XmlElement } from "@galatsa/extension-svg/xml";
import { attr, child, children, local, path } from "./package.ts";

export interface Theme {
  /** The scheme's colours by name ("dk1", "accent1"), as "#rrggbb". */
  readonly colors: ReadonlyMap<string, string>;
  /** The heading and body fonts ("+mj-lt" and "+mn-lt"). */
  readonly major: string | undefined;
  readonly minor: string | undefined;
}

export const NO_THEME: Theme = { colors: new Map(), major: undefined, minor: undefined };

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

/** A colour element's own value, without the scheme (srgbClr, sysClr, prstClr, scrgbClr). */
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
      const channel = (name: string) => {
        const linear = Math.min(
          1,
          Math.max(0, Number(attr(element, name) ?? 0) / 100000),
        );
        const s =
          linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
        return byte(s * 255);
      };
      return `#${channel("r")}${channel("g")}${channel("b")}`;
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
  return {
    colors,
    major: attr(path(fonts, "majorFont", "latin"), "typeface") || undefined,
    minor: attr(path(fonts, "minorFont", "latin"), "typeface") || undefined,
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
}

/** Whether the colour used a variant this part of the importer does not apply. */
export interface ColorResult {
  readonly color: string;
  readonly varied: boolean;
}

/**
 * The colour of a colour element (srgbClr, schemeClr, ...), or of the first
 * one in a fill (solidFill). Undefined if it names nothing known.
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
  const varied = children(element).length > 0;
  if (name === "schemeClr") {
    const value = attr(element, "val") ?? "";
    const mapped = context.map.get(value) ?? value;
    const color = context.theme.colors.get(mapped);
    return color === undefined ? undefined : { color, varied };
  }
  const color = plainColor(element);
  return color === undefined ? undefined : { color, varied };
}

/** A font name with the theme's names resolved ("+mj-lt" is the heading font). */
export function fontName(typeface: string | undefined, theme: Theme): string | undefined {
  if (typeface === undefined || typeface === "") return undefined;
  if (typeface.startsWith("+mj")) return theme.major;
  if (typeface.startsWith("+mn")) return theme.minor;
  return typeface;
}
