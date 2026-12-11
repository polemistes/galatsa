// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text layout: rich text broken into lines once per text box, at a reference
// size, and drawn with fillText at its size on screen. See docs/adr/0004 and
// docs/adr/0011-text.md.
//
// Two layout engines give the same structure (RichTextLayout):
//
// - The browser's (text-dom.ts): the text is laid out in a hidden element at
//   REFERENCE_SIZE, and the lines, their baselines and where each run starts
//   are read from it. The in-place editing element is the same element,
//   scaled, so editing shows the same line breaks. Used wherever there is a
//   document.
// - A simple one, here, for environments without a document (tests,
//   workers): widths measured at REFERENCE_SIZE and scaled, lines broken at
//   spaces and tabs, a word wider than the box between grapheme clusters.
//
// Drawing: the font is set from a ladder of sizes (FONT_STEPS per octave) and
// the rest of the scale goes into the canvas matrix. The glyphs are still
// rasterised at their final size on screen, but the canvas sees only a few
// distinct font strings, however the zoom changes. A new font size on every
// frame was the slow drawing path in WebKitGTK (docs/adr/0004).

import type { Link } from "@galatsa/core";
import type { TextContent, TextLayout, TextStyle } from "@galatsa/extension-api";
import { BUNDLED_FAMILIES, cssFamily, type FontFamilies } from "./fonts.ts";
import {
  contentString,
  fontPrefix,
  fragmentRanges,
  lineSize,
  lineText,
  LIST_GAP_EM,
  LIST_INDENT_EM,
  paragraphsKey,
  paragraphStyle,
  parseRichText,
  runSize,
} from "./rich-text.ts";

export type { FontFamilies } from "./fonts.ts";

/**
 * Font size, in pixels, at which text is laid out. Large, because Chromium
 * lays text out with glyph advances rounded to whole pixels: at 100 pixels a
 * line came out 0.3 % wider than the font says, which zoomed in moved glyphs
 * of the editing element several pixels from the drawn ones (measured
 * 2026-11-27, docs/adr/0011-text.md). At 1,000 pixels the rounding is a
 * tenth of that.
 */
export const REFERENCE_SIZE = 1000;
/** Distinct font sizes per doubling of size that the canvas is given. */
export const FONT_STEPS = 4;
/** Text whose font is smaller than this many device pixels is drawn as bars. */
export const BAR_BELOW_PX = 4;
/** Largest font size given to the canvas; larger text is scaled by the matrix. */
const MAX_FONT_PX = 1024;
/** Line height when the style gives none, as a multiple of the font size. */
export const DEFAULT_LINE_HEIGHT = 1.2;

/** Measures text widths. The renderer uses the canvas; tests use an estimate. */
export interface TextMeasurer {
  /** Width of `text` in `font` (a CSS font string at REFERENCE_SIZE), in pixels. */
  width(font: string, text: string): number;
}

/** A measurer over a 2D context's measureText. */
export function canvasMeasurer(ctx: {
  font: string;
  measureText(text: string): { width: number };
}): TextMeasurer {
  let current = "";
  return {
    width(font, text) {
      if (font !== current) {
        ctx.font = font;
        current = font;
      }
      return ctx.measureText(text).width;
    },
  };
}

/** An estimate for environments without a canvas: 0.55 em per character. */
export const estimateMeasurer: TextMeasurer = {
  width(font, text) {
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? REFERENCE_SIZE);
    return [...text].length * size * 0.55;
  },
};

/** The default family map: the bundled fonts. */
export const DEFAULT_FAMILIES: Readonly<Record<string, string>> = BUNDLED_FAMILIES;

/** Text drawn in one font and colour, on one line. */
export interface LayoutFragment {
  readonly text: string;
  /** Left edge from the layout's left edge, in world units. */
  readonly x: number;
  /** Advance width, in world units. */
  readonly width: number;
  /** Start of the CSS font string: style and weight ("italic 700 "). */
  readonly prefix: string;
  /** End of the CSS font string: the family. */
  readonly family: string;
  /**
   * Its font size, in world units: its paragraph's, or its characters' own
   * (docs/adr/next-character-sizes.md).
   */
  readonly fontSize: number;
  /**
   * The run's own colour, or null for the layout's (the style's): so a
   * layout serves a style in another colour unchanged (docs/adr/0023).
   */
  readonly color: string | null;
  /** Drawn with a line under it (the run is underlined). */
  readonly underline: boolean;
  /** Where the run links to (docs/adr/0057), or null. */
  readonly link: Link | null;
}

/** One laid-out line. */
export interface Line {
  /** Index of its first character in the content (UTF-16 code units). */
  readonly start: number;
  /** Top of the line box, from the layout's top, in world units. */
  readonly top: number;
  readonly height: number;
  /** Baseline, from the layout's top, in world units. */
  readonly baseline: number;
  /** The visible text's left and right edges (trailing spaces left out). */
  readonly x: number;
  readonly width: number;
  readonly fragments: readonly LayoutFragment[];
  /** A list marker drawn left of the line, on a paragraph's first line. */
  readonly marker: LayoutFragment | null;
  /** The line's characters, fragments joined (for tests and accessibility). */
  readonly text: string;
  /**
   * The font size of its largest characters, in world units: its
   * paragraph's style's (the layout's, or its paragraph's own,
   * `TextStyle.paragraphs`, docs/adr/0057), or larger or smaller where its
   * characters have a size of their own (docs/adr/next-character-sizes.md).
   */
  readonly fontSize: number;
  /**
   * The colour of its paragraph's own style, or null for the layout's (a
   * paragraph in the text's style): fragments without a colour of their
   * own, and the list marker, are drawn in it.
   */
  readonly color: string | null;
}

/** The renderer's text layout. Element types see only the TextLayout fields. */
export class RichTextLayout implements TextLayout {
  readonly width: number;
  readonly height: number;
  readonly lineCount: number;
  readonly lines: readonly Line[];
  readonly fontSize: number;
  readonly color: string;
  /** Laid out before its fonts had loaded; not kept, redone when they come. */
  readonly provisional: boolean;
  /** Read from the line breaking stored with the text (stored-layout.ts). */
  readonly stored: boolean;

  constructor(fields: {
    lines: readonly Line[];
    width: number;
    height: number;
    fontSize: number;
    color: string;
    provisional?: boolean;
    stored?: boolean;
  }) {
    this.lines = fields.lines;
    this.lineCount = fields.lines.length;
    this.width = fields.width;
    this.height = fields.height;
    this.fontSize = fields.fontSize;
    this.color = fields.color;
    this.provisional = fields.provisional ?? false;
    this.stored = fields.stored ?? false;
  }

  /** The same lines in another colour where runs have none of their own. */
  withColor(color: string): RichTextLayout {
    if (color === this.color) return this;
    return new RichTextLayout({
      lines: this.lines,
      width: this.width,
      height: this.height,
      fontSize: this.fontSize,
      color,
      provisional: this.provisional,
      stored: this.stored,
    });
  }
}

/** Plain text of text content (rich text runs joined, embeds as U+FFFC). */
export function plainText(content: TextContent): string {
  return contentString(content);
}

/** Line height of a style, in world units. */
export function lineHeightOf(style: TextStyle): number {
  const k = style.lineHeight;
  return (
    style.fontSize *
    (k !== undefined && Number.isFinite(k) && k > 0 ? k : DEFAULT_LINE_HEIGHT)
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A piece of a paragraph with one style, as the simple engine handles it. */
interface Piece {
  readonly text: string;
  readonly prefix: string;
  /** Its font size, in world units. */
  readonly size: number;
  readonly color: string | null;
  /** Index of its first character in the content. */
  readonly index: number;
}

/**
 * Lays text out without a document: widths from `measurer` at REFERENCE_SIZE,
 * scaled; lines broken at spaces and tabs. Pure apart from measuring.
 */
export function layoutText(
  measurer: TextMeasurer,
  families: FontFamilies,
  content: TextContent,
  style: TextStyle,
  boxWidth: number,
): RichTextLayout {
  const rich = parseRichText(content);
  const cache = new Map<string, number>();
  const lines: Line[] = [];
  let y = 0;
  for (const paragraph of rich.paragraphs) {
    // The paragraph's own style, where it names one (docs/adr/0057).
    const ps = paragraphStyle(style, paragraph);
    const family = cssFamily(families, ps.fontFamily);
    const lh = lineHeightOf(ps);
    // Baseline: half the leading above an ascent of about 0.8 em.
    const baselineIn = (lh - ps.fontSize) / 2 + ps.fontSize * 0.8;
    // A paragraph of its own style has that style's colour (not the
    // layout's, which `withColor` changes for the text's own paragraphs).
    const lineColor = ps === style ? null : ps.color;
    // Width at a font size: measured at the reference size and scaled.
    const w = (prefix: string, size: number, s: string): number => {
      if (s.length === 0) return 0;
      const key = `${prefix}|${family}|${size}|${s}`;
      let v = cache.get(key);
      if (v === undefined) {
        v =
          measurer.width(`${prefix}${REFERENCE_SIZE}px ${family}`, s) *
          (size / REFERENCE_SIZE);
        cache.set(key, v);
      }
      return v;
    };
    const indent = paragraph.list ? LIST_INDENT_EM * ps.fontSize : 0;
    const width = Math.max(0, boxWidth - indent);
    // Words with their style pieces; a word may span runs.
    type Word = { pieces: Piece[]; space: Piece[]; width: number; spaceWidth: number };
    const words: Word[] = [];
    let word: Word = { pieces: [], space: [], width: 0, spaceWidth: 0 };
    let at = paragraph.start;
    for (const run of paragraph.runs) {
      const prefix = fontPrefix(ps, run);
      const size = runSize(ps.fontSize, run);
      const color = run.color;
      for (const part of run.text.match(/[^ \t]+|[ \t]+/g) ?? []) {
        const isSpace = /^[ \t]/.test(part);
        if (!isSpace && word.space.length > 0) {
          words.push(word);
          word = { pieces: [], space: [], width: 0, spaceWidth: 0 };
        }
        const piece = { text: part, prefix, size, color, index: at };
        at += part.length;
        if (isSpace) {
          word.space.push(piece);
          word.spaceWidth += w(prefix, size, part);
        } else {
          word.pieces.push(piece);
          word.width += w(prefix, size, part);
        }
      }
    }
    if (word.pieces.length > 0 || word.space.length > 0 || words.length === 0)
      words.push(word);
    // Fill lines.
    type Pending = { pieces: Piece[]; width: number; trailing: number };
    const rows: Pending[] = [];
    let row: Pending = { pieces: [], width: 0, trailing: 0 };
    const flush = (): void => {
      rows.push(row);
      row = { pieces: [], width: 0, trailing: 0 };
    };
    for (const wd of words) {
      if (row.pieces.length > 0 && row.width + row.trailing + wd.width > width) flush();
      if (row.pieces.length === 0 && wd.width > width && wd.pieces.length > 0) {
        // Wider than the box on its own: break between grapheme clusters.
        for (const piece of wd.pieces) {
          let chunk = "";
          let from = 0;
          for (const { segment, index } of graphemes.segment(piece.text)) {
            const next = chunk + segment;
            if (
              row.width + w(piece.prefix, piece.size, next) > width &&
              (chunk !== "" || row.pieces.length > 0)
            ) {
              if (chunk !== "") {
                row.pieces.push({ ...piece, text: chunk, index: piece.index + from });
                row.width += w(piece.prefix, piece.size, chunk);
              }
              flush();
              chunk = segment;
              from = index;
            } else chunk = next;
          }
          if (chunk !== "") {
            row.pieces.push({ ...piece, text: chunk, index: piece.index + from });
            row.width += w(piece.prefix, piece.size, chunk);
          }
        }
      } else {
        row.width += row.trailing + wd.width;
        row.pieces.push(...wd.pieces);
        row.trailing = 0;
      }
      row.pieces.push(...wd.space);
      row.trailing += wd.spaceWidth;
    }
    flush();
    const starts = rows.map((r) => r.pieces[0]?.index ?? paragraph.start);
    const end = paragraph.start + paragraph.length;
    const prefixes = paragraph.runs.map((run) => fontPrefix(ps, run));
    const sizes = paragraph.runs.map((run) => runSize(ps.fontSize, run));
    // Width of the line's characters from `start` up to `at`, run by run.
    const advance = (start: number, at: number): number => {
      let sum = 0;
      let runStart = paragraph.start;
      paragraph.runs.forEach((run, k) => {
        const from = Math.max(start, runStart);
        const to = Math.min(at, runStart + run.text.length);
        if (to > from)
          sum += w(
            prefixes[k]!,
            sizes[k]!,
            run.text.slice(from - runStart, to - runStart),
          );
        runStart += run.text.length;
      });
      return sum;
    };
    rows.forEach((r, i) => {
      // Trailing spaces hang; alignment uses the visible width.
      const visible = r.width;
      const left =
        indent +
        (ps.align === "center"
          ? (width - visible) / 2
          : ps.align === "right"
            ? width - visible
            : 0);
      const start = starts[i]!;
      const stop = starts[i + 1] ?? end;
      const fragments: LayoutFragment[] = fragmentRanges(paragraph, start, stop).map(
        (range) => ({
          text: range.text,
          x: left + advance(start, range.from),
          width: w(prefixes[range.run]!, sizes[range.run]!, range.text),
          prefix: prefixes[range.run]!,
          family,
          fontSize: sizes[range.run]!,
          color: paragraph.runs[range.run]!.color,
          underline: paragraph.runs[range.run]!.underline,
          link: paragraph.runs[range.run]!.link,
        }),
      );
      let x0 = Infinity;
      let x1 = -Infinity;
      for (const f of fragments) {
        x0 = Math.min(x0, f.x);
        x1 = Math.max(x1, f.x + f.width);
      }
      if (!(x1 > x0)) x0 = x1 = indent;
      // As tall as its largest characters (docs/adr/next-character-sizes.md).
      const size = lineSize(paragraph, ps.fontSize, start, stop);
      const tall = size / ps.fontSize;
      const top = y;
      y += lh * tall;
      const marker =
        i === 0 && paragraph.marker !== null
          ? markerFragment(
              paragraph.marker,
              ps,
              family,
              (prefix, s) => w(prefix, ps.fontSize, s),
              indent,
            )
          : null;
      lines.push({
        start,
        top,
        height: lh * tall,
        baseline: top + baselineIn * tall,
        x: x0,
        width: x1 - x0,
        fragments,
        marker,
        text: lineText(paragraph, start, stop),
        fontSize: size,
        color: lineColor,
      });
    });
  }
  return new RichTextLayout({
    lines,
    width: boxWidth,
    height: y,
    fontSize: style.fontSize,
    color: style.color,
  });
}

/** A list marker, right-aligned in the indent. */
export function markerFragment(
  text: string,
  style: TextStyle,
  family: string,
  width: (prefix: string, s: string) => number,
  indent: number,
): LayoutFragment {
  const prefix = fontPrefix(style);
  const mw = width(prefix, text);
  return {
    text,
    x: indent - LIST_GAP_EM * style.fontSize - mw,
    width: mw,
    prefix,
    family,
    fontSize: style.fontSize,
    color: null,
    underline: false,
    link: null,
  };
}

/**
 * The font size to give the canvas for text of `px` device pixels: the nearest
 * step of the ladder, capped. The caller scales by px / result.
 */
export function ladderSize(px: number): number {
  if (!(px > 0)) return 1;
  const step = 2 ** (Math.round(Math.log2(px) * FONT_STEPS) / FONT_STEPS);
  return Math.min(MAX_FONT_PX, Math.max(1, Math.round(step * 64) / 64));
}

/** Layouts kept per content (other styles and widths: a resize being dragged). */
const LAYOUTS_PER_CONTENT = 4;
/** Contents kept per element (each edit of a text is a new content). */
const CONTENTS_PER_OWNER = 2;

/** What a cache entry is found by when another object holds the same content. */
function valueKey(content: TextContent): string {
  return typeof content === "string"
    ? `s${content}`
    : `y${JSON.stringify(content.delta)}`;
}

interface Entry {
  readonly layouts: Map<string, RichTextLayout>;
  used: number;
  /** Its content's `valueKey`, once worked out. */
  value?: string;
}

/**
 * A cache of layouts by content, style (not its colour) and width, bounded in
 * size: in all, per content, and per element (`owner`), so that typing, which
 * makes a new content for every key, or dragging a width, does not fill it
 * with layouts nobody draws again (docs/adr/0011-text.md). Contents are found
 * by identity, and, where that misses, by value: a command that measured a
 * text (`CanvasRenderer.textHeight`) leaves the layout for the drawing of the
 * same text from another object (docs/adr/0023).
 */
export class LayoutCache {
  readonly #entries = new Map<TextContent, Entry>();
  /** The content kept for each value, for finding an entry by value. */
  readonly #byValue = new Map<string, TextContent>();
  /** The contents of each element, oldest first, and its last layout. */
  readonly #owners = new Map<string, { contents: TextContent[]; last: RichTextLayout }>();
  #size = 0;
  #clock = 0;
  readonly #limit: number;
  readonly #family: (name: string) => string;

  /**
   * Keeps at most `limit` layouts. When it is full, the quarter of the contents
   * used longest ago are dropped, so a document with more text boxes than the
   * limit still keeps what the current frames draw. Provisional layouts (made
   * before their fonts loaded) are never kept.
   */
  constructor(limit = 20000, family: (name: string) => string = (name) => name) {
    this.#limit = Math.max(1, limit);
    this.#family = family;
  }

  get size(): number {
    return this.#size;
  }

  /** The last layout made or found for an element, if any. */
  last(owner: string): RichTextLayout | undefined {
    return this.#owners.get(owner)?.last;
  }

  /**
   * Notes the layout an element was drawn with when it did not come from
   * here (a stored one): what stands in for it while it is edited.
   */
  drawn(owner: string, layout: RichTextLayout): void {
    const own = this.#owners.get(owner);
    if (own) own.last = layout;
    else this.#owners.set(owner, { contents: [], last: layout });
  }

  get(
    content: TextContent,
    style: TextStyle,
    width: number,
    make: () => RichTextLayout,
    owner?: string,
  ): RichTextLayout {
    // Not the colour: a layout serves every colour (`withColor`).
    // The family as the page knows it: a font of the presentation's own is
    // named after its files, so a layout in its old files is not found.
    const family = this.#family;
    const key = `${family(style.fontFamily)}|${style.fontSize}|${style.lineHeight ?? ""}|${style.bold ? 1 : 0}${style.italic ? 1 : 0}|${style.align}|${width}${paragraphsKey(style, family)}`;
    let entry = this.#entries.get(content);
    if (entry) entry.used = ++this.#clock;
    let found = entry?.layouts.get(key);
    let value: string | undefined;
    if (!found) {
      // Another object with the same content may have it.
      value = entry?.value ?? valueKey(content);
      const same = this.#byValue.get(value);
      if (same !== undefined && same !== content)
        found = this.#entries.get(same)?.layouts.get(key);
    }
    if (found && entry?.layouts.get(key) === found) {
      this.#own(owner, content, found);
      return found.withColor(style.color);
    }
    const layout = found ?? make();
    if (layout.provisional) return layout.withColor(style.color);
    if (this.#size >= this.#limit) {
      this.#evict();
      entry = this.#entries.get(content);
    }
    if (!entry) {
      entry = { layouts: new Map(), used: ++this.#clock };
      this.#entries.set(content, entry);
    }
    if (value !== undefined && entry.value === undefined) {
      entry.value = value;
      this.#byValue.set(value, content);
    }
    entry.layouts.set(key, layout);
    this.#size++;
    if (entry.layouts.size > LAYOUTS_PER_CONTENT) {
      const oldest = entry.layouts.keys().next().value!;
      entry.layouts.delete(oldest);
      this.#size--;
    }
    this.#own(owner, content, layout);
    return layout.withColor(style.color);
  }

  /** Drops a content's entry. */
  #drop(content: TextContent): void {
    const entry = this.#entries.get(content);
    if (!entry) return;
    this.#entries.delete(content);
    this.#size -= entry.layouts.size;
    if (entry.value !== undefined && this.#byValue.get(entry.value) === content)
      this.#byValue.delete(entry.value);
  }

  /** Notes that an element shows `content`; drops its contents beyond the last few. */
  #own(owner: string | undefined, content: TextContent, layout: RichTextLayout): void {
    if (owner === undefined) return;
    let own = this.#owners.get(owner);
    if (!own) {
      own = { contents: [], last: layout };
      this.#owners.set(owner, own);
    }
    own.last = layout;
    if (own.contents[own.contents.length - 1] === content) return;
    own.contents = own.contents.filter((c) => c !== content);
    own.contents.push(content);
    while (own.contents.length > CONTENTS_PER_OWNER) this.#drop(own.contents.shift()!);
  }

  /** Drops the quarter of the contents used longest ago. */
  #evict(): void {
    const byAge = [...this.#entries].sort((a, b) => a[1].used - b[1].used);
    const target = Math.floor((this.#limit * 3) / 4);
    for (const [content] of byAge) {
      if (this.#size <= target) break;
      this.#drop(content);
    }
    // Owners whose last layout went with it keep only a reference to it.
    if (this.#owners.size > this.#limit) this.#owners.clear();
  }

  clear(): void {
    this.#entries.clear();
    this.#byValue.clear();
    this.#owners.clear();
    this.#size = 0;
  }
}
