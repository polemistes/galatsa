// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// How wide a name is, and how it is broken over lines
// (docs/adr/0080-names-on-a-map.md). From a table of the widths of the letters in
// the program's fonts, made when the program is (letter-widths.data.ts), and
// never from what a browser measures: which names there is room for on a map, and
// where, is then the same everywhere.

import type { TextStyle } from "@galatsa/extension-api";
import { LETTER_WIDTHS } from "./letter-widths.data.ts";

/** The faces names on a map are written in. */
export type NameFace = keyof typeof LETTER_WIDTHS;

/** A face as the renderer knows it. */
export const FACE_STYLES: {
  readonly [F in NameFace]: Pick<TextStyle, "fontFamily" | "bold" | "italic">;
} = {
  sans: { fontFamily: "sans", bold: false, italic: false },
  "sans-bold": { fontFamily: "sans", bold: true, italic: false },
  "sans-italic": { fontFamily: "sans", bold: false, italic: true },
  "serif-italic": { fontFamily: "serif", bold: false, italic: true },
};

/** From a line's baseline up to the top of its letters, and down below it, in the size of the name. */
export const ASCENT = 0.8;
export const DESCENT = 0.24;
/** From one line of a name to the next, in the size of the name. */
export const LEADING = 1.12;

const tables = new Map<NameFace, ReadonlyMap<number, number>>();

function tableOf(face: NameFace): ReadonlyMap<number, number> {
  const known = tables.get(face);
  if (known !== undefined) return known;
  const table = new Map<number, number>();
  for (const run of LETTER_WIDTHS[face].split(" ")) {
    const [first = "", widths = ""] = run.split(":");
    let code = parseInt(first, 36);
    for (const width of widths.split(",")) table.set(code++, parseInt(width, 36) / 1000);
  }
  tables.set(face, table);
  return table;
}

/**
 * A letter that is in none of the program's fonts, which the browser takes from one
 * of its own: about as wide as it is there. Chinese, Japanese and Korean letters fill
 * a square.
 */
const unknownWidth = (code: number): number =>
  code >= 0x1100 && (code < 0x1200 || (code >= 0x2e80 && code < 0xfb00) || code >= 0xfe30)
    ? 1
    : 0.65;

/** How wide a line of text is, in the size of its font. */
export function lineWidth(text: string, face: NameFace): number {
  const table = tableOf(face);
  let width = 0;
  for (const letter of text) {
    const code = letter.codePointAt(0)!;
    width += table.get(code) ?? unknownWidth(code);
  }
  return width;
}

/** A name broken over lines. */
export interface Broken {
  readonly lines: readonly string[];
  /** The width of the widest, in the size of the font. */
  readonly width: number;
}

/** The pieces of a name that a line may end after: words, and parts with a hyphen. */
function piecesOf(name: string): string[] {
  return name.split(/(?<= )|(?<=\p{Letter}[-–])(?=\p{Letter})/u).filter((p) => p !== "");
}

/**
 * A name over as many lines as it has pieces for, `most` at the most, broken where the
 * widest line is as narrow as it can be.
 */
export function broken(name: string, face: NameFace, most: number): Broken {
  const pieces = piecesOf(name.trim().replace(/\s+/g, " "));
  const count = Math.min(most, pieces.length);
  if (count <= 1) {
    const line = pieces.join("");
    return { lines: [line], width: lineWidth(line, face) };
  }
  let best: Broken | null = null;
  const take = (from: number, lines: readonly string[], widest: number): void => {
    if (best !== null && widest >= best.width) return;
    const left = count - lines.length;
    if (left === 1) {
      const line = pieces.slice(from).join("").trim();
      const width = Math.max(widest, lineWidth(line, face));
      if (best === null || width < best.width) best = { lines: [...lines, line], width };
      return;
    }
    for (let to = from + 1; to <= pieces.length - left + 1; to++) {
      const line = pieces.slice(from, to).join("").trim();
      take(to, [...lines, line], Math.max(widest, lineWidth(line, face)));
    }
  };
  // A user may write anything: a text of many words is broken one by one instead.
  if (pieces.length > 12) return filled(pieces, face, count);
  take(0, [], 0);
  return best!;
}

/** Lines filled one after another to about the same width. */
function filled(pieces: readonly string[], face: NameFace, count: number): Broken {
  const wide = lineWidth(pieces.join(""), face) / count;
  const lines: string[] = [];
  let line = "";
  for (const piece of pieces) {
    if (line !== "" && lines.length < count - 1 && lineWidth(line, face) >= wide) {
      lines.push(line.trim());
      line = "";
    }
    line += piece;
  }
  lines.push(line.trim());
  return { lines, width: Math.max(...lines.map((one) => lineWidth(one, face))) };
}
