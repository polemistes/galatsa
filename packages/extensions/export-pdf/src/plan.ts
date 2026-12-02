// SPDX-License-Identifier: GPL-3.0-or-later

// What pages a PDF of a path has (docs/adr/0038-pdf-export.md): an overview
// first, one page per slide (or per step of a slide shown one at a time),
// and pages between slides far apart; and where each is on the canvas, for
// the overview's path and the small map on each page.

import {
  OVERVIEW_PADDING,
  Resolver,
  buildsAt,
  fitToAspect,
  hiddenAt,
  lookupFromRecord,
  routeSteps,
  stopRegion,
  viewRegion,
  type DocumentSnapshot,
  type ElementId,
  type Rect,
  type RouteId,
} from "@galatsa/core";
import type { RegionRequest } from "@galatsa/extension-api/editing";

export interface PlannedPage {
  readonly kind: "overview" | "slide" | "between";
  readonly request: RegionRequest;
  /** The region in the root's space (for the overview and the map). */
  readonly root: Rect;
  /** For a slide: its number in the path (from 1), and the stop. */
  readonly number?: number;
  readonly stop?: string;
}

/** A slide of the path, once, for the overview and the map. */
export interface PlannedSlide {
  readonly number: number;
  readonly stop: string;
  readonly root: Rect;
  /** Index of its first page in the file. */
  readonly page: number;
}

export interface PagePlan {
  readonly pages: readonly PlannedPage[];
  readonly slides: readonly PlannedSlide[];
  /** The canvas as the overview shows it, in the root's space. */
  readonly canvas: Rect | null;
  /** Slides that show nothing, left out. */
  readonly skipped: number;
}

export interface PlanOptions {
  readonly overview: boolean;
  readonly between: boolean;
  readonly eachStep: boolean;
}

/**
 * When the camera's move between two slides counts as large: their centres
 * farther apart than this many times the larger slide's width, or one slide
 * this many times wider than the other (a deep zoom). A page between then
 * shows both. Claude's choice, not measured: two slide widths apart is
 * where a reader of the pages loses where the next one is.
 */
export const FAR_APART = 2;
export const DEEP_ZOOM = 4;

/** A rectangle in a container's space, in the root's space. */
export function toRoot(resolver: Resolver, space: ElementId | null, rect: Rect): Rect {
  if (space === null) return rect;
  const bounds = resolver.boundsIn(space, null);
  const element = resolver.get(space);
  const size = element?.size;
  if (bounds === null || size === undefined || !(size.w > 0)) return rect;
  const scale = bounds.w / size.w;
  return {
    x: bounds.x + rect.x * scale,
    y: bounds.y + rect.y * scale,
    w: rect.w * scale,
    h: rect.h * scale,
  };
}

function centre(r: Rect): { x: number; y: number } {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** True when the move from slide a to slide b is large (FAR_APART, DEEP_ZOOM). */
export function farApart(a: Rect, b: Rect): boolean {
  const ca = centre(a);
  const cb = centre(b);
  const wide = Math.max(a.w, b.w);
  const distance = Math.hypot(cb.x - ca.x, cb.y - ca.y);
  const zoom = Math.max(a.w, b.w) / Math.max(1e-9, Math.min(a.w, b.w));
  return distance > FAR_APART * wide || zoom > DEEP_ZOOM;
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

function grown(r: Rect, by: number): Rect {
  return {
    x: r.x - r.w * by,
    y: r.y - r.h * by,
    w: r.w * (1 + 2 * by),
    h: r.h * (1 + 2 * by),
  };
}

/** The pages of a PDF of `route`, in the presentation's screen format `aspect`. */
export function planPages(
  snapshot: DocumentSnapshot,
  route: RouteId,
  aspect: number,
  options: PlanOptions,
): PagePlan {
  const resolver = new Resolver(lookupFromRecord(snapshot.elements));
  const overview = viewRegion(resolver, { kind: "overview", padding: OVERVIEW_PADDING });
  const canvas =
    overview === null
      ? null
      : toRoot(resolver, overview.space, fitToAspect(overview.rect, aspect));
  const pages: PlannedPage[] = [];
  const slides: PlannedSlide[] = [];
  let skipped = 0;
  if (options.overview && overview !== null && canvas !== null)
    pages.push({
      kind: "overview",
      request: { space: overview.space, rect: fitToAspect(overview.rect, aspect) },
      root: canvas,
    });
  let previous: Rect | null = null;
  routeSteps(snapshot, route).forEach((step, position) => {
    const shown = stopRegion(snapshot, resolver, step.stop);
    if (shown === null) {
      skipped++;
      return;
    }
    const rect = fitToAspect(shown.rect, aspect);
    const root = toRoot(resolver, shown.space, rect);
    if (options.between && previous !== null && farApart(previous, root)) {
      const both = fitToAspect(grown(union(previous, root), 0.08), aspect);
      pages.push({
        kind: "between",
        request: {
          space: null,
          rect: both,
          hidden: hiddenAt(snapshot, route, position, 0),
        },
        root: both,
      });
    }
    previous = root;
    slides.push({ number: position + 1, stop: step.stop, root, page: pages.length });
    const builds = options.eachStep ? buildsAt(snapshot, route, position).length : 0;
    for (let built = 0; built <= builds; built++)
      pages.push({
        kind: "slide",
        request: {
          space: shown.space,
          rect,
          hidden: hiddenAt(snapshot, route, position, builds === 0 ? undefined : built),
        },
        root,
        number: position + 1,
        stop: step.stop,
      });
  });
  return { pages, slides, canvas, skipped };
}
