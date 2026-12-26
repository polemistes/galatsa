// SPDX-License-Identifier: GPL-3.0-or-later

// Moving about in the world (docs/adr/0074-inserting-a-map.md): what a map
// shows after a drag, a zoom, a turn or a search. A look is a view without its
// id. Places in it are in widths of the map from its top left corner: x from 0
// to 1, y from 0 to its `aspect` (height by width).
//
// Everything here gives a look with the middle of the map as the projection's
// centre: north is up there, and what is in the middle has its true shape.
// What the pointer took hold of stays under it, to the last pixel, wherever on
// the globe that is; only where it cannot (north would have to be past the
// pole) does the map stop.

import { geoEqualEarthRaw, geoMercatorRaw } from "d3-geo";
import { WHOLE_WORLD, worldLook } from "../fit.ts";
import type { MapView } from "../model.ts";
import { projectionOf, type DegreeBox } from "./project.ts";

export type Look = Omit<MapView, "id">;
export type Place = readonly [longitude: number, latitude: number];
export type At = readonly [x: number, y: number];

/** The widest and highest a map is that shows it all in the projection about its middle: a hemisphere. */
const HEMISPHERE = 2 * Math.SQRT2;
/** The narrowest view, in radii of the globe: one kilometre. */
const NARROWEST = 1 / 6371;
/** How wide each projection is when it shows all it can, in radii, with a little air. */
const WIDEST: Readonly<Record<string, number>> = {
  "equal-area": 4.2,
  conformal: 5,
  mercator: 6.6,
  globe: 2.2,
};
/** The half height of the world in `world`. */
const WORLD_HEIGHT = geoEqualEarthRaw(0, Math.PI / 2)[1];
/** How far from the equator Mercator's middle may be: the poles are infinitely far away. */
const MERCATOR_END = 80;

const RADIANS = Math.PI / 180;
const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));
/** A longitude from -180 to 180. */
const wrap = (longitude: number): number =>
  ((((longitude + 180) % 360) + 360) % 360) - 180;
/** Short numbers in the file: a ten-millionth of a degree is a centimetre. */
const short = (value: number): number => Math.round(value * 1e7) / 1e7 + 0;

/** The place at a point of the map; null off the globe. */
export function placeAt(look: Look, aspect: number, [x, y]: At): Place | null {
  const project = projectionOf(look, aspect, Infinity);
  const place = project.invert?.([x, y]);
  if (!place?.every(Number.isFinite)) return null;
  const back = project(place);
  // Off the globe a projection gives a place that is not there.
  if (back === null || Math.hypot(back[0] - x, back[1] - y) > 1e-6) return null;
  return [wrap(place[0]), place[1]];
}

/** Makes a look one the program shows: its projection, if it chooses, and its limits. */
function settle(look: Look, aspect: number): Look {
  const widest =
    look.auto || look.projection === "world"
      ? worldLook(aspect).width
      : (WIDEST[look.projection] ?? HEMISPHERE) * Math.max(1, 1 / aspect);
  const width = Number(clamp(look.width, NARROWEST, widest).toPrecision(9));
  const projection = look.auto
    ? Math.max(width, width * aspect) > HEMISPHERE
      ? "world"
      : "equal-area"
    : look.projection;
  let latitude = clamp(look.center[1], -90, 90);
  if (projection === "world") {
    // No more of what is past the poles than there must be.
    const room = Math.max(0, WORLD_HEIGHT - (width * aspect) / 2);
    const y = clamp(geoEqualEarthRaw(0, latitude * RADIANS)[1], -room, room);
    latitude = geoEqualEarthRaw.invert!(0, y)[1] / RADIANS;
  } else if (projection === "mercator")
    latitude = clamp(latitude, -MERCATOR_END, MERCATOR_END);
  let parallels: Look["parallels"] = null;
  if (projection === "conformal") {
    // True along two parallels that divide the map's height in about four.
    latitude = clamp(latitude, -MERCATOR_END, MERCATOR_END);
    const reach = clamp((width * aspect) / RADIANS / 4, 0, 30);
    parallels = [
      short(clamp(latitude - reach, -85, 85)),
      short(clamp(latitude + reach, -85, 85)),
    ];
  }
  return {
    projection,
    auto: look.auto,
    center: [short(wrap(look.center[0])), short(latitude)],
    turn: look.turn,
    parallels,
    width,
    offset: [0, 0],
  };
}

/** The same look with its middle as the projection's centre. */
function centred(look: Look, aspect: number): Look {
  if (look.offset[0] === 0 && look.offset[1] === 0) return settle(look, aspect);
  const middle = placeAt(look, aspect, [0.5, aspect / 2]);
  return settle({ ...look, center: middle ?? look.center }, aspect);
}

/**
 * The centre of an azimuthal projection that has `place` at `distance` radians
 * from it, in the direction `bearing` (clockwise from north). There are often
 * two; the one nearest to `near`, so that the map does not turn over when a
 * place close to a pole is moved. Where there is none, since north would have
 * to be past the pole, the pole itself.
 */
function centreOf(place: Place, distance: number, bearing: number, near: Place): Place {
  const along = Math.sin(distance) * Math.cos(bearing);
  const up = Math.cos(distance);
  // sin(latitude) = up * sin(centre) + along * cos(centre)
  const lean = Math.atan2(along, up);
  const sine = Math.asin(
    clamp(Math.sin(place[1] * RADIANS) / Math.hypot(up, along), -1, 1),
  );
  const turn = 2 * Math.PI;
  const found = [sine - lean, Math.PI - sine - lean].map((angle) => {
    const straight = ((((angle + Math.PI) % turn) + turn) % turn) - Math.PI;
    const centre = clamp(straight, -Math.PI / 2, Math.PI / 2);
    const east = Math.atan2(
      Math.sin(bearing) * Math.sin(distance),
      Math.cos(centre) * up - Math.sin(centre) * along,
    );
    // At a pole every longitude is the same place: the map keeps its own.
    const longitude =
      Math.abs(place[1]) > 90 - 1e-6 ? near[0] : place[0] - east / RADIANS;
    return {
      center: [longitude, centre / RADIANS] as const,
      past: Math.abs(straight - centre),
      off: Math.hypot(wrap(longitude - near[0]), centre / RADIANS - near[1]),
    };
  });
  const past = Math.min(...found.map((one) => one.past));
  return found
    .filter((one) => one.past < past + 1e-9)
    .reduce((best, one) => (one.off < best.off ? one : best)).center;
}

/** The look with `place` at a point of the map, as near as north up allows. */
export function moveTo(from: Look, aspect: number, place: Place, [x, y]: At): Look {
  const look = centred(from, aspect);
  // From the middle, in radii, right and down, as the map is before it is turned.
  const right = (x - 0.5) * look.width;
  const down = (y - aspect / 2) * look.width;
  const cos = Math.cos(look.turn * RADIANS);
  const sin = Math.sin(look.turn * RADIANS);
  const dx = right * cos + down * sin;
  const dy = down * cos - right * sin;
  const at = (center: Place): Look => settle({ ...look, center }, aspect);
  switch (look.projection) {
    case "world":
    case "mercator": {
      const raw = look.projection === "world" ? geoEqualEarthRaw : geoMercatorRaw;
      const limit = look.projection === "world" ? 90 : 89;
      const latitude = clamp(place[1], -limit, limit) * RADIANS;
      const [perRadian, height] = raw(1, latitude);
      const middle = raw.invert!(0, height + dy)[1] / RADIANS;
      return at([
        place[0] - dx / perRadian / RADIANS,
        Number.isFinite(middle) ? middle : height + dy > 0 ? 90 : -90,
      ]);
    }
    case "conformal": {
      // No closed form: a step as long as the place is off, until it is not.
      let next = look;
      for (let i = 0; i < 12; i++) {
        const there = placeAt(next, aspect, [x, y]);
        if (there === null) break;
        const [east, north] = [wrap(place[0] - there[0]), place[1] - there[1]];
        if (Math.hypot(east, north) < 1e-7) break;
        next = at([next.center[0] + east, next.center[1] + north]);
      }
      return next;
    }
    default: {
      const far = Math.hypot(dx, dy);
      const distance =
        look.projection === "globe"
          ? Math.asin(Math.min(1, far))
          : 2 * Math.asin(Math.min(1, far / 2));
      return at(centreOf(place, distance, Math.atan2(dx, -dy), look.center));
    }
  }
}

/** The look `factor` times as large, about a point of the map. */
export function zoomed(from: Look, aspect: number, at: At, factor: number): Look {
  const place = placeAt(from, aspect, at);
  const look = centred(from, aspect);
  const next = settle({ ...look, width: look.width / factor }, aspect);
  return place === null ? next : moveTo(next, aspect, place, at);
}

/** What was at `from` at `to`, `factor` times as large: two fingers. */
export function pinched(
  look: Look,
  aspect: number,
  from: At,
  to: At,
  factor: number,
): Look {
  const place = placeAt(look, aspect, from);
  const next = factor === 1 ? look : zoomed(look, aspect, from, factor);
  return place === null ? next : moveTo(next, aspect, place, to);
}

/** The look moved over the world by a share of the map's width and height. */
export function panned(look: Look, aspect: number, right: number, down: number): Look {
  const middle: At = [0.5, aspect / 2];
  const place = placeAt(look, aspect, middle);
  if (place === null) return look;
  return moveTo(look, aspect, place, [0.5 - right, (0.5 - down) * aspect]);
}

/** The look in another projection, or with "auto" in the one the program chooses. */
export function projectedIn(look: Look, aspect: number, projection: string): Look {
  const auto = projection === "auto";
  const middle = centred(look, aspect);
  return settle(
    { ...middle, auto, projection: auto ? middle.projection : projection },
    aspect,
  );
}

/** The look turned to so many degrees clockwise. */
export function turnedTo(look: Look, aspect: number, turn: number): Look {
  return { ...centred(look, aspect), turn: clamp(turn, -180, 180) };
}

/** How much wider than what is looked for the map is. */
const AIR = 1.2;
/** The narrowest map a search gives: 250 km, about as near as the map data is good for. */
const NEAREST = 250 / 6371;
/** How many times a look's middle is moved to that of what it shows. */
const TRIES = 5;
/** Points along each side of a rectangle of the globe that are projected to find its size. */
const SIDES = 24;

/** How far a rectangle of the globe reaches on a map, from its middle, in radii. */
function reachOf(
  look: Look,
  [west, south, east, north]: DegreeBox,
): { readonly left: number; right: number; up: number; down: number } {
  const project = projectionOf({ ...look, width: 1 }, 1, Infinity);
  const reach = { left: 0, right: 0, up: 0, down: 0 };
  for (let n = 0; n <= SIDES; n++) {
    const longitude = west + (n / SIDES) * (east - west);
    const latitude = south + (n / SIDES) * (north - south);
    for (const place of [
      [longitude, south],
      [longitude, north],
      [west, latitude],
      [east, latitude],
    ] as [number, number][]) {
      const at = project(place);
      if (at === null) continue;
      reach.left = Math.max(reach.left, 0.5 - at[0]);
      reach.right = Math.max(reach.right, at[0] - 0.5);
      reach.up = Math.max(reach.up, 0.5 - at[1]);
      reach.down = Math.max(reach.down, at[1] - 0.5);
    }
  }
  return reach;
}

/** A look at a rectangle of the globe, with air round it. The program chooses the projection. */
export function lookAt(box: DegreeBox, aspect: number): Look {
  const [west, south, east, north] = box;
  const around = east - west >= 359;
  // Round a pole, the pole is the middle.
  const pole = around && north < 0 ? -90 : around && south > 0 ? 90 : null;
  if (around && pole === null) return worldLook(aspect);
  let look: Look = {
    ...WHOLE_WORLD,
    projection: "equal-area",
    center: [pole === null ? wrap((west + east) / 2) : 0, pole ?? (south + north) / 2],
    width: 1,
  };
  // Its middle on the map is not the middle of its degrees, and the widest maps
  // are in another projection: found from the look before.
  for (let i = 0; ; i++) {
    const { left, right, up, down } = reachOf(look, box);
    // As far to all sides as to the farthest.
    const needed = 2 * Math.max(left, right, up / aspect, down / aspect);
    if (pole !== null || i === TRIES)
      return settle({ ...look, width: Math.max(NEAREST, AIR * needed) }, aspect);
    const middle = placeAt({ ...look, width: 1 }, 1, [
      0.5 + (right - left) / 2,
      0.5 + (down - up) / 2,
    ]);
    look = settle(
      { ...look, center: middle ?? look.center, width: AIR * needed },
      aspect,
    );
  }
}
