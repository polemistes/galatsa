// SPDX-License-Identifier: GPL-3.0-or-later

// Reading routes and stops for the editor: which routes there are and what
// they visit, which routes use a stop, the rectangle the camera shows, and the
// camera that shows a stop. The document model is in @galatsa/core
// (docs/adr/0001, section 6); this is the editor's view of it
// (docs/adr/0013-routes-and-stops.md).

import {
  FRAME_TYPE,
  MAX_ZOOM,
  MIN_ZOOM,
  Problems,
  Resolver,
  compareOrdered,
  envelopeField,
  isRemoved,
  liveRoutes,
  routeSteps,
  stopRegion,
  zoomToFit,
  type CameraView,
  type DocumentSnapshot,
  type ElementId,
  type Rect,
  type RectView,
  type Region,
  type RouteEntryId,
  type RouteId,
  type RouteStep,
  type StopId,
} from "@galatsa/core";
import { roots, stopsAndRoutesOf, yLookup } from "@galatsa/core/ydoc";
import type { EditorServices } from "@galatsa/extension-api/editing";
import type * as Y from "yjs";

export type StopsAndRoutes = Pick<DocumentSnapshot, "stops" | "routes">;
export type { RouteStep };

/** The stops and routes of a document, read now. */
export function readRoutes(doc: Y.Doc): StopsAndRoutes {
  return stopsAndRoutesOf(doc);
}

/**
 * An element's name as the user gave it ("" for none, or for no such
 * element), read with the document's grammar.
 */
export function elementName(doc: Y.Doc, id: ElementId): string {
  const record = roots(doc).elements.get(id);
  if (record === undefined || typeof record.get !== "function") return "";
  return envelopeField.name(record.get("name"), new Problems(0));
}

/** The longest text of an element shown as its name in a list. */
const TEXT_LABEL = 40;

/**
 * The beginning of the text an element holds (the shared text under `text`
 * in its data, as a text box has it), on one line: what to call an element
 * without a name. "" for none.
 */
export function elementText(doc: Y.Doc, id: ElementId): string {
  const record = roots(doc).elements.get(id);
  if (record === undefined || typeof record.get !== "function") return "";
  const data = record.get("data") as { get?(key: string): unknown } | undefined;
  const text = typeof data?.get === "function" ? data.get("text") : undefined;
  if (typeof (text as { toDelta?: unknown } | undefined)?.toDelta !== "function")
    return "";
  const line = String(text).replace(/\s+/g, " ").trim();
  return line.length > TEXT_LABEL ? `${line.slice(0, TEXT_LABEL - 1).trimEnd()}…` : line;
}

/** A stop that exists and is not removed. */
export function isLiveStop(sr: StopsAndRoutes, id: unknown): id is StopId {
  if (typeof id !== "string" || !Object.hasOwn(sr.stops, id)) return false;
  return !isRemoved(id, sr.stops[id]!);
}

/** A route that exists and is not removed. */
export function isLiveRoute(sr: StopsAndRoutes, id: unknown): id is RouteId {
  if (typeof id !== "string" || !Object.hasOwn(sr.routes, id)) return false;
  return !isRemoved(id, sr.routes[id]!);
}

export { liveRoutes, routeSteps };

/** The routes that visit a stop now, in list order. */
export function routesUsing(sr: StopsAndRoutes, stop: StopId): RouteId[] {
  return liveRoutes(sr).filter((route) =>
    routeSteps(sr, route).some((step) => step.stop === stop),
  );
}

/**
 * Every stop that is not removed: first those the routes visit, in the order
 * of the routes and their steps, then the others by id.
 */
export function liveStops(sr: StopsAndRoutes): StopId[] {
  const out: StopId[] = [];
  const seen = new Set<StopId>();
  for (const route of liveRoutes(sr)) {
    for (const step of routeSteps(sr, route)) {
      if (seen.has(step.stop)) continue;
      seen.add(step.stop);
      out.push(step.stop);
    }
  }
  for (const id of Object.keys(sr.stops).sort()) {
    if (!seen.has(id) && isLiveStop(sr, id)) out.push(id);
  }
  return out;
}

/** Each stop's first place in any route (1 for the first step), in list order of the routes. */
export function firstPlaces(sr: StopsAndRoutes): Map<StopId, number> {
  const out = new Map<StopId, number>();
  for (const route of liveRoutes(sr))
    routeSteps(sr, route).forEach((step, i) => {
      if (!out.has(step.stop)) out.set(step.stop, i + 1);
    });
  return out;
}

/** All entries of a route (also those whose stop is removed), in order. */
export function entryOrder(sr: StopsAndRoutes, route: RouteId): RouteEntryId[] {
  const record = Object.hasOwn(sr.routes, route) ? sr.routes[route] : undefined;
  if (!record) return [];
  return Object.entries(record.entries)
    .map(([id, entry]) => ({ id, order: entry.order }))
    .sort(compareOrdered)
    .map((entry) => entry.id);
}

/**
 * Where to insert a visit so that it comes right after the step of `after`
 * (an entry of the route), or at the end: an index among all the route's
 * entries, as `insertRouteEntry` takes it.
 */
export function indexAfter(
  sr: StopsAndRoutes,
  route: RouteId,
  after: RouteEntryId | null | undefined,
): number {
  const all = entryOrder(sr, route);
  const at = after == null ? -1 : all.indexOf(after);
  return at < 0 ? all.length : at + 1;
}

/**
 * Where `moveRouteEntry` puts an entry so that it becomes step `index` of the
 * route as played (entries of removed stops are not steps): an index among
 * the route's other entries.
 */
export function moveIndex(
  sr: StopsAndRoutes,
  route: RouteId,
  entry: RouteEntryId,
  index: number,
): number {
  const others = entryOrder(sr, route).filter((id) => id !== entry);
  const steps = routeSteps(sr, route).filter((step) => step.entry !== entry);
  if (index >= steps.length) return others.length;
  return others.indexOf(steps[Math.max(0, index)]!.entry);
}

/** The size of the drawing area in CSS pixels, from the camera service. */
export function screenOf(services: EditorServices): { width: number; height: number } {
  const view = services.camera.viewport();
  const zoom = services.camera.get().zoom;
  return { width: view.w * zoom, height: view.h * zoom };
}

/**
 * The rectangle the camera shows now, as a stop view: in the camera's own
 * space, carried up to the innermost container whose box holds all of it
 * (docs/adr/0001, section 6.2: the innermost frame that contains the whole
 * rectangle). Exact wherever the camera is anchored: every step adds the
 * offset between neighbouring spaces.
 */
export function viewOfCamera(doc: Y.Doc, services: EditorServices): RectView {
  const camera = services.camera.get();
  const shown = services.camera.viewport();
  const w = shown.w;
  const h = shown.h;
  let space: ElementId | null = camera.space;
  let x = camera.cx - w / 2;
  let y = camera.cy - h / 2;
  const r = new Resolver(yLookup(doc));
  const seen = new Set<ElementId>();
  while (space !== null && !seen.has(space)) {
    seen.add(space);
    const element = r.get(space);
    const size = element?.type === FRAME_TYPE ? element.size : undefined;
    if (size && x >= 0 && y >= 0 && x + w <= size.w && y + h <= size.h) break;
    const parent: ElementId | null = r.parentOf(space);
    const o = services.scene.offset(space, parent);
    x += o.x;
    y += o.y;
    space = parent;
  }
  return { kind: "rect", space, x, y, w, h };
}

/**
 * A free area in the space of the innermost frame that holds all of it, or
 * the root's (docs/adr/0001, section 6.2): `rect` is in the space `space`,
 * the result in the space it names. Frames the user does not see are passed
 * over. Exact far from the root: every offset goes through the two spaces'
 * lowest common ancestor.
 */
export function innermostArea(
  resolver: Resolver,
  space: ElementId | null,
  rect: Rect,
): { space: ElementId | null; rect: Rect } {
  let best: { space: ElementId | null; rect: Rect; depth: number } | null = null;
  for (const id of resolver.ids()) {
    const element = resolver.get(id);
    if (element?.type !== FRAME_TYPE || !element.size || resolver.isGone(id)) continue;
    const d = resolver.offset(space, id);
    const x = rect.x + d.x;
    const y = rect.y + d.y;
    if (x < 0 || y < 0 || x + rect.w > element.size.w || y + rect.h > element.size.h)
      continue;
    let depth = 0;
    for (let at = resolver.parentOf(id); at !== null; at = resolver.parentOf(at)) depth++;
    if (best === null || depth > best.depth)
      best = { space: id, rect: { x, y, w: rect.w, h: rect.h }, depth };
  }
  if (best !== null) return { space: best.space, rect: best.rect };
  const d = resolver.offset(space, null);
  return {
    space: null,
    rect: { x: rect.x + d.x, y: rect.y + d.y, w: rect.w, h: rect.h },
  };
}

/**
 * The resolved elements of a document as they are now, kept until an element
 * changes (not when only slides and paths do), so that the path on the
 * canvas, the thumbnails and the panel share one: an overview reads every
 * element. For reading between changes only: a command, which changes the
 * document as it goes, makes its own.
 */
export function resolverOf(doc: Y.Doc): Resolver {
  let slot = resolvers.get(doc);
  if (slot === undefined) {
    const made = { resolver: null as Resolver | null };
    roots(doc).elements.observeDeep(() => {
      made.resolver = null;
    });
    resolvers.set(doc, made);
    slot = made;
  }
  slot.resolver ??= new Resolver(yLookup(doc));
  return slot.resolver;
}

const resolvers = new WeakMap<Y.Doc, { resolver: Resolver | null }>();

/**
 * The region a stop shows now, or null if it shows nothing (its element is
 * missing). With `resolver`, as that one resolves the document; otherwise
 * as the document is now (`resolverOf`).
 */
export function regionOf(
  doc: Y.Doc,
  sr: StopsAndRoutes,
  stop: StopId,
  resolver?: Resolver,
): Region | null {
  if (!Object.hasOwn(sr.stops, stop)) return null;
  return stopRegion(sr, resolver ?? resolverOf(doc), stop);
}

/**
 * The camera that shows a region filling the screen, centred, keeping its
 * proportions (docs/adr/0001, section 6.2), within the zoom range.
 */
export function cameraForRegion(
  region: Region,
  screen: { readonly width: number; readonly height: number },
): CameraView {
  const { rect } = region;
  const zoom = zoomToFit(rect, screen.width, screen.height);
  return {
    space: region.space,
    cx: rect.x + rect.w / 2,
    cy: rect.y + rect.h / 2,
    zoom: Math.min(Math.max(zoom > 0 ? zoom : 1, MIN_ZOOM), MAX_ZOOM),
  };
}
