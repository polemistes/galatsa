// SPDX-License-Identifier: GPL-3.0-or-later

// Reading a PowerPoint file into slides (docs/adr/0055, 0056): each slide
// becomes a frame the size of the slide, filled with its background, holding
// what its master and layout draw and its own shapes, texts, pictures and
// tables; a path goes through the frames in the slides' order, with the
// speaker notes as the notes of its slides, named after the file. The slides
// are read one at a time, with the progress told slide by slide; a cancel
// stops between slides. What could not be kept is told in notices, once for
// each kind, with the slides it was on. A part that cannot be drawn (a chart,
// SmartArt, a picture in a format the program cannot show) is a marked box
// with its name.

import type {
  AssetId,
  AssetInfo,
  ElementData,
  Fragment,
  Json,
  Rect,
} from "@galatsa/core";
import type { Label } from "@galatsa/extension-api";
import {
  buildFragment,
  throwIfCancelled,
  type FragmentContainer,
  type FragmentElement,
  type FragmentRoute,
  type ImportContext,
  type Notice,
} from "@galatsa/extension-api/editing";
import { imageFacts } from "@galatsa/extension-image/facts";
import { IMAGE_TYPE, imageView } from "@galatsa/extension-image/view";
import { baseName, pagePlaces, pageScale } from "@galatsa/extension-pdf/layout";
import {
  DEFAULT_STYLES,
  isSizeFactor,
  LINE_HEIGHT,
  newTextData,
  TEXT_TYPE,
  textView,
  type Align,
  type Family,
  type BuiltInStyle,
} from "@galatsa/extension-text";
import {
  fitNodes,
  MAX_POINTS,
  newShapeData,
  nodesJson,
  PATH_KIND,
  SHAPE_TYPE,
  shapeKinds,
  shapeView,
  MAX_LENGTH,
  type ShapeStyle,
  type SubPath,
} from "@galatsa/extension-shape";
import {
  cellKey,
  formatKey,
  MAX_CELLS,
  newTableData,
  TABLE_TYPE,
  tableView,
} from "@galatsa/extension-table";
import { FileFormatError } from "@galatsa/format";
import { familyOf } from "./fonts.ts";
import { lineRuns, type Run } from "./geometry.ts";
import { PowerPointPackage } from "./package.ts";
import {
  readPresentation,
  readSlide,
  Templates,
  type LeftOut,
  type Slide,
  type SlideItem,
  type SlidePicture,
  type SlideShape,
  type SlideTable,
  type SlideText,
} from "./slides.ts";
import type { TextParagraph, TextRun } from "./text.ts";

/**
 * The most slides one import takes, and the most elements: within the 2 000
 * elements the drawing was measured with (docs/adr/0004), as for PDF files.
 */
export const MAX_SLIDES = 1000;
export const MAX_ELEMENTS = 2000;

/** The default insets of a text body, in EMU (0.1 and 0.05 inch). */
const INSET_X = 91440;
const INSET_Y = 45720;
/** EMU per point. */
const EMU_PER_POINT = 12700;
/** A generous width per character, in font sizes, for guessing where lines wrap. */
const CHAR_WIDTH = 0.5;

/** The keys of the notices `readPptx` gives. */
export type PptxNotice =
  | "notice.damaged"
  | "notice.not-pptx"
  | "notice.old-format"
  | "notice.empty"
  | "notice.too-many"
  | "notice.slide-failed"
  | "notice.hidden"
  | "notice.fonts-sans"
  | "notice.fonts-serif"
  | "notice.fonts-mono"
  | "notice.levels"
  | "notice.sizes"
  | "notice.underline"
  | "notice.colors"
  | "notice.image-format"
  | "notice.shapes-unknown"
  | `notice.left-out.${Finding}`;

/** What the report lists by the slides it was on. */
type Finding = LeftOut | "table-cut";

/** A share of runs' characters: the value most of the text has. */
function mostCommon<T>(
  runs: readonly TextRun[],
  key: (run: TextRun) => T,
): T | undefined {
  const counts = new Map<T, number>();
  for (const run of runs) {
    const n = [...run.text].length;
    counts.set(key(run), (counts.get(key(run)) ?? 0) + n);
  }
  let best: T | undefined;
  let most = -1;
  for (const [value, n] of counts)
    if (n > most) {
      best = value;
      most = n;
    }
  return best;
}

const ALIGN: { readonly [algn: string]: Align } = {
  l: "left",
  ctr: "center",
  r: "right",
};

/** What reading the texts found, for the notices. */
interface Findings {
  readonly fonts: Map<string, Family>;
  levels: boolean;
  sizes: number;
  underline: boolean;
  /** The slides with colour variants this importer does not know. */
  readonly colors: Set<number>;
  readonly formats: Set<string>;
  /** The slides with pictures in formats the program cannot show. */
  readonly formatSlides: Set<number>;
  /** Each kind of thing left out or changed, with the slides it was on. */
  readonly leftOut: Map<Finding, Set<number>>;
  /** Presets drawn as rectangles, and the slides they were on. */
  readonly unknownShapes: Set<string>;
  readonly unknownSlides: Set<number>;
}

/** Notes that a kind of thing was left out or changed on a slide. */
function note(findings: Findings, kind: Finding, slide: number): void {
  let slides = findings.leftOut.get(kind);
  if (slides === undefined) findings.leftOut.set(kind, (slides = new Set()));
  slides.add(slide);
}

/** The slides' numbers for a notice: in order, at most 30 of them. */
function slideList(slides: ReadonlySet<number>): string {
  const sorted = [...slides].sort((a, b) => a - b);
  const shown = sorted.slice(0, 30).join(", ");
  return sorted.length > 30 ? `${shown} …` : shown;
}

/** The text box of a slide's text, in the slide's world units (`scale` per EMU). */
function textNode(
  item: SlideText,
  scale: number,
  findings: Findings,
): FragmentElement | null {
  const paragraphs = [...item.paragraphs];
  while (
    paragraphs.length > 0 &&
    paragraphs.at(-1)!.runs.every((r) => r.text.trim() === "")
  )
    paragraphs.pop();
  const runs = paragraphs.flatMap((p) => p.runs).filter((r) => r.text !== "\n");
  if (runs.length === 0) return null;
  const style: BuiltInStyle =
    item.role === "title" ? "title" : item.role === "subtitle" ? "subtitle" : "body";
  const base = DEFAULT_STYLES[style];
  // The size most of the text has is the box's; runs of other sizes keep
  // theirs as a factor of it (docs/adr/0070-character-sizes.md).
  const sizePt = mostCommon(runs, (r) => r.size) ?? 18;
  const fontSize = sizePt * EMU_PER_POINT * scale;
  if (!(fontSize > 0) || !Number.isFinite(fontSize)) return null;
  const fontNameUsed = mostCommon(runs, (r) => r.font ?? "");
  for (const run of runs)
    if (run.font !== undefined && run.text.trim() !== "")
      findings.fonts.set(run.font, familyOf(run.font));
  const fontFamily: Family = fontNameUsed ? familyOf(fontNameUsed) : "sans";
  const bold = mostCommon(runs, (r) => r.bold) ?? false;
  const italic = mostCommon(runs, (r) => r.italic) ?? false;
  const color = mostCommon(runs, (r) => r.color) ?? "#000000";
  if (runs.some((r) => r.underline && r.text.trim() !== "")) findings.underline = true;
  const aligns = paragraphs
    .filter((p) => p.runs.length > 0)
    .map((p) => ({ text: p.runs.map((r) => r.text).join(""), algn: p.align }));
  const alignCounts = new Map<Align, number>();
  for (const a of aligns) {
    const value = ALIGN[a.algn] ?? "left";
    alignCounts.set(value, (alignCounts.get(value) ?? 0) + a.text.length);
  }
  const align = [...alignCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "left";

  // The text, with what each run sets over the box as attributes.
  type Attributes = Record<string, string | boolean | number>;
  const delta: { insert: string; attributes?: Attributes }[] = [];
  // Runs with the same attributes are one run, as the text keeps them.
  const push = (insert: string, attributes?: Attributes): void => {
    const last = delta.at(-1);
    if (
      last !== undefined &&
      JSON.stringify(last.attributes) === JSON.stringify(attributes)
    )
      last.insert += insert;
    else delta.push(attributes === undefined ? { insert } : { insert, attributes });
  };
  const listOf = (p: TextParagraph) =>
    p.bullet === "bullet" ? "bullet" : p.bullet === "ordered" ? "ordered" : undefined;
  for (const p of paragraphs) {
    if (p.level > 0 && p.runs.length > 0) findings.levels = true;
    const list = listOf(p);
    let listed = false;
    const end = (): void => {
      // The list mark goes on the first line of the paragraph only.
      if (list !== undefined && !listed) {
        push("\n", { list });
        listed = true;
      } else push("\n");
    };
    for (const run of p.runs) {
      if (run.text === "\n") {
        end();
        continue;
      }
      const attributes: Attributes = {};
      if (run.bold !== bold) attributes["bold"] = run.bold;
      if (run.italic !== italic) attributes["italic"] = run.italic;
      if (run.color !== color) attributes["color"] = run.color;
      const factor = run.size / sizePt;
      if (Math.abs(factor - 1) > 1e-9 && isSizeFactor(factor))
        attributes["size"] = factor;
      push(run.text, Object.keys(attributes).length > 0 ? attributes : undefined);
    }
    end();
  }

  const left = item.body.left ?? INSET_X;
  const right = item.body.right ?? INSET_X;
  const top = item.body.top ?? INSET_Y;
  const bottom = item.body.bottom ?? INSET_Y;
  const sizeEmu = sizePt * EMU_PER_POINT;
  const lines = paragraphs.flatMap((p) =>
    p.runs
      .map((r) => r.text)
      .join("")
      .split("\n"),
  );
  let width = Math.max(sizeEmu, item.w - left - right);
  if (item.body.wrap === "none")
    width = Math.max(
      width,
      lines.reduce((n, l) => Math.max(n, [...l].length), 0) * sizeEmu * 0.6 + sizeEmu,
    );
  // Where the text sits in its box: a guess at its height, as the box is
  // fitted to the text only when it is pasted.
  const guess =
    lines.reduce(
      (n, line) =>
        n + Math.max(1, Math.ceil(([...line].length * CHAR_WIDTH * sizeEmu) / width)),
      0,
    ) *
    sizeEmu *
    LINE_HEIGHT;
  const room = item.h - top - bottom;
  const dy =
    item.body.anchor === "ctr"
      ? Math.max(0, (room - guess) / 2)
      : item.body.anchor === "b"
        ? Math.max(0, room - guess)
        : 0;
  // The box's centre, turned with the shape about the shape's centre.
  const localX = left + width / 2 - item.w / 2;
  const localY = top + dy + guess / 2 - item.h / 2;
  const cos = Math.cos(item.rot);
  const sin = Math.sin(item.rot);
  const cx = item.x + item.w / 2 + localX * cos - localY * sin;
  const cy = item.y + item.h / 2 + localX * sin + localY * cos;

  const data = newTextData({
    style,
    scale: fontSize / base.fontSize,
    fontSize,
    ...(fontFamily !== base.fontFamily ? { fontFamily } : {}),
    ...(bold !== base.bold ? { bold } : {}),
    ...(italic !== base.italic ? { italic } : {}),
    ...(color !== base.color ? { color } : {}),
    ...(align !== base.align ? { align } : {}),
  });
  return {
    type: TEXT_TYPE,
    view: textView,
    x: (cx - width / 2) * scale,
    y: (cy - guess / 2) * scale,
    w: width * scale,
    h: guess * scale,
    rot: item.rot,
    ...(item.name !== "" ? { name: item.name } : {}),
    data: { ...data, text: { $y: "text", delta } } as ElementData,
  };
}

/** A stored picture, or null where its format is not one the program reads. */
type Stored = { readonly id: AssetId; readonly info: AssetInfo } | null;

function pictureNode(
  item: SlidePicture,
  stored: Stored,
  scale: number,
): FragmentElement | null {
  if (stored === null) return null;
  const { info } = stored;
  const width = info.width;
  const height = info.height;
  if (!(item.w > 0) || !(item.h > 0)) return null;
  const crop: Rect | null =
    item.crop !== null && width !== undefined && height !== undefined
      ? {
          x: item.crop.l * width,
          y: item.crop.t * height,
          w: (1 - item.crop.l - item.crop.r) * width,
          h: (1 - item.crop.t - item.crop.b) * height,
        }
      : null;
  return {
    type: IMAGE_TYPE,
    view: imageView,
    x: item.x * scale,
    y: item.y * scale,
    w: item.w * scale,
    h: item.h * scale,
    rot: item.rot,
    name: item.name !== "" ? item.name : (info.name ?? ""),
    data: { asset: stored.id, crop: crop === null ? null : { ...crop }, opacity: 1 },
  };
}

// ---------------------------------------------------------------------------
// Shapes, lines, tables and marked boxes
// ---------------------------------------------------------------------------

/** The shape style of a shape's fill and line, in world units. */
function shapeStyle(
  item: SlideShape,
  scale: number,
  cornerRadius: number,
): Partial<ShapeStyle> {
  const width = item.line.color === null ? 0 : item.line.width * scale;
  return {
    fill: item.fill,
    stroke: item.line.color,
    strokeWidth: Math.min(MAX_LENGTH, Math.max(0, width)),
    strokeDash: item.line.dash,
    cornerRadius: Math.min(MAX_LENGTH, Math.max(0, cornerRadius * scale)),
    opacity: 1,
  };
}

/** A free shape of runs in the item's box (EMU), flipped as the item is. */
function pathNode(
  item: SlideShape,
  runs: readonly Run[],
  scale: number,
  marks: readonly Run[] = [],
): FragmentElement | null {
  const fx = (x: number) => (item.flipH ? item.w - x : x) * scale;
  const fy = (y: number) => (item.flipV ? item.h - y : y) * scale;
  const xy = (p: { x: number; y: number }) => ({ x: fx(p.x), y: fy(p.y) });
  const local: SubPath[] = [
    ...runs.map((run) => ({ run, role: undefined })),
    ...marks.map((run) => ({ run, role: "mark" as const })),
  ].map(({ run, role }) => ({
    closed: run.closed,
    points: run.points.map((p) => ({
      ...xy(p),
      ...(p.in !== undefined ? { in: xy(p.in) } : {}),
      ...(p.out !== undefined ? { out: xy(p.out) } : {}),
    })),
    ...(role !== undefined ? { role } : {}),
  }));
  if (local.reduce((n, run) => n + run.points.length, 0) > MAX_POINTS) return null;
  const fit = fitNodes(local, {
    x: item.x * scale,
    y: item.y * scale,
    w: item.w * scale,
    h: item.h * scale,
    rot: item.rot,
  });
  if (fit === null) return null;
  const b = fit.box;
  return {
    type: SHAPE_TYPE,
    view: shapeView,
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    rot: b.rot,
    ...(item.name !== "" ? { name: item.name } : {}),
    data: {
      ...newShapeData(shapeKinds, PATH_KIND, shapeStyle(item, scale, 0)),
      nodes: nodesJson(fit.nodes),
      join: item.join,
      cap: item.cap,
    } as ElementData,
  };
}

/** The length of an arrowhead of a line `width` wide, in EMU, by PowerPoint's size names. */
function headLength(width: number, size: string): number {
  const times = size === "sm" ? 2 : size === "lg" ? 5 : 3;
  return Math.max(times * width, 3 * EMU_PER_POINT);
}

/** A triangle at the end `tip` of a line coming from `from`, as a mark run. */
function headRun(
  tip: { x: number; y: number },
  from: { x: number; y: number },
  length: number,
): Run | null {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const d = Math.hypot(dx, dy);
  if (!(d > 0)) return null;
  const ux = dx / d;
  const uy = dy / d;
  const bx = tip.x - ux * length;
  const by = tip.y - uy * length;
  const half = length / 2;
  return {
    closed: true,
    points: [
      { x: tip.x, y: tip.y },
      { x: bx - uy * half, y: by + ux * half },
      { x: bx + uy * half, y: by - ux * half },
    ],
  };
}

/** A line or connector: a straight one as our line or arrow, a bent or curved one as a free shape. */
function connectorNode(item: SlideShape, scale: number): FragmentElement | null {
  const preset = item.connector!;
  if (item.line.color === null) return null;
  const straight =
    preset === "line" || preset === "lineInv" || preset.startsWith("straight");
  if (!straight) {
    const runs = lineRuns(preset, null, item.w, item.h);
    const run = runs[0];
    if (run === undefined || run.points.length < 2) return null;
    const marks: Run[] = [];
    const length = headLength(item.line.width, item.line.size);
    const first = run.points[0]!;
    const second = run.points[1]!;
    const last = run.points[run.points.length - 1]!;
    const before = run.points[run.points.length - 2]!;
    if (item.line.head === "arrow") {
      const head = headRun(first, first.out ?? second, length);
      if (head !== null) marks.push(head);
    }
    if (item.line.tail === "arrow") {
      const tail = headRun(last, last.in ?? before, length);
      if (tail !== null) marks.push(tail);
    }
    return pathNode(item, runs, scale, marks);
  }
  // From one corner of the box to the other, flipped, turned about the box's centre.
  const sx = item.flipH ? -1 : 1;
  const sy = (item.flipV ? -1 : 1) * (preset === "lineInv" ? -1 : 1);
  const hx = (item.w / 2) * sx;
  const hy = (item.h / 2) * sy;
  const cos = Math.cos(item.rot);
  const sin = Math.sin(item.rot);
  const dx = hx * cos - hy * sin;
  const dy = hx * sin + hy * cos;
  const length = 2 * Math.hypot(dx, dy) * scale;
  if (!(length > 0)) return null;
  const cx = (item.x + item.w / 2) * scale;
  const cy = (item.y + item.h / 2) * scale;
  const arrow = item.line.head === "arrow" || item.line.tail === "arrow";
  const style = shapeStyle(item, scale, 0);
  return {
    type: SHAPE_TYPE,
    view: shapeView,
    x: cx - length / 2,
    y: cy,
    w: length,
    h: 0,
    rot: Math.atan2(dy, dx),
    ...(item.name !== "" ? { name: item.name } : {}),
    data: {
      ...newShapeData(shapeKinds, arrow ? "arrow" : "line", { ...style, fill: null }),
      ...(arrow
        ? {
            startHead: item.line.head,
            endHead: item.line.tail,
            headSize: item.line.size === "sm" ? 2 : item.line.size === "lg" ? 4 : 3,
          }
        : {}),
    } as ElementData,
  };
}

/** Kinds that look the same mirrored left to right. */
const SYMMETRIC = new Set(["rect", "ellipse", "cross", "polygon", "star", "cloud"]);

/** A shape: one of our kinds, or a free shape. */
function shapeNode(item: SlideShape, scale: number): FragmentElement | null {
  if (item.connector !== null) return connectorNode(item, scale);
  if (!(item.w > 0) && !(item.h > 0)) return null;
  const geometry = item.geometry.geometry;
  if (geometry.type === "path") return pathNode(item, geometry.runs, scale);
  const params: Record<string, Json> = { ...geometry.params };
  let turns: number = geometry.turns;
  // The flips in the kind's own frame: turned a quarter, the box's sides swap.
  let fx = turns % 2 === 0 ? item.flipH : item.flipV;
  const fy = turns % 2 === 0 ? item.flipV : item.flipH;
  // Both flips are a half turn; one flip up and down is a half turn and one left to right.
  if (fy) {
    turns += 2;
    fx = !fx;
  }
  if (fx && !SYMMETRIC.has(geometry.kind)) {
    switch (geometry.kind) {
      case "triangle":
        params["apexX"] = 1 - (params["apexX"] as number);
        break;
      case "parallelogram":
        params["slant"] = -(params["slant"] as number);
        break;
      case "speech-bubble":
        params["tailX"] = 1 - (params["tailX"] as number);
        break;
      case "bracket":
        turns += 2;
        if (typeof params["pointY"] === "number") params["pointY"] = 1 - params["pointY"];
        break;
      default:
        // Arrows are the same mirrored up and down: left to right is a half turn.
        turns += 2;
    }
  }
  const odd = turns % 2 === 1;
  const w = (odd ? item.h : item.w) * scale;
  const h = (odd ? item.w : item.h) * scale;
  const cx = (item.x + item.w / 2) * scale;
  const cy = (item.y + item.h / 2) * scale;
  const data: Record<string, unknown> = {
    ...newShapeData(
      shapeKinds,
      geometry.kind,
      shapeStyle(item, scale, geometry.cornerRadius),
    ),
  };
  for (const [key, value] of Object.entries(params)) data[key] = value;
  return {
    type: SHAPE_TYPE,
    view: shapeView,
    x: cx - w / 2,
    y: cy - h / 2,
    w,
    h,
    rot: item.rot + ((turns % 4) * Math.PI) / 2,
    ...(item.name !== "" ? { name: item.name } : {}),
    data: data as ElementData,
  };
}

const VALIGN: { readonly [anchor: string]: string } = { ctr: "middle", b: "bottom" };

/** A table, its text at the size most of its text has. */
function tableNode(
  item: SlideTable,
  scale: number,
  findings: Findings,
  slide: number,
): FragmentElement | null {
  const source = item.table;
  let rowsKept = source.rows.length;
  if (rowsKept * source.cols.length > MAX_CELLS) {
    rowsKept = Math.max(1, Math.floor(MAX_CELLS / source.cols.length));
    note(findings, "table-cut", slide);
  }
  const cells = source.cells.slice(0, rowsKept);
  const runs = cells.flatMap((row) =>
    row.flatMap((cell) => cell.paragraphs.flatMap((p) => p.runs)),
  );
  const sizePt = mostCommon(runs, (r) => r.size) ?? 18;
  if (runs.some((r) => Math.abs(r.size - sizePt) > sizePt * 0.01)) findings.sizes++;
  const base = DEFAULT_STYLES.body;
  const fontSize = sizePt * EMU_PER_POINT * scale;
  if (!(fontSize > 0) || !Number.isFinite(fontSize)) return null;
  const totalWidth = source.cols.reduce((a, b) => a + b, 0);
  const built = newTableData({
    fontSize,
    cells: [],
    merges: source.merges.filter((m) => m.row < rowsKept),
    rows: rowsKept,
    cols: source.cols.length,
    w: Math.max(fontSize, (totalWidth > 0 ? totalWidth : item.w) * scale),
    style: "body",
    scale: fontSize / base.fontSize,
    headerRow: false,
  });
  type YMap = { $y: "map"; entries: Record<string, Json> };
  const data = built.data as unknown as Record<string, YMap | Json>;
  const ids = (map: YMap) =>
    Object.entries(map.entries)
      .sort((a, b) =>
        (a[1] as { order: string }).order < (b[1] as { order: string }).order ? -1 : 1,
      )
      .map(([id]) => id);
  const rowMap = data["rows"] as YMap;
  const colMap = data["cols"] as YMap;
  const rowIds = ids(rowMap);
  const colIds = ids(colMap);
  rowIds.forEach((id, r) => {
    rowMap.entries[id] = {
      ...(rowMap.entries[id] as object),
      size: (source.rows[r] ?? 0) * scale,
    } as Json;
  });
  colIds.forEach((id, c) => {
    const width = source.cols[c] ?? 0;
    colMap.entries[id] = {
      ...(colMap.entries[id] as object),
      size: totalWidth > 0 && width > 0 ? width / totalWidth : 1 / source.cols.length,
    } as Json;
  });
  const cellMap = data["cells"] as YMap;
  const format = data["format"] as YMap;
  cells.forEach((row, r) =>
    row.forEach((cell, c) => {
      const rowId = rowIds[r]!;
      const colId = colIds[c]!;
      const delta: { insert: string; attributes?: Record<string, string | boolean> }[] =
        [];
      const push = (insert: string, attributes?: Record<string, string | boolean>) => {
        const last = delta.at(-1);
        if (
          last !== undefined &&
          JSON.stringify(last.attributes) === JSON.stringify(attributes)
        )
          last.insert += insert;
        else delta.push(attributes === undefined ? { insert } : { insert, attributes });
      };
      const paragraphs = [...cell.paragraphs];
      while (
        paragraphs.length > 0 &&
        paragraphs.at(-1)!.runs.every((x) => x.text.trim() === "")
      )
        paragraphs.pop();
      for (const p of paragraphs) {
        for (const run of p.runs) {
          if (run.text === "\n") {
            push("\n");
            continue;
          }
          const attributes: Record<string, string | boolean> = {};
          if (run.bold !== base.bold) attributes["bold"] = run.bold;
          if (run.italic !== base.italic) attributes["italic"] = run.italic;
          if (run.color !== base.color) attributes["color"] = run.color;
          if (run.underline && run.text.trim() !== "") findings.underline = true;
          // A table's text is in the program's sans-serif font, whatever the file names.
          if (run.font !== undefined && run.text.trim() !== "")
            findings.fonts.set(run.font, "sans");
          push(run.text, Object.keys(attributes).length > 0 ? attributes : undefined);
        }
        push("\n");
      }
      if (delta.length === 0) push("\n");
      cellMap.entries[cellKey(rowId, colId)] = { $y: "text", delta } as unknown as Json;
      if (cell.fill !== null)
        format.entries[formatKey({ row: rowId, col: colId }, "fill")] = cell.fill;
      const align = ALIGN[paragraphs[0]?.align ?? "l"];
      if (align !== undefined && align !== "left")
        format.entries[formatKey({ row: rowId, col: colId }, "align")] = align;
      const valign = VALIGN[cell.anchor];
      if (valign !== undefined)
        format.entries[formatKey({ row: rowId, col: colId }, "valign")] = valign;
    }),
  );
  data["border"] =
    source.border === null
      ? null
      : { color: source.border.color, width: source.border.width * scale };
  return {
    type: TABLE_TYPE,
    view: tableView,
    x: item.x * scale,
    y: item.y * scale,
    w: built.w,
    h: built.h,
    rot: item.rot,
    ...(item.name !== "" ? { name: item.name } : {}),
    data: data as unknown as ElementData,
  };
}

/** The look of a marked box: a light grey box with a grey outline. */
const MARKED_FILL = "#f1f5f9";
const MARKED_STROKE = "#94a3b8";

/** A part the importer cannot draw: a marked box, with its name in it. */
function markedNodes(
  box: { x: number; y: number; w: number; h: number; rot: number },
  label: string,
  scale: number,
): FragmentElement[] {
  const w = box.w * scale;
  const h = box.h * scale;
  if (!(w > 0) || !(h > 0)) return [];
  const out: FragmentElement[] = [
    {
      type: SHAPE_TYPE,
      view: shapeView,
      x: box.x * scale,
      y: box.y * scale,
      w,
      h,
      rot: box.rot,
      ...(label !== "" ? { name: label } : {}),
      data: newShapeData(shapeKinds, "rect", {
        fill: MARKED_FILL,
        stroke: MARKED_STROKE,
        strokeWidth: Math.min(MAX_LENGTH, EMU_PER_POINT * scale),
        cornerRadius: 0,
        opacity: 1,
      }),
    },
  ];
  if (label !== "") {
    const fontSize = Math.min(14 * EMU_PER_POINT * scale, h / 2);
    const base = DEFAULT_STYLES.body;
    const lineHeight = fontSize * LINE_HEIGHT;
    out.push({
      type: TEXT_TYPE,
      view: textView,
      x: box.x * scale,
      y: (box.y + box.h / 2) * scale - lineHeight / 2,
      w,
      h: lineHeight,
      rot: box.rot,
      data: {
        ...newTextData({
          style: "body",
          scale: fontSize / base.fontSize,
          fontSize,
          align: "center",
          color: "#475569",
        }),
        text: { $y: "text", delta: [{ insert: `${label}\n` }] },
      } as ElementData,
    });
  }
  return out;
}

/**
 * Reads a PowerPoint file into a fragment of slides. `label` makes the
 * notices' labels (the extension's namespace). Rejects with CancelledError
 * when cancelled.
 */
export async function readPptx(
  source: { readonly name: string; bytes(): Promise<Uint8Array> },
  context: ImportContext,
  label: (key: PptxNotice) => Label,
): Promise<{ fragment: Fragment; notices: Notice[] }> {
  const name = source.name;
  const empty = (notice: PptxNotice) => ({
    fragment: buildFragment([]),
    notices: [{ message: label(notice), values: { name } }],
  });
  context.progress(0);
  const bytes = await source.bytes();
  throwIfCancelled(context.cancellation);
  // An older PowerPoint file, or one with a password: both are compound files.
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  )
    return empty("notice.old-format");
  let pkg: PowerPointPackage;
  try {
    pkg = new PowerPointPackage(bytes);
  } catch (error) {
    if (error instanceof FileFormatError)
      return empty(/\.ppt$/i.test(name) ? "notice.old-format" : "notice.damaged");
    throw error;
  }
  const presentation = readPresentation(pkg);
  if (presentation === null) return empty("notice.not-pptx");
  if (presentation.slides.length === 0) return empty("notice.empty");

  const notices: Notice[] = [];
  const findings: Findings = {
    fonts: new Map(),
    levels: false,
    sizes: 0,
    underline: false,
    colors: new Set(),
    formats: new Set(),
    formatSlides: new Set(),
    leftOut: new Map(),
    unknownShapes: new Set(),
    unknownSlides: new Set(),
  };
  const templates = new Templates(pkg);
  const scale = pageScale(
    { width: presentation.width, height: presentation.height },
    context.view,
  );
  const base = baseName(name);
  const stored = new Map<string, Promise<Stored>>();
  const store = (part: string): Promise<Stored> => {
    let known = stored.get(part);
    if (known === undefined) {
      known = (async () => {
        const data = pkg.bytes(part);
        const facts = data === null ? null : imageFacts(data, part);
        if (data === null || facts === null) return null;
        return context.assets.put(new Blob([data as Uint8Array<ArrayBuffer>]), {
          mediaType: facts.mediaType,
          name: part.slice(part.lastIndexOf("/") + 1),
          ...(facts.width !== undefined
            ? { width: facts.width, height: facts.height! }
            : {}),
        });
      })();
      stored.set(part, known);
    }
    return known;
  };

  const total = Math.min(presentation.slides.length, MAX_SLIDES);
  const read: { slide: Slide; children: FragmentElement[] }[] = [];
  let elements = 0;
  let hidden = 0;
  let stopped = false;
  for (let i = 0; i < total; i++) {
    throwIfCancelled(context.cancellation);
    const number = i + 1;
    let slide: Slide | null;
    try {
      slide = readSlide(pkg, templates, presentation, presentation.slides[i]!, number);
    } catch (error) {
      console.error(error);
      slide = null;
    }
    if (slide === null) {
      notices.push({
        message: label("notice.slide-failed"),
        values: { name, slide: number },
      });
      context.progress(number / total);
      continue;
    }
    const children: FragmentElement[] = [];
    const add = (node: FragmentElement | null) => {
      if (node !== null) children.push(node);
    };
    // A picture in a format the program cannot show is a marked box with its format.
    const unreadable = (part: string, box: SlideItem): void => {
      const dot = part.lastIndexOf(".");
      findings.formats.add(dot < 0 ? "?" : part.slice(dot + 1).toUpperCase());
      findings.formatSlides.add(number);
      const label = part.slice(part.lastIndexOf("/") + 1);
      children.push(...markedNodes(box, label, scale));
    };
    if (slide.backgroundPicture !== null) {
      const stored = await store(slide.backgroundPicture);
      if (stored === null) {
        const dot = slide.backgroundPicture.lastIndexOf(".");
        findings.formats.add(
          dot < 0 ? "?" : slide.backgroundPicture.slice(dot + 1).toUpperCase(),
        );
        findings.formatSlides.add(number);
      } else
        add(
          pictureNode(
            {
              kind: "picture",
              x: 0,
              y: 0,
              w: presentation.width,
              h: presentation.height,
              rot: 0,
              part: slide.backgroundPicture,
              crop: null,
              name: "",
            },
            stored,
            scale,
          ),
        );
    }
    for (const item of slide.items) {
      switch (item.kind) {
        case "text":
          add(textNode(item, scale, findings));
          break;
        case "picture": {
          const stored = await store(item.part);
          if (stored === null) unreadable(item.part, item);
          else add(pictureNode(item, stored, scale));
          break;
        }
        case "shape":
          add(shapeNode(item, scale));
          break;
        case "table":
          add(tableNode(item, scale, findings, number));
          break;
        case "marked":
          children.push(...markedNodes(item, item.name, scale));
          break;
      }
      throwIfCancelled(context.cancellation);
    }
    if (elements + children.length + 1 > MAX_ELEMENTS) {
      stopped = true;
      break;
    }
    elements += children.length + 1;
    for (const kind of slide.leftOut.keys()) note(findings, kind, number);
    if (slide.varied) findings.colors.add(number);
    for (const shape of slide.unknownShapes) {
      findings.unknownShapes.add(shape);
      findings.unknownSlides.add(number);
    }
    if (slide.hidden) hidden++;
    read.push({ slide, children });
    context.progress(number / total);
  }
  throwIfCancelled(context.cancellation);
  if (stopped || presentation.slides.length > MAX_SLIDES)
    notices.push({
      message: label("notice.too-many"),
      values: { name, count: presentation.slides.length, limit: read.length },
    });

  // The notices, one for each kind of thing left out or changed.
  if (hidden > 0)
    notices.push({ message: label("notice.hidden"), values: { name, count: hidden } });
  for (const family of ["sans", "serif", "mono"] as const) {
    const fonts = [...findings.fonts]
      .filter(([, f]) => f === family)
      .map(([font]) => font)
      .sort();
    if (fonts.length > 0)
      notices.push({
        message: label(`notice.fonts-${family}`),
        values: { name, fonts: fonts.join(", ") },
      });
  }
  if (findings.levels)
    notices.push({ message: label("notice.levels"), values: { name } });
  if (findings.sizes > 0)
    notices.push({
      message: label("notice.sizes"),
      values: { name, count: findings.sizes },
    });
  if (findings.underline)
    notices.push({ message: label("notice.underline"), values: { name } });
  if (findings.colors.size > 0)
    notices.push({
      message: label("notice.colors"),
      values: { name, slides: slideList(findings.colors) },
    });
  if (findings.formats.size > 0)
    notices.push({
      message: label("notice.image-format"),
      values: {
        name,
        formats: [...findings.formats].sort().join(", "),
        slides: slideList(findings.formatSlides),
      },
    });
  if (findings.unknownShapes.size > 0)
    notices.push({
      message: label("notice.shapes-unknown"),
      values: {
        name,
        shapes: [...findings.unknownShapes].sort().join(", "),
        slides: slideList(findings.unknownSlides),
      },
    });
  for (const [kind, slides] of findings.leftOut)
    notices.push({
      message: label(`notice.left-out.${kind}`),
      values: { name, slides: slideList(slides), limit: MAX_CELLS },
    });

  if (read.length === 0)
    return {
      fragment: buildFragment([]),
      notices: notices.length > 0 ? notices : empty("notice.empty").notices,
    };

  const places = pagePlaces(
    read.map(() => ({ width: presentation.width, height: presentation.height })),
    scale,
  );
  const frames: FragmentContainer[] = read.map(({ slide, children }, i) => {
    const at = places[i]!;
    return {
      container: "frame",
      x: at.x,
      y: at.y,
      w: at.w,
      h: at.h,
      name:
        slide.title !== undefined
          ? [...slide.title.split("\n")[0]!].slice(0, 80).join("")
          : String(slide.number),
      key: `slide-${slide.number}`,
      data: { style: "rect", fill: slide.background as Json, stroke: null, clip: true },
      children,
    };
  });
  const route: FragmentRoute = {
    name: base,
    stops: read
      .filter(({ slide }) => !slide.hidden)
      .map(({ slide }) => ({
        element: `slide-${slide.number}`,
        ...(slide.notes !== "" ? { notes: slide.notes } : {}),
      })),
  };
  // The descriptions of the pictures the slides use (not of those on slides left out).
  const used = new Set(
    read.flatMap(({ children }) =>
      children
        .filter((c) => c.type === IMAGE_TYPE)
        .map((c) => c.data["asset"] as AssetId),
    ),
  );
  const assets: { [id: AssetId]: AssetInfo } = {};
  for (const promise of stored.values()) {
    const s = await promise;
    if (s !== null && used.has(s.id)) assets[s.id] = s.info;
  }
  // Every slide hidden: the frames, without a path.
  const routes = route.stops.length > 0 ? [route] : [];
  return { fragment: buildFragment(frames, assets, routes), notices };
}
