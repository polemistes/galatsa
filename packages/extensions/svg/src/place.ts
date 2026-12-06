// SPDX-License-Identifier: GPL-3.0-or-later

// Placing a drawing where its image is (docs/adr/0054): the image's pixels
// (at its natural size) go where the image shows them, through its crop,
// its box and its turn, so that the shapes cover the picture they came
// from. Shapes keep their points with the transforms worked in; texts and
// images become boxes, turned as their transform turns them. Groups of the
// drawing stay groups (one of a single element is left out), and the whole
// is one group, or a frame that clips where the drawing reaches outside
// what the image showed.

import type { ElementData, Rect } from "@galatsa/core";
import type { FragmentElement, FragmentNode } from "@galatsa/extension-api/editing";
import { IMAGE_TYPE, imageView } from "@galatsa/extension-image/view";
import {
  fitNodes,
  MAX_LENGTH,
  newShapeData,
  nodesJson,
  SHAPE_TYPE,
  shapeKinds,
  shapeView,
  type NodeBox,
  type PathNodes,
} from "@galatsa/extension-shape";
import { newTextData, TEXT_TYPE, textView } from "@galatsa/extension-text";
import {
  apply,
  mapRuns,
  meanScale,
  multiply,
  rotate,
  scale,
  translate,
  type Matrix,
} from "./matrix.ts";
import type { Drawing, DrawingItem, ImageItem, ShapeItem, TextItem } from "./model.ts";

/** Where the image is: its box in its parent, the part of the file it shows, its opacity. */
export interface ImagePlace {
  readonly box: NodeBox;
  /** In the pixels of the file at its natural size. */
  readonly crop: Rect;
  readonly opacity: number;
}

/** What placing could not keep. */
export type PlaceNotice = "notice.skewed" | "notice.clip-lost";

/** The font size a text box has at scale 1 (the body style), for its scale. */
const BODY_SIZE = 24;
/** A generous width per character, in font sizes, so that a line does not wrap. */
const CHAR_WIDTH = 0.7;
/** Where the first baseline is below the top of a text box, in font sizes. */
const BASELINE = 0.9;
const LINE_HEIGHT = 1.2;

/** A colour with its alpha multiplied by `k`. */
export function fade(color: string, k: number): string {
  if (k >= 1) return color.toLowerCase();
  const rgb = color.slice(0, 7).toLowerCase();
  const a = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1;
  const out = Math.round(Math.min(1, Math.max(0, a * k)) * 255);
  return out >= 255 ? rgb : `${rgb}${out.toString(16).padStart(2, "0")}`;
}

/** A turn and scales, as far as the transform has them; `skewed` when it also skews or mirrors. */
function decompose(m: Matrix): { rot: number; sx: number; sy: number; skewed: boolean } {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  const det = m[0] * m[3] - m[1] * m[2];
  const cos = sx > 0 && sy > 0 ? (m[0] * m[2] + m[1] * m[3]) / (sx * sy) : 0;
  return { rot: Math.atan2(m[1], m[0]), sx, sy, skewed: Math.abs(cos) > 1e-3 || det < 0 };
}

/** A node's place, for the extent and for groups. */
interface Placed {
  readonly node: FragmentNode;
  /** Corners in the parent's space (for elements, turned), for the extent. */
  readonly corners: readonly { x: number; y: number }[];
}

/**
 * The fragment node of a drawing placed over its image, and what could not
 * be kept; null when the drawing makes no element.
 */
export function placeDrawing(
  drawing: Drawing,
  image: ImagePlace,
  name: string,
): { node: FragmentNode; notices: PlaceNotice[] } | null {
  const notices: PlaceNotice[] = [];
  const { box, crop } = image;
  // From image pixels to the image box's own units (from its top-left corner, unturned) ...
  const local: Matrix = multiply(
    scale(box.w / crop.w, box.h / crop.h),
    translate(-crop.x, -crop.y),
  );
  // ... and on to its parent, turned about the box's centre.
  const toParent: Matrix = multiply(
    translate(box.x + box.w / 2, box.y + box.h / 2),
    multiply(rotate(box.rot), translate(-box.w / 2, -box.h / 2)),
  );
  const full = multiply(toParent, local);
  const fadeBy = image.opacity;

  const shapeNode = (item: ShapeItem): Placed | null => {
    const runs = mapRuns(item.runs, local) as PathNodes;
    const fit = fitNodes(runs, box);
    if (fit === null) return null;
    const strokeWidth = Math.min(MAX_LENGTH, item.strokeWidth * meanScale(local));
    const data: ElementData = {
      ...newShapeData(shapeKinds, "path", {
        fill: item.fill,
        stroke: item.stroke,
        strokeWidth: item.stroke === null ? 0 : strokeWidth,
        cornerRadius: 0,
        opacity: Math.min(1, Math.max(0, item.opacity * fadeBy)),
      }),
      nodes: nodesJson(fit.nodes),
      join: item.join,
      cap: item.cap,
    };
    const b = fit.box;
    const node: FragmentElement = {
      type: SHAPE_TYPE,
      view: shapeView,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      rot: b.rot,
      ...(item.name !== undefined ? { name: item.name } : {}),
      data,
    };
    const margin = item.stroke === null ? 0 : strokeWidth / 2;
    return {
      node,
      corners: corners(
        b.x - margin,
        b.y - margin,
        b.w + 2 * margin,
        b.h + 2 * margin,
        b.rot,
      ),
    };
  };

  const textNode = (item: TextItem): Placed | null => {
    const m = multiply(full, item.matrix);
    const parts = decompose(m);
    if (
      parts.skewed ||
      Math.abs(parts.sx - parts.sy) > 1e-3 * Math.max(parts.sx, parts.sy)
    )
      notices.push("notice.skewed");
    const fontSize = item.fontSize * meanScale(m);
    if (!(fontSize > 0) || !Number.isFinite(fontSize)) return null;
    const longest = Math.max(
      ...item.lines.map((line) => line.reduce((n, span) => n + [...span.text].length, 0)),
    );
    const w = Math.max(1, longest) * fontSize * CHAR_WIDTH + fontSize;
    const h = item.lines.length * fontSize * LINE_HEIGHT;
    const anchor = apply(m, { x: item.x, y: item.y });
    const left = item.align === "left" ? 0 : item.align === "center" ? -w / 2 : -w;
    const dx = left + w / 2;
    const dy = -BASELINE * fontSize + h / 2;
    const cos = Math.cos(parts.rot);
    const sin = Math.sin(parts.rot);
    const cx = anchor.x + dx * cos - dy * sin;
    const cy = anchor.y + dx * sin + dy * cos;
    const color = fade(item.color, fadeBy);
    const data = newTextData({
      style: "body",
      scale: fontSize / BODY_SIZE,
      fontSize,
      fontFamily: item.fontFamily,
      bold: item.bold,
      italic: item.italic,
      color,
      align: item.align,
    });
    const delta: { insert: string; attributes?: Record<string, string | boolean> }[] = [];
    item.lines.forEach((line, i) => {
      if (i > 0) delta.push({ insert: "\n" });
      for (const span of line) {
        const attributes: Record<string, string | boolean> = {};
        if (span.bold !== item.bold) attributes["bold"] = span.bold;
        if (span.italic !== item.italic) attributes["italic"] = span.italic;
        const spanColor = fade(span.color, fadeBy);
        if (spanColor !== color) attributes["color"] = spanColor;
        delta.push(
          Object.keys(attributes).length > 0
            ? { insert: span.text, attributes }
            : { insert: span.text },
        );
      }
    });
    delta.push({ insert: "\n" });
    const node: FragmentElement = {
      type: TEXT_TYPE,
      view: textView,
      x: cx - w / 2,
      y: cy - h / 2,
      w,
      h,
      rot: parts.rot,
      ...(item.name !== undefined ? { name: item.name } : {}),
      data: { ...data, text: { $y: "text", delta } } as ElementData,
    };
    return { node, corners: corners(cx - w / 2, cy - h / 2, w, h, parts.rot) };
  };

  const imageNode = (item: ImageItem): Placed | null => {
    const m = multiply(full, item.matrix);
    const parts = decompose(m);
    if (parts.skewed) notices.push("notice.skewed");
    const w = item.rect.w * parts.sx;
    const h = item.rect.h * parts.sy;
    if (!(w > 0) || !(h > 0)) return null;
    const centre = apply(m, {
      x: item.rect.x + item.rect.w / 2,
      y: item.rect.y + item.rect.h / 2,
    });
    const node: FragmentElement = {
      type: IMAGE_TYPE,
      view: imageView,
      x: centre.x - w / 2,
      y: centre.y - h / 2,
      w,
      h,
      rot: parts.rot,
      ...(item.name !== undefined ? { name: item.name } : {}),
      data: {
        asset: item.asset,
        crop: item.crop === null ? null : { ...item.crop },
        opacity: Math.min(1, Math.max(0, item.opacity * fadeBy)),
      },
    };
    return {
      node,
      corners: corners(centre.x - w / 2, centre.y - h / 2, w, h, parts.rot),
    };
  };

  const place = (items: readonly DrawingItem[]): Placed[] => {
    const out: Placed[] = [];
    for (const item of items) {
      let placed: Placed | null = null;
      if (item.kind === "shape") placed = shapeNode(item);
      else if (item.kind === "text") placed = textNode(item);
      else if (item.kind === "image") placed = imageNode(item);
      else {
        const children = place(item.children);
        if (children.length === 1) placed = children[0]!;
        else if (children.length > 1) placed = group(children, item.name);
      }
      if (placed !== null) out.push(placed);
    }
    return out;
  };

  const placed = place(drawing.items);
  if (placed.length === 0) return null;
  const all = placed.flatMap((p) => p.corners);
  // Whether the drawing reaches outside what the image showed (its box), in the box's own units.
  const unturn = multiply(
    translate(box.w / 2, box.h / 2),
    multiply(rotate(-box.rot), translate(-(box.x + box.w / 2), -(box.y + box.h / 2))),
  );
  const slack = 0.005 * Math.max(box.w, box.h);
  const outside = all.some((p) => {
    const q = apply(unturn, p);
    return q.x < -slack || q.y < -slack || q.x > box.w + slack || q.y > box.h + slack;
  });
  if (outside && box.rot === 0) {
    const node: FragmentNode = {
      container: "frame",
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      name,
      data: { style: "none", clip: true },
      children: placed.map((p) => shift(p.node, -box.x, -box.y)),
    };
    return { node, notices };
  }
  if (outside) notices.push("notice.clip-lost");
  const root = placed.length === 1 ? placed[0]! : group(placed, name);
  const node = root.node;
  return { node: "container" in node ? { ...node, name } : node, notices };
}

function corners(
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
): { x: number; y: number }[] {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([dx, dy]) => ({ x: cx + dx! * cos - dy! * sin, y: cy + dx! * sin + dy! * cos }));
}

/** A node moved by (dx, dy): only its own position, since its children are in its space. */
function shift(node: FragmentNode, dx: number, dy: number): FragmentNode {
  return { ...node, x: node.x + dx, y: node.y + dy };
}

/** A group of placed nodes; its position is the top-left of their extent. */
function group(children: readonly Placed[], name: string | undefined): Placed {
  const all = children.flatMap((c) => c.corners);
  const x = Math.min(...all.map((p) => p.x));
  const y = Math.min(...all.map((p) => p.y));
  return {
    node: {
      container: "group",
      x,
      y,
      ...(name !== undefined ? { name } : {}),
      children: children.map((c) => shift(c.node, -x, -y)),
    },
    corners: all,
  };
}
