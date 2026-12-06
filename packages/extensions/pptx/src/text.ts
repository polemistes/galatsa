// SPDX-License-Identifier: GPL-3.0-or-later

// The text of a PowerPoint shape (docs/adr/0055): paragraphs of runs, each
// with what it sets itself, and what it inherits (ECMA-376 part 1, 21.1.2):
// from the shape's own list style, from the placeholder it fills on the
// layout and on the master, from the master's styles for titles, body text
// and other text, and from the presentation's default text style, level by
// level. A property none of them sets has PowerPoint's default (18 pt,
// black, left, no bullet; written from memory and checked against files
// LibreOffice writes).

import type { XmlElement } from "@galatsa/extension-svg/xml";
import { attr, boolAttr, child, children, intAttr, local } from "./package.ts";
import { fontName, readColor, type ColorContext } from "./theme.ts";

export type Bullet = "none" | "bullet" | "ordered";

/** What one level of a list style, a paragraph or a run sets. */
export interface LevelStyle {
  readonly align?: string;
  readonly bullet?: Bullet;
  /** Hundredths of a point. */
  readonly size?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  /** A colour element or fill, read with the master's colours. */
  readonly color?: XmlElement;
  readonly font?: string;
}

/** A list style: what each of the nine levels sets. */
export type ListStyle = readonly (LevelStyle | undefined)[];

export const NO_LIST_STYLE: ListStyle = [];

/** The default font size, in hundredths of a point. */
export const DEFAULT_SIZE = 1800;

/** What a run element (rPr, defRPr, endParaRPr) sets. */
export function readRunStyle(element: XmlElement | null): LevelStyle {
  if (element === null) return {};
  const size = intAttr(element, "sz");
  const bold = boolAttr(element, "b");
  const italic = boolAttr(element, "i");
  const u = attr(element, "u");
  const fill = child(element, "solidFill");
  const font = attr(child(element, "latin"), "typeface");
  return {
    ...(size !== undefined && size > 0 ? { size } : {}),
    ...(bold !== undefined ? { bold } : {}),
    ...(italic !== undefined ? { italic } : {}),
    ...(u !== undefined ? { underline: u !== "none" } : {}),
    ...(fill !== null ? { color: fill } : {}),
    ...(font !== undefined && font !== "" ? { font } : {}),
  };
}

/** What a paragraph's properties (pPr, lvlNpPr) set, its run defaults included. */
export function readParagraphStyle(element: XmlElement | null): LevelStyle {
  if (element === null) return {};
  const align = attr(element, "algn");
  let bullet: Bullet | undefined;
  for (const node of children(element)) {
    const name = local(node);
    if (name === "buNone") bullet = "none";
    else if (name === "buChar" || name === "buBlip") bullet = "bullet";
    else if (name === "buAutoNum") bullet = "ordered";
  }
  return {
    ...readRunStyle(child(element, "defRPr")),
    ...(align !== undefined ? { align } : {}),
    ...(bullet !== undefined ? { bullet } : {}),
  };
}

/** Reads a list style (lstStyle, titleStyle, bodyStyle, otherStyle, defaultTextStyle). */
export function readListStyle(element: XmlElement | null): ListStyle {
  if (element === null) return NO_LIST_STYLE;
  const levels: (LevelStyle | undefined)[] = [];
  for (let level = 1; level <= 9; level++) {
    const props = child(element, `lvl${level}pPr`);
    levels.push(props === null ? undefined : readParagraphStyle(props));
  }
  return levels;
}

/** How the text sits in its shape (bodyPr). */
export interface BodyStyle {
  /** Insets, in EMU. */
  readonly left?: number;
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  /** "t", "ctr" or "b". */
  readonly anchor?: string;
  /** "square" (wraps) or "none". */
  readonly wrap?: string;
  /** The share autofit shrank the text to, from 0 to 1. */
  readonly fontScale?: number;
  /** A vertical or stacked text direction. */
  readonly vertical?: boolean;
}

export function readBodyStyle(element: XmlElement | null): BodyStyle {
  if (element === null) return {};
  const scale = intAttr(child(element, "normAutofit"), "fontScale");
  const vert = attr(element, "vert");
  const entries: [keyof BodyStyle, unknown][] = [
    ["left", intAttr(element, "lIns")],
    ["top", intAttr(element, "tIns")],
    ["right", intAttr(element, "rIns")],
    ["bottom", intAttr(element, "bIns")],
    ["anchor", attr(element, "anchor")],
    ["wrap", attr(element, "wrap")],
    [
      "fontScale",
      scale !== undefined && scale > 0 ? Math.min(1, scale / 100000) : undefined,
    ],
    ["vertical", vert !== undefined ? vert !== "horz" : undefined],
  ];
  return Object.fromEntries(entries.filter(([, v]) => v !== undefined)) as BodyStyle;
}

/** Body styles laid over each other, the first winning. */
export function mergeBody(styles: readonly BodyStyle[]): BodyStyle {
  const out: Record<string, unknown> = {};
  for (let i = styles.length - 1; i >= 0; i--) Object.assign(out, styles[i]);
  return out as BodyStyle;
}

/** A run of text with everything resolved. */
export interface TextRun {
  /** The text; "\n" is a line break inside the paragraph. */
  readonly text: string;
  /** In points, autofit applied. */
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  /** "#rrggbb". */
  readonly color: string;
  /** The font name, theme names resolved; undefined where none is given. */
  readonly font: string | undefined;
}

export interface TextParagraph {
  readonly runs: readonly TextRun[];
  /** From 0. */
  readonly level: number;
  readonly bullet: Bullet;
  /** "l", "ctr", "r", "just", ... */
  readonly align: string;
  /** The size of an empty paragraph, in points. */
  readonly size: number;
}

/** What a text was read with, and what it could not keep. */
export interface TextContext {
  readonly colors: ColorContext;
  /** Called for a colour that had a variant (lighter, darker) left out. */
  readonly varied?: () => void;
}

/**
 * The paragraphs of a text body (txBody), with what each inherits: `inherited`
 * lists the list styles below the shape's own, most specific first.
 */
export function readParagraphs(
  body: XmlElement,
  inherited: readonly ListStyle[],
  fontScale: number,
  context: TextContext,
): TextParagraph[] {
  const chain = [readListStyle(child(body, "lstStyle")), ...inherited];
  const paragraphs: TextParagraph[] = [];
  for (const p of children(body, "p")) {
    const pPr = child(p, "pPr");
    const level = Math.min(8, Math.max(0, intAttr(pPr, "lvl") ?? 0));
    const own = readParagraphStyle(pPr);
    const layers = [own, ...chain.map((list) => list[level] ?? {})];
    const pick = <K extends keyof LevelStyle>(
      key: K,
      run: LevelStyle,
    ): LevelStyle[K] | undefined => {
      if (run[key] !== undefined) return run[key];
      for (const layer of layers) if (layer[key] !== undefined) return layer[key];
      return undefined;
    };
    const resolve = (run: LevelStyle, text: string): TextRun => {
      const colorElement = pick("color", run);
      const color = readColor(colorElement, context.colors);
      if (color?.varied === true) context.varied?.();
      return {
        text,
        size: ((pick("size", run) ?? DEFAULT_SIZE) / 100) * fontScale,
        bold: pick("bold", run) ?? false,
        italic: pick("italic", run) ?? false,
        underline: pick("underline", run) ?? false,
        color: color?.color ?? "#000000",
        font: fontName(pick("font", run), context.colors.theme),
      };
    };
    const runs: TextRun[] = [];
    for (const node of children(p)) {
      const name = local(node);
      if (name === "r" || name === "fld") {
        const t = child(node, "t");
        const text = t === null ? "" : textContent(t);
        if (text !== "") runs.push(resolve(readRunStyle(child(node, "rPr")), text));
      } else if (name === "br") {
        runs.push(resolve(readRunStyle(child(node, "rPr")), "\n"));
      }
    }
    const end = resolve(readRunStyle(child(p, "endParaRPr")), "");
    paragraphs.push({
      runs,
      level,
      bullet: pick("bullet", {}) ?? "none",
      align: pick("align", {}) ?? "l",
      size: end.size,
    });
  }
  return paragraphs;
}

/** The text of a text element: its strings, tabs as spaces (docs/adr/0011). */
function textContent(element: XmlElement): string {
  return element.children
    .map((node) => (typeof node === "string" ? node : textContent(node)))
    .join("")
    .replace(/\t/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[\v\f]/g, "\n");
}

/** The plain text of paragraphs: lines joined with "\n". */
export function plainText(paragraphs: readonly TextParagraph[]): string {
  return paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");
}
