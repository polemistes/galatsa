// SPDX-License-Identifier: GPL-3.0-or-later

// The drawing context the renderer hands to element types, tools and transitions
// that draw. See docs/adr/0005-extension-interface.md, section 3.3, and
// docs/adr/0004-rendering-engine.md.
//
// Nothing here is a DOM type. The renderer implements this over Canvas 2D; the
// player, a thumbnail or image export, or a test can implement it otherwise.

import type { ColorMatrix } from "./color-matrix.ts";
import type { AssetId, Rect, YTextValue } from "@galatsa/core";
import type { MessageValues } from "@galatsa/i18n";
import type { Fill } from "./fill.ts";
import type { Label } from "./ids.ts";

/** A colour in CSS syntax, for example "#1e293b" or "rgb(30 41 59 / 50%)". */
export type Color = string;

export interface StrokeStyle {
  readonly color: Color;
  /** Line width in the coordinates being drawn (world units for elements). */
  readonly width: number;
  readonly dash?: readonly number[];
  readonly join?: "miter" | "round" | "bevel";
  readonly cap?: "butt" | "round" | "square";
}

/**
 * A path, built like a Canvas 2D path. The renderer converts every point itself,
 * in float64, relative to the camera, and clips geometry far outside the screen
 * before it reaches the canvas, so element types never deal with precision.
 */
export interface Path {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  bezierCurveTo(
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    x: number,
    y: number,
  ): void;
  /** Angles in radians, clockwise on screen (y points down). */
  arc(
    x: number,
    y: number,
    radius: number,
    start: number,
    end: number,
    counterclockwise?: boolean,
  ): void;
  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    counterclockwise?: boolean,
  ): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect(x: number, y: number, w: number, h: number, radius: number): void;
  closePath(): void;
}

/**
 * How much detail the renderer asks for. "full": draw everything. "reduced": the
 * element is small on screen or the camera is moving fast; skip fine detail
 * (thin strokes, shadows, small text may become bars). "box": the element is a
 * few device pixels; a filled box in its main colour is enough. Elements smaller
 * than half a device pixel are not drawn at all.
 */
export type DetailLevel = "full" | "reduced" | "box";

/** State of an image the renderer was asked to draw. */
export type ImageState = "drawn" | "loading" | "missing";

/** How `DrawContext.drawImage` draws an image. */
export interface ImageDrawOptions {
  /** The part of the image to draw, in the pixels of the image at its natural size. */
  readonly crop?: Rect;
  /**
   * Since 1.29. A change of the image's colours (color-matrix.ts). The
   * renderer applies it to the pixels of the version it draws and keeps the
   * result; while that is being made, it may draw a smaller version so
   * changed, so a matrix that changes with every frame (a slider being
   * dragged) is shown at once (docs/adr/0051-image-adjustments-and-masks.md).
   */
  readonly colorMatrix?: ColorMatrix;
}

/**
 * Since 1.39. How a video or a sound is played (docs/adr/0064-video-and-sound.md):
 * what `DrawContext.drawMedia` is asked to show. Times are in seconds of the
 * file.
 */
export interface MediaDrawRequest {
  readonly kind: "video" | "audio";
  readonly asset: AssetId;
  /** Where playing starts (the trim's start). */
  readonly start: number;
  /** Where it stops, or null for the end of the file. */
  readonly end: number | null;
  readonly loop: boolean;
  /** 0 to 1. */
  readonly volume: number;
  /** The moment shown while it does not play (the still picture). */
  readonly poster: number;
  /** When a presentation starts it: as its slide is reached, or at a click. */
  readonly play: "arrival" | "click";
  /**
   * Since 2.2. Plays on when the path goes on to slides that do not show it
   * (a background sound), until it ends or another such one starts. Missing
   * is false.
   */
  readonly across?: boolean;
}

/**
 * Since 1.39. Where a video or a sound stands (`DrawContext.drawMedia`):
 * - "loading": its file is being read or opened;
 * - "paused": ready, not playing;
 * - "playing";
 * - "blocked": the browser would not start it without a press of the user's;
 * - "unsupported": this machine cannot play its format;
 * - "missing": its file is not there.
 */
export type MediaState =
  "loading" | "paused" | "playing" | "blocked" | "unsupported" | "missing";

/** Since 1.39. What `DrawContext.drawMedia` did. */
export interface MediaDrawn {
  readonly state: MediaState;
  /** A picture of the video was drawn into the box (never for a sound). */
  readonly picture: boolean;
}

export interface TextStyle {
  readonly fontFamily: string;
  /** Font size in world units. The renderer draws text at its final size on screen. */
  readonly fontSize: number;
  readonly color: Color;
  readonly align: "left" | "center" | "right";
  /** Line height as a multiple of the font size. */
  readonly lineHeight?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  /**
   * Since 1.33. The styles of paragraphs that name one (the attribute
   * `style` on the "\n" that ends a paragraph, docs/adr/0057), by the name
   * they give. A paragraph that names none, or one not here, is laid out in
   * this style. Their own `paragraphs` are not read. Sizes are world units,
   * as this style's.
   */
  readonly paragraphs?: { readonly [name: string]: TextStyle };
}

/**
 * Text laid out by the renderer. Line breaks are computed once at a reference
 * size and scaled, so they do not change with zoom, and the in-place editor uses
 * the same breaks (docs/adr/0004). Opaque apart from its size.
 */
export interface TextLayout {
  /** Size of the laid-out text, in world units. */
  readonly width: number;
  readonly height: number;
  readonly lineCount: number;
}

/**
 * Since 2.4. How the bytes of an asset are read into what an element type
 * draws from (`DrawContext.decoded`): a map's data, say
 * (docs/adr/0073-the-map-element.md). One object for the life of the
 * program (a constant of the extension's module): what it made is kept under
 * the decoder itself, so a new object would read everything again.
 */
export interface AssetDecoder<T> {
  /**
   * Reads the bytes. Null, or an error thrown, for bytes that are not what it
   * reads: the asset is then "missing", as one whose bytes are not there. The
   * bytes come from a file anyone may have made. Work that takes longer than a
   * few milliseconds should give way to the page now and then (`await`).
   */
  decode(bytes: Uint8Array): T | null | Promise<T | null>;
  /**
   * About how many bytes of memory `value` takes, with what will be kept with
   * it while it is drawn. The renderer lets go of what was drawn longest ago
   * when the values together take more than its budget.
   */
  bytes(value: T): number;
}

/** Since 2.4. What `DrawContext.decoded` gives. */
export type DecodedAsset<T> =
  | { readonly state: "ready"; readonly value: T }
  /** Being read: drawn again when it is there. */
  | { readonly state: "loading" }
  /** Its bytes are not there, or are not what the decoder reads. */
  | { readonly state: "missing" };

/** Text content to lay out: plain text, or rich text in its JSON form. */
export type TextContent = string | YTextValue;

/** Since 1.20. How `DrawContext.layoutText` lays text out. */
export interface TextLayoutOptions {
  /**
   * The line breaking stored with the text, as `TextEditingService.layout`
   * gave it (docs/adr/0032-same-text-everywhere.md). Where it is for this
   * content, style and width, the text is drawn by it, the same in every
   * browser engine; otherwise (another text, a malformed value, null) the
   * renderer lays the text out itself. Any JSON value may be given.
   */
  readonly stored?: unknown;
  /**
   * Since 1.26. Which of the element's texts this is, for an element with
   * more than one (a table's cell: docs/adr/0048-tables.md). The renderer
   * keeps layouts for each part apart, and leaves out only the part being
   * edited in place (`TextEditTarget.part`).
   */
  readonly part?: string;
}

/** Since 2.7. How `DrawContext.drawText` draws a layout. */
export interface TextDrawOptions {
  /**
   * How many times its size it is drawn at, about its top-left corner. A
   * layout made once then serves every size: many small texts that change
   * size with their element are not laid out again (default 1).
   */
  readonly scale?: number;
  /**
   * A line round the letters, under them, that parts them from what they
   * stand on. `width` is the whole line's, in the coordinates being drawn:
   * half of it is seen outside the letters.
   */
  readonly outline?: { readonly color: Color; readonly width: number };
}

/**
 * What an element type, a tool overlay or a placeholder draws through. Element
 * types draw in the element's local, unrotated box: (0, 0) is the top-left
 * corner and (w, h) the bottom-right, in world units. The renderer applies the
 * element's position, rotation, containers and the camera.
 */
export interface DrawContext {
  /** Device pixels per unit of the coordinates being drawn, at the element. */
  readonly scale: number;
  readonly detail: DetailLevel;
  /**
   * Since 2.4. What can be seen: the visible rectangle in the coordinates
   * being drawn, not cut to the element's box, for leaving out what is
   * outside it, and for what is to keep its size in the picture. All of the
   * picture where it is drawn in pieces (a large export), so that the pieces
   * fit together. Of a turned element, the rectangle round what is seen.
   */
  readonly view: Rect;
  createPath(): Path;
  /**
   * Since 2.13. A path that is the same in many frames, for one of thousands of points:
   * `build` makes it the first time, and it is kept for as long as `owner` is, an object
   * of the element type's own that the path belongs to. `version` says which of the
   * owner's paths it is, and must be another whenever the points are: the last few
   * are kept. The renderer goes through the points once, and not in every frame. For
   * a path that is made of what is seen (`view`), `createPath` is right.
   */
  keptPath(owner: object, version: string, build: (path: Path) => void): Path;
  /**
   * Fills `path` with a colour or a gradient (fill.ts). A gradient spans
   * `box`, in the coordinates being drawn (an element's whole box, say), or
   * the path's bounds when no box is given.
   */
  fill(path: Path, fill: Fill, box?: Rect): void;
  stroke(path: Path, style: StrokeStyle): void;
  /** Runs `draw` with the opacity multiplied by `alpha` (0 to 1). */
  withOpacity(alpha: number, draw: () => void): void;
  /** Runs `draw` clipped to `path`. */
  withClip(path: Path, draw: () => void): void;
  /**
   * Runs `draw` with the origin moved to (x, y). Only translation: scaling and
   * rotation stay with the renderer, which keeps them precise.
   */
  withOffset(x: number, y: number, draw: () => void): void;
  /**
   * Draws an image asset into `dest`. The renderer picks the stored reduced
   * level that matches the size on screen and never decodes the original unless
   * it fills the view (docs/adr/0004). `crop` is a rectangle in the image's
   * pixels. When the result is not "drawn", the element type may draw its own
   * stand-in; the renderer redraws when a loading image arrives.
   */
  drawImage(asset: AssetId, dest: Rect, options?: ImageDrawOptions): ImageState;
  /**
   * Since 1.39. Plays the element's video or sound where the context can
   * (the screen of an editor or a presentation), and draws a video's picture
   * of the moment into `dest`. Absent (or undefined returned) where media
   * are not played: pictures, PDF, SVG, thumbnails; the element type then
   * draws its still picture (docs/adr/0064-video-and-sound.md).
   */
  drawMedia?(media: MediaDrawRequest, dest: Rect): MediaDrawn | undefined;
  /**
   * Since 2.4. An asset's bytes as `decoder` reads them: read once and kept,
   * within the renderer's budget, for as long as they are drawn. Pictures,
   * PDF, SVG and thumbnails wait for what is "loading", as they wait for
   * images; the renderer draws again when it arrives.
   */
  decoded<T>(asset: AssetId, decoder: AssetDecoder<T>): DecodedAsset<T>;
  /**
   * Lays text out at `width` with the renderer's text engine, or by the
   * stored line breaking in `options` where that is for this text (since
   * 1.20).
   */
  layoutText(
    content: TextContent,
    style: TextStyle,
    width: number,
    options?: TextLayoutOptions,
  ): TextLayout;
  /** Draws laid-out text with its top-left corner at (x, y). */
  drawText(layout: TextLayout, x: number, y: number, options?: TextDrawOptions): void;
  /** Looks up a message in the current language, for text an element draws itself. */
  t(label: Label, values?: MessageValues): string;
}
