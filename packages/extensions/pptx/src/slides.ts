// SPDX-License-Identifier: GPL-3.0-or-later

// Reading the slides of a PowerPoint file (docs/adr/0055, 0056; ECMA-376
// part 1, 19.3): the slides in the order presentation.xml lists them, each
// with what its master and layout draw on it, its shapes, texts, pictures and
// tables in slide coordinates (EMU), its background, its notes, and a count
// of what the importer leaves out or changes.
//
// A placeholder on a slide takes what it does not set itself from the
// placeholder it fills on its layout, matched by index, and that from the
// master's, matched by type: its place first of all (without it, titles and
// body text would all land in a corner), and its text's look and insets.

import type { XmlElement } from "@galatsa/extension-svg/xml";
import {
  attr,
  boolAttr,
  child,
  children,
  contentChildren,
  intAttr,
  local,
  path,
  relAttr,
  type PowerPointPackage,
} from "./package.ts";
import {
  mergeBody,
  NO_LIST_STYLE,
  plainText,
  readBodyStyle,
  readListStyle,
  readParagraphs,
  type BodyStyle,
  type ListStyle,
  type TextContext,
  type TextParagraph,
} from "./text.ts";
import type { Fill } from "@galatsa/extension-api";
import { isLinePreset, readGeometry, type ReadGeometry } from "./geometry.ts";
import {
  readFill,
  readLine,
  readStyleRef,
  themeFill,
  type ReadLine,
  type StyleLoss,
} from "./style.ts";
import { readTable, type ReadTable } from "./table.ts";
import { readColorMap, readTheme, type ColorContext } from "./theme.ts";

/** A box in slide coordinates (EMU), turned about its centre clockwise by `rot` radians. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
}

export type TextRole = "title" | "subtitle" | "body" | "other";

export interface SlideText extends Box {
  readonly kind: "text";
  readonly role: TextRole;
  readonly paragraphs: readonly TextParagraph[];
  readonly body: BodyStyle;
  readonly name: string;
}

export interface SlidePicture extends Box {
  readonly kind: "picture";
  /** The picture's part in the archive. */
  readonly part: string;
  /** The parts cut off each edge, as shares of the picture (0 to 1). */
  readonly crop: {
    readonly l: number;
    readonly t: number;
    readonly r: number;
    readonly b: number;
  } | null;
  readonly name: string;
}

/** A shape: its outline, fill and line, flipped as the file says. */
export interface SlideShape extends Box {
  readonly kind: "shape";
  readonly geometry: ReadGeometry;
  /** The preset of a line or connector: drawn from corner to corner, never filled. */
  readonly connector: string | null;
  readonly fill: Fill | null;
  readonly line: ReadLine;
  /** The joins and ends of its outline. */
  readonly join: "round" | "miter" | "bevel";
  readonly cap: "round" | "butt" | "square";
  readonly flipH: boolean;
  readonly flipV: boolean;
  readonly name: string;
}

export interface SlideTable extends Box {
  readonly kind: "table";
  readonly table: ReadTable;
  readonly name: string;
}

/** A part the importer cannot draw (a chart, SmartArt), kept as a marked box with its name. */
export interface SlideMarked extends Box {
  readonly kind: "marked";
  readonly name: string;
}

export type SlideItem = SlideText | SlidePicture | SlideShape | SlideTable | SlideMarked;

/** What a slide holds that the importer leaves out or changes, by kind. */
export type LeftOut =
  | "charts"
  | "diagrams"
  | "objects"
  | "media"
  | "animations"
  | "transitions"
  | "flipped"
  | "linked"
  | "vertical"
  | "no-place"
  | "masks"
  | "effects"
  | "table-style"
  | "table-borders"
  | Exclude<StyleLoss, "variants">;

export interface Slide {
  /** From 1, in the order of the file. */
  readonly number: number;
  readonly hidden: boolean;
  readonly items: readonly SlideItem[];
  /** The background's fill. */
  readonly background: Fill;
  /** The background's picture, a part of the archive, stretched over the slide. */
  readonly backgroundPicture: string | null;
  readonly notes: string;
  /** The text of its title, if it has one. */
  readonly title: string | undefined;
  readonly leftOut: ReadonlyMap<LeftOut, number>;
  /** A colour used a variant this importer does not know. */
  readonly varied: boolean;
  /** Presets drawn as rectangles, by name. */
  readonly unknownShapes: ReadonlySet<string>;
}

export interface Presentation {
  /** The slide size, in EMU. */
  readonly width: number;
  readonly height: number;
  /** The slides' parts, in order. */
  readonly slides: readonly string[];
  readonly defaultStyle: ListStyle;
  /** The file's table styles (ppt/tableStyles.xml), if it has them. */
  readonly tableStyles: XmlElement | null;
}

/** The default slide size, 4:3 at 10 by 7.5 inches. */
const DEFAULT_SIZE = { width: 9144000, height: 6858000 };

/** Reads presentation.xml: the slide size and the slides in order. Null if there is none. */
export function readPresentation(pkg: PowerPointPackage): Presentation | null {
  const main = mainPart(pkg);
  if (main === null) return null;
  const root = pkg.xml(main);
  if (root === null || local(root) !== "presentation") return null;
  const size = child(root, "sldSz");
  const cx = intAttr(size, "cx");
  const cy = intAttr(size, "cy");
  const rels = pkg.rels(main);
  const slides: string[] = [];
  for (const id of children(child(root, "sldIdLst") ?? root, "sldId")) {
    const rel = rels.get(relAttr(id, "id") ?? "");
    if (rel?.target != null && rel.kind === "slide") slides.push(rel.target);
  }
  return {
    width: cx !== undefined && cx > 0 ? cx : DEFAULT_SIZE.width,
    height: cy !== undefined && cy > 0 ? cy : DEFAULT_SIZE.height,
    slides,
    defaultStyle: readListStyle(child(root, "defaultTextStyle")),
    tableStyles: ((part) => (part === null ? null : pkg.xml(part)))(
      pkg.related(main, "tableStyles"),
    ),
  };
}

/** The presentation part, as the package's relationships name it. */
function mainPart(pkg: PowerPointPackage): string | null {
  for (const rel of pkg.rels("").values())
    if (rel.kind === "officeDocument" && rel.target !== null) return rel.target;
  return pkg.has("ppt/presentation.xml") ? "ppt/presentation.xml" : null;
}

// ---------------------------------------------------------------------------
// Placeholders, layouts and masters
// ---------------------------------------------------------------------------

interface Placeholder {
  readonly type: string;
  readonly idx: number;
  readonly hasIdx: boolean;
  readonly box: Box | null;
  readonly body: BodyStyle;
  readonly list: ListStyle;
}

interface Template {
  readonly part: string;
  readonly placeholders: readonly Placeholder[];
  /** Its shapes, of which those that are not placeholders are drawn on every slide. */
  readonly tree: XmlElement | null;
  readonly background: XmlElement | null;
}

interface Master extends Template {
  readonly colors: ColorContext;
  readonly title: ListStyle;
  readonly body: ListStyle;
  readonly other: ListStyle;
}

interface Layout extends Template {
  readonly master: Master;
  /** The layout shows the master's shapes. */
  readonly showMaster: boolean;
}

/** A placeholder's kind for matching: titles with titles, bodies with bodies. */
function group(type: string): string {
  if (type === "title" || type === "ctrTitle") return "title";
  if (type === "body" || type === "obj" || type === "subTitle") return "body";
  return type;
}

/** The placeholder of a shape (p:nvPr/p:ph under its non-visual properties). */
function placeholderOf(
  shape: XmlElement,
): { type: string; idx: number; hasIdx: boolean } | null {
  const nv = children(shape).find((c) => local(c).startsWith("nv"));
  const ph = path(nv, "nvPr", "ph");
  if (ph === null) return null;
  const idx = intAttr(ph, "idx");
  return { type: attr(ph, "type") ?? "obj", idx: idx ?? 0, hasIdx: idx !== undefined };
}

/** The place of a shape from its xfrm, in its parent's coordinates; null without one. */
function readBox(xfrm: XmlElement | null): Box | null {
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  const x = intAttr(off, "x");
  const y = intAttr(off, "y");
  const w = intAttr(ext, "cx");
  const h = intAttr(ext, "cy");
  // A size below 0 is no size the standard allows: the shape has no place.
  if (x === undefined || y === undefined || w === undefined || h === undefined)
    return null;
  if (w < 0 || h < 0) return null;
  return { x, y, w, h, rot: ((intAttr(xfrm, "rot") ?? 0) / 60000) * (Math.PI / 180) };
}

function readTemplatePlaceholders(tree: XmlElement | null): {
  placeholders: Placeholder[];
  tree: XmlElement | null;
} {
  const placeholders: Placeholder[] = [];
  for (const shape of tree === null ? [] : contentChildren(tree)) {
    const name = local(shape);
    if (!["sp", "pic", "grpSp", "graphicFrame", "cxnSp"].includes(name)) continue;
    const ph = placeholderOf(shape);
    if (ph === null) continue;
    const body = child(shape, "txBody");
    placeholders.push({
      ...ph,
      box: readBox(path(shape, "spPr", "xfrm")),
      body: readBodyStyle(child(body, "bodyPr")),
      list: readListStyle(child(body, "lstStyle")),
    });
  }
  return { placeholders, tree };
}

function find(
  list: readonly Placeholder[],
  ph: { type: string; idx: number; hasIdx: boolean },
  byIndex: boolean,
): Placeholder | undefined {
  const kind = group(ph.type);
  if (byIndex) {
    const same = list.find((p) => p.idx === ph.idx && group(p.type) === kind);
    if (same !== undefined) return same;
    if (ph.hasIdx) {
      const any = list.find((p) => p.idx === ph.idx && p.hasIdx);
      if (any !== undefined && (kind === "body" || group(any.type) === kind)) return any;
    }
  }
  return list.find((p) => p.type === ph.type) ?? list.find((p) => group(p.type) === kind);
}

/** Reads masters and layouts once each. */
export class Templates {
  readonly #pkg: PowerPointPackage;
  readonly #masters = new Map<string, Master>();
  readonly #layouts = new Map<string, Layout>();

  constructor(pkg: PowerPointPackage) {
    this.#pkg = pkg;
  }

  master(part: string): Master {
    const known = this.#masters.get(part);
    if (known !== undefined) return known;
    const root = this.#pkg.xml(part);
    const themePart = this.#pkg.related(part, "theme");
    const theme = readTheme(themePart === null ? null : this.#pkg.xml(themePart));
    const tree = path(root, "cSld", "spTree");
    const styles = child(root, "txStyles");
    const master: Master = {
      part,
      ...readTemplatePlaceholders(tree),
      background: path(root, "cSld", "bg"),
      colors: { theme, map: readColorMap(child(root, "clrMap")) },
      title: readListStyle(child(styles, "titleStyle")),
      body: readListStyle(child(styles, "bodyStyle")),
      other: readListStyle(child(styles, "otherStyle")),
    };
    this.#masters.set(part, master);
    return master;
  }

  layout(part: string): Layout {
    const known = this.#layouts.get(part);
    if (known !== undefined) return known;
    const root = this.#pkg.xml(part);
    const masterPart = this.#pkg.related(part, "slideMaster");
    const master = masterPart !== null ? this.master(masterPart) : this.master("");
    const layout: Layout = {
      part,
      ...readTemplatePlaceholders(path(root, "cSld", "spTree")),
      background: path(root, "cSld", "bg"),
      master,
      showMaster: boolAttr(root, "showMasterSp") ?? true,
    };
    this.#layouts.set(part, layout);
    return layout;
  }
}

// ---------------------------------------------------------------------------
// Transforms of groups
// ---------------------------------------------------------------------------

/** Maps a box in a group's child coordinates to slide coordinates. */
type Place = (box: Box) => Box;

const IDENTITY: Place = (box) => box;

/** The place of a group's children: its child extent stretched onto its box, turned with it. */
function groupPlace(xfrm: XmlElement | null, outer: Place): Place {
  const box = readBox(xfrm);
  const chOff = child(xfrm, "chOff");
  const chExt = child(xfrm, "chExt");
  if (box === null) return outer;
  const cx = intAttr(chOff, "x") ?? box.x;
  const cy = intAttr(chOff, "y") ?? box.y;
  const cw = intAttr(chExt, "cx") ?? box.w;
  const ch = intAttr(chExt, "cy") ?? box.h;
  const sx = cw > 0 ? box.w / cw : 1;
  const sy = ch > 0 ? box.h / ch : 1;
  const gx = box.x + box.w / 2;
  const gy = box.y + box.h / 2;
  const cos = Math.cos(box.rot);
  const sin = Math.sin(box.rot);
  return (inner) => {
    const w = inner.w * sx;
    const h = inner.h * sy;
    let mx = box.x + (inner.x + inner.w / 2 - cx) * sx;
    let my = box.y + (inner.y + inner.h / 2 - cy) * sy;
    if (box.rot !== 0) {
      const dx = mx - gx;
      const dy = my - gy;
      mx = gx + dx * cos - dy * sin;
      my = gy + dx * sin + dy * cos;
    }
    return outer({ x: mx - w / 2, y: my - h / 2, w, h, rot: inner.rot + box.rot });
  };
}

// ---------------------------------------------------------------------------
// Slides
// ---------------------------------------------------------------------------

/** A background (p:bg): its fill, and the relationship id of its picture. */
interface Background {
  readonly fill: Fill | null;
  readonly picture: string | null;
}

/** A background element's fill, or undefined where it has none this importer reads. */
function readBackground(
  bg: XmlElement | null,
  colors: ColorContext,
  lose: (loss: StyleLoss) => void,
): Background | undefined {
  if (bg === null) return undefined;
  const props = child(bg, "bgPr");
  if (props !== null) {
    const read = readFill(props, colors, lose);
    if (read.picture !== undefined) return { fill: null, picture: read.picture };
    return read.fill === undefined ? undefined : { fill: read.fill, picture: null };
  }
  // A reference to the theme's background fills, with the colour it is drawn in.
  const read = themeFill(readStyleRef(child(bg, "bgRef"), colors), colors, lose);
  return read.fill === undefined ? undefined : { fill: read.fill, picture: null };
}

const GRAPHIC_KINDS: { readonly [uri: string]: LeftOut } = {
  chart: "charts",
  chartex: "charts",
  diagram: "diagrams",
  ole: "objects",
};

/** The part a shape lives in: for its pictures' relationships. */
interface Source {
  readonly rels: ReadonlyMap<
    string,
    { readonly kind: string; readonly target: string | null }
  >;
}

/** Reads one slide. */
export function readSlide(
  pkg: PowerPointPackage,
  templates: Templates,
  presentation: Presentation,
  part: string,
  number: number,
): Slide | null {
  const root = pkg.xml(part);
  if (root === null) return null;
  const layoutPart = pkg.related(part, "slideLayout");
  const layout = templates.layout(layoutPart ?? "");
  const master = layout.master;
  const colors = master.colors;
  const leftOut = new Map<LeftOut, number>();
  const count = (kind: LeftOut) => leftOut.set(kind, (leftOut.get(kind) ?? 0) + 1);
  let varied = false;
  const unknownShapes = new Set<string>();
  const lose = (loss: StyleLoss): void => {
    if (loss === "variants") varied = true;
    else count(loss);
  };
  const textContext: TextContext = {
    colors,
    varied: () => {
      varied = true;
    },
  };
  const items: SlideItem[] = [];
  let title: string | undefined;

  const nvOf = (shape: XmlElement) =>
    children(shape).find((c) => local(c).startsWith("nv"));
  const shapeName = (shape: XmlElement): string =>
    attr(child(nvOf(shape), "cNvPr"), "name") ?? "";
  const isHidden = (shape: XmlElement): boolean =>
    boolAttr(child(nvOf(shape), "cNvPr"), "hidden") === true;

  /** A shape's own outline, fill and line, with what its style refers to. */
  const shapeItem = (
    shape: XmlElement,
    box: Box,
    place: Place,
    connector: string | null,
  ): SlideShape => {
    const spPr = child(shape, "spPr");
    const style = child(shape, "style");
    const xfrm = child(spPr, "xfrm");
    const placed = place(box);
    // A line or connector is drawn from its preset's name, never looked up as a shape.
    const geometry = readGeometry(connector === null ? spPr : null, placed.w, placed.h);
    if (geometry.unknown !== undefined) unknownShapes.add(geometry.unknown);
    const own = readFill(spPr, colors, lose);
    if (own.picture !== undefined) lose("picture-fill");
    const fill =
      connector !== null
        ? null
        : own.fill !== undefined
          ? own.fill
          : (themeFill(readStyleRef(child(style, "fillRef"), colors), colors, lose)
              .fill ?? null);
    const ln = child(spPr, "ln");
    const line = readLine(ln, readStyleRef(child(style, "lnRef"), colors), colors, lose);
    const effects = child(spPr, "effectLst");
    if (
      (effects !== null && children(effects).length > 0) ||
      child(spPr, "scene3d") !== null ||
      child(spPr, "sp3d") !== null
    )
      count("effects");
    return {
      kind: "shape",
      ...placed,
      geometry,
      connector,
      fill,
      line,
      join:
        child(ln, "miter") !== null
          ? "miter"
          : child(ln, "bevel") !== null
            ? "bevel"
            : "round",
      cap:
        attr(ln, "cap") === "rnd"
          ? "round"
          : attr(ln, "cap") === "sq"
            ? "square"
            : "butt",
      flipH: boolAttr(xfrm, "flipH") === true,
      flipV: boolAttr(xfrm, "flipV") === true,
      name: shapeName(shape),
    };
  };

  const marked = (shape: XmlElement, box: Box, place: Place): void => {
    items.push({ kind: "marked", ...place(box), name: shapeName(shape) });
  };

  const text = (shape: XmlElement, place: Place, decoration: boolean): void => {
    const ph = placeholderOf(shape);
    // On a master or layout, only what is not a placeholder is drawn on the slide.
    if (decoration && ph !== null) return;
    const onLayout = ph === null ? undefined : find(layout.placeholders, ph, true);
    const onMaster =
      ph === null ? undefined : find(master.placeholders, onLayout ?? ph, false);
    const spPr = child(shape, "spPr");
    const own = readBox(child(spPr, "xfrm"));
    const box = own ?? onLayout?.box ?? onMaster?.box ?? null;
    const prst = attr(child(spPr, "prstGeom"), "prst");
    const connector = prst !== undefined && isLinePreset(prst) ? prst : null;
    const geometry = child(spPr, "prstGeom") ?? child(spPr, "custGeom");
    const style = child(shape, "style");
    const filled =
      child(spPr, "solidFill") ??
      child(spPr, "gradFill") ??
      child(spPr, "blipFill") ??
      child(spPr, "pattFill");
    const line = child(spPr, "ln");
    const outlined =
      line !== null && child(line, "noFill") === null && children(line).length > 0;
    const styled =
      style !== null &&
      ((intAttr(child(style, "fillRef"), "idx") ?? 0) > 0 ||
        (intAttr(child(style, "lnRef"), "idx") ?? 0) > 0);
    // A placeholder draws only where its own properties say so.
    const isShape =
      connector !== null ||
      (filled !== null && local(filled) !== "noFill") ||
      outlined ||
      (ph === null &&
        (styled || (geometry !== null && attr(geometry, "prst") !== "rect")));
    const body = child(shape, "txBody");
    const kind = ph === null ? "other" : group(ph.type);
    const role: TextRole =
      ph === null
        ? "other"
        : ph.type === "subTitle"
          ? "subtitle"
          : kind === "title"
            ? "title"
            : kind === "body"
              ? "body"
              : "other";
    const masterStyle =
      role === "title"
        ? master.title
        : role === "subtitle" || role === "body"
          ? master.body
          : ph !== null
            ? master.other
            : NO_LIST_STYLE;
    const bodyStyle = mergeBody([
      readBodyStyle(child(body, "bodyPr")),
      onLayout?.body ?? {},
      onMaster?.body ?? {},
    ]);
    // The colour the shape's style gives its text (fontRef), under what the text sets.
    const fontRef = child(style, "fontRef");
    const fontColor = fontRef === null ? undefined : children(fontRef)[0];
    const styleLayer: ListStyle =
      fontColor === undefined
        ? NO_LIST_STYLE
        : Array.from({ length: 9 }, () => ({ color: fontColor }));
    const paragraphs =
      body === null
        ? []
        : readParagraphs(
            body,
            [
              styleLayer,
              onLayout?.list ?? NO_LIST_STYLE,
              onMaster?.list ?? NO_LIST_STYLE,
              masterStyle,
              presentation.defaultStyle,
            ],
            bodyStyle.fontScale ?? 1,
            textContext,
          );
    const hasText = paragraphs.some((p) => p.runs.some((r) => r.text.trim() !== ""));
    if (box === null) {
      if (hasText || isShape) count("no-place");
      return;
    }
    if (isShape) items.push(shapeItem(shape, box, place, connector));
    if (!hasText) return;
    const xfrm = child(spPr, "xfrm");
    if (boolAttr(xfrm, "flipH") === true || boolAttr(xfrm, "flipV") === true) {
      // A flipped shape keeps its text the right way round, as PowerPoint draws it;
      // only a text box alone is told.
      if (!isShape) count("flipped");
    }
    if (bodyStyle.vertical === true) count("vertical");
    if (role === "title" && title === undefined && !decoration)
      title = plainText(paragraphs).trim();
    items.push({
      kind: "text",
      ...place(box),
      role,
      paragraphs,
      body: bodyStyle,
      name: shapeName(shape),
    });
  };

  const picture = (
    shape: XmlElement,
    place: Place,
    source: Source,
    decoration: boolean,
    given?: Box,
  ): void => {
    const ph = placeholderOf(shape);
    if (decoration && ph !== null) return;
    const nvPr = path(shape, "nvPicPr", "nvPr");
    if (
      child(nvPr, "videoFile") !== null ||
      child(nvPr, "audioFile") !== null ||
      child(nvPr, "quickTimeFile") !== null
    )
      count("media");
    const onLayout = ph === null ? undefined : find(layout.placeholders, ph, true);
    const onMaster =
      ph === null ? undefined : find(master.placeholders, onLayout ?? ph, false);
    const spPr = child(shape, "spPr");
    const xfrm = child(spPr, "xfrm");
    const box = given ?? readBox(xfrm) ?? onLayout?.box ?? onMaster?.box ?? null;
    if (box === null) {
      count("no-place");
      return;
    }
    if (boolAttr(xfrm, "flipH") === true || boolAttr(xfrm, "flipV") === true)
      count("flipped");
    const prst = attr(child(spPr, "prstGeom"), "prst");
    if (prst !== undefined && prst !== "rect") count("masks");
    const fill = child(shape, "blipFill");
    const blip = child(fill, "blip");
    // An SVG picture is kept in an extension, with a PNG of it as the blip.
    let target: string | null = null;
    const extensions = child(blip, "extLst");
    for (const ext of extensions === null ? [] : children(extensions, "ext")) {
      const svg = child(ext, "svgBlip");
      const id = relAttr(svg, "embed");
      const rel = id === undefined ? undefined : source.rels.get(id);
      if (rel?.target != null) target = rel.target;
    }
    if (target === null) {
      const id = relAttr(blip, "embed");
      const rel = id === undefined ? undefined : source.rels.get(id);
      if (rel !== undefined && rel.target !== null) target = rel.target;
      else if (relAttr(blip, "link") !== undefined) {
        count("linked");
        return;
      }
    }
    if (target === null) return;
    const src = child(fill, "srcRect");
    const share = (name: string) =>
      Math.min(1, Math.max(0, (intAttr(src, name) ?? 0) / 100000));
    const crop =
      src === null
        ? null
        : { l: share("l"), t: share("t"), r: share("r"), b: share("b") };
    const cropped =
      crop !== null &&
      crop.l + crop.r < 1 &&
      crop.t + crop.b < 1 &&
      (crop.l > 0 || crop.t > 0 || crop.r > 0 || crop.b > 0)
        ? crop
        : null;
    items.push({
      kind: "picture",
      ...place(box),
      part: target,
      crop: cropped,
      name: shapeName(shape),
    });
  };

  const graphicFrame = (
    shape: XmlElement,
    place: Place,
    source: Source,
    decoration: boolean,
  ): void => {
    if (decoration && placeholderOf(shape) !== null) return;
    const box = readBox(child(shape, "xfrm"));
    const data = path(shape, "graphic", "graphicData");
    const uri = attr(data, "uri") ?? "";
    const tbl = child(data, "tbl");
    if (box === null) {
      count("no-place");
      return;
    }
    if (tbl !== null) {
      const table = readTable(
        tbl,
        presentation.tableStyles,
        presentation.defaultStyle,
        colors,
        lose,
      );
      if (table === null) return;
      if (table.missingStyle) count("table-style");
      if (table.mixedBorders) count("table-borders");
      items.push({ kind: "table", ...place(box), table, name: shapeName(shape) });
      return;
    }
    const kind = GRAPHIC_KINDS[uri.slice(uri.lastIndexOf("/") + 1)] ?? "objects";
    count(kind);
    // An embedded object's picture, where the file has one, stands in for it.
    const oleObj = child(data, "oleObj");
    const pic = child(oleObj, "pic") ?? path(oleObj, "fallback", "pic");
    if (pic !== null) {
      const before = items.length;
      picture(pic, place, source, false, box);
      if (items.length > before) return;
    }
    marked(shape, box, place);
  };

  const walk = (
    tree: XmlElement,
    place: Place,
    source: Source,
    decoration: boolean,
  ): void => {
    for (const shape of contentChildren(tree)) {
      if (isHidden(shape)) continue;
      switch (local(shape)) {
        case "sp":
          text(shape, place, decoration);
          break;
        case "pic":
          picture(shape, place, source, decoration);
          break;
        case "grpSp": {
          const xfrm = path(shape, "grpSpPr", "xfrm");
          // A mirrored group's children are placed without the mirroring.
          if (boolAttr(xfrm, "flipH") === true || boolAttr(xfrm, "flipV") === true)
            count("flipped");
          walk(shape, groupPlace(xfrm, place), source, decoration);
          break;
        }
        case "graphicFrame":
          graphicFrame(shape, place, source, decoration);
          break;
        case "cxnSp": {
          const spPr = child(shape, "spPr");
          const box = readBox(child(spPr, "xfrm"));
          if (box === null) {
            count("no-place");
            break;
          }
          const prst = attr(child(spPr, "prstGeom"), "prst") ?? "line";
          items.push(shapeItem(shape, box, place, isLinePreset(prst) ? prst : "line"));
          break;
        }
        case "contentPart":
          count("objects");
          break;
        default:
          break;
      }
    }
  };

  // What the master and the layout draw on every slide, under the slide's own.
  const showMaster = boolAttr(root, "showMasterSp") ?? true;
  if (showMaster) {
    if (layout.showMaster && master.tree !== null)
      walk(master.tree, IDENTITY, { rels: pkg.rels(master.part) }, true);
    if (layout.tree !== null)
      walk(layout.tree, IDENTITY, { rels: pkg.rels(layout.part) }, true);
  }
  const tree = path(root, "cSld", "spTree");
  if (tree !== null) walk(tree, IDENTITY, { rels: pkg.rels(part) }, false);

  // Animations and the transition into the slide.
  const timing = child(root, "timing");
  if (timing !== null && child(timing, "tnLst") !== null) count("animations");
  // A transition element without an effect in it is no transition (LibreOffice writes one on every slide).
  const effect = (transition: XmlElement): boolean =>
    children(transition).some((c) => !["sndAc", "extLst"].includes(local(c)));
  const hasTransition = (element: XmlElement): boolean =>
    children(element).some(
      (c) =>
        (local(c) === "transition" && effect(c)) ||
        (local(c) === "AlternateContent" &&
          children(c).some((choice) => hasTransition(choice))),
    );
  if (hasTransition(root)) count("transitions");

  // The background: the slide's own, else the layout's, else the master's.
  const backgrounds: [XmlElement | null, string][] = [
    [path(root, "cSld", "bg"), part],
    [layout.background, layout.part],
    [master.background, master.part],
  ];
  let background: Fill = "#ffffff";
  let backgroundPicture: string | null = null;
  for (const [bg, owner] of backgrounds) {
    const read = readBackground(bg, colors, lose);
    if (read === undefined) continue;
    if (read.picture !== null) {
      const target = pkg.rels(owner).get(read.picture)?.target ?? null;
      if (target !== null) backgroundPicture = target;
    } else if (read.fill !== null) background = read.fill;
    break;
  }

  return {
    number,
    hidden: boolAttr(root, "show") === false,
    items,
    background,
    backgroundPicture,
    notes: readNotes(pkg, part, colors),
    title: title === "" ? undefined : title,
    leftOut,
    varied,
    unknownShapes,
  };
}

/** The speaker notes of a slide: the text of its notes page's body placeholder. */
function readNotes(
  pkg: PowerPointPackage,
  slidePart: string,
  colors: ColorContext,
): string {
  const notesPart = pkg.related(slidePart, "notesSlide");
  if (notesPart === null) return "";
  const tree = path(pkg.xml(notesPart), "cSld", "spTree");
  if (tree === null) return "";
  const out: string[] = [];
  for (const shape of contentChildren(tree)) {
    if (local(shape) !== "sp") continue;
    const ph = placeholderOf(shape);
    if (ph === null || ph.type !== "body") continue;
    const body = child(shape, "txBody");
    if (body === null) continue;
    out.push(plainText(readParagraphs(body, [], 1, { colors })));
  }
  return out.join("\n").replace(/\s+$/, "");
}
