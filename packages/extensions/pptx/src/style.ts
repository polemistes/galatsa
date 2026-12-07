// SPDX-License-Identifier: GPL-3.0-or-later

// How a PowerPoint shape is filled and outlined (docs/adr/0056): its own
// properties (spPr) where it sets them, else the theme's fill and line its
// style refers to (p:style, fillRef and lnRef, drawn in the colour the
// reference gives). A fill is a colour or a gradient between two colours;
// a picture or a pattern as fill, and dashes we have no kind of line for
// (dash-dot, a dash of the file's own), are told to the report.

import { fillColor, type Fill, type StrokeDash } from "@galatsa/extension-api";
import type { XmlElement } from "@galatsa/extension-svg/xml";
import { attr, child, children, intAttr, local, relAttr } from "./package.ts";
import { readColor, type ColorContext } from "./theme.ts";

/** What a fill or line could not keep, for the report. */
export type StyleLoss =
  "picture-fill" | "pattern-fill" | "gradient-stops" | "dashes" | "variants";

/** A fill read: our fill, or a picture (a background's), or nothing. */
export interface ReadFill {
  /** Undefined where the element gives no fill of its own (inherit); null for none. */
  readonly fill: Fill | null | undefined;
  /** The relationship id of a picture fill (blipFill), for a background. */
  readonly picture?: string;
}

/** The colour of a gradient stop list at its first and last positions. */
function gradient(
  element: XmlElement,
  colors: ColorContext,
  lose: (l: StyleLoss) => void,
): Fill | null {
  const list = child(element, "gsLst");
  const stops = (list === null ? [] : children(list, "gs"))
    .map((gs) => ({
      pos: intAttr(gs, "pos") ?? 0,
      color: readColor(children(gs)[0], colors),
    }))
    .filter(
      (s): s is { pos: number; color: NonNullable<typeof s.color> } =>
        s.color !== undefined,
    )
    .sort((a, b) => a.pos - b.pos);
  if (stops.length === 0) return null;
  if (stops.some((s) => s.color.varied)) lose("variants");
  if (stops.length > 2) lose("gradient-stops");
  const from = stops[0]!.color.color;
  const to = stops[stops.length - 1]!.color.color;
  if (stops.length === 1) return from;
  const path = child(element, "path");
  if (path !== null) {
    // A round gradient goes from the middle (the first stop) out, in DrawingML from the fillToRect.
    return { kind: "radial", from, to };
  }
  // A straight gradient: 0 runs left to right, turning clockwise; CSS has 0 pointing up.
  const ang = intAttr(child(element, "lin"), "ang") ?? 0;
  const angle = (((ang / 60000 + 90) % 360) + 360) % 360;
  return { kind: "linear", from, to, angle };
}

/**
 * The fill an element holding a fill gives (spPr, bgPr, a theme fill style,
 * a table cell's properties): the first of noFill, solidFill, gradFill,
 * blipFill and pattFill among its children, or the element itself when it
 * is one.
 */
export function readFill(
  holder: XmlElement | null | undefined,
  colors: ColorContext,
  lose: (loss: StyleLoss) => void,
): ReadFill {
  if (holder == null) return { fill: undefined };
  const candidates = isFillElement(holder) ? [holder] : children(holder);
  for (const element of candidates) {
    switch (local(element)) {
      case "noFill":
        return { fill: null };
      case "solidFill": {
        const color = readColor(element, colors);
        if (color?.varied === true) lose("variants");
        return { fill: color === undefined ? null : color.color };
      }
      case "gradFill":
        return { fill: gradient(element, colors, lose) };
      case "blipFill": {
        const id = relAttr(child(element, "blip"), "embed");
        return id === undefined ? { fill: null } : { fill: null, picture: id };
      }
      case "pattFill": {
        lose("pattern-fill");
        // The pattern's foreground colour stands in for it: PowerPoint's
        // patterns are not read as ours yet (docs/adr/0059).
        const fg = child(element, "fgClr");
        const color = fg === null ? undefined : readColor(children(fg)[0], colors);
        return { fill: color === undefined ? null : color.color };
      }
      case "grpFill":
        return { fill: undefined };
      default:
        break;
    }
  }
  return { fill: undefined };
}

function isFillElement(element: XmlElement): boolean {
  return ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"].includes(
    local(element),
  );
}

/** A style reference (fillRef, lnRef, fontRef): its number and the colour it gives. */
export interface StyleRef {
  readonly idx: number;
  readonly color: string | undefined;
  readonly colorElement: XmlElement | undefined;
}

export function readStyleRef(
  element: XmlElement | null,
  colors: ColorContext,
): StyleRef | null {
  if (element === null) return null;
  const colorElement = children(element)[0];
  return {
    idx: intAttr(element, "idx") ?? 0,
    color: readColor(colorElement, colors)?.color,
    colorElement,
  };
}

/** The theme's fill a reference names (1 to 999 the fills, 1001 and up the background fills). */
export function themeFill(
  ref: StyleRef | null,
  colors: ColorContext,
  lose: (loss: StyleLoss) => void,
): ReadFill {
  if (ref === null || ref.idx === 0) return { fill: ref === null ? undefined : null };
  const list = ref.idx >= 1000 ? colors.theme.backgrounds : colors.theme.fills;
  const element = list[(ref.idx >= 1000 ? ref.idx - 1000 : ref.idx) - 1];
  if (element === undefined) return { fill: ref.color ?? null };
  const read = readFill(element, { ...colors, placeholder: ref.color }, lose);
  // A theme's picture fill has no picture this importer can find from the slide.
  if (read.picture !== undefined) {
    lose("picture-fill");
    return { fill: ref.color ?? null };
  }
  return read;
}

/** A line end's arrowhead. */
export type LineEnd = "none" | "arrow";

/** An outline: its colour (null for none), width in EMU and ends. */
export interface ReadLine {
  readonly color: string | null;
  readonly width: number;
  readonly head: LineEnd;
  readonly tail: LineEnd;
  /** "sm", "med" or "lg": the size of the arrowheads. */
  readonly size: string;
  /** Solid, dashed or dotted (docs/adr/0059). */
  readonly dash: StrokeDash;
}

/**
 * Our kind of line for a preset dash of DrawingML (ST_PresetLineDashVal,
 * ECMA-376 Part 1, 20.1.10.48): dots as dots, the rest as dashes; a dash
 * with dots in it is told to the report as not quite what it was.
 */
function dashOf(
  preset: string | undefined,
  custom: boolean,
  lose: (loss: StyleLoss) => void,
): StrokeDash {
  if (custom) {
    lose("dashes");
    return "dash";
  }
  switch (preset) {
    case undefined:
    case "solid":
      return "solid";
    case "dot":
    case "sysDot":
      return "dot";
    case "dash":
    case "lgDash":
    case "sysDash":
      return "dash";
    default:
      lose("dashes");
      return "dash";
  }
}

/** The width of a line that gives none, in EMU: 0.75 pt, PowerPoint's thinnest usual line. */
const DEFAULT_LINE_WIDTH = 9525;

function lineEnd(element: XmlElement | null): LineEnd | undefined {
  if (element === null) return undefined;
  const type = attr(element, "type");
  return type === undefined || type === "none" ? "none" : "arrow";
}

/**
 * The outline of a shape: its own line (spPr/ln) over the theme's line its
 * style refers to (lnRef). Null colour where neither draws one.
 */
export function readLine(
  own: XmlElement | null,
  ref: StyleRef | null,
  colors: ColorContext,
  lose: (loss: StyleLoss) => void,
): ReadLine {
  const themed =
    ref === null || ref.idx === 0 ? null : (colors.theme.lines[ref.idx - 1] ?? null);
  const themeColors = { ...colors, placeholder: ref?.color };
  const ownFill = readFill(own, colors, lose).fill;
  const themeFillValue =
    themed === null ? undefined : readFill(themed, themeColors, lose).fill;
  const fill =
    ownFill !== undefined
      ? ownFill
      : themeFillValue !== undefined
        ? themeFillValue
        : themed !== null
          ? (ref?.color ?? null)
          : null;
  const color = fill === null || fill === undefined ? null : fillColor(fill);
  const width = intAttr(own, "w") ?? intAttr(themed, "w") ?? DEFAULT_LINE_WIDTH;
  const dash =
    attr(child(own, "prstDash"), "val") ?? attr(child(themed, "prstDash"), "val");
  const kind =
    color === null
      ? "solid"
      : dashOf(dash, child(own, "custDash") !== null && dash === undefined, lose);
  const headElement = child(own, "headEnd") ?? child(themed, "headEnd");
  const tailElement = child(own, "tailEnd") ?? child(themed, "tailEnd");
  return {
    color,
    width: Math.max(0, width),
    head: lineEnd(headElement) ?? "none",
    tail: lineEnd(tailElement) ?? "none",
    size: attr(tailElement, "len") ?? attr(headElement, "len") ?? "med",
    dash: kind,
  };
}
