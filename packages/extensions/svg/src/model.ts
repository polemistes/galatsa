// SPDX-License-Identifier: GPL-3.0-or-later

// What the SVG reader makes of a drawing (docs/adr/0054): shapes, texts,
// images and groups, back to front, in the pixels of the image at its
// natural size. Plain JSON, since it is the argument of the command that
// puts it in the document. The reader (read.ts) is loaded only when an SVG
// is converted; this file holds only types and limits.

import type { AssetId, AssetInfo, Rect } from "@galatsa/core";
import type { Fill } from "@galatsa/extension-api";
import type { Matrix, Run } from "./matrix.ts";

/** A shape: runs of points (already in image pixels), filled by the nonzero rule. */
export interface ShapeItem {
  readonly kind: "shape";
  readonly runs: readonly Run[];
  readonly fill: Fill | null;
  readonly stroke: string | null;
  /** In image pixels. */
  readonly strokeWidth: number;
  readonly join: "round" | "miter" | "bevel";
  readonly cap: "round" | "butt" | "square";
  readonly opacity: number;
  readonly name?: string;
}

/** A piece of text with a look of its own. */
export interface TextSpan {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string;
}

/** A text: lines of spans, its first baseline's anchor at (x, y) in its own units, which `matrix` takes to image pixels. */
export interface TextItem {
  readonly kind: "text";
  readonly lines: readonly (readonly TextSpan[])[];
  readonly x: number;
  readonly y: number;
  readonly matrix: Matrix;
  /** In its own units. */
  readonly fontSize: number;
  readonly fontFamily: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string;
  readonly align: "left" | "center" | "right";
  readonly name?: string;
}

/** An image: the part `crop` of the file shown in `rect` (its own units), which `matrix` takes to image pixels. */
export interface ImageItem {
  readonly kind: "image";
  readonly asset: AssetId;
  readonly rect: Rect;
  readonly crop: Rect | null;
  readonly matrix: Matrix;
  readonly opacity: number;
  readonly name?: string;
}

export interface GroupItem {
  readonly kind: "group";
  readonly children: readonly DrawingItem[];
  readonly name?: string;
}

export type DrawingItem = ShapeItem | TextItem | ImageItem | GroupItem;

/** A drawing: its items back to front, and the descriptions of the images it stored. */
export interface Drawing {
  readonly items: readonly DrawingItem[];
  readonly assets: { readonly [id: AssetId]: AssetInfo };
}

/**
 * The most elements one conversion makes: shapes, texts, images and groups.
 * A drawing with more is not converted. The canvas was measured with 2 000
 * elements in view (docs/adr/0004).
 */
export const MAX_ELEMENTS = 2000;

/** How many elements a drawing makes, groups of one included (they are not kept). */
export function countItems(items: readonly DrawingItem[]): number {
  let n = 0;
  for (const item of items) {
    n += 1;
    if (item.kind === "group") n += countItems(item.children);
  }
  return n;
}
