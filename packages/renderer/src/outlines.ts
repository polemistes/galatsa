// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Pictures of the lines round letters (`TextDrawOptions.outline`), for frames on
// screen (docs/adr/0080-names-on-a-map.md). A browser makes such a line anew for
// each size, and while the camera zooms each frame is another size: the hundred
// names of a map took Firefox 30 ms a frame. Here the line is drawn once a little
// too large, and that picture is what is drawn while the size goes down to half.
// The letters are never drawn from a picture: only what is under them is, in the
// colour of the ground, and nobody sees that its edge is a little softer.
//
// What a line looks like depends on its size alone, not on what was drawn before
// it, so the same view is always the same picture. Pictures and exports are drawn
// without this, with the line as the browser makes it.

import type { Canvas2D } from "./canvas.ts";

/** Letters larger than this, in device pixels, have their line drawn: few are on screen at once, and their pictures are large. */
const LARGEST_PX = 64;
/** How much the pictures may take, in bytes; those drawn the longest ago go first. */
const KEPT_BYTES = 48 * 2 ** 20;
/** From the baseline up and down, in font sizes: room for every letter with its accents. */
const ABOVE = 1.15;
const BELOW = 0.4;
/** How far a slanted letter may reach beyond its text, in font sizes. */
const BESIDE = 0.25;

/** The line round a text, at a font size of `px`. */
export interface OutlinePicture {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  /** Where in it the text starts, on its baseline. */
  readonly left: number;
  readonly top: number;
  /** The font size it is drawn at, and how wide the text is there. */
  readonly px: number;
  readonly advance: number;
}

/** A text to draw a line round. */
export interface Outlined {
  readonly text: string;
  /** The CSS font before and after its size. */
  readonly prefix: string;
  readonly family: string;
  /** How large the text is, in device pixels. */
  readonly px: number;
  readonly color: string;
  /** How wide the line is, in the size of the font. */
  readonly line: number;
}

/** A number from 0 up to 1 that is the text's own. */
function phaseOf(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return ((hash >>> 0) % 64) / 64;
}

/**
 * The size a picture is made at for text of `px`: from `px` up to twice as large.
 * Each text has steps of its own, or a hundred names would come to the next step
 * in the same frame.
 */
export function pictureStep(text: string, px: number): number {
  const phase = phaseOf(text);
  return 2 ** (Math.ceil(Math.log2(px) - phase) + phase);
}

type Context = Canvas2D & { measureText(text: string): { width: number } };

/** The context of a canvas, with letters as wide as the renderer has them (`CanvasState.reset`). */
function context(canvas: OffscreenCanvas): Context | null {
  const ctx = canvas.getContext("2d") as Context | null;
  if (ctx !== null && "textRendering" in ctx) ctx.textRendering = "geometricPrecision";
  return ctx;
}

export class OutlinePictures {
  /** Those drawn the longest ago first. */
  readonly #kept = new Map<string, OutlinePicture>();
  readonly #isReady: (font: string, text: string) => boolean;
  #measure: Context | null = null;
  #bytes = 0;

  /** `isReady`: whether the page has the letters of a text in a font (a CSS font). */
  constructor(isReady: (font: string, text: string) => boolean) {
    this.#isReady = isReady;
  }

  /** The line round a text to draw it with, or null where it must be drawn as it is. */
  get(of: Outlined): OutlinePicture | null {
    if (!(of.px <= LARGEST_PX) || of.text === "") return null;
    const step = pictureStep(of.text, of.px);
    const key = `${step.toFixed(2)} ${of.line.toFixed(3)} ${of.color} ${of.prefix}${of.family} ${of.text}`;
    const known = this.#kept.get(key);
    if (known !== undefined) {
      this.#kept.delete(key);
      this.#kept.set(key, known);
      return known;
    }
    const made = this.#make(of, step);
    if (made === null) return null;
    this.#kept.set(key, made);
    this.#bytes += bytesOf(made);
    for (const [old, picture] of this.#kept) {
      if (this.#bytes <= KEPT_BYTES || picture === made) break;
      this.#kept.delete(old);
      this.#drop(picture);
    }
    return made;
  }

  /** How many pictures are kept, and what they take (for tests of its memory). */
  get size(): { readonly pictures: number; readonly bytes: number } {
    return { pictures: this.#kept.size, bytes: this.#bytes };
  }

  clear(): void {
    for (const picture of this.#kept.values()) this.#drop(picture);
    this.#kept.clear();
  }

  #drop(picture: OutlinePicture): void {
    this.#bytes -= bytesOf(picture);
    (picture.image as Partial<ImageBitmap>).close?.();
  }

  #make(
    { text, prefix, family, color, line }: Outlined,
    px: number,
  ): OutlinePicture | null {
    // Only where the page can draw apart from the document: else the line is
    // drawn as it is, which is as right and only slower.
    if (typeof OffscreenCanvas !== "function") return null;
    const font = `${prefix}${px}px ${family}`;
    // Not in the letters that stand in until the font has come.
    if (!this.#isReady(font, text)) return null;
    const measure = (this.#measure ??= context(new OffscreenCanvas(1, 1)));
    if (measure === null) return null;
    measure.font = font;
    const advance = measure.measureText(text).width;
    if (!(advance > 0)) return null;
    const pad = Math.ceil((line * px) / 2) + 2;
    const left = Math.ceil(BESIDE * px) + pad;
    const top = Math.ceil(ABOVE * px) + pad;
    const width = Math.ceil(advance) + 2 * left;
    const height = top + Math.ceil(BELOW * px) + pad;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = context(canvas);
    if (ctx === null) return null;
    ctx.font = font;
    ctx.lineJoin = "round";
    ctx.lineWidth = line * px;
    ctx.strokeStyle = color;
    ctx.strokeText(text, left, top);
    const image = canvas.transferToImageBitmap();
    return { image, width, height, left, top, px, advance };
  }
}

const bytesOf = ({ width, height }: OutlinePicture): number => 4 * width * height;
