// SPDX-License-Identifier: GPL-3.0-or-later

// Between an element's box and the space it is in: a box may be turned, about
// its centre. For types whose elements are drawn through points
// (`ElementTypeEditing.points`).

import type { Point } from "@galatsa/core";
import type { DrawnPoint, PlacedElement } from "./element-editing.ts";

/** Since 2.8. A point of an element's local box (origin at its unturned corner) in the space the box is in. */
export function outOfBox(place: PlacedElement, { x, y }: Point): Point {
  if (place.rot === 0) return { x: place.x + x, y: place.y + y };
  const cos = Math.cos(place.rot);
  const sin = Math.sin(place.rot);
  const dx = x - place.w / 2;
  const dy = y - place.h / 2;
  return {
    x: place.x + place.w / 2 + cos * dx - sin * dy,
    y: place.y + place.h / 2 + sin * dx + cos * dy,
  };
}

/** Since 2.8. The inverse of `outOfBox`. */
export function intoBox(place: PlacedElement, { x, y }: Point): Point {
  if (place.rot === 0) return { x: x - place.x, y: y - place.y };
  const cos = Math.cos(place.rot);
  const sin = Math.sin(place.rot);
  const dx = x - place.x - place.w / 2;
  const dy = y - place.y - place.h / 2;
  return { x: place.w / 2 + cos * dx + sin * dy, y: place.h / 2 - sin * dx + cos * dy };
}

/** Since 2.8. A point with its handles, each taken through `map`. */
export function mapDrawnPoint(
  point: DrawnPoint,
  map: (point: Point) => Point,
): DrawnPoint {
  return {
    ...map(point),
    ...(point.in === undefined ? {} : { in: map(point.in) }),
    ...(point.out === undefined ? {} : { out: map(point.out) }),
  };
}
