// SPDX-License-Identifier: GPL-3.0-or-later

// What the path panel and the slide's part of the properties column show,
// worked out from the document (docs/adr/0018): the slides of a path with
// their numbers and names, the slides that are not in it, what each slide's
// thumbnail shows, and where a slide dragged in the list lands. Plain
// TypeScript, tested in Node; the panels draw it.

import {
  FRAME_TYPE,
  Resolver,
  hiddenAt,
  type RouteEntryId,
  type RouteId,
  type StopId,
  type StopView,
} from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type { ThumbnailRequest } from "@galatsa/extension-api/editing";
import type * as Y from "yjs";
import {
  elementName,
  firstPlaces,
  liveStops,
  regionOf,
  routeSteps,
  type StopsAndRoutes,
} from "./model.ts";

/** Looks up the panel's text. */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * What a slide shows, in words: the frame or the element it follows (by its
 * name), a fixed area, or all the content.
 */
export function followsLabel(doc: Y.Doc, view: StopView, t: Translate): string {
  if (view.kind === "overview") return t("galatsa.routes:follows-overview");
  if (view.kind === "rect") return t("galatsa.routes:follows-fixed");
  const name = elementName(doc, view.element);
  const frame = new Resolver(yLookup(doc)).get(view.element)?.type === FRAME_TYPE;
  if (name === "")
    return t(
      frame
        ? "galatsa.routes:follows-frame.untitled"
        : "galatsa.routes:follows-element.untitled",
    );
  return t(frame ? "galatsa.routes:follows-frame" : "galatsa.routes:follows-element", {
    name,
  });
}

/**
 * A slide's name: its own, else the name of the element it follows, else
 * "Overview" for an overview, else "Slide N" by its place (1 for the
 * first), or "Slide without a path" for none.
 */
export function stopLabel(
  doc: Y.Doc,
  sr: StopsAndRoutes,
  stop: StopId,
  place: number,
  t: Translate,
): string {
  const record = Object.hasOwn(sr.stops, stop) ? sr.stops[stop] : undefined;
  if (record === undefined) return "";
  if (record.name !== "") return record.name;
  if (record.view.kind === "element") {
    const name = elementName(doc, record.view.element);
    if (name !== "") return name;
  }
  if (record.view.kind === "overview") return t("galatsa.routes:overview");
  return place > 0
    ? t("galatsa.routes:stop.untitled", { n: place })
    : t("galatsa.routes:stop.unused");
}

/** A slide in the list of a path. */
export interface SlideItem {
  readonly entry: RouteEntryId;
  readonly stop: StopId;
  /** Its place in the path, 1 for the first. */
  readonly number: number;
  readonly label: string;
}

/** The slides of a path in order, numbered and named. */
export function slidesOf(
  doc: Y.Doc,
  sr: StopsAndRoutes,
  route: RouteId | null,
  t: Translate,
): SlideItem[] {
  if (route === null) return [];
  return routeSteps(sr, route).map((step, i) => ({
    entry: step.entry,
    stop: step.stop,
    number: i + 1,
    label: stopLabel(doc, sr, step.stop, i + 1, t),
  }));
}

/**
 * The slides that are not in the path (in other paths, or in none), named
 * by their first place in any path. Adding one to the path shares it.
 */
export function slidesOutside(
  doc: Y.Doc,
  sr: StopsAndRoutes,
  route: RouteId | null,
  t: Translate,
): { readonly id: StopId; readonly label: string }[] {
  const inRoute = new Set(
    route === null ? [] : routeSteps(sr, route).map((step) => step.stop),
  );
  const places = firstPlaces(sr);
  return liveStops(sr)
    .filter((id) => !inRoute.has(id))
    .map((id) => ({ id, label: stopLabel(doc, sr, id, places.get(id) ?? 0, t) }));
}

/** Pixel sizes of thumbnails grow in steps of this many CSS pixels, so a resize draws few. */
const WIDTH_STEP = 40;
/** No thumbnail is wider than this many pixels. */
const MAX_PIXELS = 640;

/**
 * The size in pixels of a thumbnail shown `cssWidth` CSS pixels wide, in a
 * screen format of `aspect` (width over height), on a screen of `ratio`
 * device pixels per CSS pixel. The width is rounded up to a step, so a panel
 * dragged wider draws its thumbnails again only now and then.
 */
export function thumbnailSize(
  cssWidth: number,
  aspect: number,
  ratio: number,
): { width: number; height: number } | null {
  if (!(cssWidth > 0) || !(aspect > 0)) return null;
  const css = Math.ceil(cssWidth / WIDTH_STEP) * WIDTH_STEP;
  const width = Math.max(1, Math.min(MAX_PIXELS, Math.round(css * Math.max(1, ratio))));
  return { width, height: Math.max(1, Math.round(width / aspect)) };
}

/**
 * What the thumbnail of step `index` of a path shows: what the presentation
 * shows there on a screen of the given size, with what is hidden at that
 * step left out. Null when the slide shows nothing (its frame is gone).
 */
export function slideThumbnail(
  doc: Y.Doc,
  sr: StopsAndRoutes,
  route: RouteId,
  index: number,
  size: { readonly width: number; readonly height: number },
): ThumbnailRequest | null {
  const step = routeSteps(sr, route)[index];
  if (step === undefined) return null;
  const region = regionOf(doc, sr, step.stop);
  if (region === null) return null;
  return {
    region,
    hidden: hiddenAt(sr, route, index),
    width: size.width,
    height: size.height,
  };
}

/**
 * Where a slide dragged from place `from` lands when let go in gap `gap` of
 * the list (0 before the first slide, n after the last): its new place, as
 * the move command takes it. The gaps on either side of the slide leave it
 * where it is.
 */
export function dropPlace(from: number, gap: number): number {
  return gap > from ? gap - 1 : gap;
}

/**
 * Where a slide dragged in the list lands when let go in gap `gap` of the
 * list as it is now (another user may have changed it during the drag): its
 * new place as the move command takes it, or null when it stays where it is
 * or is no longer in the list.
 */
export function dropTarget(
  entries: readonly RouteEntryId[],
  entry: RouteEntryId,
  gap: number,
): number | null {
  const from = entries.indexOf(entry);
  if (from < 0) return null;
  const to = dropPlace(from, Math.max(0, Math.min(entries.length, gap)));
  return to === from ? null : to;
}

/** The gap of a list a pointer at `y` is nearest to, from the items' tops and bottoms. */
export function gapAt(
  y: number,
  items: readonly { readonly top: number; readonly bottom: number }[],
): number {
  let gap = 0;
  for (const item of items) if (y > (item.top + item.bottom) / 2) gap++;
  return gap;
}
