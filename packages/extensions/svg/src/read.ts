// SPDX-License-Identifier: GPL-3.0-or-later

// The SVG reader (docs/adr/0054-import-svg-and-pdf.md): an SVG file read
// into a drawing of shapes, texts, images and groups (model.ts), in the
// pixels of the image at its natural size, as the program draws the file
// as an image (`svgAtSize` in @galatsa/renderer: the file's viewBox, or one
// of its width and height, fitted to the image). Loaded only when an image
// is converted.
//
// What it cannot keep, it tells in notices, never silently: dashes,
// markers, filters, masks, clipping, patterns, text on a path, more than two
// colours in a gradient, skewed text and images, style rules it cannot
// match, fonts it replaces. Nothing the file names is ever loaded: an image
// is kept only when it is in the file (a data: URL), as when it is drawn.

import { imageFacts, svgLength } from "@galatsa/extension-image/view";
import { MAX_POINTS } from "@galatsa/extension-shape";
import type { AssetId } from "@galatsa/core";
import type { Fill } from "@galatsa/extension-api";
import {
  colorHex,
  matches,
  parseColor,
  parseDeclarations,
  parseStyleSheet,
  type Rgba,
  type Rule,
} from "./css.ts";
import {
  ellipseRun,
  evenOddAsNonzero,
  numbers,
  parsePathData,
  parseTransform,
  pointList,
  rectRun,
} from "./geometry.ts";
import {
  IDENTITY,
  mapRuns,
  meanScale,
  multiply,
  translate,
  type Matrix,
  type Run,
} from "./matrix.ts";
import {
  MAX_ELEMENTS,
  type DrawingItem,
  type GroupItem,
  type ImageItem,
  type ShapeItem,
  type TextItem,
  type TextSpan,
} from "./model.ts";
import { isForeign, localName, parseXml, type XmlElement } from "./xml.ts";

/** The keys of the notices the reader gives (namespace "galatsa.svg"). */
export type SvgNotice =
  | "notice.dashes"
  | "notice.markers"
  | "notice.filter"
  | "notice.mask"
  | "notice.clip"
  | "notice.pattern"
  | "notice.text-path"
  | "notice.foreign-object"
  | "notice.external-image"
  | "notice.image-unreadable"
  | "notice.gradient-stops"
  | "notice.stroke-gradient"
  | "notice.skewed"
  | "notice.stroke-uneven"
  | "notice.font"
  | "notice.css"
  | "notice.group-opacity"
  | "notice.even-odd"
  | "notice.too-many-points"
  | "notice.text-letters"
  | "notice.text-sizes"
  | "notice.incomplete";

export interface ReaderNotice {
  readonly key: SvgNotice;
  readonly values?: { readonly [name: string]: string | number };
}

/** An image found in the file, to be stored; items name it `embedded:<index>`. */
export interface EmbeddedImage {
  readonly bytes: Uint8Array;
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  readonly width: number;
  readonly height: number;
}

export interface ReadSvgResult {
  /** Null when the text is not an SVG file. */
  readonly items: DrawingItem[] | null;
  readonly notices: ReaderNotice[];
  readonly images: EmbeddedImage[];
  /** False when there were more items than MAX_ELEMENTS and reading stopped. */
  readonly withinLimit: boolean;
}

/** The asset placeholder of an embedded image. */
export const EMBEDDED = "embedded:";

// ---------------------------------------------------------------------------
// Style
// ---------------------------------------------------------------------------

/** Properties a child takes from its parent unless it sets them itself. */
const INHERITED: ReadonlySet<string> = new Set([
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linejoin",
  "stroke-linecap",
  "stroke-dasharray",
  "marker-start",
  "marker-mid",
  "marker-end",
  "visibility",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-anchor",
  "xml:space",
]);

/** Attributes that are style properties (presentation attributes). */
const PRESENTATION: ReadonlySet<string> = new Set([
  ...INHERITED,
  "opacity",
  "display",
  "filter",
  "mask",
  "clip-path",
  "stop-color",
  "stop-opacity",
]);

type Style = ReadonlyMap<string, string>;

const FONT_KEYWORDS: { readonly [k: string]: number } = {
  "xx-small": 9,
  "x-small": 10,
  small: 13,
  medium: 16,
  large: 18,
  "x-large": 24,
  "xx-large": 32,
};

const DEFAULT_FONT_SIZE = 16;

/** Unit factors to user units (CSS pixels). */
const UNITS: { readonly [unit: string]: number } = {
  "": 1,
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  pt: 96 / 72,
  pc: 16,
  q: 96 / 101.6,
};

/**
 * A length or coordinate in user units: a number with a unit, a percentage
 * of `percentOf`, or em and ex of the font size. Undefined if it cannot be read.
 */
function length(
  value: string | undefined,
  percentOf: number,
  fontSize = DEFAULT_FONT_SIZE,
): number | undefined {
  if (value === undefined) return undefined;
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)\s*$/.exec(
    value,
  );
  if (match === null) return undefined;
  const n = Number(match[1]);
  const unit = match[2]!.toLowerCase();
  let out: number | undefined;
  if (unit === "%") out = (n / 100) * percentOf;
  else if (unit === "em") out = n * fontSize;
  else if (unit === "ex") out = n * fontSize * 0.5;
  else if (Object.hasOwn(UNITS, unit)) out = n * UNITS[unit]!;
  return out !== undefined && Number.isFinite(out) ? out : undefined;
}

/** An opacity: a number or a percentage, within 0 to 1; 1 if it cannot be read. */
function opacity(value: string | undefined): number {
  if (value === undefined) return 1;
  const text = value.trim();
  const n = text.endsWith("%") ? parseFloat(text) / 100 : parseFloat(text);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

/** The first family of a font-family list, without quotes. */
function firstFamily(value: string): string {
  const first = value.split(",")[0] ?? "";
  return first
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
}

const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
]);

/** The program's family nearest to a CSS font-family list. */
function familyOf(value: string | undefined): "sans" | "serif" | "mono" {
  const family = firstFamily(value ?? "").toLowerCase();
  if (/mono|courier|consol|menlo|code/.test(family)) return "mono";
  if (family.includes("sans")) return "sans";
  if (/serif|times|georgia|garamond|palatino|cambria|baskerville|book/.test(family))
    return "serif";
  return "sans";
}

// ---------------------------------------------------------------------------
// The reader
// ---------------------------------------------------------------------------

interface Viewport {
  readonly w: number;
  readonly h: number;
}

interface Place {
  /** From the element's user units to image pixels. */
  readonly matrix: Matrix;
  /** The computed style of the parent. */
  readonly style: Style;
  readonly viewport: Viewport;
  /** Opacity of the groups around, multiplied into what they hold. */
  readonly opacity: number;
  /** Ids of the `use` elements being followed, against loops. */
  readonly using: ReadonlySet<string>;
  readonly depth: number;
}

/** How deep `use` and nesting are followed. */
const MAX_NESTING = 64;
/** How many elements are visited at most: `use` can repeat a part many times. */
const MAX_VISITS = 400_000;

const NOT_DRAWN: ReadonlySet<string> = new Set([
  "defs",
  "style",
  "title",
  "desc",
  "metadata",
  "script",
  "linearGradient",
  "radialGradient",
  "symbol",
  "clipPath",
  "mask",
  "pattern",
  "marker",
  "filter",
  "cursor",
  "font",
  "font-face",
  "view",
]);

const SHAPES: ReadonlySet<string> = new Set([
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
]);

/** The natural size of the image the file is drawn as, and options. */
export interface ReadSvgOptions {
  readonly width: number;
  readonly height: number;
}

/** Reads an SVG file's text into a drawing. Never throws. */
export function readSvg(text: string, options: ReadSvgOptions): ReadSvgResult {
  const notices: ReaderNotice[] = [];
  const images: EmbeddedImage[] = [];
  const report = (key: SvgNotice, values?: ReaderNotice["values"]): void => {
    notices.push(values === undefined ? { key } : { key, values });
  };
  const { root, complete } = parseXml(text);
  if (root === null || localName(root) !== "svg")
    return { items: null, notices, images, withinLimit: true };
  if (!complete) report("notice.incomplete");

  // Ids, and the style sheets, in document order.
  const ids = new Map<string, XmlElement>();
  const sheets: string[] = [];
  const index = (element: XmlElement): void => {
    const id = element.attributes.get("id");
    if (id !== undefined && !ids.has(id)) ids.set(id, element);
    if (localName(element) === "style") {
      const type = element.attributes.get("type");
      if (
        type === undefined ||
        type.trim() === "" ||
        type.trim().toLowerCase() === "text/css"
      )
        sheets.push(
          element.children.filter((c): c is string => typeof c === "string").join(""),
        );
    }
    for (const child of element.children) if (typeof child !== "string") index(child);
  };
  index(root);
  const rules: Rule[] = [];
  let skipped = 0;
  for (const sheet of sheets) {
    const read = parseStyleSheet(sheet, rules.length);
    rules.push(...read.rules);
    skipped += read.skipped;
  }
  if (skipped > 0) report("notice.css", { count: skipped });
  const byKey = new Map<string, Rule[]>();
  for (const rule of rules) {
    const s = rule.selector;
    const key =
      s.id !== null
        ? `#${s.id}`
        : s.classes.length > 0
          ? `.${s.classes[0]}`
          : s.tag !== null
            ? s.tag
            : "*";
    let list = byKey.get(key);
    if (list === undefined) byKey.set(key, (list = []));
    list.push(rule);
  }

  const computeStyle = (element: XmlElement, parent: Style): Map<string, string> => {
    const style = new Map<string, string>();
    for (const [key, value] of parent) if (INHERITED.has(key)) style.set(key, value);
    const specified = new Map<string, string>();
    for (const [key, value] of element.attributes)
      if (PRESENTATION.has(key)) specified.set(key, value.trim());
    if (byKey.size > 0) {
      const tag = localName(element);
      const classes = (element.attributes.get("class") ?? "")
        .split(/\s+/)
        .filter((c) => c !== "");
      const id = element.attributes.get("id") ?? null;
      const candidates = new Set<Rule>();
      const add = (key: string) => byKey.get(key)?.forEach((r) => candidates.add(r));
      add("*");
      add(tag);
      if (id !== null) add(`#${id}`);
      for (const c of classes) add(`.${c}`);
      const matching = [...candidates]
        .filter((r) => matches(r.selector, { tag, classes, id }))
        .sort(
          (a, b) => a.selector.specificity - b.selector.specificity || a.order - b.order,
        );
      for (const rule of matching)
        for (const [key, value] of rule.declarations) specified.set(key, value);
    }
    const inline = element.attributes.get("style");
    if (inline !== undefined)
      for (const [key, value] of parseDeclarations(inline)) specified.set(key, value);
    const parentSize = Number(parent.get("font-size") ?? DEFAULT_FONT_SIZE);
    for (const [key, raw] of specified) {
      if (raw === "inherit") {
        const from = parent.get(key);
        if (from !== undefined) style.set(key, from);
        else style.delete(key);
        continue;
      }
      if (key === "font-size") {
        const lower = raw.toLowerCase();
        const keyword = Object.hasOwn(FONT_KEYWORDS, lower)
          ? FONT_KEYWORDS[lower]
          : undefined;
        const size =
          keyword ??
          (raw === "smaller"
            ? parentSize / 1.2
            : raw === "larger"
              ? parentSize * 1.2
              : length(raw, parentSize, parentSize));
        if (size !== undefined && size > 0) style.set(key, String(size));
        continue;
      }
      style.set(key, raw);
    }
    if (!style.has("font-size")) style.set("font-size", String(parentSize));
    return style;
  };

  let visits = 0;
  let items = 0;
  let withinLimit = true;
  const count = (): boolean => {
    items += 1;
    if (items > MAX_ELEMENTS) withinLimit = false;
    return withinLimit;
  };

  const fontSize = (style: Style): number =>
    Number(style.get("font-size") ?? DEFAULT_FONT_SIZE);
  const diagonal = (v: Viewport): number => Math.sqrt((v.w * v.w + v.h * v.h) / 2);
  const coordinate = (
    element: XmlElement,
    name: string,
    style: Style,
    along: number,
    fallback = 0,
  ): number => length(element.attributes.get(name), along, fontSize(style)) ?? fallback;

  /** Reports the effects on an element this reader leaves out. */
  const reportEffects = (style: Style): void => {
    const set = (key: string): boolean => {
      const v = style.get(key);
      return v !== undefined && v !== "" && v !== "none";
    };
    if (set("filter")) report("notice.filter");
    if (set("mask")) report("notice.mask");
    if (set("clip-path")) report("notice.clip");
  };

  // --- Paint ---------------------------------------------------------------

  type Paint =
    | { readonly kind: "none" }
    | { readonly kind: "color"; readonly color: Rgba }
    | { readonly kind: "gradient"; readonly element: XmlElement };

  const paint = (value: string | undefined, style: Style, fallback: Paint): Paint => {
    if (value === undefined) return fallback;
    const text = value.trim();
    if (text === "none") return { kind: "none" };
    const url = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)\s*(.*)$/.exec(text);
    if (url !== null) {
      const target = ids.get(url[1]!);
      const name = target === undefined ? "" : localName(target);
      if (name === "linearGradient" || name === "radialGradient")
        return { kind: "gradient", element: target! };
      if (name === "pattern") report("notice.pattern");
      const rest = url[2]!.trim();
      return rest === "" ? { kind: "none" } : paint(rest, style, { kind: "none" });
    }
    if (text.toLowerCase() === "currentcolor") {
      const color = parseColor(style.get("color") ?? "black");
      return color === null
        ? { kind: "color", color: { r: 0, g: 0, b: 0, a: 1 } }
        : { kind: "color", color };
    }
    const color = parseColor(text);
    // A colour this reader cannot read: what browsers do with an invalid value.
    return color === null ? fallback : { kind: "color", color };
  };

  /** A gradient's attribute, from it or the gradients it names with href. */
  const gradientChain = (element: XmlElement): XmlElement[] => {
    const chain: XmlElement[] = [element];
    for (let i = 0; i < 8; i++) {
      const href = hrefOf(chain[chain.length - 1]!);
      const next = href?.startsWith("#") ? ids.get(href.slice(1)) : undefined;
      if (next === undefined || chain.includes(next)) break;
      const name = localName(next);
      if (name !== "linearGradient" && name !== "radialGradient") break;
      chain.push(next);
    }
    return chain;
  };

  const gradientStops = (chain: XmlElement[]): Rgba[] => {
    for (const g of chain) {
      const stops = g.children.filter(
        (c): c is XmlElement => typeof c !== "string" && localName(c) === "stop",
      );
      if (stops.length === 0) continue;
      return stops.map((stop) => {
        const style = computeStyle(stop, new Map());
        const color =
          (style.get("stop-color") ?? "black").toLowerCase() === "currentcolor"
            ? parseColor(style.get("color") ?? "black")
            : parseColor(style.get("stop-color") ?? "black");
        const base = color ?? { r: 0, g: 0, b: 0, a: 1 };
        return { ...base, a: base.a * opacity(style.get("stop-opacity")) };
      });
    }
    return [];
  };

  /** A gradient as a fill: its first and last colour, its direction through the shape's transform. */
  const gradientFill = (
    element: XmlElement,
    box: { w: number; h: number },
    matrix: Matrix,
    alpha: number,
  ): Fill | null => {
    const chain = gradientChain(element);
    const stops = gradientStops(chain);
    if (stops.length === 0) return null;
    if (stops.length > 2) report("notice.gradient-stops");
    const first = colorHex(stops[0]!, alpha);
    const last = colorHex(stops[stops.length - 1]!, alpha);
    if (stops.length === 1) return first;
    const attr = (name: string): string | undefined => {
      for (const g of chain) {
        const v = g.attributes.get(name);
        if (v !== undefined) return v;
      }
      return undefined;
    };
    if (localName(element) === "radialGradient")
      return { kind: "radial", from: first, to: last };
    const bounding =
      (attr("gradientUnits") ?? "objectBoundingBox").trim() !== "userSpaceOnUse";
    const value = (name: string, fallback: number): number => {
      const v = attr(name);
      if (v === undefined) return fallback;
      const n =
        bounding && v.trim().endsWith("%")
          ? parseFloat(v) / 100
          : (length(v, 1) ?? fallback);
      return Number.isFinite(n) ? n : fallback;
    };
    let dx = value("x2", 1) - value("x1", 0);
    let dy = value("y2", 0) - value("y1", 0);
    const transform = attr("gradientTransform");
    const g =
      transform === undefined ? IDENTITY : (parseTransform(transform) ?? IDENTITY);
    [dx, dy] = [g[0] * dx + g[2] * dy, g[1] * dx + g[3] * dy];
    if (bounding) [dx, dy] = [dx * box.w, dy * box.h];
    [dx, dy] = [matrix[0] * dx + matrix[2] * dy, matrix[1] * dx + matrix[3] * dy];
    if (Math.hypot(dx, dy) < 1e-12) return last;
    const degrees = (Math.atan2(dx, -dy) * 180) / Math.PI;
    const angle = ((degrees % 360) + 360) % 360;
    return { kind: "linear", from: first, to: last, angle: angle >= 360 ? 0 : angle };
  };

  // --- Shapes --------------------------------------------------------------

  const geometry = (
    element: XmlElement,
    name: string,
    style: Style,
    viewport: Viewport,
  ): Run[] => {
    const a = element.attributes;
    const w = viewport.w;
    const h = viewport.h;
    switch (name) {
      case "path":
        return parsePathData(a.get("d") ?? "");
      case "rect": {
        const rw = coordinate(element, "width", style, w);
        const rh = coordinate(element, "height", style, h);
        if (!(rw > 0) || !(rh > 0)) return [];
        const rxRaw = length(a.get("rx"), w, fontSize(style));
        const ryRaw = length(a.get("ry"), h, fontSize(style));
        let rx = rxRaw !== undefined && rxRaw >= 0 ? rxRaw : undefined;
        let ry = ryRaw !== undefined && ryRaw >= 0 ? ryRaw : undefined;
        rx ??= ry ?? 0;
        ry ??= rx;
        return [
          rectRun(
            coordinate(element, "x", style, w),
            coordinate(element, "y", style, h),
            rw,
            rh,
            Math.min(rx, rw / 2),
            Math.min(ry, rh / 2),
          ),
        ];
      }
      case "circle": {
        const r = coordinate(element, "r", style, diagonal(viewport));
        if (!(r > 0)) return [];
        return [
          ellipseRun(
            coordinate(element, "cx", style, w),
            coordinate(element, "cy", style, h),
            r,
            r,
          ),
        ];
      }
      case "ellipse": {
        const rxRaw = length(a.get("rx"), w, fontSize(style));
        const ryRaw = length(a.get("ry"), h, fontSize(style));
        const rx = rxRaw ?? ryRaw ?? 0;
        const ry = ryRaw ?? rxRaw ?? 0;
        if (!(rx > 0) || !(ry > 0)) return [];
        return [
          ellipseRun(
            coordinate(element, "cx", style, w),
            coordinate(element, "cy", style, h),
            rx,
            ry,
          ),
        ];
      }
      case "line":
        return [
          {
            closed: false,
            points: [
              {
                x: coordinate(element, "x1", style, w),
                y: coordinate(element, "y1", style, h),
              },
              {
                x: coordinate(element, "x2", style, w),
                y: coordinate(element, "y2", style, h),
              },
            ],
          },
        ];
      case "polyline":
      case "polygon": {
        const points = pointList(a.get("points") ?? "");
        if (points.length < 2) return [];
        return [{ closed: name === "polygon", points }];
      }
      default:
        return [];
    }
  };

  const extent = (runs: readonly Run[]): { w: number; h: number } => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const run of runs)
      for (const p of run.points) {
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
    return x0 <= x1 ? { w: x1 - x0, h: y1 - y0 } : { w: 0, h: 0 };
  };

  const shape = (
    element: XmlElement,
    name: string,
    style: Style,
    place: Place,
  ): ShapeItem[] => {
    if (style.get("visibility") === "hidden" || style.get("visibility") === "collapse")
      return [];
    let runs = geometry(element, name, style, place.viewport).filter(
      (r) => r.points.length > 0,
    );
    if (runs.length === 0) return [];
    const fillPaint = paint(style.get("fill"), style, {
      kind: "color",
      color: { r: 0, g: 0, b: 0, a: 1 },
    });
    const strokePaint = paint(style.get("stroke"), style, { kind: "none" });
    const own = opacity(style.get("opacity")) * place.opacity;
    const box = extent(runs);
    let fill: Fill | null = null;
    const fillAlpha = opacity(style.get("fill-opacity"));
    if (fillPaint.kind === "color") fill = colorHex(fillPaint.color, fillAlpha);
    else if (fillPaint.kind === "gradient")
      fill = gradientFill(fillPaint.element, box, place.matrix, fillAlpha);
    let stroke: string | null = null;
    const strokeAlpha = opacity(style.get("stroke-opacity"));
    if (strokePaint.kind === "color") stroke = colorHex(strokePaint.color, strokeAlpha);
    else if (strokePaint.kind === "gradient") {
      report("notice.stroke-gradient");
      const stops = gradientStops(gradientChain(strokePaint.element));
      stroke = stops.length > 0 ? colorHex(stops[0]!, strokeAlpha) : null;
    }
    const width =
      length(style.get("stroke-width"), diagonal(place.viewport), fontSize(style)) ?? 1;
    if (!(width > 0)) stroke = null;
    // A run of two points without curves encloses nothing, so it is not filled.
    const encloses = (run: Run): boolean =>
      run.points.length > 2 ||
      run.points.some((p) => p.in !== undefined || p.out !== undefined);
    if (!runs.some(encloses)) fill = null;
    if (fill === null && stroke === null) return [];
    if (stroke !== null) {
      const dashes = style.get("stroke-dasharray");
      if (dashes !== undefined && dashes !== "none" && numbers(dashes).some((n) => n > 0))
        report("notice.dashes");
    }
    if (
      name !== "rect" &&
      name !== "circle" &&
      name !== "ellipse" &&
      ["marker-start", "marker-mid", "marker-end"].some((k) => {
        const v = style.get(k);
        return v !== undefined && v !== "none";
      })
    )
      report("notice.markers");
    reportEffects(style);
    const m = place.matrix;
    const sx = Math.hypot(m[0], m[1]);
    const sy = Math.hypot(m[2], m[3]);
    if (stroke !== null && Math.abs(sx - sy) > 0.05 * Math.max(sx, sy))
      report("notice.stroke-uneven");
    runs = mapRuns(runs, m);
    let total = 0;
    runs = runs.filter((run) => {
      total += run.points.length;
      return total <= MAX_POINTS;
    });
    if (total > MAX_POINTS) report("notice.too-many-points");
    if (runs.length === 0) return [];
    if (fill !== null && (style.get("fill-rule") ?? "nonzero").trim() === "evenodd") {
      const turned = evenOddAsNonzero(runs);
      if (!turned.exact) report("notice.even-odd");
      runs = turned.runs;
    }
    const join = ((): ShapeItem["join"] => {
      const v = style.get("stroke-linejoin") ?? "miter";
      return v === "round" ? "round" : v === "bevel" ? "bevel" : "miter";
    })();
    const cap = ((): ShapeItem["cap"] => {
      const v = style.get("stroke-linecap") ?? "butt";
      return v === "round" ? "round" : v === "square" ? "square" : "butt";
    })();
    const strokeWidth = width * meanScale(m);
    const label = element.attributes.get("inkscape:label");
    const common = {
      join,
      cap,
      opacity: own,
      ...(label !== undefined ? { name: label } : {}),
    };
    const open = runs.some((run) => !run.closed && encloses(run));
    if (fill !== null && open) {
      // SVG fills open runs as if closed; a shape fills only closed ones.
      const out: ShapeItem[] = [
        {
          kind: "shape",
          runs: runs
            .filter(encloses)
            .map((run) => ({ closed: true, points: run.points })),
          fill,
          stroke: null,
          strokeWidth: 0,
          ...common,
        },
      ];
      if (stroke !== null)
        out.push({ kind: "shape", runs, fill: null, stroke, strokeWidth, ...common });
      return out;
    }
    return [
      {
        kind: "shape",
        runs,
        fill,
        stroke,
        strokeWidth: stroke === null ? 0 : strokeWidth,
        ...common,
      },
    ];
  };

  // --- Text ----------------------------------------------------------------

  const readText = (element: XmlElement, style: Style, place: Place): TextItem | null => {
    if (style.get("visibility") === "hidden" || style.get("visibility") === "collapse")
      return null;
    const size = fontSize(style);
    const lines: { spans: TextSpan[]; y: number }[] = [];
    const sizes = new Set<number>([size]);
    const families = new Set<string>();
    const preserve =
      (style.get("xml:space") ?? element.attributes.get("xml:space")) === "preserve";
    const first = (
      name: string,
      el: XmlElement,
      s: Style,
      along: number,
    ): number | undefined => {
      const v = el.attributes.get(name);
      if (v === undefined) return undefined;
      const list = v.trim().split(/[\s,]+/);
      if (list.length > 1) report("notice.text-letters");
      return length(list[0], along, fontSize(s));
    };
    const x0 =
      (first("x", element, style, place.viewport.w) ?? 0) +
      (first("dx", element, style, place.viewport.w) ?? 0);
    const y0 =
      (first("y", element, style, place.viewport.h) ?? 0) +
      (first("dy", element, style, place.viewport.h) ?? 0);
    if (element.attributes.has("rotate")) report("notice.text-letters");
    let lineY = y0;
    lines.push({ spans: [], y: y0 });
    const spanOf = (content: string, s: Style): TextSpan => {
      const fill = paint(s.get("fill"), s, {
        kind: "color",
        color: { r: 0, g: 0, b: 0, a: 1 },
      });
      const alpha = opacity(s.get("fill-opacity")) * place.opacity;
      const color =
        fill.kind === "color"
          ? colorHex(fill.color, alpha)
          : fill.kind === "gradient"
            ? (() => {
                const stops = gradientStops(gradientChain(fill.element));
                return stops.length > 0 ? colorHex(stops[0]!, alpha) : "#00000000";
              })()
            : "#00000000";
      const weight = (s.get("font-weight") ?? "normal").trim().toLowerCase();
      const bold = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
      const italic = /italic|oblique/.test((s.get("font-style") ?? "").toLowerCase());
      const family = s.get("font-family");
      if (family !== undefined) families.add(firstFamily(family));
      sizes.add(fontSize(s));
      return { text: content, bold, italic, color };
    };
    const walkText = (el: XmlElement, s: Style): void => {
      for (const child of el.children) {
        if (typeof child === "string") {
          lines[lines.length - 1]!.spans.push(spanOf(child, s));
          continue;
        }
        if (isForeign(child)) continue;
        const name = localName(child);
        if (name !== "tspan" && name !== "textPath" && name !== "a") continue;
        const cs = computeStyle(child, s);
        if (cs.get("display") === "none") continue;
        if (name === "textPath") report("notice.text-path");
        const y = first("y", child, cs, place.viewport.h);
        const dy = first("dy", child, cs, place.viewport.h);
        const hasX = child.attributes.has("x");
        let next = lineY;
        if (y !== undefined) next = y;
        if (dy !== undefined && hasX) next += dy;
        if (Math.abs(next - lineY) > 1e-6 && (y !== undefined || hasX)) {
          lineY = next;
          lines.push({ spans: [], y: next });
        }
        walkText(child, cs);
      }
    };
    walkText(element, style);
    // White space as SVG treats it (xml:space).
    const cleaned = lines
      .map((line) => {
        const spans: TextSpan[] = [];
        let lastSpace = true;
        for (const span of line.spans) {
          let t = span.text.replace(/[\r\n]/g, preserve ? " " : "").replace(/\t/g, " ");
          if (!preserve) {
            t = t.replace(/ +/g, " ");
            if (lastSpace) t = t.replace(/^ /, "");
            if (t !== "") lastSpace = t.endsWith(" ");
          }
          if (t !== "") spans.push({ ...span, text: t });
        }
        if (!preserve && spans.length > 0) {
          const last = spans[spans.length - 1]!;
          spans[spans.length - 1] = { ...last, text: last.text.replace(/ $/, "") };
          if (spans[spans.length - 1]!.text === "") spans.pop();
        }
        return spans;
      })
      .filter((spans) => spans.length > 0);
    if (cleaned.length === 0) return null;
    if (sizes.size > 1) report("notice.text-sizes");
    for (const family of families)
      if (family !== "" && !GENERIC_FAMILIES.has(family.toLowerCase()))
        report("notice.font", { font: family });
    reportEffects(style);
    const look = cleaned[0]![0]!;
    const anchor = (style.get("text-anchor") ?? "start").trim();
    const label = element.attributes.get("inkscape:label");
    return {
      kind: "text",
      lines: cleaned,
      x: x0,
      y: y0,
      matrix: place.matrix,
      fontSize: size,
      fontFamily: familyOf(style.get("font-family")),
      bold: look.bold,
      italic: look.italic,
      color: look.color,
      align: anchor === "middle" ? "center" : anchor === "end" ? "right" : "left",
      ...(label !== undefined ? { name: label } : {}),
    };
  };

  // --- Images --------------------------------------------------------------

  const image = (element: XmlElement, style: Style, place: Place): ImageItem | null => {
    if (style.get("visibility") === "hidden" || style.get("visibility") === "collapse")
      return null;
    const href = (hrefOf(element) ?? "").trim();
    const data = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/i.exec(href);
    if (data === null) {
      if (href !== "") report("notice.external-image");
      return null;
    }
    const media = data[1]!.trim().toLowerCase();
    // Only the raster images the program draws inside an SVG (as `svgAtSize` keeps them).
    if (!/^image\/(png|jpeg|gif|webp)$/.test(media)) {
      report("notice.external-image");
      return null;
    }
    let bytes: Uint8Array;
    try {
      bytes = /;base64/i.test(data[2]!)
        ? base64Bytes(data[3]!)
        : new TextEncoder().encode(decodeURIComponent(data[3]!));
    } catch {
      report("notice.image-unreadable");
      return null;
    }
    const facts = imageFacts(bytes);
    if (
      facts === null ||
      facts.mediaType === "image/svg+xml" ||
      facts.width === undefined ||
      facts.height === undefined
    ) {
      report("notice.image-unreadable");
      return null;
    }
    const iw = facts.width;
    const ih = facts.height;
    const auto = (v: string | undefined) => v === undefined || v.trim() === "auto";
    const wAttr = element.attributes.get("width");
    const hAttr = element.attributes.get("height");
    let w = auto(wAttr) ? undefined : length(wAttr, place.viewport.w, fontSize(style));
    let h = auto(hAttr) ? undefined : length(hAttr, place.viewport.h, fontSize(style));
    if (w === undefined && h === undefined) {
      w = iw;
      h = ih;
    } else if (w === undefined) w = (h! * iw) / ih;
    else if (h === undefined) h = (w * ih) / iw;
    if (!(w! > 0) || !(h! > 0)) return null;
    const x = coordinate(element, "x", style, place.viewport.w);
    const y = coordinate(element, "y", style, place.viewport.h);
    const fitted = fitImage(
      element.attributes.get("preserveAspectRatio"),
      x,
      y,
      w!,
      h!,
      iw,
      ih,
    );
    reportEffects(style);
    const indexOf = images.length;
    images.push({ bytes, mediaType: facts.mediaType, width: iw, height: ih });
    const label = element.attributes.get("inkscape:label");
    return {
      kind: "image",
      asset: `${EMBEDDED}${indexOf}` as AssetId,
      rect: fitted.rect,
      crop: fitted.crop,
      matrix: place.matrix,
      opacity: opacity(style.get("opacity")) * place.opacity,
      ...(label !== undefined ? { name: label } : {}),
    };
  };

  // --- The tree ------------------------------------------------------------

  const walk = (element: XmlElement, place: Place): DrawingItem[] => {
    if (!withinLimit) return [];
    visits += 1;
    if (visits > MAX_VISITS || place.depth > MAX_NESTING) {
      if (visits === MAX_VISITS + 1 || place.depth === MAX_NESTING + 1)
        report("notice.incomplete");
      return [];
    }
    if (isForeign(element)) return [];
    const name = localName(element);
    if (NOT_DRAWN.has(name)) return [];
    if (name === "foreignObject") {
      report("notice.foreign-object");
      return [];
    }
    const style = computeStyle(element, place.style);
    if (style.get("display") === "none") return [];
    const transformText = element.attributes.get("transform");
    let matrix = place.matrix;
    if (transformText !== undefined && name !== "svg") {
      const t = parseTransform(transformText);
      if (t === null) return [];
      matrix = multiply(matrix, t);
    }
    const inner: Place = { ...place, matrix, style, depth: place.depth + 1 };
    if (SHAPES.has(name)) {
      const out = shape(element, name, style, inner);
      for (const _ of out) if (!count()) return [];
      return out;
    }
    if (name === "text") {
      const t = readText(element, style, inner);
      if (t === null || !count()) return [];
      return [t];
    }
    if (name === "image") {
      const i = image(element, style, inner);
      if (i === null || !count()) return [];
      return [i];
    }
    if (
      name === "g" ||
      name === "a" ||
      name === "switch" ||
      name === "svg" ||
      name === "use"
    ) {
      let children: DrawingItem[] = [];
      const groupOpacity = opacity(style.get("opacity"));
      const within: Place = { ...inner, opacity: place.opacity * groupOpacity };
      if (name === "use") children = use(element, style, within);
      else if (name === "svg")
        children = nested(element, element, style, within, undefined);
      else {
        const kids = element.children.filter(
          (c): c is XmlElement => typeof c !== "string",
        );
        const chosen =
          name === "switch"
            ? kids
                .filter((c) => !isForeign(c) && !c.attributes.has("requiredExtensions"))
                .slice(0, 1)
            : kids;
        for (const child of chosen) children.push(...walk(child, within));
      }
      if (children.length === 0) return [];
      if (groupOpacity < 1 && leaves(children) > 1) report("notice.group-opacity");
      reportEffects(style);
      const label = element.attributes.get("inkscape:label");
      const group: GroupItem = {
        kind: "group",
        children,
        ...(label !== undefined ? { name: label } : {}),
      };
      if (!count()) return [];
      return [group];
    }
    return [];
  };

  /** A nested `svg` (or a `symbol` or `svg` a `use` shows): its viewport and viewBox. */
  const nested = (
    element: XmlElement,
    sized: XmlElement,
    style: Style,
    place: Place,
    override: { w?: number; h?: number } | undefined,
  ): DrawingItem[] => {
    const v = place.viewport;
    const x = coordinate(sized, "x", style, v.w);
    const y = coordinate(sized, "y", style, v.h);
    const w =
      override?.w ?? length(element.attributes.get("width"), v.w, fontSize(style)) ?? v.w;
    const h =
      override?.h ??
      length(element.attributes.get("height"), v.h, fontSize(style)) ??
      v.h;
    if (!(w > 0) || !(h > 0)) return [];
    const box = viewBox(element.attributes.get("viewBox"));
    const local =
      box === null
        ? translate(x, y)
        : multiply(
            translate(x, y),
            viewBoxMatrix(box, element.attributes.get("preserveAspectRatio"), w, h),
          );
    const inner: Place = {
      ...place,
      matrix: multiply(place.matrix, local),
      viewport: box === null ? { w, h } : { w: box.w, h: box.h },
    };
    const out: DrawingItem[] = [];
    for (const child of element.children)
      if (typeof child !== "string") out.push(...walk(child, inner));
    return out;
  };

  const use = (element: XmlElement, style: Style, place: Place): DrawingItem[] => {
    const href = hrefOf(element)?.trim();
    if (href === undefined || !href.startsWith("#")) {
      if (href !== undefined && href !== "") report("notice.external-image");
      return [];
    }
    const id = href.slice(1);
    const target = ids.get(id);
    if (target === undefined || place.using.has(id)) return [];
    const using = new Set(place.using).add(id);
    const v = place.viewport;
    const x = coordinate(element, "x", style, v.w);
    const y = coordinate(element, "y", style, v.h);
    const name = localName(target);
    if (name === "symbol" || name === "svg") {
      const w = length(element.attributes.get("width"), v.w, fontSize(style));
      const h = length(element.attributes.get("height"), v.h, fontSize(style));
      const at: Place = {
        ...place,
        matrix: multiply(place.matrix, translate(x, y)),
        using,
      };
      const targetStyle = computeStyle(target, style);
      if (targetStyle.get("display") === "none" && name === "svg") return [];
      return nested(target, name === "svg" ? target : EMPTY, targetStyle, at, {
        ...(w !== undefined ? { w } : {}),
        ...(h !== undefined ? { h } : {}),
      });
    }
    return walk(target, {
      ...place,
      matrix: multiply(place.matrix, translate(x, y)),
      using,
    });
  };

  // The root: its viewBox (or its width and height) fitted to the image, as the program draws it.
  const rootStyle = computeStyle(root, new Map());
  const box = viewBox(root.attributes.get("viewBox")) ?? {
    x: 0,
    y: 0,
    w: svgLength(root.attributes.get("width")) ?? 300,
    h: svgLength(root.attributes.get("height")) ?? 150,
  };
  const start: Place = {
    matrix: viewBoxMatrix(
      box,
      root.attributes.get("preserveAspectRatio"),
      options.width,
      options.height,
    ),
    style: rootStyle,
    viewport: { w: box.w, h: box.h },
    opacity: opacity(rootStyle.get("opacity")),
    using: new Set(),
    depth: 0,
  };
  if (rootStyle.get("display") === "none")
    return { items: [], notices, images, withinLimit };
  reportEffects(rootStyle);
  const out: DrawingItem[] = [];
  for (const child of root.children)
    if (typeof child !== "string") out.push(...walk(child, start));
  return { items: withinLimit ? out : [], notices, images, withinLimit };
}

const EMPTY: XmlElement = { name: "", attributes: new Map(), children: [] };

function hrefOf(element: XmlElement): string | undefined {
  return element.attributes.get("href") ?? element.attributes.get("xlink:href");
}

function leaves(items: readonly DrawingItem[]): number {
  let n = 0;
  for (const item of items) n += item.kind === "group" ? leaves(item.children) : 1;
  return n;
}

function viewBox(
  value: string | undefined,
): { x: number; y: number; w: number; h: number } | null {
  if (value === undefined) return null;
  const v = numbers(value);
  if (v.length !== 4 || !(v[2]! > 0) || !(v[3]! > 0)) return null;
  return { x: v[0]!, y: v[1]!, w: v[2]!, h: v[3]! };
}

interface AspectRatio {
  readonly none: boolean;
  readonly ax: number;
  readonly ay: number;
  readonly slice: boolean;
}

function aspectRatio(value: string | undefined): AspectRatio {
  const parts = (value ?? "").trim().split(/\s+/);
  const align = parts[0] === "defer" ? parts[1] : parts[0];
  const rest = parts[0] === "defer" ? parts[2] : parts[1];
  if (align === "none") return { none: true, ax: 0, ay: 0, slice: false };
  const m = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/.exec(align ?? "");
  const f = (s: string | undefined) => (s === "Min" ? 0 : s === "Max" ? 1 : 0.5);
  return { none: false, ax: f(m?.[1]), ay: f(m?.[2]), slice: rest === "slice" };
}

/** The transform from a viewBox to a viewport of w by h (SVG 2, 8.2). */
export function viewBoxMatrix(
  box: { x: number; y: number; w: number; h: number },
  preserve: string | undefined,
  w: number,
  h: number,
): Matrix {
  const par = aspectRatio(preserve);
  let sx = w / box.w;
  let sy = h / box.h;
  if (!par.none) {
    const s = par.slice ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = s;
    sy = s;
  }
  const tx = -box.x * sx + par.ax * (w - box.w * sx);
  const ty = -box.y * sy + par.ay * (h - box.h * sy);
  return [sx, 0, 0, sy, tx, ty];
}

/** Where an image of iw by ih is shown in (x, y, w, h), and the part of it shown, by preserveAspectRatio. */
function fitImage(
  preserve: string | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  iw: number,
  ih: number,
): {
  rect: { x: number; y: number; w: number; h: number };
  crop: { x: number; y: number; w: number; h: number } | null;
} {
  const par = aspectRatio(preserve);
  if (par.none) return { rect: { x, y, w, h }, crop: null };
  if (!par.slice) {
    const s = Math.min(w / iw, h / ih);
    const rw = iw * s;
    const rh = ih * s;
    return {
      rect: { x: x + par.ax * (w - rw), y: y + par.ay * (h - rh), w: rw, h: rh },
      crop: null,
    };
  }
  const s = Math.max(w / iw, h / ih);
  const cw = w / s;
  const ch = h / s;
  return {
    rect: { x, y, w, h },
    crop: { x: par.ax * (iw - cw), y: par.ay * (ih - ch), w: cw, h: ch },
  };
}

function base64Bytes(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, "");
  const decoded = atob(clean.includes("%") ? decodeURIComponent(clean) : clean);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}
