// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// What a shape kind is. Every shape is an element of one type,
// "galatsa.shape/shape", whose data names its kind; a kind is a plain object
// that draws an outline in the element's box. Everything else (reading and
// checking the data, drawing with fill, outline and opacity, hit testing,
// bounds, the drawing tool and its preview, the properties and the commands)
// is the framework's, and works from this description. Adding a shape is
// adding one file that exports a ShapeKind, and listing it in kinds/index.ts.
// See README.md for the recipe and docs/adr/0010-shapes.md for the reasons.

import type { Json } from "@galatsa/core";
import type { Label, Path, Shortcut, StrokeStyle } from "@galatsa/extension-api";
import { messageKey } from "@galatsa/extension-api";
import type { BundleKey } from "@galatsa/i18n";
import { shapeMessages } from "./messages/index.ts";
import type { ShapeStyle } from "./model.ts";
import type { KindEnds } from "./kinds/ends.ts";

/** A label in the shape extension's own bundle; a typo is a type error. */
export function shapeLabel(key: BundleKey<typeof shapeMessages>): Label {
  return messageKey(shapeMessages, key);
}

/**
 * The value of a kind-specific property: a number, a choice or a toggle, or
 * what a data parameter's reader gives (a free shape's points).
 */
export type ParamValue = number | string | boolean | object | null;

/**
 * A property that only some kinds have (the size of an arrowhead, where a
 * speech bubble's tail points). Its value is stored under `key` in the
 * element's data, next to the common style keys, and offered as a field for
 * the kinds that list it. Several kinds may list the same parameter object.
 *
 * Positions MUST be fractions of the box (0 to 1, or beyond for something
 * that reaches outside it), never world units, so that resizing an element
 * never has to change its data. Sizes that should not grow with the box (an
 * arrowhead) are in world units, like the outline width.
 */
export type ShapeParam =
  | {
      readonly type: "number";
      readonly key: string;
      readonly label: Label;
      /** Offered in quick mode too. */
      readonly quick?: boolean;
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      readonly default: number;
    }
  | {
      readonly type: "choice";
      readonly key: string;
      readonly label: Label;
      readonly quick?: boolean;
      readonly options: readonly { readonly value: string; readonly label: Label }[];
      readonly default: string;
    }
  | {
      readonly type: "toggle";
      readonly key: string;
      readonly label: Label;
      readonly quick?: boolean;
      readonly default: boolean;
    }
  | DataParam;

/**
 * A parameter whose value is one JSON value of its own form, read by its own
 * reader, such as a free shape's points (docs/adr/0053). It is replaced whole
 * by each change. It has no field: the kind's own tools and commands write
 * it. A kind with a data parameter is not offered as a mask, since its
 * default is not a shape anyone chose.
 */
export interface DataParam {
  readonly type: "data";
  readonly key: string;
  readonly label: Label;
  readonly quick?: boolean;
  /**
   * The name of the value's form, for a key that kinds share with parameters
   * of their own: the same form and meaning (a run of points, in fractions of
   * the box), but another default, and stricter about what is written (one
   * open run). Parameters without it share a key only by being the same.
   */
  readonly form?: string;
  /** What data without the key means, as stored. `read` must accept it. */
  readonly default: Json;
  /**
   * The value to draw, or undefined for a value of the wrong form (reported,
   * and drawn as the default). Lenient by the growth rule; never throws.
   */
  read(value: unknown): object | string | number | null | undefined;
  /** True if a command may write the value. */
  allows(value: unknown): boolean;
  /** A value other than the default, for the gallery. */
  readonly sample: Json;
  /**
   * False for a parameter that does not change how the shape is drawn (where
   * a line's end is fastened, docs/adr/0063): the gallery has no case for it.
   */
  readonly drawn?: false;
}

/** What a kind draws its outline from. */
export interface ShapeGeometry {
  /** The element's box, in world units. The outline is drawn in (0, 0) to (w, h). */
  readonly w: number;
  readonly h: number;
  /** The corner rounding, already limited to half the shorter side (0 for kinds without corners). */
  readonly cornerRadius: number;
  /** The outline width, 0 when the shape has no outline. For marks that scale with it. */
  readonly strokeWidth: number;
  /** Values of the kind's parameters, by key, read and checked. */
  readonly params: Readonly<Record<string, ParamValue>>;
  /**
   * What cannot be told apart where it is drawn, a part of a device pixel: a coast of
   * thousands of points need not be drawn through all of them. Absent: every point counts.
   */
  readonly least?: number;
}

/**
 * Where a kind draws. `body` is the outline: filled with the fill colour if the
 * kind is closed, and stroked with the outline style. `lines` is stroked
 * only, never filled, also in a closed kind (the open runs of a free shape).
 * `marks` is filled with the outline colour (arrowheads, dots); it is drawn
 * only when the shape has an outline. `lines` and `marks` are created on
 * first use.
 */
export interface ShapeOutline {
  readonly body: Path;
  readonly lines: Path;
  readonly marks: Path;
}

/** How the drawing tool makes a shape of this kind from a drag. */
export type DrawingMode =
  /** A box from corner to corner; Shift makes it square, Alt draws from the centre. */
  | "box"
  /**
   * A line from where the drag starts to where it ends: a box as long as the
   * drag and 0 high, turned in the drag's direction (the element's rotation).
   * The kind draws along the middle of its box, from left to right. Shift
   * keeps the angle to steps of 15 degrees.
   */
  | "line"
  /**
   * No drawing tool of the framework's: the kind is made by a tool of its
   * own (a free shape, by the pen tool) or by a command.
   */
  | "none";

/** How a shape's outline is stroked: from its kind, or from its parameters. */
export interface StrokeEnds {
  readonly join: NonNullable<StrokeStyle["join"]>;
  readonly cap: NonNullable<StrokeStyle["cap"]>;
}

export interface ShapeKind {
  /**
   * The value of the data's `kind` key, and the name of the kind's drawing
   * tool ("galatsa.shape/<kind>"). Lowercase letters, digits and hyphens,
   * starting with a letter, at most 32 characters. Stored in documents: never
   * rename a kind.
   */
  readonly kind: string;
  /** Name of the kind and its tool: shapeLabel("kind.<kind>"). */
  readonly label: Label;
  /** How the drawing tool is used, for its tooltip, where a drag is not all there is to it. */
  readonly description?: Label;
  /** The tool's icon in the program's icon set, where it is not the kind's name. */
  readonly icon?: string;
  /** Key that picks the drawing tool. */
  readonly shortcut?: Shortcut;
  /** The drawing tool is offered in quick mode too (default true). */
  readonly quick?: boolean;
  /** True if the body is a closed area that the fill colour fills. */
  readonly closed: boolean;
  /**
   * True if the whole shape is one area in the outline's colour (all `marks`),
   * with nothing stroked: a line style has nothing to apply to.
   */
  readonly solid?: boolean;
  /**
   * For a kind drawn from point to point along `nodes`: a click with its tool,
   * without a drag, starts a line drawn point by point.
   */
  readonly pointByPoint?: boolean;
  /** True if the kind has corners that the corner rounding rounds. */
  readonly corners?: boolean;
  /** How the drawing tool makes it (default "box"). */
  readonly drawing?: DrawingMode;
  /** How the outline's corners and ends are drawn (default "round" for both). */
  readonly join?: StrokeStyle["join"];
  readonly cap?: StrokeStyle["cap"];
  /**
   * For a kind whose joins and ends are its parameters (a free shape keeps
   * those of the kind it was made from): they, over `join` and `cap`.
   */
  strokeEnds?(params: Readonly<Record<string, ParamValue>>): Partial<StrokeEnds>;
  /**
   * For a closed kind whose shapes may have nothing to fill (a free shape of
   * open runs only): whether this one has. Default: it has.
   */
  fills?(params: Readonly<Record<string, ParamValue>>): boolean;
  /**
   * For a kind whose outline may have thousands of points: whether this one has. Its
   * line then has no round corners where it is too thin for them to be seen, which
   * takes a browser far longer.
   */
  isDetailed?(params: Readonly<Record<string, ParamValue>>): boolean;
  /**
   * Style a new shape of this kind gets instead of the common defaults
   * (DEFAULT_STYLE), as a speech bubble's rounded corners. Lengths
   * (`strokeWidth`, `cornerRadius`) are world units at zoom 1, that is screen
   * pixels: the drawing tool scales them so that a new shape looks the same
   * at whatever zoom it is drawn. Only new shapes are written with these;
   * data without a key always means the common default.
   */
  readonly defaults?: Partial<ShapeStyle>;
  /** Properties only this kind (or a few kinds) has. */
  readonly params?: readonly ShapeParam[];
  /**
   * For a kind drawn from point to point (`drawing` "line"): where its ends
   * are, and the box for two ends (docs/adr/0063). Default: a line along the
   * middle of the box, turned in its direction (STRAIGHT_ENDS).
   */
  readonly ends?: KindEnds;
  /**
   * Adds the outline for `shape` to `out`. A pure function of its argument,
   * drawn in the element's local box; the framework draws it with the shape's
   * style, uses it for hit testing and bounds, and turns it for previews. May
   * reach outside the box (a speech bubble's tail); bounds follow.
   */
  outline(out: ShapeOutline, shape: ShapeGeometry): void;
}

/** How a shape of `kind` with `params` is stroked. */
export function strokeEndsOf(
  kind: ShapeKind,
  params: Readonly<Record<string, ParamValue>>,
): StrokeEnds {
  const own = kind.strokeEnds?.(params) ?? {};
  return { join: own.join ?? kind.join ?? "round", cap: own.cap ?? kind.cap ?? "round" };
}

/** Whether a shape of `kind` with `params` has an area the fill fills. */
export function fillsOf(
  kind: ShapeKind,
  params: Readonly<Record<string, ParamValue>>,
): boolean {
  return kind.closed && (kind.fills?.(params) ?? true);
}

/** The form of a kind name (and so of a tool name). */
export const KIND_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** Checks a kind with its type; returns it unchanged. */
export function defineShapeKind(kind: ShapeKind): ShapeKind {
  return kind;
}
