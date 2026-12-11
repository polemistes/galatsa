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
// | `fontFamily` | `sans`, `serif`, `mono`, or `font:<id>` (docs/adr/0058)     | the style's           |
// | `fontSize`   | Font size in world units, above 0, at most MAX_SIZE        | the style's × `scale` |
// | `bold`       | true or false: the whole text                              | the style's           |
// | `italic`     | true or false: the whole text                              | the style's           |
// | `color`      | `"#rrggbb"`, `"#rrggbbaa"` or `"palette:<n>"`              | the style's           |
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
// character upright or regular in a bold or italic text), `color` and `size`
// (a factor of the paragraph's size, docs/adr/next-character-sizes.md) on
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
  fontIdOf,
  isColorValue,
  type Color,
  type DataReport,
  type DocumentSettings,
} from "@galatsa/extension-api";
import {
  readLink,
  type DataValue,
  type ElementData,
  type YTextValue,
} from "@galatsa/core";

export const TEXT_EXTENSION = "galatsa.text";
export const TEXT_TYPE = `${TEXT_EXTENSION}/text`;

export const FAMILIES = ["sans", "serif", "mono"] as const;
export const ALIGNS = ["left", "center", "right"] as const;
/** The styles every presentation has: they cannot be removed. */
export const STYLES = ["title", "subtitle", "body"] as const;
export type Family = (typeof FAMILIES)[number];
export type Align = (typeof ALIGNS)[number];
/** One of the styles every presentation has. */
export type BuiltInStyle = (typeof STYLES)[number];
/**
 * A style's id: a built-in one, or one the user added (docs/adr/0057), whose
 * id is made at random and never shown.
 */
export type StyleId = string;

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
export const DEFAULT_STYLES: { readonly [S in BuiltInStyle]: TextLook } = {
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

/**
 * The keys that describe a style besides its look (docs/adr/0057): `name`,
 * the name the user gave it (a style the user added has one; a built-in one
 * has one where the user renamed it); `order`, where it stands in lists; and
 * `removed`, true where the user removed it. A removed style keeps its look,
 * so the texts that use it look as they did; it is no longer offered.
 */
export const STYLE_META_KEYS = ["name", "order", "removed"] as const;
export type StyleMetaKey = (typeof STYLE_META_KEYS)[number];

/** The longest name of a style, in characters (UTF-16 code units). */
export const MAX_STYLE_NAME = 100;

/** The document setting of one key of a style. */
export function styleSetting(style: StyleId, key: LookKey | StyleMetaKey): string {
  return `${STYLE_SETTING_PREFIX}${style}.${key}`;
}

const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export interface TextModel extends TextLook {
  readonly text: YTextValue;
  /** As stored: may be a style this version does not know (drawn as body text). */
  readonly style: string;
  /** The style it is drawn with: the stored one where the document has it, else body text. */
  readonly styleId: StyleId;
  readonly scale: number;
  /** What the text sets itself, over its style. */
  readonly own: Partial<TextLook>;
  /** Its style's look, the size multiplied by the scale. */
  readonly base: TextLook;
  /** The stored line breaking, as stored (null where there is none). */
  readonly layout: DataValue | null;
  /** The least height of the box (null: the text's height). */
  readonly minHeight: number | null;
  /**
   * The look of each style a paragraph names (docs/adr/0057), by the name it
   * gives: that style's, at the text's scale, with what the text sets
   * itself laid over it, as over its own style. Empty where no paragraph
   * names one.
   */
  readonly paragraphStyles: { readonly [name: string]: TextLook };
}

export const EMPTY_TEXT: YTextValue = { $y: "text", delta: [] };

/**
 * A colour as text and table data store it: "#rrggbb" or "#rrggbbaa", or a
 * colour of the palette, "palette:<n>" (docs/adr/0059).
 */
export function isTextColor(value: unknown): value is string {
  return isColorValue(value);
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
      // A generic name, or one of the presentation's own fonts (docs/adr/0058).
      return (
        typeof value === "string" &&
        (NAME_PATTERN.test(value) || fontIdOf(value) !== null)
      );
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

/** Whether a value is one of the styles every presentation has. */
export function isBuiltInStyle(value: unknown): value is BuiltInStyle {
  return (STYLES as readonly unknown[]).includes(value);
}

/** Whether a value can be the id of a style (a built-in one, or one a user added). */
export function isStyleName(value: unknown): value is StyleId {
  return typeof value === "string" && NAME_PATTERN.test(value);
}

function setting(settings: DocumentSettings, key: string): unknown {
  try {
    return settings(key);
  } catch {
    return undefined;
  }
}

/** A name a style can have: text of 1 to MAX_STYLE_NAME characters, not only spaces. */
export function isStyleTitle(value: unknown): value is string {
  return (
    typeof value === "string" && value.length <= MAX_STYLE_NAME && value.trim().length > 0
  );
}

/** The name the user gave a style, or null (a built-in style is named by the program). */
export function styleTitle(settings: DocumentSettings, style: StyleId): string | null {
  const name = setting(settings, styleSetting(style, "name"));
  return isStyleTitle(name) ? name : null;
}

/** Whether the document has the style: a built-in one, or one a user added (removed or not). */
export function styleExists(
  settings: DocumentSettings,
  style: unknown,
): style is StyleId {
  return (
    isBuiltInStyle(style) || (isStyleName(style) && styleTitle(settings, style) !== null)
  );
}

/** Whether a style the user added was removed (a built-in one never is). */
export function styleRemoved(settings: DocumentSettings, style: StyleId): boolean {
  return (
    !isBuiltInStyle(style) && setting(settings, styleSetting(style, "removed")) === true
  );
}

/** Whether a style can be chosen for a text: the document has it, and it is not removed. */
export function isChoosableStyle(
  settings: DocumentSettings,
  style: unknown,
): style is StyleId {
  return styleExists(settings, style) && !styleRemoved(settings, style);
}

/** Where a style stands in lists: the built-in ones first, in their order. */
export function styleOrder(settings: DocumentSettings, style: StyleId): number {
  const builtIn = STYLES.indexOf(style as BuiltInStyle);
  if (builtIn >= 0) return builtIn - STYLES.length;
  const order = setting(settings, styleSetting(style, "order"));
  return typeof order === "number" && Number.isFinite(order) ? order : 0;
}

/**
 * The style a text is drawn with, by the name it stores: the document's
 * style of that id, or body text where the document has none (a style of a
 * later version, or one whose settings have not come yet).
 */
export function styleIdOf(
  model: Pick<TextModel, "style">,
  settings: DocumentSettings = NO_SETTINGS,
): StyleId {
  return styleExists(settings, model.style) ? model.style : "body";
}

/**
 * The settings a text of a stored style reads: its style's, and body
 * text's, which it is drawn with until its style's settings come.
 */
export function styleSettingsOf(style: string): string[] {
  const own = `${STYLE_SETTING_PREFIX}${style}.`;
  return isBuiltInStyle(style) || !isStyleName(style)
    ? [isBuiltInStyle(style) ? own : `${STYLE_SETTING_PREFIX}body.`]
    : [own, `${STYLE_SETTING_PREFIX}body.`];
}

/**
 * A style of the document: each key the document sets, the default's
 * elsewhere. A style the user added starts from body text's defaults.
 */
export function readStyle(settings: DocumentSettings, style: StyleId): TextLook {
  const defaults = isBuiltInStyle(style) ? DEFAULT_STYLES[style] : DEFAULT_STYLES.body;
  const out: Record<string, unknown> = { ...defaults };
  for (const key of LOOK_KEYS) {
    const value = setting(settings, styleSetting(style, key));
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
  color: "must be #rrggbb, #rrggbbaa or palette:<n>, read as the style's",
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
  const styleId = styleIdOf({ style: styleName }, settings);
  const base = scaledLook(readStyle(settings, styleId), scaleValue);
  const paragraphStyles: Record<string, TextLook> = {};
  if (isText(text))
    for (const name of paragraphStyleNames(text))
      paragraphStyles[name] = {
        ...scaledLook(
          readStyle(settings, styleIdOf({ style: name }, settings)),
          scaleValue,
        ),
        ...(mine as Partial<TextLook>),
      };
  return {
    ...base,
    ...(mine as Partial<TextLook>),
    text: isText(text) ? text : EMPTY_TEXT,
    style: styleName,
    styleId,
    scale: scaleValue,
    own: mine as Partial<TextLook>,
    base,
    layout: own(data, "layout") ?? null,
    minHeight: isMinHeight(minHeight) ? minHeight : null,
    paragraphStyles,
  };
}

/** The most styles of paragraphs one text reads: more than any text needs. */
const MAX_PARAGRAPH_STYLES = 64;

/**
 * The styles the paragraphs of a text name: the attribute `style` of a
 * "\n" (docs/adr/0057), where it can be the id of a style.
 */
export function paragraphStyleNames(text: YTextValue): string[] {
  const names = new Set<string>();
  for (const op of text.delta as readonly unknown[]) {
    if (op === null || typeof op !== "object") continue;
    const { insert, attributes } = op as { insert?: unknown; attributes?: unknown };
    if (typeof insert !== "string" || !insert.includes("\n")) continue;
    if (attributes === null || typeof attributes !== "object") continue;
    const style = (attributes as { style?: unknown }).style;
    if (isStyleName(style)) names.add(style);
    if (names.size >= MAX_PARAGRAPH_STYLES) break;
  }
  return [...names];
}

/**
 * The stops the characters of a text link to (docs/adr/0057), for the
 * element's `refs`, so a copy that takes a stop along links to its copy.
 */
export function linkedStops(text: YTextValue): string[] {
  const stops = new Set<string>();
  for (const op of text.delta as readonly unknown[]) {
    if (op === null || typeof op !== "object") continue;
    const { attributes } = op as { attributes?: unknown };
    if (attributes === null || typeof attributes !== "object") continue;
    const link = readLink((attributes as { link?: unknown }).link);
    if (link !== null && "stop" in link) stops.add(link.stop);
  }
  return [...stops];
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
      return (FAMILIES as readonly unknown[]).includes(value) || fontIdOf(value) !== null;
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

/** Whether a value is a built-in style (`isChoosableStyle` also takes the document's own). */
export function isStyleId(value: unknown): value is BuiltInStyle {
  return isBuiltInStyle(value);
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
