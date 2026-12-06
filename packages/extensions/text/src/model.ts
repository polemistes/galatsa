// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The text box's data, the presentation's text styles, and how both are read
// (docs/adr/0011-text.md, docs/adr/0023-text-styles.md). This is part of the
// file format.
//
// A text box uses one of the presentation's three styles (title, subtitle,
// body text). Its look is the style's, except what the user set on the text
// itself, which wins until it is reset:
//
// | Key          | Value                                                      | Missing or null       |
// | ------------ | ---------------------------------------------------------- | --------------------- |
// | `text`       | Shared rich text (Y.Text); attributes below                | empty                 |
// | `style`      | `title`, `subtitle` or `body`                              | `"body"`              |
// | `scale`      | The style's size is multiplied by it; above 0              | `1`                   |
// | `fontFamily` | A generic family name: `sans`, `serif`, `mono`             | the style's           |
// | `fontSize`   | Font size in world units, above 0, at most MAX_SIZE        | the style's × `scale` |
// | `bold`       | true or false: the whole text                              | the style's           |
// | `italic`     | true or false: the whole text                              | the style's           |
// | `color`      | `"#rrggbb"` or `"#rrggbbaa"`                               | the style's           |
// | `align`      | `left`, `center` or `right`                                | the style's           |
// | `layout`     | The line breaking stored with the text (below)             | laid out where drawn  |
// | `minHeight`  | The least height of the box, in world units, above 0       | the text's height     |
//
// `scale` is the zoom a text was made at, as a power of two (a text made
// zoomed in to 4 is a quarter of the style's size), so that a text is
// readable wherever on the infinite canvas it is made, and still follows its
// style's size.
//
// The styles are document settings, one per style and key, so that two users
// changing two keys of a style at once both keep their change:
// "galatsa.text.style.<style>.<key>" (fontFamily, fontSize, bold, italic,
// color, align). A missing or unfitting one is the default's (DEFAULT_STYLES).
//
// Rich text attributes: `bold` and `italic` (true or false: false makes a
// character upright or regular in a bold or italic text) and `color` on
// characters; `list: "bullet" | "ordered"` on the "\n" that ends a paragraph.
// New text ends with "\n", so every paragraph has one; text without it is read
// the same (its last paragraph has no list).
//
// `minHeight` is the height the user drew the box with, or dragged it to
// (docs/adr/0052-text-toolbar-and-drawn-boxes.md): the box is that tall, and
// taller where its text needs more. Without it the box is as tall as its
// text. The text is drawn from the top of the box either way.
//
// `layout` is derived (docs/adr/0032-same-text-everywhere.md): where the
// text, its style or its width last changed, the machine that changed it
// laid it out and stored the lines with a key of what they are for (the
// renderer's stored-layout.ts, which alone reads and writes its inside).
// Every engine draws by it while it is for the text as it is, and lays the
// text out itself otherwise. It is never reported: anything that is not for
// the text is simply not used.
//
// Growth (docs/adr/0005, section 3.2, "Lenient reading"): a style, family
// name or alignment this version does not know is kept and read without a
// report, and drawn as body text, sans serif or left; the commands write
// only what this version knows.

import {
  NO_SETTINGS,
  type Color,
  type DataReport,
  type DocumentSettings,
} from "@galatsa/extension-api";
import type { DataValue, ElementData, YTextValue } from "@galatsa/core";

export const TEXT_EXTENSION = "galatsa.text";
export const TEXT_TYPE = `${TEXT_EXTENSION}/text`;

export const FAMILIES = ["sans", "serif", "mono"] as const;
export const ALIGNS = ["left", "center", "right"] as const;
export const STYLES = ["title", "subtitle", "body"] as const;
export type Family = (typeof FAMILIES)[number];
export type Align = (typeof ALIGNS)[number];
export type StyleId = (typeof STYLES)[number];

/** The keys of a look: what a style sets, and what a text can set over it. */
export const LOOK_KEYS = [
  "fontFamily",
  "fontSize",
  "bold",
  "italic",
  "color",
  "align",
] as const;
export type LookKey = (typeof LOOK_KEYS)[number];

/** How a text looks: a style's keys, or a text's after its own are laid over. */
export interface TextLook {
  /** As stored: may be a family this version does not know. */
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: Color;
  /** As stored: may be an alignment this version does not know. */
  readonly align: string;
}

export const DEFAULT_COLOR = "#1e293b";
export const LINE_HEIGHT = 1.2;
/** The largest font size: the precision budget of docs/adr/0001, section 7. */
export const MAX_SIZE = 2 ** 46;
/** The smallest and largest scale: as far as the precision budget reaches. */
export const MIN_SCALE = 2 ** -46;
export const MAX_SCALE = 2 ** 46;

/** The styles of a new presentation, in world units at scale 1. */
export const DEFAULT_STYLES: { readonly [S in StyleId]: TextLook } = {
  title: {
    fontFamily: "sans",
    fontSize: 64,
    bold: true,
    italic: false,
    color: DEFAULT_COLOR,
    align: "left",
  },
  subtitle: {
    fontFamily: "sans",
    fontSize: 40,
    bold: false,
    italic: false,
    color: "#475569",
    align: "left",
  },
  body: {
    fontFamily: "sans",
    fontSize: 24,
    bold: false,
    italic: false,
    color: DEFAULT_COLOR,
    align: "left",
  },
};

/** Where the styles are kept: the document settings under this prefix. */
export const STYLE_SETTING_PREFIX = `${TEXT_EXTENSION}.style.`;

/** The document setting of one key of a style. */
export function styleSetting(style: StyleId, key: LookKey): string {
  return `${STYLE_SETTING_PREFIX}${style}.${key}`;
}

const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export interface TextModel extends TextLook {
  readonly text: YTextValue;
  /** As stored: may be a style this version does not know (drawn as body text). */
  readonly style: string;
  readonly scale: number;
  /** What the text sets itself, over its style. */
  readonly own: Partial<TextLook>;
  /** Its style's look, the size multiplied by the scale. */
  readonly base: TextLook;
  /** The stored line breaking, as stored (null where there is none). */
  readonly layout: DataValue | null;
  /** The least height of the box (null: the text's height). */
  readonly minHeight: number | null;
}

export const EMPTY_TEXT: YTextValue = { $y: "text", delta: [] };

export function isTextColor(value: unknown): value is string {
  return typeof value === "string" && COLOR_PATTERN.test(value);
}

export function isFontSize(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_SIZE
  );
}

/** A least height of the box: a number above 0, within the precision budget. */
export function isMinHeight(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_SIZE
  );
}

export function isScale(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_SCALE &&
    value <= MAX_SCALE
  );
}

function isText(value: unknown): value is YTextValue {
  return (
    value !== null &&
    typeof value === "object" &&
    (value as { $y?: unknown }).$y === "text" &&
    Array.isArray((value as { delta?: unknown }).delta)
  );
}

function own(data: ElementData, key: string): DataValue | undefined {
  return Object.hasOwn(data, key) ? data[key] : undefined;
}

/** Whether a value is one that is read for a look's key (leniently: names of later versions too). */
function readsAs(key: LookKey, value: unknown): boolean {
  switch (key) {
    case "fontFamily":
    case "align":
      return typeof value === "string" && NAME_PATTERN.test(value);
    case "fontSize":
      return isFontSize(value);
    case "bold":
    case "italic":
      return typeof value === "boolean";
    case "color":
      return isTextColor(value);
  }
}

function normalized(key: LookKey, value: unknown): TextLook[LookKey] {
  return key === "color" ? (value as string).toLowerCase() : (value as TextLook[LookKey]);
}

/** The style a model is drawn with: an unknown one as body text. */
export function styleIdOf(model: Pick<TextModel, "style">): StyleId {
  return (STYLES as readonly string[]).includes(model.style)
    ? (model.style as StyleId)
    : "body";
}

/** A style of the document: each key the document sets, the default's elsewhere. */
export function readStyle(settings: DocumentSettings, style: StyleId): TextLook {
  const defaults = DEFAULT_STYLES[style];
  const out: Record<string, unknown> = { ...defaults };
  for (const key of LOOK_KEYS) {
    let value: unknown;
    try {
      value = settings(styleSetting(style, key));
    } catch {
      value = undefined;
    }
    if (readsAs(key, value)) out[key] = normalized(key, value);
  }
  return out as unknown as TextLook;
}

/** The look a style gives a text of a scale. */
export function scaledLook(look: TextLook, scale: number): TextLook {
  return { ...look, fontSize: Math.min(MAX_SIZE, look.fontSize * scale) };
}

const REPORTS: { readonly [K in LookKey]: string } = {
  fontFamily: "must be a family name, read as the style's",
  fontSize: "must be a number above 0, read as the style's",
  bold: "must be true or false, read as the style's",
  italic: "must be true or false, read as the style's",
  color: "must be #rrggbb or #rrggbbaa, read as the style's",
  align: "must be an alignment, read as the style's",
};

/**
 * Reads a text box's data, with the document's styles; total, as an element
 * type's reader must be. Only the data is reported: the styles are settings.
 */
export function readText(
  data: ElementData,
  report: DataReport,
  settings: DocumentSettings = NO_SETTINGS,
): TextModel {
  const text = own(data, "text");
  if (text !== undefined && !isText(text))
    report("text", "must be shared text, read as empty");
  const style = own(data, "style");
  const styleFits =
    style === undefined ||
    style === null ||
    (typeof style === "string" && NAME_PATTERN.test(style));
  if (!styleFits) report("style", "must be a style name, read as body text");
  const scale = own(data, "scale");
  const scaleFits = scale === undefined || scale === null || isScale(scale);
  if (!scaleFits) report("scale", "must be a number above 0, read as 1");
  const mine: Record<string, unknown> = {};
  for (const key of LOOK_KEYS) {
    const value = own(data, key);
    if (value === undefined || value === null) continue;
    if (readsAs(key, value)) mine[key] = normalized(key, value);
    else report(key, REPORTS[key]);
  }
  const minHeight = own(data, "minHeight");
  const minHeightFits =
    minHeight === undefined || minHeight === null || isMinHeight(minHeight);
  if (!minHeightFits)
    report("minHeight", "must be a number above 0, read as the text's height");
  const styleName = typeof style === "string" && styleFits ? style : "body";
  const scaleValue = isScale(scale) ? scale : 1;
  const base = scaledLook(
    readStyle(settings, styleIdOf({ style: styleName })),
    scaleValue,
  );
  return {
    ...base,
    ...(mine as Partial<TextLook>),
    text: isText(text) ? text : EMPTY_TEXT,
    style: styleName,
    scale: scaleValue,
    own: mine as Partial<TextLook>,
    base,
    layout: own(data, "layout") ?? null,
    minHeight: isMinHeight(minHeight) ? minHeight : null,
  };
}

/** The alignment drawn: an unknown one as left. */
export function drawnAlign(model: Pick<TextLook, "align">): Align {
  return (ALIGNS as readonly string[]).includes(model.align)
    ? (model.align as Align)
    : "left";
}

/** Whether a value is one this version writes for a key of a look. */
export function isLookValue(key: string, value: unknown): boolean {
  switch (key) {
    case "fontFamily":
      return (FAMILIES as readonly unknown[]).includes(value);
    case "align":
      return (ALIGNS as readonly unknown[]).includes(value);
    case "fontSize":
      return isFontSize(value);
    case "bold":
    case "italic":
      return typeof value === "boolean";
    case "color":
      return isTextColor(value);
    default:
      return false;
  }
}

/** Whether a key is one of a look's. */
export function isLookKey(key: string): key is LookKey {
  return (LOOK_KEYS as readonly string[]).includes(key);
}

/** Whether a value is a style this version writes. */
export function isStyleId(value: unknown): value is StyleId {
  return (STYLES as readonly unknown[]).includes(value);
}

/** Two values of a look's key are the same (colours in any case). */
export function sameLookValue(key: LookKey, a: unknown, b: unknown): boolean {
  if (key === "color" && typeof a === "string" && typeof b === "string")
    return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

/** The scale of a text made at a zoom: a power of two, the nearest to 1 / zoom. */
export function scaleAt(zoom: number): number {
  if (!(zoom > 0) || !Number.isFinite(zoom)) return 1;
  const scale = 2 ** Math.round(-Math.log2(zoom));
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** The data of a new text box: its text, style and scale, and the keys it sets itself. */
export function newTextData(
  options: {
    readonly text?: string;
    readonly style?: StyleId;
    readonly scale?: number;
    /** The least height of the box: the height it was drawn with. */
    readonly minHeight?: number;
  } & Partial<Omit<TextLook, "fontFamily" | "align">> & {
      readonly fontFamily?: Family;
      readonly align?: Align;
    },
): ElementData {
  // Tabs become spaces: the canvas cannot draw a tab stop (docs/adr/0011).
  const content = (options.text ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, " ");
  const data: ElementData = {
    text: {
      $y: "text",
      delta: [{ insert: content.endsWith("\n") ? content : `${content}\n` }],
    },
    style: options.style ?? "body",
    scale: options.scale ?? 1,
  };
  for (const key of LOOK_KEYS) {
    const value = options[key];
    if (value !== undefined) data[key] = normalized(key, value) as DataValue;
  }
  if (options.minHeight !== undefined) data["minHeight"] = options.minHeight;
  return data;
}
