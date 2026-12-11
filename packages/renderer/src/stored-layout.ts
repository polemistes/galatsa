// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Line breaking stored with the text (docs/adr/0032-same-text-everywhere.md).
// Browser engines break the same text at the same width in different places,
// so the machine that changes a text keeps where its lines start and where
// each fragment stands, with a key of what that is for; every engine draws a
// text by what is stored while the key matches the text, its style and its
// width, and lays it out itself otherwise.
//
// The stored form is plain JSON, in reference pixels (REFERENCE_SIZE per em,
// so it does not depend on the font size), rounded to hundredths:
//
//     { "for": "<key>", "h": <height>,
//       "lines": [[<first character>, <top>, <baseline>, <x>, <width>, ...], ...] }
//
// After a line's first three numbers come the left edge and width of its
// list marker, where the line is the first of a list paragraph, and then of
// each fragment, in the order fragmentRanges gives them. Which characters a
// fragment holds, its font and its colour come from the text itself, so they
// are not stored.

import type { TextContent, TextStyle } from "@galatsa/extension-api";
import { cssFamily, type FontFamilies, type FontWaiter } from "./fonts.ts";
import {
  fontPrefix,
  fragmentRanges,
  lineSize,
  lineText,
  LIST_INDENT_EM,
  paragraphsKey,
  paragraphStyle,
  parseRichText,
  runSize,
  type RichText,
} from "./rich-text.ts";
import {
  lineHeightOf,
  REFERENCE_SIZE,
  RichTextLayout,
  type LayoutFragment,
  type Line,
} from "./text.ts";

/**
 * Raised when the way lines or fragments are derived changes, or the bundled
 * fonts do: every stored layout made before is then laid out anew.
 */
export const LAYOUT_VERSION = 1;

/** A stored layout, as it is written in an element's data. */
export interface StoredLayout {
  readonly for: string;
  readonly h: number;
  readonly lines: readonly (readonly number[])[];
}

/**
 * 53 bits of a string, as hex: cyrb53, (c) 2018 bryc
 * (https://github.com/bryc/code, jshash/experimental/cyrb53.js), "Public
 * domain (or MIT if needed)".
 */
function hash53(text: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/**
 * Everything the lines depend on, as one string: the layout version, the
 * family, the line height, the alignment, the width in font sizes, and per
 * paragraph its list, its own style where it has one (family, line height
 * and size to the text's, alignment; docs/adr/0057) and its runs with their
 * fonts and the size of their own, where they have one (as a factor of the
 * paragraph's, docs/adr/0070-character-sizes.md). Not the colour, nor the font size apart from its ratio to the
 * width: a text scaled as a whole, or coloured, keeps its lines. A paragraph
 * in the text's style adds nothing, and a run without a size of its own
 * neither, so the key of a text without them is what it was before they
 * were.
 */
export function layoutBasis(
  rich: RichText,
  style: TextStyle,
  width: number,
  families: FontFamilies,
): string {
  const parts = [
    `v${LAYOUT_VERSION}`,
    cssFamily(families, style.fontFamily),
    String(lineHeightOf(style) / style.fontSize),
    style.align,
    String((width * REFERENCE_SIZE) / style.fontSize),
  ];
  let out = parts.join("|");
  for (const p of rich.paragraphs) {
    out += `\u0001${p.list ?? ""}`;
    const ps = paragraphStyle(style, p);
    if (ps !== style)
      out += `\u0004${cssFamily(families, ps.fontFamily)}|${lineHeightOf(ps) / style.fontSize}|${ps.fontSize / style.fontSize}|${ps.align}`;
    for (const run of p.runs)
      out += `\u0002${fontPrefix(ps, run)}${run.size === null ? "" : `\u0005${run.size}`}\u0003${run.text}`;
  }
  return out;
}

/** The key a stored layout is for: two 53-bit hashes of `layoutBasis`. */
export function layoutKey(
  rich: RichText,
  style: TextStyle,
  width: number,
  families: FontFamilies,
): string {
  const basis = layoutBasis(rich, style, width, families);
  return hash53(basis, 1) + hash53(basis, 2);
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** The stored form of a layout of `content` (laid out in `style` at `width`). */
export function storeLayout(
  layout: RichTextLayout,
  content: TextContent,
  style: TextStyle,
  width: number,
  families: FontFamilies,
): StoredLayout {
  const k = REFERENCE_SIZE / style.fontSize;
  const lines = layout.lines.map((line) => {
    const out = [line.start, round(line.top * k), round(line.baseline * k)];
    const fragments = line.marker ? [line.marker, ...line.fragments] : line.fragments;
    for (const f of fragments) out.push(round(f.x * k), round(f.width * k));
    return out;
  });
  return {
    for: layoutKey(parseRichText(content), style, width, families),
    h: round(layout.height * k),
    lines,
  };
}

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** The most lines a stored layout is read with: more than any text can have. */
const MAX_LINES = 1_000_000;

/**
 * The layout a stored form gives `content` in `style` at `width`, or null if
 * it is for something else (another text, style or width, or an older
 * layout version) or does not fit the text (malformed). Total: any JSON
 * value may be given.
 */
export function readStoredLayout(
  stored: unknown,
  content: TextContent,
  style: TextStyle,
  width: number,
  families: FontFamilies,
): RichTextLayout | null {
  if (stored === null || typeof stored !== "object") return null;
  const { for: key, h, lines } = stored as Partial<Record<keyof StoredLayout, unknown>>;
  if (typeof key !== "string" || !isNumber(h) || h < 0 || !Array.isArray(lines))
    return null;
  if (lines.length === 0 || lines.length > MAX_LINES) return null;
  if (!(style.fontSize > 0) || !Number.isFinite(style.fontSize)) return null;
  const rich = parseRichText(content);
  if (layoutKey(rich, style, width, families) !== key) return null;
  const scale = style.fontSize / REFERENCE_SIZE;
  const out: Line[] = [];
  let i = 0;
  for (const paragraph of rich.paragraphs) {
    const ps = paragraphStyle(style, paragraph);
    const family = cssFamily(families, ps.fontFamily);
    const lh = lineHeightOf(ps);
    const lineColor = ps === style ? null : ps.color;
    const end = paragraph.start + paragraph.length;
    const indent = paragraph.list !== null ? LIST_INDENT_EM * ps.fontSize : 0;
    // The paragraph's lines: the first starts with it, the rest after it.
    const own: (readonly unknown[])[] = [];
    while (i < lines.length) {
      const line: unknown = lines[i];
      if (!Array.isArray(line) || line.length < 3 || !line.every(isNumber)) return null;
      const start = line[0] as number;
      if (own.length === 0 ? start !== paragraph.start : start >= end) break;
      if (own.length > 0 && start <= (own[own.length - 1]![0] as number)) return null;
      own.push(line);
      i++;
    }
    if (own.length === 0) return null;
    for (let k = 0; k < own.length; k++) {
      const numbers = own[k] as readonly number[];
      const start = numbers[0]!;
      const stop = (own[k + 1]?.[0] as number | undefined) ?? end;
      const ranges = fragmentRanges(paragraph, start, stop);
      const marked = k === 0 && paragraph.marker !== null;
      if (numbers.length !== 3 + 2 * (ranges.length + (marked ? 1 : 0))) return null;
      let at = 3;
      const pair = (): [number, number] => {
        const pos = [numbers[at]! * scale, numbers[at + 1]! * scale] as [number, number];
        at += 2;
        return pos;
      };
      let marker: LayoutFragment | null = null;
      if (marked) {
        const [x, w] = pair();
        marker = {
          text: paragraph.marker!,
          x,
          width: w,
          prefix: fontPrefix(ps),
          family,
          fontSize: ps.fontSize,
          color: null,
          underline: false,
          link: null,
        };
      }
      let left = Infinity;
      let right = -Infinity;
      const fragments = ranges.map((range): LayoutFragment => {
        const [x, w] = pair();
        left = Math.min(left, x);
        right = Math.max(right, x + w);
        const run = paragraph.runs[range.run]!;
        return {
          text: range.text,
          x,
          width: w,
          prefix: fontPrefix(ps, run),
          family,
          fontSize: runSize(ps.fontSize, run),
          color: run.color,
          underline: run.underline,
          link: run.link,
        };
      });
      if (!(right > left)) left = right = indent;
      // As tall as its largest characters (docs/adr/0070-character-sizes.md).
      const size = lineSize(paragraph, ps.fontSize, start, stop);
      out.push({
        start,
        top: numbers[1]! * scale,
        height: lh * (size / ps.fontSize),
        baseline: numbers[2]! * scale,
        x: left,
        width: right - left,
        fragments,
        marker,
        text: lineText(paragraph, start, stop),
        fontSize: size,
        color: lineColor,
      });
    }
  }
  if (i !== lines.length) return null;
  return new RichTextLayout({
    lines: out,
    width,
    height: h * scale,
    fontSize: style.fontSize,
    color: style.color,
    stored: true,
  });
}

/**
 * Stored layouts read so far, by the stored object: reading one hashes its
 * text, which a frame should not do for every text it draws. Kept while the
 * stored object is (the element's data, read again only when it changes).
 */
export class StoredLayouts {
  readonly #read = new WeakMap<
    object,
    {
      readonly content: TextContent;
      readonly style: string;
      readonly width: number;
      readonly layout: RichTextLayout | null;
      /** Whether its fonts were asked for (`peek` does not ask). */
      loaded: boolean;
    }
  >();
  readonly #families: FontFamilies;
  readonly #fonts: () => FontWaiter | null;

  /**
   * `fonts` is asked once for each stored layout read: drawing by stored
   * lines lays nothing out, so nothing else would load the fonts their
   * characters need (a script other than Latin); the renderer draws again
   * when they have come.
   */
  constructor(families: FontFamilies, fonts: () => FontWaiter | null = () => null) {
    this.#families = families;
    this.#fonts = fonts;
  }

  /**
   * What `#load` has asked for already: an element with many texts (a
   * table's cells) is read again as a whole when one of them changes, and
   * asking the browser about every font for every text each time is slow.
   */
  readonly #asked = new Set<string>();

  /** Starts loading the fonts a layout's fragments are drawn in, for their characters. */
  #load(layout: RichTextLayout, style: TextStyle): void {
    const waiter = this.#fonts();
    if (waiter === null) return;
    const family = cssFamily(this.#families, style.fontFamily);
    const fonts = new Set<string>([`${fontPrefix(style)}${REFERENCE_SIZE}px ${family}`]);
    let text = "";
    for (const line of layout.lines) {
      if (text.length < 4096) text += line.text;
      if (line.marker)
        fonts.add(`${line.marker.prefix}${REFERENCE_SIZE}px ${line.marker.family}`);
      for (const f of line.fragments)
        fonts.add(`${f.prefix}${REFERENCE_SIZE}px ${f.family}`);
    }
    const list = [...fonts];
    const sample = text.slice(0, 4096) || " ";
    const key = `${list.join("\u0000")}\u0001${sample}`;
    if (this.#asked.has(key)) return;
    if (this.#asked.size >= 10_000) this.#asked.clear();
    this.#asked.add(key);
    waiter.ready(list, sample);
  }

  /** The layout `stored` gives, or null where it is not for this text, style and width. */
  get(
    stored: unknown,
    content: TextContent,
    style: TextStyle,
    width: number,
  ): RichTextLayout | null {
    return this.#readStored(stored, content, style, width, true);
  }

  /**
   * As `get`, without starting to load the fonts: for the height of a text
   * that is not drawn now (fitting an element to its texts).
   */
  peek(
    stored: unknown,
    content: TextContent,
    style: TextStyle,
    width: number,
  ): RichTextLayout | null {
    return this.#readStored(stored, content, style, width, false);
  }

  #readStored(
    stored: unknown,
    content: TextContent,
    style: TextStyle,
    width: number,
    load: boolean,
  ): RichTextLayout | null {
    if (stored === null || typeof stored !== "object") return null;
    // Not the colour: a stored layout serves every colour.
    // The families as the page knows them: a font of the presentation's own
    // is named after its files (docs/adr/0058-own-fonts.md).
    const family = (name: string): string => cssFamily(this.#families, name);
    const styleKey = `${family(style.fontFamily)}|${style.fontSize}|${style.lineHeight ?? ""}|${style.bold ? 1 : 0}${style.italic ? 1 : 0}|${style.align}${paragraphsKey(style, family)}`;
    const known = this.#read.get(stored);
    let layout: RichTextLayout | null;
    if (
      known !== undefined &&
      known.content === content &&
      known.style === styleKey &&
      known.width === width
    ) {
      layout = known.layout;
      if (layout !== null && load && !known.loaded) {
        known.loaded = true;
        this.#load(layout, style);
      }
    } else {
      layout = readStoredLayout(stored, content, style, width, this.#families);
      this.#read.set(stored, { content, style: styleKey, width, layout, loaded: load });
      if (layout !== null && load) this.#load(layout, style);
    }
    return layout === null ? null : layout.withColor(style.color);
  }
}
