// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Draws what the heights of the land give a map
// (docs/adr/0079-map-topography.md): height bands under the forest, and the
// relief, a picture of light and shade, over it. Both are made for a view and
// are assets of their own; what is made for another view is drawn where it
// belongs when that is the same projection, and else not at all.

import type { ColorValue, DrawContext, Path } from "@galatsa/extension-api";
import type { CutItem, MapCut } from "./cut.ts";
import {
  HEIGHT_BANDS,
  type MadeFor,
  type MapModel,
  type MapProjection,
  type MapView,
  type MapWindow,
} from "./model.ts";
import type { CutPainter, FillStep } from "./draw.ts";
import type { Rect } from "@galatsa/core";

export interface HeightsStep {
  readonly kind: "heights";
  /** 0 to 1. */
  readonly strength: number;
  readonly land: LandShapes;
  /** The land as it is without them: drawn under them, and in their place until they are there. */
  readonly plain: readonly FillStep[];
}

export interface ReliefStep {
  readonly kind: "relief";
  /** 0 to 1. */
  readonly strength: number;
  readonly land: LandShapes;
}

/** All the land, which neither goes outside: what hangs together, and islands, which are filled some at a time. */
export interface LandShapes {
  readonly mainland: readonly CutItem[];
  readonly islands: readonly CutItem[];
}

export function sameProjection(a: MapProjection, b: MapProjection): boolean {
  const flat = ({ projection, center, turn, parallels }: MapProjection): string =>
    JSON.stringify([projection, center, turn, parallels]);
  return flat(a) === flat(b);
}

// ---------------------------------------------------------------------------
// The relief of the view before
// ---------------------------------------------------------------------------

/** How many views are remembered. */
const REMEMBERED = 32;

/** The views maps have shown here, by their ids: a relief has only the id of the one it was made for. */
const windows = new Map<string, MapWindow>();

function remember(view: MapView): void {
  if (windows.get(view.id) === view) return;
  windows.delete(view.id);
  windows.set(view.id, view);
  for (const oldest of windows.keys()) {
    if (windows.size <= REMEMBERED) break;
    windows.delete(oldest);
  }
}

/**
 * The window a map's relief is a picture of; null where that cannot be told:
 * it was made for a view that was never shown here (two users' changes were
 * merged).
 */
export function reliefWindow({ relief, view }: MapModel): MapWindow | null {
  remember(view);
  if (relief === null) return null;
  return relief.for === view.id ? view : (windows.get(relief.for) ?? null);
}

// ---------------------------------------------------------------------------
// How fine they are
// ---------------------------------------------------------------------------

/** The most pixels a relief has: 2 560 by 1 440, a third more each way than a full HD screen. */
export const RELIEF_PIXELS = 2560 * 1440;
/** The most places the bands' heights are looked up at. */
export const BAND_PLACES = 1600 * 900;
/** Pixels to a cell of the heights: more would show nothing more. */
const PIXELS_PER_CELL = 2;
/** The most pixels one way, for a map that is a strip: more, and some browsers decode no picture. */
const MOST_ACROSS = 8192;

/**
 * How many pixels wide the picture of a view is that is `cells` of the heights
 * wide, and has `most` pixels at the most.
 */
export function pixelsAcross(cells: number, aspect: number, most: number): number {
  const wanted = Math.min(cells * PIXELS_PER_CELL, Math.sqrt(most / aspect));
  return Math.min(wanted, MOST_ACROSS, MOST_ACROSS / aspect);
}

/** The program's own finest heights, in cells to a radius of the globe. */
const FINE_CELLS = 60 * (180 / Math.PI);

/** How many cells of its heights there are to a radius of the globe, for a relief or height bands. */
export const cellsOf = (made: Pick<MadeFor, "cell"> | null): number =>
  made?.cell === undefined ? FINE_CELLS : 180 / Math.PI / made.cell;

/**
 * Both have nothing at sea, to the pixel. So the shore has to be drawn sharp
 * only where their pixels are seen: when one is larger than this many of the
 * screen's. It takes long for a whole continent, and little for the part of it
 * that is seen by then.
 */
const SEEN_PIXEL = 1.5;

function needsShore(
  ctx: DrawContext,
  { projection, aspect }: Pick<MapCut, "projection" | "aspect">,
  cells: number,
  place: Rect,
  most: number,
): boolean {
  const pixels = pixelsAcross(projection.width * cells, aspect, most);
  return (place.w * ctx.scale) / pixels > SEEN_PIXEL;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** Runs `draw` on the land only, where it matters. */
function onLand(
  ctx: DrawContext,
  painter: CutPainter,
  { mainland, islands }: LandShapes,
  matters: boolean,
  draw: () => void,
): void {
  if (!matters) {
    draw();
    return;
  }
  const outline = painter.outline([...mainland, ...islands]);
  if (outline !== null) ctx.withClip(outline, draw);
}

/** Draws the relief, a picture of the window `made`, at `place`. */
export function drawRelief(
  ctx: DrawContext,
  relief: MadeFor,
  made: Pick<MapCut, "projection" | "aspect">,
  place: Rect,
  { strength, land }: ReliefStep,
  painter: CutPainter,
): void {
  const shore = needsShore(ctx, made, cellsOf(relief), place, RELIEF_PIXELS);
  onLand(ctx, painter, land, shore, () =>
    ctx.withOpacity(strength, () => {
      ctx.drawImage(relief.asset, place);
    }),
  );
}

/** The areas of each band but the lowest, which is the land itself. */
function bandsOf(cut: MapCut): readonly (readonly CutItem[])[] {
  let levels = bands.get(cut);
  if (levels === undefined) {
    const items = cut.layers.get("heights") ?? [];
    levels = HEIGHT_BANDS.slice(1).map((height) =>
      items.filter((item) => item.class === String(height)),
    );
    bands.set(cut, levels);
  }
  return levels;
}

const bands = new WeakMap<MapCut, readonly (readonly CutItem[])[]>();

/**
 * Draws the height bands of `cut`. `painter` draws the map's own data, `over`
 * the bands', and `plain` the land without them.
 */
export function drawHeights(
  ctx: DrawContext,
  cut: MapCut,
  colours: readonly ColorValue[],
  { strength, land }: HeightsStep,
  {
    painter,
    over,
    cells,
    whole,
    place,
    plain,
  }: {
    readonly painter: CutPainter;
    readonly over: CutPainter;
    /** Of the bands' heights, to a radius of the globe (`cellsOf`). */
    readonly cells: number;
    /** The map's box, which a gradient spans. */
    readonly whole: Rect;
    /** Where the bands' own window is. */
    readonly place: Rect;
    plain(): void;
  },
): void {
  const levels = bandsOf(cut);
  const fill =
    (level: number) =>
    (path: Path): void =>
      ctx.fill(path, colours[Math.min(level, colours.length - 1)]!, whole);
  const shore = needsShore(ctx, cut, cells, place, BAND_PLACES);
  if (strength >= 1) {
    // Each over the one below, so that no line shows where two meet.
    painter.areas(land.mainland, fill(0), false);
    painter.areas(land.islands, fill(0), true);
    onLand(ctx, painter, land, shore, () => {
      for (const [i, items] of levels.entries()) over.areas(items, fill(i + 1), true);
    });
    return;
  }
  plain();
  // What is under them shows through, so none may lie on another: each without
  // those above it, and the lowest the land without all of them.
  ctx.withOpacity(strength, () => {
    onLand(ctx, painter, land, shore, () => {
      const lowest = shore
        ? painter.everything()
        : painter.outline([...land.mainland, ...land.islands]);
      if (lowest === null) return;
      over.without(lowest, levels[0]!);
      fill(0)(lowest);
      for (const [i, items] of levels.entries()) {
        const path = over.outline(items);
        if (path === null) continue;
        over.without(path, levels[i + 1] ?? []);
        fill(i + 1)(path);
      }
    });
  });
}
