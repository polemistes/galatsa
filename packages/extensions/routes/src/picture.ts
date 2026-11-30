// SPDX-License-Identifier: GPL-3.0-or-later

// What editing the path on the canvas shows (docs/adr/0020): each slide of
// the path shown as the rectangle a screen of the presentation's format
// shows of it (`fitToAspect`, the same as the player's camera there), the
// line through their centres in playing order with a numbered mark at each
// centre, and the free areas that are not in the path. Worked out from the
// document, the chosen path and the screen format, in root space, and kept
// until one of them changes: the tool draws it in every frame.

import {
  Resolver,
  fitToAspect,
  isRemoved,
  regionToWorld,
  stopRegion,
  type ElementId,
  type Point,
  type Rect,
  type Region,
  type RouteEntryId,
  type RouteId,
  type StopId,
} from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type * as Y from "yjs";
import { aspectOf, screenFormatOf } from "./format.ts";
import { readRoutes, routeSteps, type StopsAndRoutes } from "./model.ts";
import { currentChoice, storedChoice } from "./state.ts";

/** A slide of the path, as the canvas shows it. */
export interface PictureSlide {
  readonly entry: RouteEntryId;
  readonly stop: StopId;
  /** Its place in the path, 1 for the first. */
  readonly number: number;
  readonly kind: "element" | "rect" | "overview";
  /** The element it follows, for a slide that follows one. */
  readonly element: ElementId | null;
  /** The region it shows, in its own space. */
  readonly region: Region;
  /** The same region in root space. */
  readonly world: Rect;
  /** What a screen of the presentation's format shows of it, in root space. */
  readonly shown: Rect;
  readonly centre: Point;
}

/** A free area that is not in the path shown: drawn dashed, without a number. */
export interface PictureArea {
  readonly stop: StopId;
  readonly region: Region;
  readonly world: Rect;
  readonly shown: Rect;
}

export interface PathPicture {
  readonly route: RouteId | null;
  readonly slides: readonly PictureSlide[];
  /** Index of the chosen slide among `slides`, or -1. */
  readonly chosen: number;
  readonly outside: readonly PictureArea[];
  /** Width over height of the presentation's screen. */
  readonly aspect: number;
}

/**
 * The picture last worked out for each document, with the number of the
 * document's updates then and the choice: it is the same until the document
 * or the choice changes, and the tool draws it in every frame (a pan).
 */
const cache = new WeakMap<
  Y.Doc,
  { updates: number; key: string | null; picture: PathPicture | null }
>();

function cacheOf(doc: Y.Doc) {
  let found = cache.get(doc);
  if (found === undefined) {
    const made = {
      updates: 0,
      key: null as string | null,
      picture: null as PathPicture | null,
    };
    doc.on("update", () => {
      made.updates++;
    });
    cache.set(doc, made);
    found = made;
  }
  return found;
}

/** The picture of the path shown now (worked out again only after a change). */
export function pathPicture(doc: Y.Doc): PathPicture {
  const slot = cacheOf(doc);
  const stored = storedChoice(doc);
  const key = `${slot.updates} ${stored.route ?? ""} ${stored.entry ?? ""}`;
  if (slot.key === key && slot.picture !== null) return slot.picture;
  slot.picture = pictureOf(doc, readRoutes(doc));
  slot.key = key;
  return slot.picture;
}

/** The picture of the path shown, worked out now. */
export function pictureOf(doc: Y.Doc, sr: StopsAndRoutes): PathPicture {
  const aspect = aspectOf(screenFormatOf(doc));
  const choice = currentChoice(doc, sr);
  const r = new Resolver(yLookup(doc));
  const slides: PictureSlide[] = [];
  let chosen = -1;
  const visited = new Set<StopId>();
  if (choice.route !== null) {
    routeSteps(sr, choice.route).forEach((step, i) => {
      visited.add(step.stop);
      const region = stopRegion(sr, r, step.stop);
      if (region === null) return;
      const view = sr.stops[step.stop]!.view;
      const world = regionToWorld(r, region);
      const shown = fitToAspect(world, aspect);
      if (step.entry === choice.entry) chosen = slides.length;
      slides.push({
        entry: step.entry,
        stop: step.stop,
        number: i + 1,
        kind: view.kind,
        element: view.kind === "element" ? view.element : null,
        region,
        world,
        shown,
        centre: { x: world.x + world.w / 2, y: world.y + world.h / 2 },
      });
    });
  }
  const outside: PictureArea[] = [];
  for (const id of Object.keys(sr.stops).sort()) {
    const stop = sr.stops[id]!;
    if (visited.has(id) || stop.view.kind !== "rect" || isRemoved(id, stop)) continue;
    const region = stopRegion(sr, r, id);
    if (region === null) continue;
    const world = regionToWorld(r, region);
    outside.push({ stop: id, region, world, shown: fitToAspect(world, aspect) });
  }
  return { route: choice.route, slides, chosen, outside, aspect };
}
