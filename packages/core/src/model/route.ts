// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Stops and routes: the sequence a route plays, the region each stop shows, and
// which elements are hidden at each position. Section 6 of
// docs/adr/0001-document-model-and-file-format.md.

import { compareOrdered } from "./order.ts";
import { Resolver, clipsContent, isBackgroundEnvelope, type Point } from "./resolve.ts";
import { rotatedBounds, unionRect } from "./geometry.ts";
import { revisionDigest } from "./digest.ts";
import {
  FRAME_TYPE,
  GROUP_TYPE,
  type DeleteMarks,
  type DocumentSnapshot,
  type ElementId,
  type Rect,
  type Revision,
  type RouteEntryId,
  type RouteId,
  type Stop,
  type StopId,
  type StopView,
} from "./types.ts";

/** One step of a route as played: which entry, which stop. */
export interface RouteStep {
  entry: RouteEntryId;
  stop: StopId;
}

type StopsAndRoutes = Pick<DocumentSnapshot, "stops" | "routes">;

/**
 * A stop or route is removed while one of its delete marks lists its current
 * revision; work on the record that the remover did not see cancels the removal
 * (section 5.5).
 */
export function isRemoved(
  id: string,
  record: { readonly rev: Revision; readonly deleted: DeleteMarks },
): boolean {
  let digest: string | undefined;
  for (const action of Object.keys(record.deleted)) {
    const seen = record.deleted[action]!.seen;
    if (!Object.hasOwn(seen, id)) continue;
    digest ??= revisionDigest(record.rev);
    if (seen[id] === digest) return true;
  }
  return false;
}

function liveStop(doc: StopsAndRoutes, id: StopId): Stop | undefined {
  const stop = Object.hasOwn(doc.stops, id) ? doc.stops[id] : undefined;
  return stop && !isRemoved(id, stop) ? stop : undefined;
}

/**
 * The steps of a route in playing order: entries sorted by order key and id,
 * skipping entries whose stop is missing or removed. A removed route has no steps.
 */
export function routeSteps(doc: StopsAndRoutes, routeId: RouteId): RouteStep[] {
  const route = Object.hasOwn(doc.routes, routeId) ? doc.routes[routeId] : undefined;
  if (!route || isRemoved(routeId, route)) return [];
  return Object.entries(route.entries)
    .map(([id, entry]) => ({ id, order: entry.order, stop: entry.stop }))
    .sort(compareOrdered)
    .filter((entry) => liveStop(doc, entry.stop) !== undefined)
    .map((entry) => ({ entry: entry.id, stop: entry.stop }));
}

/** Routes that are not removed, in list order. */
export function liveRoutes(doc: StopsAndRoutes): RouteId[] {
  return Object.entries(doc.routes)
    .filter(([id, route]) => !isRemoved(id, route))
    .map(([id, route]) => ({ id, order: route.order }))
    .sort(compareOrdered)
    .map((route) => route.id);
}

/** A region in the local space of a container (null = root). */
export interface Region {
  space: ElementId | null;
  rect: Rect;
}

/** Margin around an element a stop follows, by default: none for a frame, some air for other elements. */
export function defaultElementPadding(type: string): number {
  return type === FRAME_TYPE ? 0 : ELEMENT_PADDING;
}

/** The air around an element that is not a frame, as a share of its larger side. */
export const ELEMENT_PADDING = 0.1;

/** The air around the content in an overview stop, as a share of its larger side. */
export const OVERVIEW_PADDING = 0.05;

/** A rectangle grown on every side by `padding` times its larger side. */
function padded(rect: Rect, padding: number): Rect {
  const margin = Math.max(rect.w, rect.h) * Math.max(0, padding);
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    w: rect.w + 2 * margin,
    h: rect.h + 2 * margin,
  };
}

/**
 * The side of the square a region of no size at all (an element of 0 × 0, a
 * point) is shown as, in world units: a camera could otherwise only show it
 * at the largest zoom.
 */
export const POINT_REGION = 100;

/** A rectangle of no width and no height, as a square of `POINT_REGION` about it. */
function sized(rect: Rect): Rect {
  if (rect.w > 0 || rect.h > 0) return rect;
  const half = POINT_REGION / 2;
  return { x: rect.x - half, y: rect.y - half, w: POINT_REGION, h: POINT_REGION };
}

/**
 * The upright box around an element in its parent's space: its own box,
 * turned, for an element with a size (also one that is gone: its record and
 * geometry are kept), the outline of the members the user sees for a group
 * (or, when it shows none, of their last geometry: a group deleted with
 * them). Null when there is no such element, or a group has no members.
 */
export function elementBox(resolver: Resolver, id: ElementId): Rect | null {
  const element = resolver.get(id);
  if (!element) return null;
  const space = resolver.parentOf(id);
  if (element.type !== GROUP_TYPE && element.size) {
    const local = resolver.localPosition(id);
    return rotatedBounds(
      { x: local.x, y: local.y, w: element.size.w, h: element.size.h },
      element.rot ?? 0,
    );
  }
  return resolver.boundsIn(id, space) ?? goneMembersBox(resolver, id, space);
}

/**
 * The box of a group's members where they show nothing now (the group was
 * deleted with them): their last geometry, which their records keep, so a
 * slide that followed the group keeps showing where it was.
 */
function goneMembersBox(
  resolver: Resolver,
  id: ElementId,
  space: ElementId | null,
): Rect | null {
  let out: Rect | null = null;
  for (const member of resolver.descendants(id)) {
    const element = resolver.get(member);
    if (!element || element.type === GROUP_TYPE || !element.size) continue;
    const origin = resolver.positionIn(member, space);
    const box = rotatedBounds(
      { x: origin.x, y: origin.y, w: element.size.w, h: element.size.h },
      element.rot ?? 0,
    );
    out = out === null ? box : unionRect(out, box);
  }
  return out;
}

/**
 * The upright box around all the content the user sees on the canvas, in
 * root space: every element with a size that is not gone (a frame with what
 * is inside it, as far as the frame does not cut it off). Null for an empty
 * canvas.
 */
export function contentBounds(resolver: Resolver): Rect | null {
  // A Resolver resolves one state of the document, so what it gives is kept
  // with it: the overviews of a path, and the thumbnails, ask again and again.
  // Not for a subclass (the live resolver), which follows the document.
  const plain = Object.getPrototypeOf(resolver) === Resolver.prototype;
  if (plain && contentCache.has(resolver)) return contentCache.get(resolver)!;
  const found = workOutContentBounds(resolver);
  if (plain) contentCache.set(resolver, found);
  return found;
}

const contentCache = new WeakMap<Resolver, Rect | null>();

/** What is left of a rectangle inside another; null for nothing. */
function cutOff(rect: Rect, clip: Rect | null): Rect | null {
  if (clip === null) return rect;
  const x = Math.max(rect.x, clip.x);
  const y = Math.max(rect.y, clip.y);
  const w = Math.min(rect.x + rect.w, clip.x + clip.w) - x;
  const h = Math.min(rect.y + rect.h, clip.y + clip.h) - y;
  return w >= 0 && h >= 0 ? { x, y, w, h } : null;
}

function workOutContentBounds(resolver: Resolver): Rect | null {
  let out: Rect | null = null;
  // Down the effective tree from the root, each container's origin added up
  // once on the way, rather than every element's position worked out alone.
  // `clip`: what the frames on the way leave to be seen (docs/adr/0082: what lies
  // on a map may be far outside what the map shows).
  const visit = (
    parent: ElementId | null,
    ox: number,
    oy: number,
    clip: Rect | null,
  ): void => {
    for (const id of resolver.children(parent)) {
      const element = resolver.get(id);
      if (!element) continue;
      const container = resolver.isContainer(id);
      const gone = resolver.isGone(id);
      // A gone element shows nothing, but a gone container's former members
      // (an ungrouped group's) may still be seen.
      if (gone && !container) continue;
      const local = resolver.localPosition(id);
      const x = ox + local.x;
      const y = oy + local.y;
      // A background (an image used as one) is not content: an overview
      // shows what was put on it.
      if (
        !gone &&
        element.type !== GROUP_TYPE &&
        element.size &&
        !isBackgroundEnvelope(element)
      ) {
        const box = cutOff(
          rotatedBounds({ x, y, w: element.size.w, h: element.size.h }, element.rot ?? 0),
          clip,
        );
        if (box !== null) out = out === null ? box : unionRect(out, box);
      }
      if (!container) continue;
      const own =
        !gone && element.size !== undefined && clipsContent(element)
          ? cutOff({ x, y, w: element.size.w, h: element.size.h }, clip)
          : clip;
      // Nothing in a frame that is itself cut off is seen.
      if (own !== null || clip === null) visit(id, x, y, own);
    }
  };
  visit(null, 0, 0, null);
  return out;
}

/**
 * The region a stop shows, in the most local space available, so the camera can
 * anchor there (section 7.3).
 *
 * - An element stop shows the upright box around the element (`elementBox`)
 *   with its padding, in the element's parent's space. It uses the element's
 *   geometry even when the element is removed (its record is kept); null if
 *   the element is missing entirely, or a group has no members. A region of
 *   no size at all is shown as a square of `POINT_REGION`.
 * - An overview shows all the content of the canvas (`contentBounds`) with its
 *   padding, in root space, worked out now; null for an empty canvas.
 * - A rectangle whose space is missing or not a container is read in root space.
 */
export function stopRegion(
  doc: StopsAndRoutes,
  resolver: Resolver,
  stopId: StopId,
): Region | null {
  const stop = Object.hasOwn(doc.stops, stopId) ? doc.stops[stopId] : undefined;
  if (!stop) return null;
  return viewRegion(resolver, stop.view);
}

/** The region a stop view shows now; see `stopRegion`. */
export function viewRegion(resolver: Resolver, view: StopView): Region | null {
  if (view.kind === "element") {
    const box = elementBox(resolver, view.element);
    if (box === null) return null;
    return {
      space: resolver.parentOf(view.element),
      rect: sized(padded(box, view.padding)),
    };
  }
  if (view.kind === "overview") {
    const box = contentBounds(resolver);
    return box === null ? null : { space: null, rect: sized(padded(box, view.padding)) };
  }
  let space = view.space;
  if (space !== null) {
    const element = resolver.get(space);
    if (!element || (element.type !== FRAME_TYPE && element.type !== GROUP_TYPE))
      space = null;
  }
  return { space, rect: { x: view.x, y: view.y, w: view.w, h: view.h } };
}

/**
 * The rectangle a camera shows when it fits `rect` into a screen of the
 * given proportions (width / height), centred, keeping the proportions: the
 * rectangle grown in width or height to the screen's shape. This is what a
 * slide shows on such a screen, and what the editor draws for it.
 */
export function fitToAspect(rect: Rect, aspect: number): Rect {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return rect;
  let w = rect.w;
  let h = rect.h;
  if (w <= 0 && h <= 0) return rect;
  if (w < h * aspect) w = h * aspect;
  else h = w / aspect;
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h };
}

/** A region converted to world coordinates (loses precision far from the origin). */
export function regionToWorld(resolver: Resolver, region: Region): Rect {
  const origin: Point = resolver.spaceOrigin(region.space);
  return { ...region.rect, x: origin.x + region.rect.x, y: origin.y + region.rect.y };
}

/**
 * The elements a stop shows one at a time, in the order they are shown: by
 * order key, then by id (section 6.4).
 */
export function stopBuilds(stop: Pick<Stop, "builds">): ElementId[] {
  return Object.entries(stop.builds)
    .map(([id, step]) => ({ id, order: step.order }))
    .sort(compareOrdered)
    .map((build) => build.id);
}

/**
 * A route walked from its start to `position`: what is hidden on arrival
 * there (before the stop's own builds), and the builds the route plays
 * there, in order.
 */
function walkTo(
  doc: StopsAndRoutes,
  routeId: RouteId,
  position: number,
): { hidden: Set<ElementId>; builds: ElementId[] } {
  const steps = routeSteps(doc, routeId);
  const first = new Map<ElementId, "show" | "hide">();
  for (const step of steps) {
    const stop = liveStop(doc, step.stop);
    if (!stop) continue;
    for (const [element, change] of Object.entries(stop.visibility)) {
      if (!first.has(element)) first.set(element, change.action);
    }
    // A build shows its element: an entrance, as a first change "show" is.
    for (const element of Object.keys(stop.builds)) {
      if (!first.has(element)) first.set(element, "show");
    }
  }
  const hidden = new Set<ElementId>();
  for (const [element, action] of first) if (action === "show") hidden.add(element);
  let builds: ElementId[] = [];
  const last = Math.min(position, steps.length - 1);
  for (let i = 0; i <= last; i++) {
    builds = [];
    const step = steps[i];
    const stop = step ? liveStop(doc, step.stop) : undefined;
    if (!stop) continue;
    for (const [element, change] of Object.entries(stop.visibility)) {
      if (change.action === "show") hidden.delete(element);
      else hidden.add(element);
    }
    // Only what is hidden on arrival is played: an element is shown once.
    builds = stopBuilds(stop).filter((element) => hidden.has(element));
    if (i < last) for (const element of builds) hidden.delete(element);
  }
  return { hidden, builds };
}

/**
 * The builds a route plays at `position`: the elements the stop there shows
 * one at a time that are still hidden when the route arrives, in the order
 * they are shown (section 6.4). An element is played where the route first
 * shows it: not again at a later visit, nor where it is in sight already.
 * Empty for a position the route does not have.
 */
export function buildsAt(
  doc: StopsAndRoutes,
  routeId: RouteId,
  position: number,
): ElementId[] {
  if (!Number.isInteger(position) || position < 0) return [];
  if (position >= routeSteps(doc, routeId).length) return [];
  return walkTo(doc, routeId, position).builds;
}

/**
 * Elements hidden at `position` in a route (section 6.4).
 *
 * Each stop may show or hide elements on arrival, and may show elements one
 * at a time after it (its builds). Along a route the changes add up: an
 * element whose first change in the route is "show", or a build, starts
 * hidden, any other mentioned element starts visible, and each step applies
 * its changes in route order, and then its builds. Elements no stop mentions
 * are always visible. Hiding a container hides its subtree (see
 * `isHiddenBy`).
 *
 * `built` is how many of the builds at `position` (`buildsAt`) are shown;
 * by default all of them, which is the state the route leaves the stop in.
 * `position` -1 gives the state before the first stop.
 */
export function hiddenAt(
  doc: StopsAndRoutes,
  routeId: RouteId,
  position: number,
  built = Infinity,
): Set<ElementId> {
  const { hidden, builds } = walkTo(doc, routeId, position);
  const count = Math.min(builds.length, Math.max(0, built));
  for (let i = 0; i < count; i++) hidden.delete(builds[i]!);
  return hidden;
}

/**
 * True if the element or one of the ancestors the user sees is in `hidden`. Gone
 * (deleted or dissolved) containers are skipped: their former children are no
 * longer inside them for the user.
 */
export function isHiddenBy(
  resolver: Resolver,
  hidden: ReadonlySet<ElementId>,
  id: ElementId,
): boolean {
  if (hidden.has(id)) return true;
  for (
    let at = resolver.logicalParentOf(id);
    at !== null;
    at = resolver.logicalParentOf(at)
  ) {
    if (hidden.has(at)) return true;
  }
  return false;
}
