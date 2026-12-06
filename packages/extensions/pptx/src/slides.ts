// SPDX-License-Identifier: GPL-3.0-or-later

// Reading the slides of a PowerPoint file (docs/adr/0055; ECMA-376 part 1,
// 19.3): the slides in the order presentation.xml lists them, each with its
// texts and pictures in slide coordinates (EMU), its background colour, its
// notes, and a count of what this part of the importer leaves out.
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
import { readColor, readColorMap, readTheme, type ColorContext } from "./theme.ts";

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

export type SlideItem = SlideText | SlidePicture;

/** What a slide holds that this part of the importer leaves out, by kind. */
export type LeftOut =
  | "shapes"
  | "tables"
  | "charts"
  | "diagrams"
  | "objects"
  | "media"
  | "decorations"
  | "flipped"
  | "linked"
  | "vertical"
  | "no-place";

export interface Slide {
  /** From 1, in the order of the file. */
  readonly number: number;
  readonly hidden: boolean;
  readonly items: readonly SlideItem[];
  /** "#rrggbb". */
  readonly background: string;
  readonly notes: string;
  /** The text of its title, if it has one. */
  readonly title: string | undefined;
  readonly leftOut: ReadonlyMap<LeftOut, number>;
  /** A colour used a variant (lighter, darker) that was left out. */
  readonly varied: boolean;
}

export interface Presentation {
  /** The slide size, in EMU. */
  readonly width: number;
  readonly height: number;
  /** The slides' parts, in order. */
  readonly slides: readonly string[];
  readonly defaultStyle: ListStyle;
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
  /** Shapes that are not placeholders: what it draws on every slide. */
  readonly decorated: boolean;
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
  if (x === undefined || y === undefined || w === undefined || h === undefined)
    return null;
  return { x, y, w, h, rot: ((intAttr(xfrm, "rot") ?? 0) / 60000) * (Math.PI / 180) };
}

function readTemplatePlaceholders(tree: XmlElement | null): {
  placeholders: Placeholder[];
  decorated: boolean;
} {
  const placeholders: Placeholder[] = [];
  let decorated = false;
  for (const shape of tree === null ? [] : contentChildren(tree)) {
    const name = local(shape);
    if (!["sp", "pic", "grpSp", "graphicFrame", "cxnSp"].includes(name)) continue;
    const ph = placeholderOf(shape);
    if (ph === null) {
      decorated = true;
      continue;
    }
    const body = child(shape, "txBody");
    placeholders.push({
      ...ph,
      box: readBox(path(shape, "spPr", "xfrm")),
      body: readBodyStyle(child(body, "bodyPr")),
      list: readListStyle(child(body, "lstStyle")),
    });
  }
  return { placeholders, decorated };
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

/** The colour of a background element (p:bg), or undefined where it gives none this part reads. */
function backgroundColor(
  bg: XmlElement | null,
  colors: ColorContext,
): string | undefined {
  if (bg === null) return undefined;
  const props = child(bg, "bgPr");
  if (props !== null) {
    const solid = child(props, "solidFill");
    if (solid !== null) return readColor(solid, colors)?.color;
    // A gradient's first stop stands in for it until part 2 draws gradients.
    const stop = path(props, "gradFill", "gsLst", "gs");
    if (stop !== null) return readColor(children(stop)[0], colors)?.color;
    return undefined;
  }
  // A reference to the theme's background fills, with the colour it is drawn in.
  const ref = child(bg, "bgRef");
  return ref === null ? undefined : readColor(children(ref)[0], colors)?.color;
}

const GRAPHIC_KINDS: { readonly [uri: string]: LeftOut } = {
  table: "tables",
  chart: "charts",
  diagram: "diagrams",
  ole: "objects",
};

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
  const leftOut = new Map<LeftOut, number>();
  const count = (kind: LeftOut) => leftOut.set(kind, (leftOut.get(kind) ?? 0) + 1);
  let varied = false;
  const textContext: TextContext = {
    colors: master.colors,
    varied: () => {
      varied = true;
    },
  };
  const rels = pkg.rels(part);
  const items: SlideItem[] = [];
  let title: string | undefined;

  const shapeName = (shape: XmlElement): string => {
    const nv = children(shape).find((c) => local(c).startsWith("nv"));
    return attr(child(nv, "cNvPr"), "name") ?? "";
  };
  const isHidden = (shape: XmlElement): boolean => {
    const nv = children(shape).find((c) => local(c).startsWith("nv"));
    return boolAttr(child(nv, "cNvPr"), "hidden") === true;
  };

  const text = (shape: XmlElement, place: Place): void => {
    const ph = placeholderOf(shape);
    const onLayout = ph === null ? undefined : find(layout.placeholders, ph, true);
    const onMaster =
      ph === null ? undefined : find(master.placeholders, onLayout ?? ph, false);
    const own = readBox(path(shape, "spPr", "xfrm"));
    const box = own ?? onLayout?.box ?? onMaster?.box ?? null;
    const flipped =
      boolAttr(path(shape, "spPr", "xfrm"), "flipH") === true ||
      boolAttr(path(shape, "spPr", "xfrm"), "flipV") === true;
    const geometry = path(shape, "spPr", "prstGeom") ?? path(shape, "spPr", "custGeom");
    const spPr = child(shape, "spPr");
    const filled =
      child(spPr, "solidFill") ?? child(spPr, "gradFill") ?? child(spPr, "blipFill");
    const line = child(spPr, "ln");
    const outlined =
      line !== null && child(line, "noFill") === null && children(line).length > 0;
    const isShape =
      ph === null &&
      (filled !== null ||
        outlined ||
        (geometry !== null && attr(geometry, "prst") !== "rect"));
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
    const paragraphs =
      body === null
        ? []
        : readParagraphs(
            body,
            [
              onLayout?.list ?? NO_LIST_STYLE,
              onMaster?.list ?? NO_LIST_STYLE,
              masterStyle,
              presentation.defaultStyle,
            ],
            bodyStyle.fontScale ?? 1,
            textContext,
          );
    const hasText = paragraphs.some((p) => p.runs.some((r) => r.text.trim() !== ""));
    if (isShape) count("shapes");
    if (!hasText) return;
    if (box === null) {
      count("no-place");
      return;
    }
    if (flipped) count("flipped");
    if (bodyStyle.vertical === true) count("vertical");
    if (role === "title" && title === undefined) title = plainText(paragraphs).trim();
    items.push({
      kind: "text",
      ...place(box),
      role,
      paragraphs,
      body: bodyStyle,
      name: shapeName(shape),
    });
  };

  const picture = (shape: XmlElement, place: Place): void => {
    const nvPr = path(shape, "nvPicPr", "nvPr");
    if (
      child(nvPr, "videoFile") !== null ||
      child(nvPr, "audioFile") !== null ||
      child(nvPr, "quickTimeFile") !== null
    )
      count("media");
    const ph = placeholderOf(shape);
    const onLayout = ph === null ? undefined : find(layout.placeholders, ph, true);
    const onMaster =
      ph === null ? undefined : find(master.placeholders, onLayout ?? ph, false);
    const xfrm = path(shape, "spPr", "xfrm");
    const box = readBox(xfrm) ?? onLayout?.box ?? onMaster?.box ?? null;
    if (box === null) {
      count("no-place");
      return;
    }
    if (boolAttr(xfrm, "flipH") === true || boolAttr(xfrm, "flipV") === true)
      count("flipped");
    const fill = child(shape, "blipFill");
    const blip = child(fill, "blip");
    // An SVG picture is kept in an extension, with a PNG of it as the blip.
    let target: string | null = null;
    const extensions = child(blip, "extLst");
    for (const ext of extensions === null ? [] : children(extensions, "ext")) {
      const svg = child(ext, "svgBlip");
      const id = relAttr(svg, "embed");
      const rel = id === undefined ? undefined : rels.get(id);
      if (rel?.target != null) target = rel.target;
    }
    if (target === null) {
      const id = relAttr(blip, "embed");
      const rel = id === undefined ? undefined : rels.get(id);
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

  const walk = (tree: XmlElement, place: Place): void => {
    for (const shape of contentChildren(tree)) {
      if (isHidden(shape)) continue;
      switch (local(shape)) {
        case "sp":
          text(shape, place);
          break;
        case "pic":
          picture(shape, place);
          break;
        case "grpSp":
          walk(shape, groupPlace(path(shape, "grpSpPr", "xfrm"), place));
          break;
        case "graphicFrame": {
          const uri = attr(path(shape, "graphic", "graphicData"), "uri") ?? "";
          const kind = GRAPHIC_KINDS[uri.slice(uri.lastIndexOf("/") + 1)] ?? "objects";
          count(kind);
          break;
        }
        case "cxnSp":
        case "contentPart":
          count("shapes");
          break;
        default:
          break;
      }
    }
  };
  const tree = path(root, "cSld", "spTree");
  if (tree !== null) walk(tree, IDENTITY);

  const showMaster = boolAttr(root, "showMasterSp") ?? true;
  if (showMaster && (layout.decorated || (layout.showMaster && master.decorated)))
    count("decorations");

  const background =
    backgroundColor(path(root, "cSld", "bg"), master.colors) ??
    backgroundColor(layout.background, master.colors) ??
    backgroundColor(master.background, master.colors) ??
    "#ffffff";

  return {
    number,
    hidden: boolAttr(root, "show") === false,
    items,
    background,
    notes: readNotes(pkg, part, master.colors),
    title: title === "" ? undefined : title,
    leftOut,
    varied,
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
