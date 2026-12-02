// SPDX-License-Identifier: GPL-3.0-or-later

// What goes over a page's picture (docs/adr/0038-pdf-export.md): the text
// layer (the texts the page shows, line by line where their line breaking
// is stored, in reading order), the overview's path with numbered slides
// that link to their pages, and the small "you are here" map.

import {
  Resolver,
  lookupFromRecord,
  type DocumentSnapshot,
  type ElementId,
  type Rect,
} from "@galatsa/core";
import type { RegionRequest } from "@galatsa/extension-api/editing";
import { asciiString, num, type PageLink, type TextRun } from "./pdf.ts";
import type { PlannedSlide } from "./plan.ts";

/** The text element type (the text extension's). */
const TEXT_TYPE = "galatsa.text/text";

/** The characters of a stored rich text ({ $y: "text", delta }), or of a plain string. */
export function plainText(value: unknown): string {
  if (typeof value === "string") return value;
  const delta = (value as { delta?: unknown } | null)?.delta;
  if (!Array.isArray(delta)) return "";
  return delta
    .map((op) =>
      typeof (op as { insert?: unknown }).insert === "string"
        ? (op as { insert: string }).insert
        : "",
    )
    .join("");
}

/** A page's mapping from a region of a space to points (origin bottom left). */
export interface PageFrame {
  readonly rect: Rect;
  readonly width: number;
  readonly height: number;
  /** Where the picture starts from the top (above it: nothing; below: the notes). */
  readonly top?: number;
}

function toPage(frame: PageFrame, x: number, y: number): { x: number; y: number } {
  const s = frame.width / frame.rect.w;
  return {
    x: (x - frame.rect.x) * s,
    y: frame.height - (frame.top ?? 0) - (y - frame.rect.y) * s,
  };
}

/**
 * The text layer of a page: every text the region shows (not hidden,
 * inside the region), in reading order (top to bottom, then left to right),
 * one run per line where the text's line breaking is stored, else one run
 * for the whole text at its top.
 */
export function textLayer(
  snapshot: DocumentSnapshot,
  request: RegionRequest,
  frame: PageFrame,
): TextRun[] {
  const resolver = new Resolver(lookupFromRecord(snapshot.elements));
  const r = request.rect;
  const s = frame.width / r.w;
  const found: { b: Rect; text: string; layout: unknown }[] = [];
  for (const [id, element] of Object.entries(snapshot.elements)) {
    if (element.type !== TEXT_TYPE) continue;
    if (resolver.isGone(id as ElementId)) continue;
    if (
      request.hidden !== undefined &&
      hiddenBy(resolver, id as ElementId, request.hidden)
    )
      continue;
    const b = resolver.boundsIn(id as ElementId, request.space);
    if (b === null) continue;
    if (b.x > r.x + r.w || b.y > r.y + r.h || b.x + b.w < r.x || b.y + b.h < r.y)
      continue;
    const data = element.data as { text?: unknown; layout?: unknown };
    const text = plainText(data.text);
    if (text.trim() === "") continue;
    found.push({ b, text, layout: data.layout });
  }
  // Reading order: rows of a twentieth of the region's height, then x.
  const row = r.h / 20;
  found.sort(
    (a, b) => Math.floor(a.b.y / row) - Math.floor(b.b.y / row) || a.b.x - b.b.x,
  );
  const runs: TextRun[] = [];
  for (const { b, text, layout } of found) {
    const stored = layout as { h?: unknown; lines?: unknown } | undefined;
    const lines = Array.isArray(stored?.lines) ? (stored.lines as number[][]) : null;
    const h = typeof stored?.h === "number" && stored.h > 0 ? stored.h : null;
    if (lines === null || h === null || lines.length === 0) {
      const at = toPage(frame, b.x, b.y + Math.min(b.h, b.w / 10));
      runs.push({
        text,
        x: at.x,
        y: at.y,
        size: Math.max(1, Math.min(b.h, b.w / 10) * s),
        width: b.w * s,
      });
      continue;
    }
    // Stored in reference pixels: the text's box height over the stored
    // height is the scale to the region's space (docs/adr/0032).
    const k = b.h / h;
    lines.forEach((line, i) => {
      const [first = 0, top = 0, baseline = 0] = line;
      const end = i + 1 < lines.length ? (lines[i + 1]![0] ?? text.length) : text.length;
      const part = text.slice(first, end).replace(/\n/g, "");
      if (part.trim() === "") return;
      // After the first three: pairs of left edge and width.
      let left = Infinity;
      let right = -Infinity;
      for (let j = 3; j + 1 < line.length; j += 2) {
        left = Math.min(left, line[j]!);
        right = Math.max(right, line[j]! + line[j + 1]!);
      }
      if (!Number.isFinite(left)) [left, right] = [0, b.w / k];
      const at = toPage(frame, b.x + left * k, b.y + baseline * k);
      runs.push({
        text: part,
        x: at.x,
        y: at.y,
        size: Math.max(1, (baseline - top) * 1.25 * k * s),
        width: (right - left) * k * s,
      });
    });
  }
  return runs;
}

/** True when the element or a container around it is in `hidden`. */
function hiddenBy(
  resolver: Resolver,
  id: ElementId,
  hidden: ReadonlySet<ElementId>,
): boolean {
  for (let at: ElementId | null = id; at !== null; at = resolver.get(at)?.parent ?? null)
    if (hidden.has(at)) return true;
  return false;
}

/** A circle as four Bézier curves (the usual 0.5523 handle). */
function circle(cx: number, cy: number, r: number): string {
  const k = 0.5523 * r;
  return (
    `${num(cx + r)} ${num(cy)} m ` +
    `${num(cx + r)} ${num(cy + k)} ${num(cx + k)} ${num(cy + r)} ${num(cx)} ${num(cy + r)} c ` +
    `${num(cx - k)} ${num(cy + r)} ${num(cx - r)} ${num(cy + k)} ${num(cx - r)} ${num(cy)} c ` +
    `${num(cx - r)} ${num(cy - k)} ${num(cx - k)} ${num(cy - r)} ${num(cx)} ${num(cy - r)} c ` +
    `${num(cx + k)} ${num(cy - r)} ${num(cx + r)} ${num(cy - k)} ${num(cx + r)} ${num(cy)} c`
  );
}

/** Helvetica's digits are 0.556 em wide: a number centred at (cx, cy). */
function centredNumber(n: number, cx: number, cy: number, size: number): string {
  const text = String(n);
  const w = text.length * 0.556 * size;
  return `BT /Helv ${num(size)} Tf ${num(cx - w / 2)} ${num(cy - size * 0.35)} Td ${asciiString(text)} Tj ET`;
}

const PATH_COLOUR = "0.145 0.388 0.922"; // #2563eb
const HERE_COLOUR = "0.863 0.149 0.149"; // #dc2626

/** The overview's path: a line through the slides, a numbered circle on each, linking to it. */
export function overviewDrawing(
  slides: readonly PlannedSlide[],
  canvas: Rect,
  frame: PageFrame,
): { drawing: string; links: PageLink[]; text: TextRun[] } {
  const r = Math.max(8, frame.width / 60);
  const points = slides.map((slide) =>
    toPage(
      { ...frame, rect: canvas },
      slide.root.x + slide.root.w / 2,
      slide.root.y + slide.root.h / 2,
    ),
  );
  let drawing = "";
  if (points.length > 1)
    drawing += `${PATH_COLOUR} RG ${num(r / 4)} w 1 J 1 j ${points
      .map((p, i) => `${num(p.x)} ${num(p.y)} ${i === 0 ? "m" : "l"}`)
      .join(" ")} S\n`;
  const links: PageLink[] = [];
  const text: TextRun[] = [];
  points.forEach((p, i) => {
    const slide = slides[i]!;
    drawing += `${PATH_COLOUR} rg ${circle(p.x, p.y, r)} f\n1 1 1 rg ${centredNumber(slide.number, p.x, p.y, r)}\n`;
    links.push({ x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r, page: slide.page });
    text.push({
      text: String(slide.number),
      x: p.x - r / 2,
      y: p.y - r / 3,
      size: r,
      width: r,
    });
  });
  return { drawing, links, text };
}

/** The small "you are here" map in a page's lower right corner. */
export function hereMap(
  slides: readonly PlannedSlide[],
  canvas: Rect,
  here: Rect,
  page: { width: number; height: number; bottom: number },
): string {
  const w = page.width * 0.18;
  const h = (w * canvas.h) / canvas.w;
  const margin = page.width * 0.015;
  const x0 = page.width - w - margin;
  const y0 = page.bottom + margin;
  const map = (x: number, y: number) => ({
    x: x0 + ((x - canvas.x) / canvas.w) * w,
    y: y0 + h - ((y - canvas.y) / canvas.h) * h,
  });
  let out = `/Soft gs 1 1 1 rg ${num(x0)} ${num(y0)} ${num(w)} ${num(h)} re f\n`;
  out += `0.6 0.6 0.6 RG 0.5 w ${num(x0)} ${num(y0)} ${num(w)} ${num(h)} re S\n`;
  const points = slides.map((s) => map(s.root.x + s.root.w / 2, s.root.y + s.root.h / 2));
  if (points.length > 1)
    out += `${PATH_COLOUR} RG 0.75 w ${points
      .map((p, i) => `${num(p.x)} ${num(p.y)} ${i === 0 ? "m" : "l"}`)
      .join(" ")} S\n`;
  const a = map(here.x, here.y);
  const b = map(here.x + here.w, here.y + here.h);
  const hw = Math.max(2, b.x - a.x);
  const hh = Math.max(2, a.y - b.y);
  out += `${HERE_COLOUR} RG 1.5 w ${num(a.x)} ${num(a.y - hh)} ${num(hw)} ${num(hh)} re S`;
  return out;
}
