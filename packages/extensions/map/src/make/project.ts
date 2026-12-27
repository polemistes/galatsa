// SPDX-License-Identifier: GPL-3.0-or-later

// From longitude and latitude to a map's window, with d3-geo: the projections
// `view.projection` names, and the part of the world a window shows. d3-geo
// cuts at the date line and at the edge of the globe, bends long lines and cuts
// at the window's edge.

import {
  geoAzimuthalEqualArea,
  geoConicConformal,
  geoDistance,
  geoEqualEarth,
  geoMercator,
  geoOrthographic,
  type GeoProjection,
} from "d3-geo";
import type { MapWindow } from "../model.ts";

/** West, south, east and north in degrees; east is past 180 across the date line. */
export type DegreeBox = readonly [
  west: number,
  south: number,
  east: number,
  north: number,
];

/**
 * How far a line may lie from the curve it stands for, in widths of the map: a
 * fifth of a pixel on a full HD screen.
 */
const BEND = 0.0001;

/** The projection of a view by its name; one this version does not know as `equal-area`. */
function named(view: MapWindow): GeoProjection {
  const [longitude, latitude] = view.center;
  switch (view.projection) {
    case "world":
      return geoEqualEarth().rotate([-longitude, 0]).center([0, latitude]);
    case "mercator":
      return geoMercator().rotate([-longitude, 0]).center([0, latitude]);
    case "conformal":
      return geoConicConformal()
        .parallels([...(view.parallels ?? [latitude, latitude])])
        .rotate([-longitude, 0])
        .center([0, latitude]);
    case "globe":
      return geoOrthographic().rotate([-longitude, -latitude]);
    default:
      return geoAzimuthalEqualArea().rotate([-longitude, -latitude]);
  }
}

/**
 * The projection of a window: its left edge at 0 and its right at 1, its top
 * at 0 and its bottom at `aspect`. `margin` is how far outside it lines go on,
 * `bend` how far they may lie from the curves they stand for.
 */
export function projectionOf(
  view: MapWindow,
  aspect: number,
  margin: number,
  bend = BEND,
): GeoProjection {
  const scale = 1 / view.width;
  return (
    named(view)
      .scale(scale)
      // d3-geo turns against the clock on a screen for a positive angle.
      .angle(-view.turn)
      .translate([0.5 - view.offset[0] * scale, aspect / 2 - view.offset[1] * scale])
      .precision(bend)
      .clipExtent([
        [-margin, -margin],
        [1 + margin, aspect + margin],
      ])
  );
}

/** The radius of the globe that maps are measured with, in kilometres: the mean one. */
const EARTH_KM = 6371.0088;
/** How many places each way the scale of a window is looked at in, and how far, in widths of the map, each look goes. */
const PLACES = 7;
const LOOK = 0.01;

/**
 * How many kilometres the whole width of a window would be at the largest and at the
 * smallest scale there is in it, in any direction; null where it goes past the edge
 * of the globe. In rising order.
 */
export function kilometresAcross(
  view: MapWindow,
  aspect: number,
): readonly [least: number, most: number] | null {
  const project = projectionOf(view, aspect, Infinity);
  const place = (x: number, y: number): [number, number] | null => {
    const found = project.invert?.([x, y]);
    const back = found?.every(Number.isFinite) ? project(found) : null;
    return !found || !back || Math.hypot(back[0] - x, back[1] - y) > 1e-6 ? null : found;
  };
  let [least, most] = [Infinity, 0];
  for (let i = 0; i < PLACES; i++)
    for (let j = 0; j < PLACES; j++) {
      const [x, y] = [i / (PLACES - 1), (j / (PLACES - 1)) * aspect];
      const from = place(x, y);
      if (from === null) return null;
      for (let turn = 0; turn < 8; turn++) {
        const angle = (turn * Math.PI) / 8;
        const to = place(x + LOOK * Math.cos(angle), y + LOOK * Math.sin(angle));
        if (to === null) return null;
        const across = (geoDistance(from, to) * EARTH_KM) / LOOK;
        least = Math.min(least, across);
        most = Math.max(most, across);
      }
    }
  return [Number(least.toPrecision(6)), Number(most.toPrecision(6))];
}

/** Points along each side of the window that are looked up on the globe. */
const LOOKS = 48;

/**
 * A rectangle of the globe that holds all the window shows; a little more, so
 * that nothing between the points looked at is missed. With fewer `looks` it
 * is found faster, and is larger.
 */
export function boundsOf(view: MapWindow, aspect: number, looks = LOOKS): DegreeBox {
  const project = projectionOf(view, aspect, 0);
  const longitudes: number[] = [];
  let south = 90;
  let north = -90;
  for (let i = 0; i <= looks; i++)
    for (let j = 0; j <= looks; j++) {
      const at: [number, number] = [i / looks, (j / looks) * aspect];
      const found = project.invert?.(at);
      // Off the globe a projection gives no place, or one that is not there.
      const back = found && found.every(Number.isFinite) ? project(found) : null;
      // Near its edge a small step on the map is a long way: all of it then.
      if (!found || !back || Math.hypot(back[0] - at[0], back[1] - at[1]) > 1e-6)
        return [-180, -90, 180, 90];
      longitudes.push(found[0]);
      south = Math.min(south, found[1]);
      north = Math.max(north, found[1]);
    }
  // As far again as from one point looked at to the next, at the least.
  const height = Math.max(north - south, 1e-6);
  const spare = (2 * height) / looks;
  const inside = (latitude: number): boolean => {
    const pole = project([0, latitude]);
    return (
      pole !== null && pole[0] >= 0 && pole[0] <= 1 && pole[1] >= 0 && pole[1] <= aspect
    );
  };
  const [bottom, top] = [inside(-90), inside(90)];
  south = bottom ? -90 : Math.max(-90, south - spare);
  north = top ? 90 : Math.min(90, north + spare);
  if (bottom || top) return [-180, south, 180, north];
  // Round the globe, the longest stretch without a point is what is not shown.
  longitudes.sort((a, b) => a - b);
  let gap = longitudes[0]! + 360 - longitudes[longitudes.length - 1]!;
  let west = longitudes[0]!;
  let east = longitudes[longitudes.length - 1]!;
  for (let i = 1; i < longitudes.length; i++) {
    const step = longitudes[i]! - longitudes[i - 1]!;
    if (step > gap) {
      gap = step;
      west = longitudes[i]!;
      east = longitudes[i - 1]! + 360;
    }
  }
  const wide = east - west;
  const more = (2 * Math.max(wide, 1e-6)) / looks;
  if (wide + 2 * more >= 360) return [-180, south, 180, north];
  return [west - more, south, east + more, north];
}
