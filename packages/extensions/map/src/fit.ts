// SPDX-License-Identifier: GPL-3.0-or-later

// What a map shows when its box changes: the same place on the globe stays at
// the same place in the frame, and there is more or less of the world at the
// sides (docs/adr/0074-inserting-a-map.md). Plain arithmetic in the
// projection's plane, so it needs neither the projections nor the map data.

import { newId, type Rect, type Size } from "@galatsa/core";

import { WORLD_VIEW, isView, type MapView } from "./model.ts";

/** A new view's id: random, so that no two views have the same. */
export function newViewId(): string {
  return newId();
}

/**
 * The view of a map whose box was `box`, in the space of a frame, when it gets
 * all of the frame. The projection stays, so everything in view stays where it
 * is, to the last decimal.
 */
export function viewFilling(view: MapView, box: Rect, frame: Size): MapView {
  /** Radii of the globe per unit of the box. */
  const scale = view.width / box.w;
  const next: MapView = {
    ...view,
    id: newViewId(),
    width: frame.w * scale,
    offset: [
      view.offset[0] + (frame.w / 2 - (box.x + box.w / 2)) * scale,
      view.offset[1] + (frame.h / 2 - (box.y + box.h / 2)) * scale,
    ],
  };
  // Wider than any projection is: the map is drawn larger instead.
  const fits: boolean = isView(next);
  return fits ? next : { ...view, id: next.id };
}

/** The whole world, as a map first shows it. */
export const WHOLE_WORLD: Omit<MapView, "id"> = {
  projection: WORLD_VIEW.projection,
  auto: true,
  center: WORLD_VIEW.center,
  turn: 0,
  parallels: null,
  width: WORLD_VIEW.width,
  offset: [0, 0],
};

/** How high the world is in the projection `world`, with a little air, in radii of the globe. */
const WORLD_HEIGHT = 2.75;

/** The whole world on a map of any shape: as wide as it takes. */
export function worldLook(aspect: number): Omit<MapView, "id"> {
  return { ...WHOLE_WORLD, width: Math.max(WHOLE_WORLD.width, WORLD_HEIGHT / aspect) };
}
