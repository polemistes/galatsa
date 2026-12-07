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
//   a bold or italic style), `underline: true`, `color: "<css colour>"`.
// - On a paragraph's terminating "\n": `list: "bullet" | "ordered"`.
//
// A "\n" ends the paragraph before it and carries that paragraph's attributes.
// Text that ends with "\n" has no empty paragraph after it; text that does not
// (or empty text) has a last paragraph without attributes. So "ab\n" and "ab"
// are both one paragraph, "ab\n\n" is "ab" and an empty one. Unknown
// attributes are ignored. An embed (a non-string insert) counts as one
// character, shown as U+FFFC, so indices match the shared text.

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
}

export interface Paragraph {
  readonly runs: readonly TextRun[];
  readonly list: ListKind | null;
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
export const PARAGRAPH_ATTRIBUTES: readonly string[] = ["list"];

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
  return {
    bold: flag(attributes?.["bold"]),
    italic: flag(attributes?.["italic"]),
    color:
      typeof color === "string" && color.length > 0 && color.length <= 64 ? color : null,
    underline: attributes?.["underline"] === true,
  };
}

function listOf(attributes: Attributes | undefined): ListKind | null {
  const list = attributes?.["list"];
  return list === "bullet" || list === "ordered" ? list : null;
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
      last.underline === style.underline
    )
      runs[runs.length - 1] = { ...last, text: last.text + text };
    else runs.push({ text, ...style });
  };
  const end = (terminated: boolean, list: ListKind | null): void => {
    ordered = list === "ordered" ? ordered + 1 : 0;
    paragraphs.push({
      runs,
      list,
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
        end(true, listOf(op.attributes));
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
