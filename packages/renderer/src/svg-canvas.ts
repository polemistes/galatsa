// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// A 2D "canvas" that writes SVG instead of painting (docs/adr/0045-export-to-svg.md).
// The renderer draws through the part of the Canvas 2D API it uses
// (`Canvas2D`), so drawing a region into this gives the same picture as
// vectors, for every element type, without a change to the element types
// (docs/adr/0005: they draw through the drawing context only).
//
// As a canvas does, a path's points are taken through the transform in
// force when each is added; arcs and ellipses become cubic curves first, so
// any transform is exact. A fill is written in the picture's coordinates; a
// stroke in the coordinates of the transform in force when it is stroked
// (its width and dashes are in those), with that transform on it. Clipping,
// gradients, the global alpha, line joins, caps and dashes, and the fill
// rule are kept. Text is written as text, at the transform and font the
// renderer drew it with, its width pinned to what the browser's canvas
// gives it (`textLength`), so that the picture's lines match the canvas's.
// Images are embedded as PNG.

import type { Canvas2D } from "./canvas.ts";

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return null;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

/** A number as SVG takes it: short, and never "NaN" or an exponent. */
function n(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * A colour as SVG attributes take it: "#rrggbbaa" (or "#rgba") as the colour
 * and an opacity of its own, since not every program that reads SVG knows
 * colours with an alpha part; anything else as it is, fully opaque.
 */
function splitColor(color: string): { color: string; alpha: number } {
  const m = /^#([0-9a-f]{8}|[0-9a-f]{4})$/i.exec(color);
  if (m === null) return { color, alpha: 1 };
  const d = m[1]!.length === 4 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  return { color: `#${d.slice(0, 6)}`, alpha: parseInt(d.slice(6, 8), 16) / 255 };
}

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A path's segments, in the picture's coordinates. */
type Segment =
  | { k: "M" | "L"; p: [number, number] }
  | { k: "C"; c1: [number, number]; c2: [number, number]; p: [number, number] }
  | { k: "Z" };

/** A gradient made by createLinearGradient or createRadialGradient. */
class SvgGradient {
  readonly stops: { offset: number; color: string }[] = [];
  readonly kind: "linear" | "radial";
  readonly coords: readonly number[];
  constructor(kind: "linear" | "radial", coords: readonly number[]) {
    this.kind = kind;
    this.coords = coords;
  }
  addColorStop(offset: number, color: string): void {
    this.stops.push({ offset, color });
  }
}

interface State {
  matrix: Matrix;
  alpha: number;
  fill: string | SvgGradient;
  stroke: string | SvgGradient;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  miterLimit: number;
  dash: number[];
  dashOffset: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  /** Groups opened by clip() since the save this state belongs to. */
  clips: number;
}

/** An image drawn, to be encoded when the picture is finished. */
interface Embedded {
  readonly source: CanvasImageSource;
  readonly id: string;
}

/** Measures text as the browser's canvas sets it, for `textLength`. */
export type TextWidth = (font: string, text: string) => number | null;

/** The browser's canvas as a measurer; null where there is none. */
export function canvasTextWidth(): TextWidth | null {
  let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
  try {
    if (typeof OffscreenCanvas !== "undefined")
      ctx = new OffscreenCanvas(1, 1).getContext("2d");
    else if (typeof document !== "undefined")
      ctx = document.createElement("canvas").getContext("2d");
  } catch {
    ctx = null;
  }
  if (ctx === null) return null;
  const c = ctx;
  return (font, text) => {
    c.font = font;
    const width = c.measureText(text).width;
    return Number.isFinite(width) ? width : null;
  };
}

/** The parts of a CSS font string the renderer writes: "[italic ][700 ]24px family". */
export function parseFont(font: string): {
  style: string;
  weight: string;
  size: number;
  family: string;
} {
  const match =
    /^\s*((?:italic|oblique|normal)\s+)?((?:bold|normal|\d{3})\s+)?([\d.]+)px\s+(.+)$/.exec(
      font,
    );
  if (!match) return { style: "normal", weight: "400", size: 10, family: "sans-serif" };
  return {
    style: (match[1] ?? "normal").trim(),
    weight: (match[2] ?? "400").trim(),
    size: Number(match[3]),
    family: match[4]!.trim(),
  };
}

/**
 * Records drawing as SVG. Draw into it as into a canvas (the renderer's
 * `attach`), then `finish()` gives the file's text.
 */
export class SvgCanvas implements Canvas2D {
  readonly width: number;
  readonly height: number;
  #state: State = SvgCanvas.#fresh();
  readonly #stack: State[] = [];
  #path: Segment[] = [];
  readonly #body: string[] = [];
  readonly #defs: string[] = [];
  readonly #gradients = new Map<SvgGradient, string>();
  readonly #images: Embedded[] = [];
  readonly #imageIds = new Map<CanvasImageSource, string>();
  readonly #families = new Set<string>();
  readonly #textWidth: TextWidth | null;
  #next = 1;

  // Kept as a canvas keeps them; they have no effect on the SVG.
  imageSmoothingEnabled = true;
  textRendering?: CanvasTextRendering;

  constructor(
    width: number,
    height: number,
    textWidth: TextWidth | null = canvasTextWidth(),
  ) {
    this.width = width;
    this.height = height;
    this.#textWidth = textWidth;
  }

  static #fresh(): State {
    return {
      matrix: IDENTITY,
      alpha: 1,
      fill: "#000",
      stroke: "#000",
      lineWidth: 1,
      lineJoin: "miter",
      lineCap: "butt",
      miterLimit: 10,
      dash: [],
      dashOffset: 0,
      font: "10px sans-serif",
      textAlign: "start",
      textBaseline: "alphabetic",
      clips: 0,
    };
  }

  // --- State ----------------------------------------------------------------

  get globalAlpha(): number {
    return this.#state.alpha;
  }
  set globalAlpha(value: number) {
    if (Number.isFinite(value) && value >= 0 && value <= 1) this.#state.alpha = value;
  }
  get fillStyle(): string | CanvasGradient | CanvasPattern {
    return this.#state.fill as string;
  }
  set fillStyle(value: string | CanvasGradient | CanvasPattern) {
    if (typeof value === "string" || value instanceof SvgGradient)
      this.#state.fill = value;
  }
  get strokeStyle(): string | CanvasGradient | CanvasPattern {
    return this.#state.stroke as string;
  }
  set strokeStyle(value: string | CanvasGradient | CanvasPattern) {
    if (typeof value === "string" || value instanceof SvgGradient)
      this.#state.stroke = value;
  }
  get lineWidth(): number {
    return this.#state.lineWidth;
  }
  set lineWidth(value: number) {
    if (Number.isFinite(value) && value > 0) this.#state.lineWidth = value;
  }
  get lineJoin(): CanvasLineJoin {
    return this.#state.lineJoin;
  }
  set lineJoin(value: CanvasLineJoin) {
    this.#state.lineJoin = value;
  }
  get lineCap(): CanvasLineCap {
    return this.#state.lineCap;
  }
  set lineCap(value: CanvasLineCap) {
    this.#state.lineCap = value;
  }
  get miterLimit(): number {
    return this.#state.miterLimit;
  }
  set miterLimit(value: number) {
    if (Number.isFinite(value) && value > 0) this.#state.miterLimit = value;
  }
  get lineDashOffset(): number {
    return this.#state.dashOffset;
  }
  set lineDashOffset(value: number) {
    if (Number.isFinite(value)) this.#state.dashOffset = value;
  }
  get font(): string {
    return this.#state.font;
  }
  set font(value: string) {
    this.#state.font = value;
  }
  get textAlign(): CanvasTextAlign {
    return this.#state.textAlign;
  }
  set textAlign(value: CanvasTextAlign) {
    this.#state.textAlign = value;
  }
  get textBaseline(): CanvasTextBaseline {
    return this.#state.textBaseline;
  }
  set textBaseline(value: CanvasTextBaseline) {
    this.#state.textBaseline = value;
  }

  setLineDash(segments: number[]): void {
    if (segments.every((s) => Number.isFinite(s) && s >= 0))
      this.#state.dash =
        segments.length % 2 === 1 ? [...segments, ...segments] : [...segments];
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.#state.matrix = [a, b, c, d, e, f];
  }

  save(): void {
    this.#stack.push(this.#state);
    this.#state = { ...this.#state, dash: [...this.#state.dash], clips: 0 };
  }

  restore(): void {
    const previous = this.#stack.pop();
    if (previous === undefined) return;
    for (let i = 0; i < this.#state.clips; i++) this.#body.push("</g>");
    this.#state = previous;
  }

  // --- Paths ----------------------------------------------------------------

  beginPath(): void {
    this.#path = [];
  }

  #point(x: number, y: number): [number, number] {
    return apply(this.#state.matrix, x, y);
  }

  #last(): [number, number] | null {
    for (let i = this.#path.length - 1; i >= 0; i--) {
      const s = this.#path[i]!;
      if (s.k !== "Z") return s.p;
      // After a close, the point is the subpath's start.
      for (let j = i - 1; j >= 0; j--) {
        const t = this.#path[j]!;
        if (t.k === "M") return t.p;
      }
    }
    return null;
  }

  moveTo(x: number, y: number): void {
    this.#path.push({ k: "M", p: this.#point(x, y) });
  }

  lineTo(x: number, y: number): void {
    if (this.#last() === null) this.moveTo(x, y);
    else this.#path.push({ k: "L", p: this.#point(x, y) });
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    const start = this.#last();
    if (start === null) {
      this.moveTo(cpx, cpy);
      this.lineTo(x, y);
      return;
    }
    // In the picture's coordinates: a quadratic curve as a cubic one.
    const c = this.#point(cpx, cpy);
    const p = this.#point(x, y);
    this.#path.push({
      k: "C",
      c1: [
        start[0] + (2 / 3) * (c[0] - start[0]),
        start[1] + (2 / 3) * (c[1] - start[1]),
      ],
      c2: [p[0] + (2 / 3) * (c[0] - p[0]), p[1] + (2 / 3) * (c[1] - p[1])],
      p,
    });
  }

  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void {
    if (this.#last() === null) this.moveTo(cp1x, cp1y);
    this.#path.push({
      k: "C",
      c1: this.#point(cp1x, cp1y),
      c2: this.#point(cp2x, cp2y),
      p: this.#point(x, y),
    });
  }

  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise = false,
  ): void {
    this.ellipse(x, y, radius, radius, 0, startAngle, endAngle, counterclockwise);
  }

  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise = false,
  ): void {
    if (!(radiusX >= 0) || !(radiusY >= 0)) return;
    // The sweep as a canvas takes it.
    const tau = 2 * Math.PI;
    let sweep = endAngle - startAngle;
    if (!counterclockwise) {
      if (sweep >= tau) sweep = tau;
      else {
        sweep %= tau;
        if (sweep < 0) sweep += tau;
      }
    } else {
      if (sweep <= -tau) sweep = -tau;
      else {
        sweep %= tau;
        if (sweep > 0) sweep -= tau;
      }
    }
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const at = (angle: number): [number, number] => {
      const ex = radiusX * Math.cos(angle);
      const ey = radiusY * Math.sin(angle);
      return [x + ex * cos - ey * sin, y + ex * sin + ey * cos];
    };
    const tangent = (angle: number): [number, number] => {
      const dx = -radiusX * Math.sin(angle);
      const dy = radiusY * Math.cos(angle);
      return [dx * cos - dy * sin, dx * sin + dy * cos];
    };
    const [sx, sy] = at(startAngle);
    if (this.#last() === null) this.moveTo(sx, sy);
    else this.lineTo(sx, sy);
    const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
    const step = sweep / pieces;
    const k = (4 / 3) * Math.tan(step / 4);
    for (let i = 0; i < pieces; i++) {
      const a0 = startAngle + i * step;
      const a1 = a0 + step;
      const p0 = at(a0);
      const p1 = at(a1);
      const t0 = tangent(a0);
      const t1 = tangent(a1);
      this.bezierCurveTo(
        p0[0] + k * t0[0],
        p0[1] + k * t0[1],
        p1[0] - k * t1[0],
        p1[1] - k * t1[1],
        p1[0],
        p1[1],
      );
    }
  }

  closePath(): void {
    if (this.#path.length > 0) this.#path.push({ k: "Z" });
  }

  /** The path's data, its points through `m` (the picture's coordinates, or a stroke's). */
  #data(m: Matrix | null): string {
    const t = (p: [number, number]): string => {
      const q = m === null ? p : apply(m, p[0], p[1]);
      return `${n(q[0])} ${n(q[1])}`;
    };
    return this.#path
      .map((s) =>
        s.k === "Z"
          ? "Z"
          : s.k === "C"
            ? `C${t(s.c1)} ${t(s.c2)} ${t(s.p)}`
            : `${s.k}${t(s.p)}`,
      )
      .join("");
  }

  // --- Paint ----------------------------------------------------------------

  /**
   * A paint as SVG attributes for `fill` or `stroke`: the paint, and its own
   * opacity where a colour has one (`splitColor`).
   */
  #paintAs(attribute: "fill" | "stroke", paint: string | SvgGradient): string {
    if (typeof paint !== "string") return `${attribute}="${this.#paint(paint)}"`;
    const c = splitColor(paint);
    const opacity = c.alpha < 1 ? ` ${attribute}-opacity="${n(c.alpha)}"` : "";
    return `${attribute}="${esc(c.color)}"${opacity}`;
  }

  /** A paint as an SVG attribute value. */
  #paint(paint: string | SvgGradient): string {
    if (typeof paint === "string") return esc(paint);
    let id = this.#gradients.get(paint);
    if (id === undefined) {
      id = `g${this.#next++}`;
      this.#gradients.set(paint, id);
      // Gradients are given in the coordinates of the transform in force
      // when they are used; written here once, with that transform.
      const m = this.#state.matrix;
      const stops = paint.stops
        .map((s) => {
          const c = splitColor(s.color);
          const opacity = c.alpha < 1 ? ` stop-opacity="${n(c.alpha)}"` : "";
          return `<stop offset="${n(s.offset)}" stop-color="${esc(c.color)}"${opacity}/>`;
        })
        .join("");
      const transform = `gradientTransform="matrix(${m.map(n).join(" ")})"`;
      const c = paint.coords.map(n);
      this.#defs.push(
        paint.kind === "linear"
          ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${transform} x1="${c[0]}" y1="${c[1]}" x2="${c[2]}" y2="${c[3]}">${stops}</linearGradient>`
          : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" ${transform} fx="${c[0]}" fy="${c[1]}" fr="${c[2]}" cx="${c[3]}" cy="${c[4]}" r="${c[5]}">${stops}</radialGradient>`,
      );
    }
    return `url(#${id})`;
  }

  #opacity(): string {
    return this.#state.alpha < 1 ? ` opacity="${n(this.#state.alpha)}"` : "";
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient {
    return new SvgGradient("linear", [x0, y0, x1, y1]) as unknown as CanvasGradient;
  }

  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): CanvasGradient {
    return new SvgGradient("radial", [
      x0,
      y0,
      r0,
      x1,
      y1,
      r1,
    ]) as unknown as CanvasGradient;
  }

  fill(fillRule: CanvasFillRule = "nonzero"): void {
    if (this.#path.length === 0) return;
    const rule = fillRule === "evenodd" ? ` fill-rule="evenodd"` : "";
    this.#body.push(
      `<path d="${this.#data(null)}" ${this.#paintAs("fill", this.#state.fill)}${rule}${this.#opacity()}/>`,
    );
  }

  stroke(): void {
    if (this.#path.length === 0) return;
    const s = this.#state;
    const inverse = invert(s.matrix);
    if (inverse === null) return;
    const dash =
      s.dash.length > 0
        ? ` stroke-dasharray="${s.dash.map(n).join(" ")}"${s.dashOffset !== 0 ? ` stroke-dashoffset="${n(s.dashOffset)}"` : ""}`
        : "";
    this.#body.push(
      `<path d="${this.#data(inverse)}" transform="matrix(${s.matrix.map(n).join(" ")})" fill="none" ${this.#paintAs("stroke", s.stroke)} stroke-width="${n(s.lineWidth)}" stroke-linejoin="${s.lineJoin}" stroke-linecap="${s.lineCap}" stroke-miterlimit="${n(s.miterLimit)}"${dash}${this.#opacity()}/>`,
    );
  }

  clip(fillRule: CanvasFillRule = "nonzero"): void {
    const id = `c${this.#next++}`;
    const rule = fillRule === "evenodd" ? ` clip-rule="evenodd"` : "";
    this.#defs.push(
      `<clipPath id="${id}"><path d="${this.#data(null)}"${rule}/></clipPath>`,
    );
    this.#body.push(`<g clip-path="url(#${id})">`);
    this.#state.clips++;
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const path = this.#path;
    this.#path = [];
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
    this.fill();
    this.#path = path;
  }

  /** A canvas starts clear; the renderer clears it at the start of a frame. Nothing to write. */
  clearRect(): void {}

  // --- Text -----------------------------------------------------------------

  fillText(text: string, x: number, y: number): void {
    this.#text(text, x, y, this.#paintAs("fill", this.#state.fill));
  }

  strokeText(text: string, x: number, y: number): void {
    const s = this.#state;
    this.#text(
      text,
      x,
      y,
      // Only seen: what is read out and copied is the text over it.
      `aria-hidden="true" fill="none" ${this.#paintAs("stroke", s.stroke)} stroke-width="${n(s.lineWidth)}" stroke-linejoin="${s.lineJoin}"`,
    );
  }

  /** A line of text, with how it is painted. */
  #text(text: string, x: number, y: number, paint: string): void {
    if (text === "") return;
    const s = this.#state;
    const font = parseFont(s.font);
    this.#families.add(font.family);
    const anchor =
      s.textAlign === "center"
        ? "middle"
        : s.textAlign === "right" || s.textAlign === "end"
          ? "end"
          : "start";
    const baseline =
      s.textBaseline === "middle"
        ? "central"
        : s.textBaseline === "top" || s.textBaseline === "hanging"
          ? "hanging"
          : s.textBaseline === "bottom" || s.textBaseline === "ideographic"
            ? "text-after-edge"
            : "";
    const width = this.#textWidth?.(s.font, text) ?? null;
    const length =
      width !== null && width > 0
        ? ` textLength="${n(width)}" lengthAdjust="spacingAndGlyphs"`
        : "";
    this.#body.push(
      `<text x="${n(x)}" y="${n(y)}" transform="matrix(${s.matrix.map(n).join(" ")})" font-family="${esc(font.family)}" font-size="${n(font.size)}" font-weight="${esc(font.weight)}" font-style="${esc(font.style)}" ${paint}${anchor !== "start" ? ` text-anchor="${anchor}"` : ""}${baseline !== "" ? ` dominant-baseline="${baseline}"` : ""} xml:space="preserve"${length}${this.#opacity()}>${esc(text)}</text>`,
    );
  }

  /** The font families text was written in (as the CSS font strings name them). */
  get families(): ReadonlySet<string> {
    return this.#families;
  }

  // --- Images ---------------------------------------------------------------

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
  ): void {
    if (!(sw > 0 && sh > 0 && dw > 0 && dh > 0)) return;
    let id = this.#imageIds.get(image);
    if (id === undefined) {
      id = `i${this.#next++}`;
      this.#imageIds.set(image, id);
      this.#images.push({ source: image, id });
    }
    const size = sourceSize(image);
    const m = this.#state.matrix;
    // The transform on a group around the inner <svg>: SVG 1.1 has none on
    // <svg> itself, and WebKit ignores one there (found in F3-05).
    this.#body.push(
      `<g transform="matrix(${m.map(n).join(" ")})"${this.#opacity()}><svg x="${n(dx)}" y="${n(dy)}" width="${n(dw)}" height="${n(dh)}" viewBox="${n(sx)} ${n(sy)} ${n(sw)} ${n(sh)}" preserveAspectRatio="none" overflow="hidden"><use href="#${id}" width="${n(size.width)}" height="${n(size.height)}"/></svg></g>`,
    );
  }

  /**
   * The file's text. Images are encoded as PNG here; `fontFaces` is CSS put
   * in the file (the fonts the text is in, embedded).
   */
  async finish(
    options: { fontFaces?: string; background?: string | null } = {},
  ): Promise<string> {
    while (this.#stack.length > 0) this.restore();
    for (let i = 0; i < this.#state.clips; i++) this.#body.push("</g>");
    this.#state.clips = 0;
    const images: string[] = [];
    for (const image of this.#images) {
      const url = await pngDataUrl(image.source);
      const size = sourceSize(image.source);
      if (url !== null)
        images.push(
          `<image id="${image.id}" width="${n(size.width)}" height="${n(size.height)}" preserveAspectRatio="none" href="${url}"/>`,
        );
    }
    const style =
      options.fontFaces !== undefined && options.fontFaces !== ""
        ? `<style>${options.fontFaces}</style>`
        : "";
    const background =
      options.background !== undefined && options.background !== null
        ? `<rect width="100%" height="100%" fill="${esc(options.background)}"/>`
        : "";
    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">` +
      `<defs>${style}${images.join("")}${this.#defs.join("")}</defs>` +
      background +
      this.#body.join("") +
      `</svg>\n`
    );
  }
}

function sourceSize(image: CanvasImageSource): { width: number; height: number } {
  const s = image as {
    width?: unknown;
    height?: unknown;
    videoWidth?: unknown;
    videoHeight?: unknown;
  };
  const width =
    typeof s.videoWidth === "number" && s.videoWidth > 0 ? s.videoWidth : s.width;
  const height =
    typeof s.videoHeight === "number" && s.videoHeight > 0 ? s.videoHeight : s.height;
  return {
    width: typeof width === "number" ? width : 0,
    height: typeof height === "number" ? height : 0,
  };
}

/** An image's pixels as a PNG data URL; null where they cannot be read. */
async function pngDataUrl(image: CanvasImageSource): Promise<string | null> {
  const { width, height } = sourceSize(image);
  if (!(width > 0 && height > 0) || typeof OffscreenCanvas === "undefined") return null;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (ctx === null) return null;
    ctx.drawImage(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:image/png;base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}
