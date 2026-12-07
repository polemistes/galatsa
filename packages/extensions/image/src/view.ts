// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// @galatsa/extension-image/view: the viewing part of the image extension, what
// the renderer and the player need to draw images. An image element refers to
// an asset (the bytes live in the asset store, with reduced versions made when
// the image was added; the document holds the asset's description), shows all
// of it or a cropped part, stretched to the element's box, with its colours
// adjusted and clipped to a mask in the form of a shape kind. Nothing
// reachable from here imports editing code, Yjs or the document's operations.
// See docs/adr/0012-images-and-assets.md and
// docs/adr/0051-image-adjustments-and-masks.md.

import {
  ASSET_ID_PATTERN,
  type AssetId,
  type ElementData,
  type Rect,
} from "@galatsa/core";
import {
  DEFAULT_PALETTE,
  EXTENSION_API_VERSION,
  IDENTITY_MATRIX,
  NO_SETTINGS,
  composeColorMatrix,
  defineElementView,
  defineViewExtension,
  isColorValue,
  isIdentityMatrix,
  isPaletteColor,
  messageKey,
  paletteSetting,
  readPalette,
  resolveColor,
  type ColorMatrix,
  type ColorValue,
  type DataReport,
  type DocumentSettings,
  type FillColor,
  type ImageState,
  type Label,
} from "@galatsa/extension-api";
import {
  KIND_PATTERN,
  insideMask,
  isMaskKind,
  shapeKinds,
  traceMask,
  type ShapeKind,
  type ShapeMask,
} from "@galatsa/extension-shape/view";
import type { BundleKey } from "@galatsa/i18n";
import { imageMessages } from "./messages/index.ts";

export { imageMessages } from "./messages/index.ts";
export * from "./facts.ts";

export const IMAGE_EXTENSION = "galatsa.image";
export const IMAGE_TYPE = `${IMAGE_EXTENSION}/image`;

export function imageLabel(key: BundleKey<typeof imageMessages>): Label {
  return messageKey(imageMessages, key);
}

/** The filters an image can have, as `filter` stores them. */
export const IMAGE_FILTERS = ["none", "grayscale", "sepia"] as const;
export type ImageFilter = (typeof IMAGE_FILTERS)[number];

/**
 * An image element's data, layout version 1 (part of the file format; every
 * key is optional when read, and a missing key means its default forever):
 *
 * - `asset`: the asset id of the image file; none (drawn as "missing") if absent.
 * - `crop`: the part of the image shown, `{x, y, w, h}` in the pixels of the
 *   image at its natural size (the asset description's width and height), or
 *   null for all of it. Default null.
 * - `opacity`: 0 (invisible) to 1. Default 1.
 * - `brightness`, `contrast`, `saturation`: -1 to 1, 0 unchanged (since
 *   F3-05, docs/adr/0051). Default 0.
 * - `filter`: "none", "grayscale" or "sepia". Default "none".
 * - `tint`: a colour ("#rrggbb" or "#rrggbbaa", the alpha its strength, or a
 *   colour of the palette, "palette:<n>", docs/adr/0059) the image is
 *   coloured in, or null. Default null.
 * - `mask`: the name of a shape kind whose outline the image is clipped to,
 *   or null. Default null.
 * - `maskRadius`: the corner rounding of a mask kind with corners, as a part
 *   of the box's shorter side (0 to 0.5). Default 0.1.
 */
export interface ImageModel {
  readonly asset: AssetId | null;
  readonly crop: Rect | null;
  readonly opacity: number;
  readonly brightness: number;
  readonly contrast: number;
  readonly saturation: number;
  /** A filter of a later version is read as "none". */
  readonly filter: ImageFilter;
  readonly tint: ColorValue | null;
  /** The document's palette, where the tint is a colour of it (docs/adr/0059). */
  readonly palette?: readonly FillColor[];
  /**
   * The kind name as stored: a kind this version does not have (a later
   * version's), or one that is not closed, is drawn as a rectangle.
   */
  readonly mask: string | null;
  readonly maskRadius: number;
}

export const DEFAULT_OPACITY = 1;
export const DEFAULT_MASK_RADIUS = 0.1;
/** The largest `maskRadius`: half the shorter side, which makes the short ends round. */
export const MAX_MASK_RADIUS = 0.5;

/** The keys "Reset adjustments" removes (the mask is not an adjustment). */
export const ADJUSTMENT_KEYS = [
  "brightness",
  "contrast",
  "saturation",
  "filter",
  "tint",
] as const;

/** A rectangle with finite numbers and a positive width and height. */
export function isCropRect(value: unknown): value is Rect {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    ["x", "y", "w", "h"].every(
      (k) => typeof r[k] === "number" && Number.isFinite(r[k]),
    ) &&
    (r["w"] as number) > 0 &&
    (r["h"] as number) > 0
  );
}

function own(data: ElementData, key: string): unknown {
  return Object.hasOwn(data, key) ? data[key] : undefined;
}

/**
 * Reads an image's data. Total. A crop rectangle that reaches outside the
 * image (a later version may allow that, or the image's description may have
 * changed) is kept and drawn clipped to the image, without a report; an
 * opacity outside 0 to 1 is drawn as the nearest value in range (lenient for
 * growth, docs/adr/0005 section 3.2). Values of the wrong form are reported.
 */
export function readImage(
  data: ElementData,
  report: DataReport,
  settings: DocumentSettings = NO_SETTINGS,
): ImageModel {
  const asset = own(data, "asset");
  const isAsset = typeof asset === "string" && ASSET_ID_PATTERN.test(asset);
  if (asset !== undefined && !isAsset)
    report("asset", "must be an asset id, read as none");
  const crop = own(data, "crop");
  if (crop !== undefined && crop !== null && !isCropRect(crop))
    report("crop", "must be a rectangle with a positive size or null, read as null");
  const opacity = own(data, "opacity");
  let alpha = DEFAULT_OPACITY;
  if (typeof opacity === "number" && Number.isFinite(opacity))
    alpha = Math.min(1, Math.max(0, opacity));
  else if (opacity !== undefined) report("opacity", "must be a number, read as 1");
  const amount = (key: string): number => {
    const value = own(data, key);
    if (typeof value === "number" && Number.isFinite(value))
      return Math.min(1, Math.max(-1, value));
    if (value !== undefined) report(key, "must be a number, read as 0");
    return 0;
  };
  const filter = own(data, "filter");
  if (filter !== undefined && typeof filter !== "string")
    report("filter", "must be a filter name, read as none");
  const tint = own(data, "tint");
  if (tint !== undefined && tint !== null && !isColorValue(tint))
    report("tint", "must be a colour or null, read as null");
  const mask = own(data, "mask");
  const isMask = typeof mask === "string" && KIND_PATTERN.test(mask);
  if (mask !== undefined && mask !== null && !isMask)
    report("mask", "must be a shape kind name or null, read as null");
  const radius = own(data, "maskRadius");
  let maskRadius = DEFAULT_MASK_RADIUS;
  if (typeof radius === "number" && Number.isFinite(radius))
    maskRadius = Math.min(MAX_MASK_RADIUS, Math.max(0, radius));
  else if (radius !== undefined)
    report("maskRadius", `must be a number, read as ${DEFAULT_MASK_RADIUS}`);
  return {
    asset: isAsset ? (asset as AssetId) : null,
    crop: isCropRect(crop) ? { x: crop.x, y: crop.y, w: crop.w, h: crop.h } : null,
    opacity: alpha,
    brightness: amount("brightness"),
    contrast: amount("contrast"),
    saturation: amount("saturation"),
    // A later version's filter is drawn as none, without a report (lenient for growth).
    filter: (IMAGE_FILTERS as readonly unknown[]).includes(filter)
      ? (filter as ImageFilter)
      : "none",
    tint: isColorValue(tint) ? tint : null,
    ...(isPaletteColor(tint) ? { palette: readPalette(settings) } : {}),
    mask: isMask ? mask : null,
    maskRadius,
  };
}

// --- Colour adjustments ------------------------------------------------------
//
// Each adjustment is a colour matrix (docs/adr/0051); they are applied in the
// order brightness, contrast, saturation, filter, tint, composed into one.
// The weights of the channels in a grey are those of Rec. 709, as the CSS
// filters grayscale() and sepia() use them (Filter Effects Module Level 1,
// section 13.1, https://www.w3.org/TR/filter-effects-1/#grayscaleEquivalent).

/** Weights of red, green and blue in the brightness of a colour (Rec. 709). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Brightness: -1 black, 1 white; adds the amount to every channel. */
export function brightnessMatrix(amount: number): number[] {
  return [1, 0, 0, 0, amount, 0, 1, 0, 0, amount, 0, 0, 1, 0, amount, 0, 0, 0, 1, 0];
}

/** The steepest contrast, at 1: a step at the middle, in all but name. */
export const MAX_CONTRAST_SLOPE = 100;

/**
 * Contrast about the middle grey: -1 all grey, 0 unchanged, 1 a step.
 * Below 0 the slope is 1 + amount; above, 1 / (1 - amount), up to
 * MAX_CONTRAST_SLOPE.
 */
export function contrastMatrix(amount: number): number[] {
  const k =
    amount < 0
      ? 1 + amount
      : Math.min(MAX_CONTRAST_SLOPE, 1 / Math.max(1e-9, 1 - amount));
  const o = 0.5 * (1 - k);
  return [k, 0, 0, 0, o, 0, k, 0, 0, o, 0, 0, k, 0, o, 0, 0, 0, 1, 0];
}

/** Saturation: -1 grey, 0 unchanged, 1 twice as saturated (CSS saturate(1 + amount)). */
export function saturationMatrix(amount: number): number[] {
  const s = 1 + amount;
  const [r, g, b] = LUMA;
  // prettier-ignore
  return [
    r + (1 - r) * s, g - g * s, b - b * s, 0, 0,
    r - r * s, g + (1 - g) * s, b - b * s, 0, 0,
    r - r * s, g - g * s, b + (1 - b) * s, 0, 0,
    0, 0, 0, 1, 0,
  ];
}

/** CSS sepia(1) (Filter Effects Module Level 1, section 13.1.2). */
// prettier-ignore
export const SEPIA_MATRIX: ColorMatrix = Object.freeze([
  0.393, 0.769, 0.189, 0, 0,
  0.349, 0.686, 0.168, 0, 0,
  0.272, 0.534, 0.131, 0, 0,
  0, 0, 0, 1, 0,
]);

/**
 * Tint: the image's grey made in the colour, so white becomes the colour at
 * full strength (its brightest channel at 1) and black stays black, mixed
 * with the image by the colour's alpha.
 */
export function tintMatrix(color: FillColor): number[] {
  const byte = (i: number): number => parseInt(color.slice(i, i + 2), 16) / 255;
  const rgb = [byte(1), byte(3), byte(5)];
  const strength = color.length === 9 ? byte(7) : 1;
  const top = Math.max(...rgb);
  const out = [...IDENTITY_MATRIX];
  for (let row = 0; row < 3; row++) {
    const c = top > 0 ? rgb[row]! / top : 0;
    for (let col = 0; col < 3; col++) {
      const keep = row === col ? 1 : 0;
      out[row * 5 + col] = keep * (1 - strength) + strength * c * LUMA[col]!;
    }
  }
  return out;
}

/** The colour matrix of an image's adjustments; null when they change nothing. */
export function adjustmentMatrix(
  model: Pick<
    ImageModel,
    "brightness" | "contrast" | "saturation" | "filter" | "tint" | "palette"
  >,
): ColorMatrix | null {
  let m: ColorMatrix = IDENTITY_MATRIX;
  if (model.brightness !== 0)
    m = composeColorMatrix(m, brightnessMatrix(model.brightness));
  if (model.contrast !== 0) m = composeColorMatrix(m, contrastMatrix(model.contrast));
  if (model.saturation !== 0)
    m = composeColorMatrix(m, saturationMatrix(model.saturation));
  if (model.filter === "grayscale") m = composeColorMatrix(m, saturationMatrix(-1));
  if (model.filter === "sepia") m = composeColorMatrix(m, SEPIA_MATRIX);
  if (model.tint !== null)
    m = composeColorMatrix(
      m,
      tintMatrix(resolveColor(model.tint, model.palette ?? DEFAULT_PALETTE)),
    );
  return isIdentityMatrix(m) ? null : m;
}

// --- Masks -------------------------------------------------------------------

/** The rectangle kind, that a mask this version cannot draw is drawn as. */
const RECT_KIND = "rect";

/** The shape kind a mask name is drawn as: its own if it can be a mask, else the rectangle. */
export function maskKindOf(name: string): ShapeKind | undefined {
  const kind = shapeKinds.kinds.get(name);
  return isMaskKind(kind) ? kind : shapeKinds.kinds.get(RECT_KIND);
}

/** An image's mask in a box, or null when it has none. */
export function maskOf(
  model: Pick<ImageModel, "mask" | "maskRadius">,
  box: { readonly w: number; readonly h: number },
): ShapeMask | null {
  if (model.mask === null) return null;
  const own = shapeKinds.kinds.get(model.mask);
  const known = own !== undefined && own.closed;
  const kind = known ? own : shapeKinds.kinds.get(RECT_KIND);
  if (kind === undefined) return null;
  return {
    kind,
    w: box.w,
    h: box.h,
    // A kind this version cannot draw is a plain rectangle, not rounded.
    cornerRadius: known
      ? model.maskRadius * Math.min(Math.abs(box.w), Math.abs(box.h))
      : 0,
  };
}

/** The settings of the palette's colours: "core.palette.0" and on. */
const PALETTE_SETTINGS = paletteSetting(0).slice(0, -1);

export const imageView = defineElementView<ImageModel>({
  name: "image",
  label: imageLabel("name"),
  typeVersion: 1,
  read: (data, _typeVersion, report, settings) => readImage(data, report, settings),
  // A tint of the palette's colours is drawn in the palette's colour now.
  settings: [PALETTE_SETTINGS],
  settingsOf: (model) => (isPaletteColor(model.tint) ? [PALETTE_SETTINGS] : []),
  assets: (model) => (model.asset === null ? [] : [model.asset]),
  // A masked image is hit inside its mask only, so what is behind it can be
  // clicked beside it.
  hitTest(model, point, box, tolerance) {
    const mask = maskOf(model, box);
    if (mask === null)
      return (
        point.x >= -tolerance &&
        point.y >= -tolerance &&
        point.x <= box.w + tolerance &&
        point.y <= box.h + tolerance
      );
    return insideMask(mask, point, tolerance);
  },
  draw(model, ctx, box) {
    const dest = { x: 0, y: 0, w: box.w, h: box.h };
    // Assigned in the callback, so the type is given rather than narrowed.
    let state = "missing" as ImageState;
    const matrix = adjustmentMatrix(model);
    const options = {
      ...(model.crop ? { crop: model.crop } : {}),
      ...(matrix !== null ? { colorMatrix: matrix } : {}),
    };
    const mask = maskOf(model, box);
    const draw = (): void =>
      ctx.withOpacity(model.opacity, () => {
        if (model.asset !== null) state = ctx.drawImage(model.asset, dest, options);
      });
    if (mask === null) draw();
    else {
      const clip = ctx.createPath();
      traceMask(mask, clip);
      ctx.withClip(clip, draw);
    }
    if (state === "drawn") return;
    // Loading or missing: a grey box with a cross; missing also says so.
    const frame = ctx.createPath();
    frame.rect(0, 0, box.w, box.h);
    ctx.fill(frame, "rgb(203 213 225)");
    const cross = ctx.createPath();
    cross.moveTo(0, 0);
    cross.lineTo(box.w, box.h);
    cross.moveTo(box.w, 0);
    cross.lineTo(0, box.h);
    ctx.stroke(cross, { color: "rgb(148 163 184)", width: 1 / ctx.scale });
    if (state === "missing" && ctx.detail === "full") {
      const fontSize = Math.min(14 / ctx.scale, box.h / 4);
      const layout = ctx.layoutText(
        ctx.t(imageLabel("missing")),
        { fontFamily: "sans", fontSize, color: "rgb(71 85 105)", align: "center" },
        box.w,
      );
      ctx.drawText(layout, 0, (box.h - layout.height) / 2);
    }
  },
});

export const imageViewExtension = defineViewExtension({
  id: IMAGE_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [imageMessages],
  elementTypes: [imageView],
});
