// SPDX-License-Identifier: GPL-3.0-or-later

// The parts of CSS an SVG file uses for its look (docs/adr/0054): colours,
// the declarations of a `style` attribute, and simple rules in a `<style>`
// element (by element name, class and id). Colours follow CSS Color Level 4
// (https://www.w3.org/TR/css-color-4/), as far as SVG files use it.

/** A colour: red, green and blue from 0 to 255, and alpha from 0 to 1. */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/** The 148 colour names of CSS Color Level 4, section 6.1. */
const NAMED =
  "aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff," +
  "beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff," +
  "blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00," +
  "chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c," +
  "cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9," +
  "darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b," +
  "darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000," +
  "darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f," +
  "darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493," +
  "deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff," +
  "firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff," +
  "gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080," +
  "green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4," +
  "indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa," +
  "lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6," +
  "lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3," +
  "lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a," +
  "lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899," +
  "lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00," +
  "limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000," +
  "mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db," +
  "mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a," +
  "mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970," +
  "mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080," +
  "oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500," +
  "orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee," +
  "palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb," +
  "plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000," +
  "rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072," +
  "sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0," +
  "skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa," +
  "springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8," +
  "tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff," +
  "whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32";

const NAMED_COLORS: ReadonlyMap<string, string> = new Map(
  NAMED.split(",").map((pair) => pair.split(":") as [string, string]),
);

/** The number of colour names (148): a test checks the table against it. */
export const NAMED_COLOR_COUNT = NAMED_COLORS.size;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

function hex(digits: string): Rgba | null {
  const d =
    digits.length === 3 || digits.length === 4
      ? [...digits].map((c) => c + c).join("")
      : digits;
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(d)) return null;
  return {
    r: parseInt(d.slice(0, 2), 16),
    g: parseInt(d.slice(2, 4), 16),
    b: parseInt(d.slice(4, 6), 16),
    a: d.length === 8 ? parseInt(d.slice(6, 8), 16) / 255 : 1,
  };
}

/** A component of rgb(): a number from 0 to 255, or a percentage. */
function channel(text: string): number | null {
  const n = parseFloat(text);
  if (!Number.isFinite(n)) return null;
  return clamp(text.endsWith("%") ? (n * 255) / 100 : n, 0, 255);
}

function alpha(text: string | undefined): number | null {
  if (text === undefined) return 1;
  const n = parseFloat(text);
  if (!Number.isFinite(n)) return null;
  return clamp(text.endsWith("%") ? n / 100 : n, 0, 1);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  // CSS Color 4, section 7.1.
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** The arguments of a colour function, by commas or spaces, with "/" before alpha. */
function args(inside: string): string[] {
  return inside
    .replace(/\//g, " / ")
    .split(/[\s,]+/)
    .filter((part) => part !== "");
}

/**
 * A CSS colour, or null for one this reader does not know. `none` and
 * `currentColor` are the caller's; `transparent` is a colour of alpha 0.
 */
export function parseColor(value: string): Rgba | null {
  const text = value.trim().toLowerCase();
  if (text.startsWith("#")) return hex(text.slice(1));
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const named = NAMED_COLORS.get(text);
  if (named !== undefined) return hex(named);
  const fn = /^(rgba?|hsla?)\((.*)\)$/.exec(text);
  if (fn === null) return null;
  const parts = args(fn[2]!);
  const slash = parts.indexOf("/");
  const values = slash < 0 ? parts : parts.slice(0, slash);
  const a = alpha(slash < 0 ? values[3] : parts[slash + 1]);
  if (values.length < 3 || a === null) return null;
  if (fn[1]!.startsWith("rgb")) {
    const [r, g, b] = values.slice(0, 3).map(channel);
    if (r === null || g === null || b === null) return null;
    return { r: r!, g: g!, b: b!, a };
  }
  const h = parseFloat(values[0]!);
  const s = parseFloat(values[1]!);
  const l = parseFloat(values[2]!);
  if (![h, s, l].every(Number.isFinite)) return null;
  const [r, g, b] = hslToRgb(
    ((h % 360) + 360) % 360,
    clamp(s, 0, 100) / 100,
    clamp(l, 0, 100) / 100,
  );
  return { r, g, b, a };
}

/** A colour as shapes store it: "#rrggbb", or "#rrggbbaa" when not opaque. */
export function colorHex(color: Rgba, opacity = 1): string {
  const two = (v: number): string =>
    Math.round(clamp(v, 0, 255))
      .toString(16)
      .padStart(2, "0");
  const a = clamp(color.a * opacity, 0, 1);
  const rgb = `#${two(color.r)}${two(color.g)}${two(color.b)}`;
  return a >= 1 ? rgb : `${rgb}${two(a * 255)}`;
}

/** The declarations of a `style` attribute or rule, by property, in order (later ones win). */
export function parseDeclarations(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of stripComments(text).split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, "")
      .trim();
    if (name !== "" && value !== "") out.set(name, value);
  }
  return out;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?(\*\/|$)/g, " ");
}

/** A simple selector: an element name (or none), classes and an id. */
export interface Selector {
  readonly tag: string | null;
  readonly classes: readonly string[];
  readonly id: string | null;
  /** How specific it is, as one number: ids, then classes, then names. */
  readonly specificity: number;
}

/** A rule of a style sheet: its selector, its declarations, and its place in the sheet. */
export interface Rule {
  readonly selector: Selector;
  readonly declarations: ReadonlyMap<string, string>;
  readonly order: number;
}

const SIMPLE = /^(\*|[a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/;

function parseSelector(text: string): Selector | null {
  const match = SIMPLE.exec(text.trim());
  if (match === null || text.trim() === "") return null;
  const tag = match[1] === undefined || match[1] === "*" ? null : match[1].toLowerCase();
  const classes: string[] = [];
  let id: string | null = null;
  for (const part of match[2]!.match(/[.#][\w-]+/g) ?? []) {
    if (part[0] === ".") classes.push(part.slice(1));
    else if (id === null) id = part.slice(1);
    else return null;
  }
  return {
    tag,
    classes,
    id,
    specificity:
      (id !== null ? 10_000 : 0) + classes.length * 100 + (tag !== null ? 1 : 0),
  };
}

/**
 * The rules of a style sheet that this reader can match: selectors of an
 * element name, classes and an id, in lists. `skipped` counts the others
 * (descendants, attributes, pseudo-classes) and at-rules, which are left out;
 * nothing a sheet names is ever loaded.
 */
export function parseStyleSheet(
  text: string,
  first = 0,
): { rules: Rule[]; skipped: number } {
  const rules: Rule[] = [];
  let skipped = 0;
  let order = first;
  const css = stripComments(text);
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open < 0) break;
    const prelude = css.slice(at, open).trim();
    // The block, over nested blocks (an at-rule's).
    let depth = 1;
    let end = open + 1;
    while (end < css.length && depth > 0) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}") depth--;
      end++;
    }
    const body = css.slice(open + 1, end - 1);
    at = end;
    // A statement at-rule before it ("@import url(...);") ends at its ";".
    const statements = prelude.split(";");
    const selectorText = statements[statements.length - 1]!.trim();
    skipped += statements.slice(0, -1).filter((s) => s.trim().startsWith("@")).length;
    if (selectorText.startsWith("@")) {
      skipped++;
      continue;
    }
    const declarations = parseDeclarations(body);
    for (const part of selectorText.split(",")) {
      const selector = parseSelector(part);
      if (selector === null) {
        skipped++;
        continue;
      }
      rules.push({ selector, declarations, order: order++ });
    }
  }
  // A trailing statement at-rule.
  skipped += (css.slice(at).match(/@[a-z-]+[^;{]*;/gi) ?? []).length;
  return { rules, skipped };
}

/** Whether a selector matches an element of this name, classes and id. */
export function matches(
  selector: Selector,
  element: {
    readonly tag: string;
    readonly classes: readonly string[];
    readonly id: string | null;
  },
): boolean {
  if (selector.tag !== null && selector.tag !== element.tag) return false;
  if (selector.id !== null && selector.id !== element.id) return false;
  return selector.classes.every((c) => element.classes.includes(c));
}
