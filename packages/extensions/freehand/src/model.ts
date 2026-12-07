// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The data of a stroke and how it is read (docs/adr/0062). One element per
// stroke of a pen or a highlighter. The keys and value ranges here are part
// of the file format: change them only by adding optional keys whose
// default means what older data meant.
//
// | Key         | Value                                                         | Default     |
// | ----------- | ------------------------------------------------------------- | ----------- |
// | `points`    | One JSON list, flat: x, y, pressure for each point; x and y   | none        |
// |             | as fractions of the box, pressure 0 to 1 (0.5 without one)    |             |
// | `color`     | A colour as the shapes store it, palette colours too           | `#1e293b`   |
// | `width`     | The line's width in the box's units at pressure 0.5, above 0  | `2`         |
// | `kind`      | `pen` or `highlight`                                          | `pen`       |
// | `smoothing` | How much the line is smoothed when drawn, 0 to 1              | `0.5`       |
//
// As for shapes, reading for drawing is lenient about what a newer version
// may write (a kind this version does not know is drawn as a pen, a number
// out of range is drawn as the nearest in range, without a report); only a
// value of the wrong form is reported. Commands write only what this
// version allows.

import { PRECISION_BUDGET, type ElementData } from "@galatsa/core";
import { isColorValue, type ColorValue, type DataReport } from "@galatsa/extension-api";

export const FREEHAND_EXTENSION = "galatsa.freehand";
/** The element type of a stroke. */
export const STROKE_TYPE = `${FREEHAND_EXTENSION}/stroke`;

export const KINDS = ["pen", "highlight"] as const;
export type StrokeKind = (typeof KINDS)[number];

/**
 * The most points a stroke keeps: a tripwire (E29), not a measured limit.
 * A stroke is simplified when the pen is lifted, so even a long scribble
 * keeps a few hundred; this only bounds what a damaged or hostile file can
 * make the program draw. Beyond it the tool simplifies harder.
 */
export const MAX_POINTS = 20_000;

/**
 * The widest line, in world units: the precision budget of the document
 * model (docs/adr/0001, section 7), as for a shape's outline.
 */
export const MAX_WIDTH = PRECISION_BUDGET;

/** The values a point has in `points`: x, y and pressure. */
export const POINT_VALUES = 3;

export const DEFAULT_COLOR: ColorValue = "#1e293b";
export const DEFAULT_HIGHLIGHT_COLOR: ColorValue = "#facc15";
export const DEFAULT_WIDTH = 2;
export const DEFAULT_SMOOTHING = 0.5;

/** A highlighter's line is drawn at this opacity, so what is under it shows. */
export const HIGHLIGHT_OPACITY = 0.4;

export interface StrokeModel {
  /** Flat: x, y, pressure for each point; x and y fractions of the box. */
  readonly points: readonly number[];
  readonly color: ColorValue;
  readonly width: number;
  readonly kind: StrokeKind;
  readonly smoothing: number;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

/** True if `value` is a list of points as `points` stores them, of at least one point. */
export function isPoints(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= POINT_VALUES &&
    value.length % POINT_VALUES === 0 &&
    value.length <= MAX_POINTS * POINT_VALUES &&
    value.every(finite)
  );
}

/**
 * Reads a stroke's data. Total: never throws, whatever the data holds; what
 * does not fit is its default, and reported (DataReport) when its form is
 * wrong. Pressures are drawn clamped to 0 to 1; points beyond MAX_POINTS
 * are left out of the drawing (and kept in the data).
 */
export function readStroke(data: ElementData, report: DataReport): StrokeModel {
  const raw = data["points"];
  let points: readonly number[] = [];
  if (raw !== undefined) {
    if (
      Array.isArray(raw) &&
      raw.length >= POINT_VALUES &&
      raw.length % POINT_VALUES === 0 &&
      raw.every(finite)
    ) {
      const list = raw as number[];
      const n = Math.min(list.length, MAX_POINTS * POINT_VALUES);
      let fits = n === list.length;
      for (let i = 2; fits && i < n; i += POINT_VALUES)
        fits = list[i]! >= 0 && list[i]! <= 1;
      if (fits) {
        // The data's own list, not a copy: a drawing reads a stroke's data
        // with every frame, and keeps what it worked out from the points
        // by the list (geometry.ts).
        points = list;
      } else {
        const out = new Array<number>(n);
        for (let i = 0; i < n; i += POINT_VALUES) {
          out[i] = list[i]!;
          out[i + 1] = list[i + 1]!;
          out[i + 2] = clamp(list[i + 2]!, 0, 1);
        }
        points = out;
      }
    } else report("points", "must be a list of x, y and pressure, finite numbers");
  }

  const color = data["color"];
  let drawnColor: ColorValue = DEFAULT_COLOR;
  if (isColorValue(color)) drawnColor = color.toLowerCase() as ColorValue;
  else if (color !== undefined) report("color", "must be a colour");

  const width = data["width"];
  let drawnWidth = DEFAULT_WIDTH;
  if (finite(width) && width > 0) drawnWidth = Math.min(width, MAX_WIDTH);
  else if (width !== undefined) report("width", "must be a number above 0");

  const kind = data["kind"];
  let drawnKind: StrokeKind = "pen";
  if (typeof kind === "string") {
    if ((KINDS as readonly string[]).includes(kind)) drawnKind = kind as StrokeKind;
  } else if (kind !== undefined) report("kind", "must be a kind of stroke");

  const smoothing = data["smoothing"];
  let drawnSmoothing = DEFAULT_SMOOTHING;
  if (finite(smoothing)) drawnSmoothing = clamp(smoothing, 0, 1);
  else if (smoothing !== undefined) report("smoothing", "must be a number from 0 to 1");

  return {
    points,
    color: drawnColor,
    width: drawnWidth,
    kind: drawnKind,
    smoothing: drawnSmoothing,
  };
}

/** The values a command may write to a key: null where the value does not fit. */
export function checkedValue(
  key: string,
  value: unknown,
): ColorValue | number | StrokeKind | null {
  switch (key) {
    case "color":
      return isColorValue(value) ? (value.toLowerCase() as ColorValue) : null;
    case "width":
      return finite(value) && value > 0 && value <= MAX_WIDTH ? value : null;
    case "smoothing":
      return finite(value) && value >= 0 && value <= 1 ? value : null;
    case "kind":
      return (KINDS as readonly unknown[]).includes(value) ? (value as StrokeKind) : null;
    default:
      return null;
  }
}

/** The keys of a stroke the properties change (not its points). */
export const STYLE_KEYS = ["color", "width", "smoothing", "kind"] as const;
