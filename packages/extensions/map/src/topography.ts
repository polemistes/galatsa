// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Draws what the heights of the land give a map
// (docs/adr/0079-map-topography.md): height bands under the forest, and the
// relief, a picture of light and shade, over it. Both are made for a view and
// are assets of their own; what is made for another view is drawn where it
// belongs when that is the same projection, and else not at all.

import type { ColorValue, DrawContext, ElementBox } from "@galatsa/extension-api";
import type { CutItem, MapCut } from "./cut.ts";
import {
  BAND_HEIGHTS,
  type MapModel,
  type MapProjection,
  type MapView,
  type MapWindow,
} from "./model.ts";
import type { CutPainter } from "./draw.ts";
import type { Rect } from "@galatsa/core";

/** One of the two layers as a scene has it. */
interface TopographyLayer<K> {
  readonly kind: K;
  /** 0 to 1. */
  readonly strength: number;
  /** All the land: neither goes outside it. */
  readonly land: readonly CutItem[];
}
export type TopographyStep = TopographyLayer<"heights"> | TopographyLayer<"relief">;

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
// Drawing
// ---------------------------------------------------------------------------

/** Draws the relief over `dest`, on the land only. */
export function drawRelief(
  ctx: DrawContext,
  asset: string,
  dest: Rect,
  strength: number,
  painter: CutPainter,
  land: readonly CutItem[],
): void {
  const outline = painter.outline(land);
  if (outline === null) return;
  ctx.withOpacity(strength, () =>
    ctx.withClip(outline, () => {
      ctx.drawImage(asset as Parameters<DrawContext["drawImage"]>[0], dest);
    }),
  );
}

/** The areas of each band, the lowest first; the lowest of all is the land itself. */
function bandsOf(cut: MapCut): CutItem[][] {
  const items = cut.layers.get("heights") ?? [];
  return BAND_HEIGHTS.slice(1).map((height) =>
    items.filter((item) => item.class === String(height)),
  );
}

const bands = new WeakMap<MapCut, CutItem[][]>();

/** Draws the height bands of `cut`, on the land only. */
export function drawHeights(
  ctx: DrawContext,
  cut: MapCut,
  colours: readonly ColorValue[],
  strength: number,
  {
    painter,
    land,
    box,
  }: {
    /** Draws the map's own data. */
    readonly painter: CutPainter;
    readonly land: readonly CutItem[];
    readonly box: Pick<ElementBox, "w" | "h">;
  },
  /** Draws the bands' own. */
  over: CutPainter,
): void {
  const outline = painter.outline(land);
  if (outline === null) return;
  const whole = { x: 0, y: 0, w: box.w, h: box.h };
  let levels = bands.get(cut);
  if (levels === undefined) bands.set(cut, (levels = bandsOf(cut)));
  const colour = (level: number): ColorValue =>
    colours[Math.min(level, colours.length - 1)]!;
  if (strength >= 1) {
    // Each over the one below, so that no line shows where two meet.
    ctx.fill(outline, colour(0), whole);
    ctx.withClip(outline, () => {
      for (const [i, items] of levels.entries())
        over.areas(items, (path) => ctx.fill(path, colour(i + 1), whole), true);
    });
    return;
  }
  // What is under them shows, so none may lie on another: each without those above it.
  ctx.withOpacity(strength, () =>
    ctx.withClip(outline, () => {
      for (let i = 0; i <= levels.length; i++) {
        const lower = i === 0 ? null : levels[i - 1]!;
        const path = over.between(lower, levels[i] ?? []);
        if (path !== null) ctx.fill(path, colour(i), whole);
      }
    }),
  );
}
