// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The part of the Canvas 2D API the renderer uses. CanvasRenderingContext2D and
// OffscreenCanvasRenderingContext2D both have it; tests use a recording stand-in.

import { DEFAULT_PALETTE, resolveColor, type FillColor } from "@galatsa/extension-api";

export interface Canvas2D {
  globalAlpha: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  miterLimit: number;
  lineDashOffset: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  /** Where supported (Chromium). */
  textRendering?: CanvasTextRendering;
  imageSmoothingEnabled: boolean;
  setLineDash(segments: number[]): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  save(): void;
  restore(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void;
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void;
  closePath(): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): CanvasGradient;
  fill(fillRule?: CanvasFillRule): void;
  stroke(): void;
  clip(fillRule?: CanvasFillRule): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  drawImage(
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
}

function isBrowsers(
  ctx: object,
): ctx is CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
  return (
    typeof Path2D !== "undefined" &&
    ((typeof CanvasRenderingContext2D !== "undefined" &&
      ctx instanceof CanvasRenderingContext2D) ||
      (typeof OffscreenCanvasRenderingContext2D !== "undefined" &&
        ctx instanceof OffscreenCanvasRenderingContext2D))
  );
}

/**
 * Canvas state the renderer sets often, cached so that each value is assigned
 * only when it changes. Assigning a colour or a font makes the browser parse it,
 * and WebKitGTK in particular pays for every font assignment (see docs/adr/0004).
 * Everything that changes the canvas state must go through this object while a
 * frame is drawn; save() and restore() keep the cache in step.
 */
export class CanvasState {
  readonly ctx: Canvas2D;
  /**
   * The context as a browser's own, which draws paths that were made before
   * (`KeptPath` in path.ts); null for what only looks like one (an SVG, a test).
   */
  readonly browser: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  /**
   * The presentation's palette, which colours of the palette ("palette:<n>",
   * docs/adr/0059) are drawn in. The renderer sets it for each frame.
   */
  palette: readonly FillColor[] = DEFAULT_PALETTE;
  #fill = "";
  #stroke = "";
  #alpha = 1;
  #font = "";
  #lineWidth = 1;
  #identity = false;
  readonly #stack: Array<[string, string, number, string, number, boolean]> = [];

  constructor(ctx: Canvas2D) {
    this.ctx = ctx;
    this.browser = isBrowsers(ctx) ? ctx : null;
    this.reset();
  }

  /** Forgets the cache and sets known values (start of a frame). */
  reset(): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.#identity = true;
    ctx.globalAlpha = 1;
    this.#alpha = 1;
    ctx.fillStyle = "#000";
    this.#fill = "#000";
    ctx.strokeStyle = "#000";
    this.#stroke = "#000";
    ctx.lineWidth = 1;
    this.#lineWidth = 1;
    ctx.setLineDash([]);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    // Unhinted glyph advances where the browser offers the choice (Chromium),
    // so the drawn text keeps the layout's positions at every size
    // (docs/adr/0011-text.md).
    if ("textRendering" in ctx) ctx.textRendering = "geometricPrecision";
    this.#font = "";
    this.#stack.length = 0;
  }

  /** The colour to draw for `color`: a colour of the palette looked up, any other as it is. */
  color(color: string): string {
    // "p": only a palette colour needs looking up.
    return color.charCodeAt(0) === 112 ? resolveColor(color, this.palette) : color;
  }

  fill(color: string): void {
    color = this.color(color);
    if (color !== this.#fill) {
      this.ctx.fillStyle = color;
      this.#fill = color;
    }
  }

  /**
   * Sets a gradient as the fill style. The cache then knows no colour, so the
   * next `fill` with a colour sets it.
   */
  fillGradient(gradient: CanvasGradient): void {
    this.ctx.fillStyle = gradient;
    this.#fill = "";
  }

  stroke(color: string): void {
    color = this.color(color);
    if (color !== this.#stroke) {
      this.ctx.strokeStyle = color;
      this.#stroke = color;
    }
  }

  get alpha(): number {
    return this.#alpha;
  }

  setAlpha(alpha: number): void {
    if (alpha !== this.#alpha) {
      this.ctx.globalAlpha = alpha;
      this.#alpha = alpha;
    }
  }

  font(font: string): void {
    if (font !== this.#font) {
      this.ctx.font = font;
      this.#font = font;
    }
  }

  lineWidth(width: number): void {
    if (width !== this.#lineWidth) {
      this.ctx.lineWidth = width;
      this.#lineWidth = width;
    }
  }

  /** Paths are emitted in device pixels under the identity transform. */
  identity(): void {
    if (!this.#identity) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.#identity = true;
    }
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.ctx.setTransform(a, b, c, d, e, f);
    this.#identity = a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0;
  }

  save(): void {
    this.ctx.save();
    this.#stack.push([
      this.#fill,
      this.#stroke,
      this.#alpha,
      this.#font,
      this.#lineWidth,
      this.#identity,
    ]);
  }

  restore(): void {
    this.ctx.restore();
    const top = this.#stack.pop();
    if (top) {
      [
        this.#fill,
        this.#stroke,
        this.#alpha,
        this.#font,
        this.#lineWidth,
        this.#identity,
      ] = top;
    }
  }
}
