// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The DrawContext of docs/adr/0005 (section 3.3) over Canvas 2D. Element types
// draw in their local box; this object holds the box's matrix to device pixels
// (float64, relative to the camera), maps every point itself, clips large
// geometry before it reaches the canvas, picks image versions and draws text at
// its size on screen.

import type { Link, Rect } from "@galatsa/core";
import { isColorMatrix } from "@galatsa/extension-api";
import type {
  AssetDecoder,
  DecodedAsset,
  DetailLevel,
  Fill,
  DrawContext,
  ImageDrawOptions,
  ImageState,
  Label,
  MediaDrawn,
  MediaDrawRequest,
  Path,
  StrokeStyle,
  TextContent,
  TextDrawOptions,
  TextLayout,
  TextLayoutOptions,
  TextStyle,
} from "@galatsa/extension-api";
import type { MessageValues } from "@galatsa/i18n";
import type { CanvasState } from "./canvas.ts";
import type { DecodedCache } from "./decoded.ts";
import type { ImageCache } from "./images.ts";
import type { MediaFrames } from "./media.ts";
import type { OutlinePictures } from "./outlines.ts";
import { KeptPath, paintPath, RecordedPath } from "./path.ts";
import type { StoredLayouts } from "./stored-layout.ts";
import type { DomTextEngine } from "./text-dom.ts";
import {
  BAR_BELOW_PX,
  ladderSize,
  layoutText,
  RichTextLayout,
  type FontFamilies,
  type LayoutCache,
  type LayoutFragment,
  type Line,
  type TextMeasurer,
} from "./text.ts";
import { intersection, localBoundsOf, translate, type Matrix } from "./transform.ts";

/** The last stretch of each fragment drawn (CanvasDrawContext.#fit). */
const fits = new WeakMap<
  LayoutFragment,
  { readonly px: number; readonly ratio: number }
>();

/**
 * Text with a line round its letters is not stretched to the width of its layout
 * when it is this near (a share of it): a browser keeps the letters it has made
 * for one text for the next, but only in the same shape, and a line round a
 * letter takes it ten times as long to make as the letter. A hundred names on a
 * map took Firefox 30 ms in each frame of a flight, and 6 without.
 */
const SAME_WIDTH = 0.01;

/** The paths of `DrawContext.keptPath`, the last drawn first, for as long as their owners are there. */
const keptPaths = new WeakMap<object, { version: string; path: KeptPath }[]>();
/** The canvas and the thumbnails draw the same at sizes of their own, and the camera comes and goes. */
const PATHS_KEPT = 3;

/** Elements smaller than this many device pixels get detail "box". */
export const BOX_BELOW_PX = 4;
/** Where an underline stands, below the baseline, in font sizes. */
export const UNDERLINE_OFFSET = 0.1;
/** How thick an underline is, in font sizes. */
export const UNDERLINE_THICKNESS = 0.06;
/** Elements smaller than this many device pixels get detail "reduced". */
export const REDUCED_BELOW_PX = 16;

export function detailFor(devicePixels: number): DetailLevel {
  if (devicePixels < BOX_BELOW_PX) return "box";
  if (devicePixels < REDUCED_BELOW_PX) return "reduced";
  return "full";
}

/** What the context needs from the renderer, shared by all elements of a frame. */
export interface DrawEnvironment {
  readonly state: CanvasState;
  /** Visible device rectangle [x0, y0, x1, y1]. */
  readonly view: readonly number[];
  /**
   * The device rectangle of the whole picture, where `view` is a tile of a
   * larger one (`renderTile`): what element types are told is seen, so that
   * what they work out from it is the same in every tile. Left out: `view`.
   */
  readonly picture?: readonly number[];
  readonly images: ImageCache | null;
  /** What element types read from the bytes of assets. */
  readonly decoded?: DecodedCache | null;
  /** Natural pixel size of an image asset, if known. */
  imageSize(asset: string): { w: number; h: number } | undefined;
  readonly measurer: TextMeasurer;
  readonly families: FontFamilies;
  readonly layouts: LayoutCache;
  /** The lines round letters as pictures, for frames on screen; left out, each is drawn as it is. */
  readonly outlines?: OutlinePictures;
  /** Line breaking stored with texts, read (stored-layout.ts). */
  readonly stored: StoredLayouts;
  /** The browser's text layout, where there is a document (text-dom.ts). */
  readonly textEngine?: DomTextEngine | null;
  /**
   * Where drawn text links to (docs/adr/0057): each linked fragment drawn is
   * added, with the element whose drawing drew it. Left out, none are kept.
   */
  readonly links?: LinkArea[];
  /**
   * The videos and sounds played on this screen (docs/adr/0064); left out
   * where none are (pictures, thumbnails).
   */
  readonly media?: MediaFrames;
  t(label: Label, values?: MessageValues): string;
}

/**
 * A linked piece of drawn text: the rectangle (x, y, w, h) in the local
 * coordinates of `matrix`, which maps them to device pixels.
 */
export interface LinkArea {
  readonly owner: string;
  readonly link: Link;
  readonly matrix: Matrix;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Counters for one frame. */
export interface FrameCounters {
  fillText: number;
  textBars: number;
  images: number;
  /**
   * An image was drawn from another version than the right one, or not at all
   * yet; or data an element type draws from is not there (yet).
   */
  imagesIncomplete: boolean;
}

export class CanvasDrawContext implements DrawContext {
  readonly #env: DrawEnvironment;
  #matrix: Matrix;
  #scale: number;
  #detail: DetailLevel;
  /** True: the element's text is not drawn; a string: only that part of it (TextLayoutOptions.part). */
  #skipText: boolean | string = false;
  /** The layouts of the part left out, made or found in this element's drawing. */
  #skipped = new WeakSet<object>();
  #owner: string | undefined = undefined;
  readonly counters: FrameCounters;

  constructor(env: DrawEnvironment, counters: FrameCounters) {
    this.#env = env;
    this.counters = counters;
    this.#matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    this.#scale = 1;
    this.#detail = "full";
  }

  /** Prepares the context for the next element. */
  begin(
    matrix: Matrix,
    scale: number,
    detail: DetailLevel,
    skipText: boolean | string = false,
    owner?: string,
  ): void {
    this.#matrix = matrix;
    this.#scale = scale;
    this.#detail = detail;
    this.#skipText = skipText;
    if (typeof skipText === "string") this.#skipped = new WeakSet();
    this.#owner = owner;
  }

  get matrix(): Matrix {
    return this.#matrix;
  }

  get scale(): number {
    return this.#scale;
  }

  get detail(): DetailLevel {
    return this.#detail;
  }

  get view(): Rect {
    return this.#localView(0, this.#env.picture);
  }

  createPath(): Path {
    return new RecordedPath();
  }

  keptPath(owner: object, version: string, build: (path: Path) => void): Path {
    let paths = keptPaths.get(owner);
    if (paths === undefined) keptPaths.set(owner, (paths = []));
    const at = paths.findIndex((one) => one.version === version);
    const [kept] = at < 0 ? [] : paths.splice(at, 1);
    if (kept !== undefined) {
      paths.unshift(kept);
      return kept.path;
    }
    const path = new KeptPath();
    build(path);
    paths.unshift({ version, path });
    paths.length = Math.min(paths.length, PATHS_KEPT);
    return path;
  }

  fill(path: Path, fill: Fill, box?: Rect): void {
    if (!(path instanceof RecordedPath)) return;
    paintPath(
      this.#env.state,
      path,
      this.#matrix,
      box === undefined ? { kind: "fill", fill } : { kind: "fill", fill, box },
      this.#env.view,
    );
  }

  stroke(path: Path, style: StrokeStyle): void {
    if (!(path instanceof RecordedPath) || !(style.width > 0)) return;
    paintPath(
      this.#env.state,
      path,
      this.#matrix,
      { kind: "stroke", style },
      this.#env.view,
    );
  }

  withOpacity(alpha: number, draw: () => void): void {
    const state = this.#env.state;
    const before = state.alpha;
    const a = Math.min(1, Math.max(0, alpha));
    if (a === 0) return;
    state.setAlpha(before * a);
    try {
      draw();
    } finally {
      state.setAlpha(before);
    }
  }

  withClip(path: Path, draw: () => void): void {
    if (!(path instanceof RecordedPath)) return;
    const state = this.#env.state;
    state.save();
    try {
      // A clip path entirely outside the view leaves nothing to draw.
      if (paintPath(state, path, this.#matrix, { kind: "clip" }, this.#env.view)) draw();
    } finally {
      state.restore();
    }
  }

  withOffset(x: number, y: number, draw: () => void): void {
    const before = this.#matrix;
    this.#matrix = translate(before, x, y);
    try {
      draw();
    } finally {
      this.#matrix = before;
    }
  }

  /** The visible device rectangle, or another, in the current local coordinates. */
  #localView(margin: number, v = this.#env.view): Rect {
    return localBoundsOf(this.#matrix, {
      x: v[0]! - margin,
      y: v[1]! - margin,
      w: v[2]! - v[0]! + 2 * margin,
      h: v[3]! - v[1]! + 2 * margin,
    });
  }

  drawImage(asset: string, dest: Rect, options?: ImageDrawOptions): ImageState {
    const env = this.#env;
    if (!env.images || !(dest.w > 0) || !(dest.h > 0)) return "missing";
    const natural = env.imageSize(asset);
    const crop = options?.crop;
    // Width the whole image would have on screen at the larger of the two
    // scales (a squeezed image needs the version its taller side asks for).
    const naturalW = natural?.w ?? 0;
    const naturalH = natural?.h ?? 0;
    const shownW = dest.w * this.#scale;
    const shownH = dest.h * this.#scale;
    const pixels =
      naturalW > 0 && naturalH > 0
        ? Math.max(shownW / (crop?.w ?? naturalW), shownH / (crop?.h ?? naturalH)) *
          naturalW
        : shownW;
    const matrix = options?.colorMatrix;
    const picked = env.images.pick(
      asset,
      pixels,
      matrix !== undefined && isColorMatrix(matrix) ? matrix : undefined,
    );
    this.counters.images++;
    if (picked.state !== "drawn") {
      this.counters.imagesIncomplete = true;
      return picked.state;
    }
    if (!picked.exact) this.counters.imagesIncomplete = true;
    const d = picked.decoded;
    // The part of the image to show, in the decoded version's pixels.
    const fx = naturalW > 0 ? d.width / naturalW : 1;
    const fy = natural && natural.h > 0 ? d.height / natural.h : 1;
    const src = crop
      ? { x: crop.x * fx, y: crop.y * fy, w: crop.w * fx, h: crop.h * fy }
      : { x: 0, y: 0, w: d.width, h: d.height };
    // Only the part of the destination that can be seen, so the canvas never
    // gets a large rectangle at deep zoom.
    const visible = intersection(dest, this.#localView(2));
    if (!visible || !(visible.w > 0) || !(visible.h > 0)) return "drawn";
    const sx = src.x + ((visible.x - dest.x) / dest.w) * src.w;
    const sy = src.y + ((visible.y - dest.y) / dest.h) * src.h;
    const sw = (visible.w / dest.w) * src.w;
    const sh = (visible.h / dest.h) * src.h;
    if (!(sw > 0) || !(sh > 0)) return "drawn";
    const m = translate(this.#matrix, visible.x, visible.y);
    env.state.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    env.state.ctx.drawImage(d.image, sx, sy, sw, sh, 0, 0, visible.w, visible.h);
    return "drawn";
  }

  decoded<T>(asset: string, decoder: AssetDecoder<T>): DecodedAsset<T> {
    const read = this.#env.decoded?.get(asset, decoder) ?? { state: "missing" };
    if (read.state !== "ready") this.counters.imagesIncomplete = true;
    return read;
  }

  drawMedia(media: MediaDrawRequest, dest: Rect): MediaDrawn | undefined {
    const env = this.#env;
    if (env.media === undefined || this.#owner === undefined) return undefined;
    const f = env.media.frame(this.#owner, media);
    if (f.image === null || !(dest.w > 0) || !(dest.h > 0) || !(f.width > 0))
      return { state: f.state, picture: false };
    // Only the part of the destination that can be seen, as for images.
    const visible = intersection(dest, this.#localView(2));
    if (!visible || !(visible.w > 0) || !(visible.h > 0))
      return { state: f.state, picture: true };
    const sx = ((visible.x - dest.x) / dest.w) * f.width;
    const sy = ((visible.y - dest.y) / dest.h) * f.height;
    const sw = (visible.w / dest.w) * f.width;
    const sh = (visible.h / dest.h) * f.height;
    if (!(sw > 0) || !(sh > 0)) return { state: f.state, picture: true };
    const m = translate(this.#matrix, visible.x, visible.y);
    env.state.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    try {
      env.state.ctx.drawImage(f.image, sx, sy, sw, sh, 0, 0, visible.w, visible.h);
    } catch {
      // A picture the browser will not draw yet: the still picture stays.
      return { state: f.state, picture: false };
    }
    return { state: f.state, picture: true };
  }

  layoutText(
    content: TextContent,
    style: TextStyle,
    width: number,
    options?: TextLayoutOptions,
  ): TextLayout {
    const env = this.#env;
    if (!(style.fontSize > 0) || !Number.isFinite(style.fontSize))
      return new RichTextLayout({
        lines: [],
        width,
        height: 0,
        fontSize: 0,
        color: style.color,
      });
    // Layouts are kept for each part of an element apart (a table's cells).
    const part = options?.part;
    const owner =
      this.#owner === undefined || part === undefined
        ? this.#owner
        : partOwner(this.#owner, part);
    const skip =
      this.#skipText === true ||
      (typeof this.#skipText === "string" && this.#skipText === part);
    // The element's text is being edited, so the canvas does not draw it:
    // its last layout stands in, and nothing is laid out for each key.
    if (skip && owner !== undefined) {
      const last = env.layouts.last(owner);
      if (last !== undefined) return this.#leftOut(last);
    }
    // Drawn by the line breaking stored with the text where it is for this
    // text, the same in every engine, and without laying anything out
    // (docs/adr/0032-same-text-everywhere.md).
    const stored = env.stored.get(options?.stored, content, style, width);
    if (stored !== null) {
      if (owner !== undefined) env.layouts.drawn(owner, stored);
      return skip ? this.#leftOut(stored) : stored;
    }
    const layout = env.layouts.get(
      content,
      style,
      width,
      () =>
        env.textEngine
          ? env.textEngine.layout(content, style, width)
          : layoutText(env.measurer, env.families, content, style, width),
      owner,
    );
    return skip ? this.#leftOut(layout) : layout;
  }

  /** A layout of the part being edited, which drawText leaves out. */
  #leftOut(layout: RichTextLayout): RichTextLayout {
    if (typeof this.#skipText === "string") this.#skipped.add(layout);
    return layout;
  }

  drawText(layout: TextLayout, x: number, y: number, options?: TextDrawOptions): void {
    if (!(layout instanceof RichTextLayout) || layout.lineCount === 0) return;
    // The element's text is being edited in place: the editing element shows it.
    if (this.#skipText === true || this.#skipped.has(layout)) return;
    const env = this.#env;
    const state = env.state;
    const ctx = state.ctx;
    const times = options?.scale ?? 1;
    if (!(times > 0) || !Number.isFinite(times)) return;
    const at = translate(this.#matrix, x, y);
    const m: Matrix =
      times === 1
        ? at
        : { ...at, a: at.a * times, b: at.b * times, c: at.c * times, d: at.d * times };
    const s = this.#scale * times;
    // Paragraphs of their own style have lines of their own size
    // (docs/adr/0057): the largest decides whether the text is read at all.
    let largest = 0;
    for (const line of layout.lines) largest = Math.max(largest, line.fontSize);
    const fontPx = (largest > 0 ? largest : layout.fontSize) * s;
    if (fontPx < BAR_BELOW_PX) {
      this.#drawBars(layout, m);
      return;
    }
    // Lines that can be seen.
    const before = this.#matrix;
    this.#matrix = m;
    const view = this.#localView(fontPx);
    this.#matrix = before;
    // A font from the ladder; the rest of the scale goes into the matrix.
    let sizedFor = 0;
    let drawPx = 0;
    let k = 1;
    let cos = 0;
    let sin = 0;
    let lineColor: string | null = null;
    const sized = (px: number): void => {
      sizedFor = px;
      drawPx = ladderSize(px);
      k = px / drawPx;
      cos = (m.a / s) * k;
      sin = (m.b / s) * k;
    };
    const links = env.links;
    const owner = this.#owner;
    // The line round the letters comes under all of them, so that it covers
    // no letter beside its own.
    const outline =
      options?.outline !== undefined && options.outline.width > 0
        ? options.outline
        : null;
    let isUnder = outline !== null;
    const draw = (f: LayoutFragment, line: Line): void => {
      const baseline = line.baseline;
      if (f.x > view.x + view.w || f.x + f.width < view.x) return;
      if (f.link !== null && links !== undefined && owner !== undefined && !isUnder)
        links.push({
          owner,
          link: f.link,
          matrix: m,
          x: f.x,
          y: line.top,
          w: f.width,
          h: line.height,
        });
      state.font(`${f.prefix}${drawPx}px ${f.family}`);
      const ratio = this.#fit(f, drawPx, s, k);
      const fit = outline !== null && Math.abs(ratio - 1) < SAME_WIDTH ? 1 : ratio;
      if (isUnder) {
        const picture = env.outlines?.get({
          text: f.text,
          prefix: f.prefix,
          family: f.family,
          px: sizedFor,
          color: state.color(outline!.color),
          line: (outline!.width * this.#scale) / sizedFor,
        });
        if (picture !== undefined && picture !== null) {
          // As wide as the letters are drawn over it, and as large.
          const wide = (f.width * s * fit) / ratio / picture.advance;
          const high = sizedFor / picture.px;
          state.transform(
            (m.a / s) * wide,
            (m.b / s) * wide,
            -(m.b / s) * high,
            (m.a / s) * high,
            m.a * f.x + m.c * baseline + m.e,
            m.b * f.x + m.d * baseline + m.f,
          );
          const { image, width, height, left, top } = picture;
          ctx.drawImage(image, 0, 0, width, height, -left, -top, width, height);
          return;
        }
        state.stroke(outline!.color);
        state.lineWidth((outline!.width * this.#scale) / k);
      } else state.fill(f.color ?? lineColor ?? layout.color);
      state.transform(
        cos * fit,
        sin * fit,
        -sin,
        cos,
        m.a * f.x + m.c * baseline + m.e,
        m.b * f.x + m.d * baseline + m.f,
      );
      if (isUnder) {
        ctx.strokeText(f.text, 0, 0);
        return;
      }
      ctx.fillText(f.text, 0, 0);
      this.counters.fillText++;
      // A line under it, a little below the baseline, as wide as the
      // fragment is laid out: through the canvas's own rectangle, so the
      // exports (SVG, PDF) draw it too. One device pixel at the least.
      if (f.underline)
        ctx.fillRect(
          0,
          drawPx * UNDERLINE_OFFSET,
          (f.width * s) / (k * fit),
          Math.max(drawPx * UNDERLINE_THICKNESS, 1 / k),
        );
    };
    // Each fragment in its own size: its paragraph's, or its characters'
    // own (docs/adr/0070-character-sizes.md).
    const drawSized = (f: LayoutFragment, line: Line): void => {
      const px = f.fontSize * s;
      if (px < BAR_BELOW_PX) {
        // Too small to read beside larger text: a bar where it is.
        if (isUnder) return;
        if (f.x > view.x + view.w || f.x + f.width < view.x) return;
        this.#drawFragmentBar(f, line, m, f.color ?? lineColor ?? layout.color);
        return;
      }
      if (px !== sizedFor) sized(px);
      draw(f, line);
    };
    const drawLines = (): void => {
      for (const line of layout.lines) {
        if (line.top > view.y + view.h || line.top + line.height < view.y) continue;
        const px = line.fontSize * s;
        lineColor = line.color;
        if (px < BAR_BELOW_PX) {
          // Too small to read beside larger lines: a bar where it is.
          if (!isUnder) this.#drawLineBar(line, m, line.color ?? layout.color);
          continue;
        }
        if (line.marker) drawSized(line.marker, line);
        for (const f of line.fragments) drawSized(f, line);
      }
    };
    if (isUnder) {
      // Round, or the sharp corners of letters stand out as thorns. A path
      // sets its own when it is drawn.
      ctx.lineJoin = "round";
      drawLines();
      isUnder = false;
    }
    drawLines();
  }

  /** A fragment too small to read, on a line that is not: a faint bar. */
  #drawFragmentBar(f: LayoutFragment, line: Line, m: Matrix, color: string): void {
    if (!(f.width > 0)) return;
    const state = this.#env.state;
    this.counters.textBars++;
    state.fill(color);
    state.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    const alpha = state.alpha;
    state.setAlpha(alpha * 0.35);
    state.ctx.fillRect(f.x, line.baseline - f.fontSize * 0.6, f.width, f.fontSize * 0.48);
    state.setAlpha(alpha);
  }

  /** One line too small to read, among lines that are not: a faint bar. */
  #drawLineBar(line: Line, m: Matrix, color: string): void {
    if (!(line.width > 0)) return;
    const state = this.#env.state;
    this.counters.textBars++;
    state.fill(color);
    state.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    const alpha = state.alpha;
    state.setAlpha(alpha * 0.35);
    state.ctx.fillRect(
      line.x,
      line.top + line.height * 0.3,
      line.width,
      line.height * 0.4,
    );
    state.setAlpha(alpha);
  }

  /**
   * How much wider a fragment must be drawn than the canvas sets it at
   * `drawPx`, so that it is as wide as the layout says. The canvas's glyph
   * advances at a small size are hinted and differ from the layout's (made at
   * the reference size), most at small sizes; stretching the fragment by that
   * keeps every fragment where the editing element shows it. Remembered per
   * fragment for the last font size.
   */
  #fit(f: LayoutFragment, drawPx: number, s: number, k: number): number {
    const known = fits.get(f);
    if (known !== undefined && known.px === drawPx) return known.ratio;
    const ctx = this.#env.state.ctx as Partial<{
      measureText(t: string): { width: number };
    }>;
    let ratio = 1;
    if (typeof ctx.measureText === "function" && f.width > 0) {
      // measureText is at drawPx (the font just set); the matrix scales it by k.
      const drawn = ctx.measureText(f.text).width * k;
      if (drawn > 0) ratio = (f.width * s) / drawn;
    }
    if (!(ratio > 0.5 && ratio < 2)) ratio = 1;
    fits.set(f, { px: drawPx, ratio });
    return ratio;
  }

  /** Text too small to read: bars where the lines are, or one faint block. */
  #drawBars(layout: RichTextLayout, m: Matrix): void {
    const state = this.#env.state;
    const ctx = state.ctx;
    const s = this.#scale;
    this.counters.textBars++;
    state.fill(layout.color);
    state.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    const alpha = state.alpha;
    let lh = 0;
    for (const line of layout.lines) lh = Math.max(lh, line.height);
    if (lh * s < 2) {
      let left = Infinity;
      let right = -Infinity;
      for (const line of layout.lines) {
        if (line.width <= 0) continue;
        left = Math.min(left, line.x);
        right = Math.max(right, line.x + line.width);
      }
      if (right > left) {
        state.setAlpha(alpha * 0.2);
        ctx.fillRect(left, 0, right - left, layout.height);
      }
    } else {
      state.setAlpha(alpha * 0.35);
      for (const line of layout.lines)
        if (line.width > 0) {
          if (line.color !== null) state.fill(line.color);
          else state.fill(layout.color);
          ctx.fillRect(
            line.x,
            line.top + line.height * 0.3,
            line.width,
            line.height * 0.4,
          );
        }
    }
    state.setAlpha(alpha);
  }

  t(label: Label, values?: MessageValues): string {
    return this.#env.t(label, values);
  }
}

/** The owner of a part's layouts in the layout cache: the element's id and the part. */
export function partOwner(id: string, part: string): string {
  return `${id}#${part}`;
}
