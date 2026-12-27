// SPDX-License-Identifier: GPL-3.0-or-later

// Which country, area, province or lake is at a point of a map, and the line round
// those that are picked (`ElementTypeEditing.picking`,
// docs/adr/0078-layers-colours-and-disputed-areas.md). Read from the map's own
// data at full detail, so an island a few pixels wide is found where it is.

import type { Point } from "@galatsa/core";
import type {
  DecodedService,
  DrawContext,
  PartPicking,
} from "@galatsa/extension-api/editing";
import type { ElementBox } from "@galatsa/extension-api";
import { cutDecoder, type Arcs, type CutItem, type CutPart, type MapCut } from "./cut.ts";
import { itemsShown, layersOf, placeCut, shownAs, type Placed } from "./draw.ts";
import type { MapModel } from "./model.ts";
import { themeOf } from "./theme.ts";

export const ACCENT = "#2563eb";
/** The line round what is picked, and the light line under it that parts it from the map, in CSS pixels. */
const LINE = 1.75;
const UNDER = 4.25;

/** The map's data, when it has been read. */
export function cutOfMap(
  model: Pick<MapModel, "cut">,
  decoded: DecodedService,
): MapCut | null {
  if (model.cut === null) return null;
  const read = decoded.get(model.cut.asset, cutDecoder);
  return read.state === "ready" ? read.value : null;
}

/** Whether a point (in the grid's steps) is in an area: in one of its rings and in no hole of that. */
function holds({ parts }: CutItem, arcs: Arcs, x: number, y: number): boolean {
  let inside = false;
  for (const { arcs: refs, box } of parts) {
    if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
    for (const ref of refs) {
      const { points, start, count } = arcs.at(-1, ref < 0 ? ~ref : ref);
      for (let i = 2 * start; i < 2 * (start + count - 1); i += 2) {
        const [ax, ay, bx, by] = [
          points[i]!,
          points[i + 1]!,
          points[i + 2]!,
          points[i + 3]!,
        ];
        if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax))
          inside = !inside;
      }
    }
  }
  return inside;
}

/** How far a point is from the rectangle of a ring that is no larger than `reach` both ways. */
function toSmall({ box }: CutPart, x: number, y: number, reach: number): number {
  if (box[2] - box[0] > 2 * reach || box[3] - box[1] > 2 * reach) return Infinity;
  const dx = Math.max(box[0] - x, 0, x - box[2]);
  const dy = Math.max(box[1] - y, 0, y - box[3]);
  return Math.hypot(dx, dy);
}

/** A lake is picked where it is as large as this both ways, in reaches: elsewhere the country it lies in is meant. */
const LAKE = 3;

/** The lakes a map shows that are large enough to be picked, `least` being in the grid's steps. */
export function lakesOn(model: MapModel, cut: MapCut, least: number): CutItem[] {
  if (!layersOf(model, themeOf(model.theme)).lakes.on) return [];
  return itemsShown(model, cut, "lakes").filter(
    ({ id, box, kind }) =>
      id !== undefined &&
      kind === "area" &&
      box !== null &&
      Math.min(box[2] - box[0], box[3] - box[1]) >= least,
  );
}

/** The areas a click can pick, the first first: lakes, provinces where they are shown, and the land. */
function pickable(model: MapModel, cut: MapCut, far: number): (readonly CutItem[])[] {
  const { provinces } = layersOf(model, themeOf(model.theme));
  return [
    lakesOn(model, cut, LAKE * far),
    ...(provinces.on ? [cut.layers.get("provinces") ?? []] : []),
    cut.layers.get("land") ?? [],
  ];
}

/** The area at a point of the map's box; a small island is taken from up to `reach` away. */
export function areaAt(
  model: MapModel,
  cut: MapCut,
  box: Pick<ElementBox, "w" | "h">,
  point: Point,
  reach: number,
): string | null {
  const { k, dx, dy } = placeCut(model.view, cut, box);
  const [x, y] = [(point.x - dx) / k, (point.y - dy) / k];
  let nearest: { readonly id: string; readonly far: number } | null = null;
  const far = reach / k;
  for (const items of pickable(model, cut, far))
    for (const item of items) {
      const { id, box: around } = item;
      if (id === undefined || item.kind !== "area" || around === null) continue;
      if (x < around[0] - far || x > around[2] + far) continue;
      if (y < around[1] - far || y > around[3] + far) continue;
      if (holds(item, cut.arcs, x, y)) return id;
      for (const part of item.parts) {
        const away = toSmall(part, x, y, far);
        if (away <= far && away < (nearest?.far ?? Infinity)) nearest = { id, far: away };
      }
    }
  return nearest?.id ?? null;
}

/**
 * The areas that a colour given to `id` colours: itself, and for a country all
 * that is shown as part of it, but for what has a colour of its own.
 */
export function areasOf(model: MapModel, cut: MapCut, id: string): CutItem[] {
  const land = cut.layers.get("land") ?? [];
  const others = cut.layers.get(id.startsWith("l:") ? "lakes" : "provinces") ?? [];
  const own = [...others, ...land].filter(
    (item) => item.id === id && item.kind === "area" && item.box !== null,
  );
  if (!id.startsWith("c:")) return own;
  return [
    ...own.filter((item) => shownAs(model, item).as === id),
    ...land.filter(
      (item) =>
        item.id !== id &&
        item.box !== null &&
        !model.areas.has(item.id ?? "") &&
        shownAs(model, item).as === id,
    ),
  ];
}

/** Draws the line round some areas taken together: not where two of them meet. */
function outline(
  ctx: DrawContext,
  arcs: Arcs,
  { k, dx, dy }: Placed,
  items: readonly CutItem[],
): void {
  const { x, y, w, h } = ctx.view;
  const px = 1 / (k * ctx.scale);
  const uses = new Map<number, number>();
  for (const { parts } of items)
    for (const { arcs: refs, box } of parts) {
      // As the map leaves them out: too small to be seen.
      if (box[2] - box[0] < 2 * px && box[3] - box[1] < 2 * px) continue;
      for (const ref of refs) {
        const arc = ref < 0 ? ~ref : ref;
        uses.set(arc, (uses.get(arc) ?? 0) + 1);
      }
    }
  const level = Math.min(40, Math.max(-1, Math.floor(2 * Math.log2(px))));
  const path = ctx.createPath();
  for (const [arc, count_] of uses) {
    if (count_ > 1) continue;
    const [x0, y0, x1, y1] = arcs.boxes.subarray(4 * arc, 4 * arc + 4);
    if (x1! * k + dx < x || x0! * k + dx > x + w) continue;
    if (y1! * k + dy < y || y0! * k + dy > y + h) continue;
    const { points, start, count } = arcs.at(level, arc);
    for (let i = start; i < start + count; i++) {
      const at = [points[2 * i]! * k + dx, points[2 * i + 1]! * k + dy] as const;
      if (i === start) path.moveTo(...at);
      else path.lineTo(...at);
    }
  }
  const pixel = devicePixel(ctx);
  for (const [color, width] of [
    ["#ffffffcc", UNDER],
    [ACCENT, LINE],
  ] as const)
    ctx.stroke(path, { color, width: width * pixel, join: "round", cap: "round" });
}

/** About a CSS pixel in the coordinates being drawn: overlays are drawn at the screen's scale. */
export function devicePixel(ctx: Pick<DrawContext, "scale">): number {
  const ratio = (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1;
  return ratio / ctx.scale;
}

/** Draws the line round areas of a map, by their ids. */
export function drawPickedAreas(
  ctx: DrawContext,
  model: MapModel,
  box: ElementBox,
  parts: readonly string[],
): void {
  if (model.cut === null) return;
  const read = ctx.decoded(model.cut.asset, cutDecoder);
  if (read.state !== "ready") return;
  const cut = read.value;
  const at = placeCut(model.view, cut, box);
  const frame = ctx.createPath();
  frame.rect(0, 0, box.w, box.h);
  ctx.withClip(frame, () => {
    for (const id of parts) outline(ctx, cut.arcs, at, areasOf(model, cut, id));
  });
}

/** The areas of a map as parts of it that are picked with a click, whatever is written there. */
export const areaPicking: PartPicking<MapModel> = {
  partAt(model, box, point, reach, decoded) {
    const cut = cutOfMap(model, decoded);
    return cut === null ? null : areaAt(model, cut, box, point, reach);
  },
  draw: drawPickedAreas,
};
