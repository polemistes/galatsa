// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Rich text as the renderer reads it: text content (a plain string, or the JSON
// form of a Y.Text, a delta of runs with attributes) split into paragraphs of
// styled runs. The drawing layout, the hidden layout element and the in-place
// editing element are all built from this, so they agree on what the text is.
// See docs/adr/0011-text.md.
//
// The attributes the renderer understands:
//
// - On characters: `bold` and `italic` (true; or false, regular or upright in
//   a bold or italic style), `underline: true`, `color: "<css colour>"`,
//   `link: {url} | {stop}` (docs/adr/0057; read with core's `readLink`, so
//   only http, https and mailto addresses are links), and `size: <factor>`,
//   the characters' size as a factor of their paragraph's size (its style's
//   size, docs/adr/0070-character-sizes.md): a number from MIN_SIZE_FACTOR
//   to MAX_SIZE_FACTOR, anything else read as none.
// - On a paragraph's terminating "\n": `list: "bullet" | "ordered"`, and
//   `style: "<name>"`, the paragraph's own style, which the text's style
//   lists in its `paragraphs` (docs/adr/0057).
//
// A "\n" ends the paragraph before it and carries that paragraph's attributes.
// Text that ends with "\n" has no empty paragraph after it; text that does not
// (or empty text) has a last paragraph without attributes. So "ab\n" and "ab"
// are both one paragraph, "ab\n\n" is "ab" and an empty one. Unknown
// attributes are ignored. An embed (a non-string insert) counts as one
// character, shown as U+FFFC, so indices match the shared text.

import { readLink, sameLink, type Link } from "@galatsa/core";
import type { TextContent, TextStyle } from "@galatsa/extension-api";

export type ListKind = "bullet" | "ordered";

/** A run of characters with one style. */
export interface TextRun {
  readonly text: string;
  /** Bold or not, or null for the style's. */
  readonly bold: boolean | null;
  /** Italic or not, or null for the style's. */
  readonly italic: boolean | null;
  /** Colour of this run; null for the box's colour. */
  readonly color: string | null;
  /** Underlined: drawn with a line under it; does not change the lines. */
  readonly underline: boolean;
  /** Where the characters link to (docs/adr/0057), or null. */
  readonly link: Link | null;
  /**
   * The characters' size as a factor of their paragraph's size, or null for
   * the paragraph's own (docs/adr/0070-character-sizes.md).
   */
  readonly size: number | null;
}

export interface Paragraph {
  readonly runs: readonly TextRun[];
  readonly list: ListKind | null;
  /** The style it names (`TextStyle.paragraphs`), or null for the text's. */
  readonly style: string | null;
  /** The list marker ("•", "3."), or null. */
  readonly marker: string | null;
  /** Index of the paragraph's first character in the content. */
  readonly start: number;
  /** Number of characters, without the terminating "\n". */
  readonly length: number;
  /** Whether a "\n" ends it in the content. */
  readonly terminated: boolean;
}

export interface RichText {
  readonly paragraphs: readonly Paragraph[];
  /** Length of the content in characters (UTF-16 code units), "\n" included. */
  readonly length: number;
}

/** Attributes that belong to a paragraph (on its "\n"), not to characters. */
export const PARAGRAPH_ATTRIBUTES: readonly string[] = ["list", "style"];

/**
 * The range of a character's size factor (`size`): wider than any size the
 * size field can give a text of any style, within the precision budget.
 */
export const MIN_SIZE_FACTOR = 2 ** -20;
export const MAX_SIZE_FACTOR = 2 ** 20;

/** Whether a value is a size factor the renderer reads. */
export function isSizeFactor(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_SIZE_FACTOR &&
    value <= MAX_SIZE_FACTOR
  );
}

/** Width of the list indent, in em. */
export const LIST_INDENT_EM = 1.5;
/** Space between a list marker and the text, in em. */
export const LIST_GAP_EM = 0.4;
export const BULLET = "•";
const OBJECT = "￼";

interface Attributes {
  readonly [key: string]: unknown;
}

function flag(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function runStyle(attributes: Attributes | undefined): Omit<TextRun, "text"> {
  const color = attributes?.["color"];
  const size = attributes?.["size"];
  return {
    bold: flag(attributes?.["bold"]),
    italic: flag(attributes?.["italic"]),
    color:
      typeof color === "string" && color.length > 0 && color.length <= 64 ? color : null,
    underline: attributes?.["underline"] === true,
    link: readLink(attributes?.["link"]),
    size: isSizeFactor(size) ? size : null,
  };
}

function listOf(attributes: Attributes | undefined): ListKind | null {
  const list = attributes?.["list"];
  return list === "bullet" || list === "ordered" ? list : null;
}

function styleNameOf(attributes: Attributes | undefined): string | null {
  const style = attributes?.["style"];
  return typeof style === "string" && style.length > 0 && style.length <= 64
    ? style
    : null;
}

/**
 * The style a paragraph is laid out in: the one it names in the text's
 * `paragraphs`, or the text's own.
 */
export function paragraphStyle(style: TextStyle, paragraph: Paragraph): TextStyle {
  if (paragraph.style === null) return style;
  const own = style.paragraphs?.[paragraph.style];
  return own !== undefined && own.fontSize > 0 && Number.isFinite(own.fontSize)
    ? own
    : style;
}

/**
 * What the paragraphs' styles are, as one string, for the keys of caches of
 * layouts: empty where the text's style has none.
 */
export function paragraphsKey(
  style: TextStyle,
  family: (name: string) => string = (name) => name,
): string {
  const paragraphs = style.paragraphs;
  if (paragraphs === undefined) return "";
  let out = "";
  for (const name of Object.keys(paragraphs).sort()) {
    const p = paragraphs[name]!;
    out += `\u0001${name}\u0002${family(p.fontFamily)}|${p.fontSize}|${p.lineHeight ?? ""}|${p.bold ? 1 : 0}${p.italic ? 1 : 0}|${p.align}|${p.color}`;
  }
  return out;
}

/** Plain text of the content, embeds as U+FFFC. */
export function contentString(content: TextContent): string {
  if (typeof content === "string") return content;
  let out = "";
  for (const run of content.delta)
    out += typeof run.insert === "string" ? run.insert : OBJECT;
  return out;
}

/** Splits text content into paragraphs of styled runs. */
export function parseRichText(content: TextContent): RichText {
  const delta: ReadonlyArray<{ insert: unknown; attributes?: Attributes }> =
    typeof content === "string" ? [{ insert: content }] : content.delta;
  const paragraphs: Paragraph[] = [];
  let runs: TextRun[] = [];
  let start = 0;
  let at = 0;
  let ordered = 0;
  const push = (text: string, attributes: Attributes | undefined): void => {
    if (text === "") return;
    const style = runStyle(attributes);
    const last = runs[runs.length - 1];
    if (
      last &&
      last.bold === style.bold &&
      last.italic === style.italic &&
      last.color === style.color &&
      last.underline === style.underline &&
      last.size === style.size &&
      sameLink(last.link, style.link)
    )
      runs[runs.length - 1] = { ...last, text: last.text + text };
    else runs.push({ text, ...style });
  };
  const end = (
    terminated: boolean,
    list: ListKind | null,
    style: string | null = null,
  ): void => {
    ordered = list === "ordered" ? ordered + 1 : 0;
    paragraphs.push({
      runs,
      list,
      style,
      marker: list === "bullet" ? BULLET : list === "ordered" ? `${ordered}.` : null,
      start,
      length: at - start,
      terminated,
    });
    runs = [];
  };
  for (const op of delta) {
    if (typeof op.insert !== "string") {
      push(OBJECT, op.attributes);
      at += 1;
      continue;
    }
    const parts = op.insert.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) {
        end(true, listOf(op.attributes), styleNameOf(op.attributes));
        at += 1;
        start = at;
      }
      push(part, op.attributes);
      at += part.length;
    });
  }
  if (
    paragraphs.length === 0 ||
    at > start ||
    !paragraphs[paragraphs.length - 1]!.terminated
  )
    end(false, null);
  return { paragraphs, length: at };
}

/** The paragraph's plain text. */
export function paragraphText(paragraph: Paragraph): string {
  let out = "";
  for (const run of paragraph.runs) out += run.text;
  return out;
}

/** The CSS font prefix (style and weight) of a run in a style. */
export function fontPrefix(style: TextStyle, run?: TextRun): string {
  const italic = run?.italic ?? style.italic === true;
  const bold = run?.bold ?? style.bold === true;
  return `${italic ? "italic " : ""}${bold ? "700" : "400"} `;
}

/** What of a line one run draws: its visible characters, spaces around them left out. */
export interface FragmentRange {
  /** Index of the run in its paragraph. */
  readonly run: number;
  /** Its first and past its last visible character, as indices in the content. */
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

const VISIBLE = /\S/;

/**
 * The fragments of the line of `paragraph` from content index `start` to
 * `end` (past its last character): one per run that has visible characters
 * on the line, from its first to its last visible character. The browser's
 * layout, the simple one and a stored layout all derive fragments by this
 * rule, so a stored layout need only keep where each one stands
 * (docs/adr/0032-same-text-everywhere.md).
 */
export function fragmentRanges(
  paragraph: Paragraph,
  start: number,
  end: number,
): FragmentRange[] {
  const out: FragmentRange[] = [];
  let at = paragraph.start;
  paragraph.runs.forEach((run, r) => {
    const runStart = at;
    at += run.text.length;
    const from = Math.max(start, runStart);
    const to = Math.min(end, at);
    if (to <= from) return;
    const piece = run.text.slice(from - runStart, to - runStart);
    let first = 0;
    while (first < piece.length && !VISIBLE.test(piece[first]!)) first++;
    if (first === piece.length) return;
    let last = piece.length;
    while (last > first && !VISIBLE.test(piece[last - 1]!)) last--;
    out.push({
      run: r,
      from: from + first,
      to: from + last,
      text: piece.slice(first, last),
    });
  });
  return out;
}

/** The characters of the line from `start` to `end` of a paragraph, as laid out. */
export function lineText(paragraph: Paragraph, start: number, end: number): string {
  let out = "";
  let at = paragraph.start;
  for (const run of paragraph.runs) {
    const runStart = at;
    at += run.text.length;
    const from = Math.max(start, runStart);
    const to = Math.min(end, at);
    if (to > from) out += run.text.slice(from - runStart, to - runStart);
  }
  return out;
}

/** Whether any run of a paragraph has a size of its own. */
export function hasSizedRuns(paragraph: Paragraph): boolean {
  return paragraph.runs.some((run) => run.size !== null);
}

/** The size a run is drawn at, in the units of its paragraph's size `size`. */
export function runSize(size: number, run: TextRun): number {
  return run.size === null ? size : size * run.size;
}

/**
 * The largest size of the characters of the line of `paragraph` from content
 * index `start` to `end`, spaces included, in the units of the paragraph's
 * size `size`; the paragraph's size where the line has no characters. A
 * line is as tall as its largest characters need
 * (docs/adr/0070-character-sizes.md).
 */
export function lineSize(
  paragraph: Paragraph,
  size: number,
  start: number,
  end: number,
): number {
  let largest = 0;
  let at = paragraph.start;
  for (const run of paragraph.runs) {
    const runStart = at;
    at += run.text.length;
    if (Math.min(end, at) > Math.max(start, runStart))
      largest = Math.max(largest, runSize(size, run));
  }
  return largest > 0 ? largest : size;
}
