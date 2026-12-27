// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Drawing, hit testing and bounds of shapes, from the kind's outline alone.

import type { ElementId, Point, Rect } from "@galatsa/core";
import {
  dashStyle,
  drawPlaceholder,
  placeholderLabel,
  type DrawContext,
  type Path,
} from "@galatsa/extension-api";
import {
  extent,
  flatten,
  insideFill,
  outlineDistance,
  PlacedPath,
  RecordingPath,
  strokeReach,
  type Flattened,
  type Placement,
} from "./geometry.ts";
import {
  fillsOf,
  strokeEndsOf,
  type ParamValue,
  type ShapeGeometry,
  type ShapeKind,
  type ShapeOutline,
} from "./kind.ts";
import { paramDefault, type KindTable, type ShapeModel } from "./model.ts";
import { drawName, lettersOf, middleOfOutline, namePlace } from "./name.ts";

interface Box {
  readonly w: number;
  readonly h: number;
  /** The element, when drawing one (not for previews). */
  readonly id?: ElementId;
}

/** What the kind draws from, for a model in a box. */
export function geometryOf(kind: ShapeKind, model: ShapeModel, box: Box): ShapeGeometry {
  const half = Math.max(0, Math.min(box.w, box.h) / 2);
  return {
    w: box.w,
    h: box.h,
    cornerRadius: kind.corners === true ? Math.min(model.cornerRadius, half) : 0,
    strokeWidth: model.stroke !== null ? model.strokeWidth : 0,
    params: model.params,
  };
}

/** Points nearer each other than this many device pixels are drawn as one, in runs of very many. */
const LEAST = 0.3;
/** An outline of very many points that is thinner than this, in device pixels, has no round corners. */
const ROUND_PX = 3;

/** Draws a shape in its local box. A kind this version does not know is drawn as a placeholder. */
export function drawShape(
  table: KindTable,
  typeId: string,
  model: ShapeModel,
  ctx: DrawContext,
  box: Box,
): void {
  const kind = table.kinds.get(model.kind);
  if (kind === undefined) {
    const type = `${typeId}: ${model.kind}`;
    if (box.h * ctx.scale < THIN_BOX) drawThinPlaceholder(ctx, box, model, type);
    else drawPlaceholder(ctx, { id: box.id ?? "", w: box.w, h: box.h }, "newer", type);
    return;
  }
  const body = ctx.createPath();
  let lines: Path | null = null;
  let marks: Path | null = null;
  const out: ShapeOutline = {
    body,
    get lines() {
      return (lines ??= ctx.createPath());
    },
    get marks() {
      return (marks ??= ctx.createPath());
    },
  };
  const geometry = geometryOf(kind, model, box);
  kind.outline(out, {
    ...geometry,
    least: LEAST / Math.max(ctx.scale, Number.MIN_VALUE),
  });
  const filled = fillsOf(kind, model.params) && model.fill !== null;
  const stroked = model.stroke !== null && model.strokeWidth > 0 && kind.solid !== true;
  const isThin =
    model.strokeWidth * ctx.scale < ROUND_PX && kind.isDetailed?.(model.params) === true;
  const ends = isThin
    ? ({ join: "bevel", cap: "butt" } as const)
    : strokeEndsOf(kind, model.params);
  ctx.withOpacity(model.opacity, () => {
    if (filled) ctx.fill(body, model.fill!, { x: 0, y: 0, w: box.w, h: box.h });
    const style = {
      color: model.stroke!,
      width: model.strokeWidth,
      ...ends,
      ...dashStyle(model.strokeDash, model.strokeWidth),
    };
    // A filled shape a few pixels across is drawn as its fill alone.
    if (stroked && !(filled && ctx.detail === "box")) ctx.stroke(body, style);
    if (stroked && lines !== null) ctx.stroke(lines, style);
    if (marks !== null && model.stroke !== null) ctx.fill(marks, model.stroke);
    if (model.name === null || lettersOf(model.name) === "") return;
    const middle = nameMiddle(table, model, box);
    if (middle !== null) drawName(ctx, model.name, middle);
  });
}

type Middle = ReturnType<typeof middleOfOutline>;
const middles = new WeakMap<ShapeModel, { w: number; h: number; middle: Middle }>();

/**
 * Where a shape's name stands: in the middle of the widest place in it. Null for one
 * that has no text of its own, or nothing to have it in.
 */
export function nameMiddle(
  table: KindTable,
  model: ShapeModel,
  { w, h }: Pick<Box, "w" | "h">,
): Middle {
  const kind = table.kinds.get(model.kind);
  if (model.name === null || kind === undefined || !fillsOf(kind, model.params))
    return null;
  const known = middles.get(model);
  if (known?.w === w && known.h === h) return known.middle;
  const middle = middleOfOutline(recorded(kind, model, { w, h }).body.ops, { w, h });
  middles.set(model, { w, h, middle });
  return middle;
}

/** About where the letters of a shape's name are, in its local box; null where there are none. */
export function nameLetters(table: KindTable, model: ShapeModel, box: Box): Rect | null {
  if (model.name === null || lettersOf(model.name) === "") return null;
  const middle = nameMiddle(table, model, box);
  return middle === null ? null : namePlace(model.name, middle).letters;
}

/** A box less high than this, in device pixels, is a line, drawn as one when its kind is unknown. */
const THIN_BOX = 8;
/** The placeholder's colour, as the extension interface's placeholders have it. */
const PLACEHOLDER_LINE = "rgb(100 116 139)";

/**
 * The placeholder of a shape of an unknown kind in a box that is (nearly) 0
 * high, such as an arrow of a newer version: a solid line along the middle of
 * the box, at least 2 device pixels wide, with the usual label above it. The
 * dashed outline of other placeholders would be a hairline here.
 */
function drawThinPlaceholder(
  ctx: DrawContext,
  box: Box,
  model: ShapeModel,
  type: string,
): void {
  const pixel = 1 / Math.max(ctx.scale, Number.MIN_VALUE);
  const line = ctx.createPath();
  line.moveTo(0, box.h / 2);
  line.lineTo(box.w, box.h / 2);
  ctx.stroke(line, {
    color: PLACEHOLDER_LINE,
    width: Math.max(2 * pixel, model.stroke !== null ? model.strokeWidth : 0),
    cap: "round",
  });
  if (ctx.detail !== "full") return;
  const fontSize = 12 * pixel;
  if (box.w <= 4 * fontSize) return;
  const { label, values } = placeholderLabel("newer", type);
  const layout = ctx.layoutText(
    ctx.t(label, values),
    { fontFamily: "sans-serif", fontSize, color: PLACEHOLDER_LINE, align: "center" },
    box.w,
  );
  ctx.drawText(layout, 0, box.h / 2 - layout.height - 4 * pixel);
}

/** The outline of a shape, recorded. */
export function recorded(kind: ShapeKind, model: ShapeModel, box: Box) {
  const body = new RecordingPath();
  let lines: RecordingPath | null = null;
  let marks: RecordingPath | null = null;
  kind.outline(
    {
      body,
      get lines() {
        return (lines ??= new RecordingPath());
      },
      get marks() {
        return (marks ??= new RecordingPath());
      },
    },
    geometryOf(kind, model, box),
  );
  return {
    body,
    lines: lines as RecordingPath | null,
    marks: marks as RecordingPath | null,
  };
}

/** Chord error wanted for bounds, which the error is added to: a thousandth of the box. */
function boundsTolerance(box: Box): number {
  return Math.max(Math.abs(box.w), Math.abs(box.h), Number.MIN_VALUE) / 1024;
}

/** The area a shape draws on, in its local box: its outline and marks with the outline's reach, and the box. */
export function shapeBounds(table: KindTable, model: ShapeModel, box: Box): Rect {
  const kind = table.kinds.get(model.kind);
  let area: Rect = { x: 0, y: 0, w: box.w, h: box.h };
  if (kind === undefined) {
    // The placeholder's line of an unknown thin kind is as wide as its outline.
    const out = model.stroke !== null ? model.strokeWidth / 2 : 0;
    return { x: -out, y: -out, w: box.w + 2 * out, h: box.h + 2 * out };
  }
  const { body, lines, marks } = recorded(kind, model, box);
  const tolerance = boundsTolerance(box);
  const grow = (rect: Rect, by: number): Rect => ({
    x: rect.x - by,
    y: rect.y - by,
    w: rect.w + 2 * by,
    h: rect.h + 2 * by,
  });
  const union = (a: Rect, b: Rect): Rect => {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return {
      x,
      y,
      w: Math.max(a.x + a.w, b.x + b.w) - x,
      h: Math.max(a.y + a.h, b.y + b.h) - y,
    };
  };
  const ends = strokeEndsOf(kind, model.params);
  for (const path of lines === null ? [body] : [body, lines]) {
    const bodyLines = flatten(path.ops, tolerance);
    const bodyExtent = extent(bodyLines.lines);
    if (bodyExtent === null) continue;
    // How far the stroke reaches, from the outline's own corners and ends.
    const reach =
      model.stroke === null
        ? 0
        : model.strokeWidth * strokeReach(bodyLines.lines, ends.join, ends.cap);
    area = union(area, grow(bodyExtent, bodyLines.error + reach));
  }
  if (marks !== null && model.stroke !== null) {
    const markLines = flatten(marks.ops, tolerance);
    const markExtent = extent(markLines.lines);
    if (markExtent !== null) area = union(area, grow(markExtent, markLines.error));
  }
  const letters = nameLetters(table, model, box);
  // The user's own font may be wider than the program's.
  if (letters !== null)
    area = union(area, grow(letters, model.name!.look.fontSize + letters.w / 4));
  return area;
}

/**
 * True if a point in the local box hits the shape, within `tolerance` world
 * units: inside the fill of a filled closed shape, on the outline (within half
 * the outline width), or on a mark. A shape without fill is hit on its outline
 * only, so what is behind it can be clicked through its middle.
 */
export function hitShape(
  table: KindTable,
  model: ShapeModel,
  point: { readonly x: number; readonly y: number },
  box: Box,
  tolerance: number,
): boolean {
  const kind = table.kinds.get(model.kind);
  if (kind === undefined) {
    const grow = tolerance + (model.stroke !== null ? model.strokeWidth / 2 : 0);
    return (
      point.x >= -grow &&
      point.y >= -grow &&
      point.x <= box.w + grow &&
      point.y <= box.h + grow
    );
  }
  const { body, lines, marks } = recorded(kind, model, box);
  const size = Math.max(Math.abs(box.w), Math.abs(box.h));
  const flat = (ops: RecordingPath): Flattened =>
    flatten(ops.ops, Math.max(tolerance / 4, size / 4096, Number.MIN_VALUE));
  const bodyLines = flat(body);
  if (
    fillsOf(kind, model.params) &&
    model.fill !== null &&
    insideFill(bodyLines.lines, point.x, point.y)
  )
    return true;
  const reach = model.stroke !== null ? model.strokeWidth / 2 : 0;
  if (
    outlineDistance(bodyLines.lines, point.x, point.y) <=
    tolerance + reach + bodyLines.error
  )
    return true;
  if (lines !== null) {
    const open = flat(lines);
    if (outlineDistance(open.lines, point.x, point.y) <= tolerance + reach + open.error)
      return true;
  }
  if (marks !== null && model.stroke !== null) {
    const markLines = flat(marks);
    if (insideFill(markLines.lines, point.x, point.y)) return true;
    if (outlineDistance(markLines.lines, point.x, point.y) <= tolerance + markLines.error)
      return true;
  }
  const letters = nameLetters(table, model, box);
  return letters !== null && isIn(letters, point);
}

/** Whether a point is in a rectangle. */
export const isIn = ({ x, y, w, h }: Rect, point: Point): boolean =>
  point.x >= x && point.y >= y && point.x <= x + w && point.y <= y + h;

/**
 * A drawing context that places what is drawn into it: paths are turned by
 * `placement.rot` about the origin and moved by (dx, dy) before they reach
 * `ctx`. For previews of turned shapes in a context that only translates
 * (a tool's overlay). Images and text cannot be turned there and are left out.
 */
export function placedContext(ctx: DrawContext, placement: Placement): DrawContext {
  const inner = (path: Path): Path => (path instanceof PlacedPath ? path.target : path);
  let current = placement;
  return {
    get scale() {
      return ctx.scale;
    },
    get detail() {
      return ctx.detail;
    },
    get view() {
      // The rectangle round the visible one, turned back.
      const { x, y, w, h } = ctx.view;
      const cos = Math.cos(current.rot);
      const sin = Math.sin(current.rot);
      const cx = x + w / 2 - current.dx;
      const cy = y + h / 2 - current.dy;
      const width = Math.abs(w * cos) + Math.abs(h * sin);
      const height = Math.abs(w * sin) + Math.abs(h * cos);
      return {
        x: cx * cos + cy * sin - width / 2,
        y: cy * cos - cx * sin - height / 2,
        w: width,
        h: height,
      };
    },
    createPath: () => new PlacedPath(ctx.createPath(), current),
    // It is turned with the rest, so it is another in each frame.
    keptPath: (_owner, _version, build) => {
      const path = new PlacedPath(ctx.createPath(), current);
      build(path);
      return path;
    },
    // A gradient's box is not turned with the path: previews are of new,
    // unturned shapes, or show the colours only roughly while turning.
    fill: (path, fill, box) =>
      box === undefined ? ctx.fill(inner(path), fill) : ctx.fill(inner(path), fill, box),
    stroke: (path, style) => ctx.stroke(inner(path), style),
    withOpacity: (alpha, draw) => ctx.withOpacity(alpha, draw),
    withClip: (path, draw) => ctx.withClip(inner(path), draw),
    withOffset(x, y, draw) {
      const before = current;
      const cos = Math.cos(before.rot);
      const sin = Math.sin(before.rot);
      current = {
        rot: before.rot,
        dx: before.dx + x * cos - y * sin,
        dy: before.dy + x * sin + y * cos,
      };
      try {
        draw();
      } finally {
        current = before;
      }
    },
    drawImage: () => "missing",
    decoded: (asset, decoder) => ctx.decoded(asset, decoder),
    layoutText: (content, style, width) => ctx.layoutText(content, style, width),
    drawText: () => {},
    t: (label, values) => ctx.t(label, values),
  };
}

/**
 * A kind's closed outline used as a mask (an image's, docs/adr/0051): the
 * kind's own outline in a box of `w` by `h`, with corners rounded by
 * `cornerRadius` (world units; limited to half the shorter side) for kinds
 * with corners, its parameters at their defaults, without marks.
 */
export interface ShapeMask {
  readonly kind: ShapeKind;
  readonly w: number;
  readonly h: number;
  readonly cornerRadius: number;
}

/**
 * True if a kind can be a mask: a closed kind whose outline does not come
 * from a data parameter (a free shape's default is not a shape anyone chose).
 */
export function isMaskKind(kind: ShapeKind | undefined): kind is ShapeKind {
  return (
    kind !== undefined &&
    kind.closed &&
    !(kind.params ?? []).some((param) => param.type === "data")
  );
}

/** The kinds that can be masks (`isMaskKind`), in the order of the table. */
export function maskKinds(table: KindTable): readonly ShapeKind[] {
  return [...table.kinds.values()].filter(isMaskKind);
}

function maskGeometry(mask: ShapeMask): ShapeGeometry {
  const half = Math.max(0, Math.min(mask.w, mask.h) / 2);
  const params: Record<string, ParamValue> = {};
  for (const param of mask.kind.params ?? []) params[param.key] = paramDefault(param);
  return {
    w: mask.w,
    h: mask.h,
    cornerRadius:
      mask.kind.corners === true ? Math.min(Math.max(0, mask.cornerRadius), half) : 0,
    strokeWidth: 0,
    params,
  };
}

/** Adds the mask's outline to `path`. */
export function traceMask(mask: ShapeMask, path: Path): void {
  const marks = new RecordingPath();
  mask.kind.outline({ body: path, lines: marks, marks }, maskGeometry(mask));
}

/** True if a point in the box is inside the mask, or within `tolerance` of its edge. */
export function insideMask(
  mask: ShapeMask,
  point: { readonly x: number; readonly y: number },
  tolerance: number,
): boolean {
  const body = new RecordingPath();
  traceMask(mask, body);
  const size = Math.max(Math.abs(mask.w), Math.abs(mask.h));
  const flat = flatten(body.ops, Math.max(tolerance / 4, size / 4096, Number.MIN_VALUE));
  return (
    insideFill(flat.lines, point.x, point.y) ||
    outlineDistance(flat.lines, point.x, point.y) <= tolerance + flat.error
  );
}
