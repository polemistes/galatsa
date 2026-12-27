// SPDX-License-Identifier: GPL-3.0-or-later

// Where on Earth something on a map belongs (docs/adr/0082-places-and-pins.md):
// the `ext` slot `galatsa.map.pin`, one JSON value on each element that lies on a
// map. This is part of the file format. The pin is the truth; the element's place
// is worked out from it and stored, so that nothing that shows a presentation
// needs either pins or projections.
//
// | Form                                  | For                                              |
// | ------------------------------------- | ------------------------------------------------ |
// | `{at: [longitude, latitude]}`         | An element as a whole: the middle of its box     |
// | `{top: [longitude, latitude]}`        | The same for one whose height follows what is in it, as a text: the middle of the upper edge of its box |
// | `{ends: [[lon, lat], [lon, lat]]}`    | A line: its two ends                             |
// | `{runs: [[point, …], …]}`             | A free shape, a stroke, a curved arrow: every point, `[lon, lat]`, or with handles `[lon, lat, inLon, inLat, outLon, outLat]`, null for one that is not there |
// |                                       | One of more than 64 points without handles is one list, `[lon, lat, lon, lat, …]` |
// | `{runs: [[point, …], …], closed: true}` | An area: rings on the globe, with the area on either side: it is the smaller one (docs/adr/0084) |
// | `{off: true}`                         | The user has loosened it from the map            |
// | `{away: true}`                        | It was put where the map shows nothing of the Earth, and stays there as a loosened one until it is moved |
//
// Where an end is fastened to an element (docs/adr/0063), its pin is the middle
// of that element. A value of a form this version does not know is left as it is,
// and so is the element.

import type { DataValue, Point } from "@galatsa/core";
import type { DrawnPoint } from "@galatsa/extension-api/editing";
import { geoDistance } from "d3-geo";
import { REACH, areaRings } from "./areas-cut.ts";
import { projectionOf } from "./make/project.ts";
import { PROJECTIONS, type MapWindow } from "./model.ts";

export const PIN_SLOT = "galatsa.map.pin";

/** Longitude and latitude in degrees. */
export type Geo = readonly [longitude: number, latitude: number];

/** A point of a line or a shape, with its handles. */
export interface PinnedPoint {
  readonly at: Geo;
  readonly in?: Geo;
  readonly out?: Geo;
}

export type Pin =
  /** `edge`: which point of the box, its middle or the middle of its upper edge. */
  | { readonly form: "whole"; readonly at: Geo; readonly edge: "middle" | "top" }
  | { readonly form: "ends"; readonly runs: readonly (readonly PinnedPoint[])[] }
  | {
      readonly form: "runs";
      readonly runs: readonly (readonly PinnedPoint[])[];
      /** Each run is a ring round an area. */
      readonly isArea?: boolean;
    }
  /** By the user, or by a later version in a way of its own. */
  | { readonly form: "off" }
  /** Off the Earth. */
  | { readonly form: "away" };

const isWithin = (value: unknown, limit: number): boolean =>
  typeof value === "number" && Math.abs(value) <= limit;
const isGeo = (value: unknown): value is Geo =>
  Array.isArray(value) &&
  value.length === 2 &&
  isWithin(value[0], 180) &&
  isWithin(value[1], 90);

function readPoint(value: unknown): PinnedPoint | null {
  if (isGeo(value)) return { at: value };
  if (!Array.isArray(value) || value.length !== 6) return null;
  const at = value.slice(0, 2);
  if (!isGeo(at)) return null;
  const handle = (from: number): Geo | null | undefined => {
    const pair: unknown[] = value.slice(from, from + 2);
    return pair.every((n) => n === null) ? undefined : isGeo(pair) ? pair : null;
  };
  const [into, out] = [handle(2), handle(4)];
  if (into === null || out === null) return null;
  return {
    at,
    ...(into === undefined ? {} : { in: into }),
    ...(out === undefined ? {} : { out }),
  };
}

/** The points of a long run, longitude and latitude in turn; null for one that is not so. */
function readLong(run: readonly unknown[]): PinnedPoint[] | null {
  if (run.length % 2 !== 0) return null;
  const points: PinnedPoint[] = [];
  for (let i = 0; i < run.length; i += 2) {
    const at = [run[i], run[i + 1]];
    if (!isGeo(at)) return null;
    points.push({ at });
  }
  return points;
}

function readRuns(value: unknown): readonly (readonly PinnedPoint[])[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const runs: PinnedPoint[][] = [];
  for (const run of value as unknown[]) {
    if (!Array.isArray(run) || run.length === 0) return null;
    if (typeof run[0] === "number") {
      const long = readLong(run);
      if (long === null) return null;
      runs.push(long);
      continue;
    }
    const points = run.map(readPoint);
    if (points.includes(null)) return null;
    runs.push(points as PinnedPoint[]);
  }
  return runs;
}

/** An element's pin as stored: null for none. Total. */
export function readPin(value: unknown): Pin | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { at, top, ends, runs, closed, away } = value as Record<string, unknown>;
  if (isGeo(at)) return { form: "whole", at, edge: "middle" };
  if (isGeo(top)) return { form: "whole", at: top, edge: "top" };
  if (Array.isArray(ends) && ends.length === 2 && ends.every(isGeo))
    return { form: "ends", runs: [ends.map((end) => ({ at: end }))] };
  const read = readRuns(runs);
  if (read !== null)
    return { form: "runs", runs: read, ...(closed === true ? { isArea: true } : {}) };
  return { form: away === true ? "away" : "off" };
}

/** A run of more points than this, none with a handle, is stored as one list of numbers. */
const LONG_RUN = 64;
const isLong = (run: readonly PinnedPoint[]): boolean =>
  run.length > LONG_RUN &&
  run.every(({ in: into, out }) => into === undefined && out === undefined);

/** A pin as it is stored. */
export function writePin(pin: Pin): DataValue {
  switch (pin.form) {
    case "whole":
      return (
        pin.edge === "top" ? { top: [...pin.at] } : { at: [...pin.at] }
      ) as DataValue;
    case "ends":
      return { ends: pin.runs[0]!.map(({ at }) => [...at]) } as DataValue;
    case "runs":
      return {
        runs: pin.runs.map((run) =>
          isLong(run)
            ? run.flatMap(({ at }) => at)
            : run.map(({ at, in: into, out }) =>
                into === undefined && out === undefined
                  ? [...at]
                  : [...at, ...(into ?? [null, null]), ...(out ?? [null, null])],
              ),
        ),
        ...(pin.isArea === true ? { closed: true } : {}),
      } as DataValue;
    default:
      return { [pin.form]: true } as DataValue;
  }
}

// ---------------------------------------------------------------------------
// Between the globe and a map
// ---------------------------------------------------------------------------

/** What a map shows, and its box in the space of its frame. */
export interface MapPlace {
  readonly view: MapWindow;
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
}

/** Between the globe and the space of a map's frame. */
export interface MapPlane {
  /** Null for a place the map cannot show, however large: the far side of the globe. */
  toMap(place: Geo): Point | null;
  /** Where such a place is nearest to being shown: at the edge of the globe, in its direction. */
  toEdge(place: Geo): Point;
  /** Null off the Earth. */
  toGeo(point: Point): Geo | null;
  /** A point with its handles, where it is or is nearest to being shown. */
  toDrawn(point: PinnedPoint): DrawnPoint;
  /**
   * An area as the map has it. One ring with the same points; or, where the map cuts
   * the world open through it, the pieces that makes, with points along the edge of
   * the world.
   */
  toRings(ring: readonly PinnedPoint[]): readonly (readonly DrawnPoint[])[];
}

/** How far from where a point is its place may be drawn, in widths of the map, to be its place. */
const OFF_EARTH = 1e-6;
const RADIANS = Math.PI / 180;

/** Short numbers in the file: a hundredth of a millimetre on the ground. */
const short = (degrees: number): number => Math.round(degrees * 1e10) / 1e10 + 0;

type Vector = readonly [number, number, number];
const vector = ([longitude, latitude]: Geo): Vector => [
  Math.cos(latitude * RADIANS) * Math.cos(longitude * RADIANS),
  Math.cos(latitude * RADIANS) * Math.sin(longitude * RADIANS),
  Math.sin(latitude * RADIANS),
];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The place a quarter of the way round the globe from `centre`, in the direction of `place`. */
function horizon(centre: Geo, place: Geo): Geo {
  const [c, p] = [vector(centre), vector(place)];
  const along = dot(c, p);
  let t: Vector = [p[0] - along * c[0], p[1] - along * c[1], p[2] - along * c[2]];
  let length = Math.sqrt(dot(t, t));
  if (length < 1e-9) {
    // Right behind the globe every direction is as good: north, or any at a pole.
    const [longitude, latitude] = centre;
    t = vector([longitude, latitude > 0 ? latitude - 90 : latitude + 90]);
    length = 1;
  }
  return [
    Math.atan2(t[1], t[0]) / RADIANS,
    Math.asin(Math.max(-1, Math.min(1, t[2] / length))) / RADIANS,
  ];
}

/** The plane of a map; null for a projection this version does not know. */
export function planeOf({ view, box }: MapPlace): MapPlane | null {
  if (!(PROJECTIONS as readonly string[]).includes(view.projection)) return null;
  if (!(box.w > 0 && box.h > 0)) return null;
  const project = projectionOf(view, box.h / box.w, Infinity);
  const isGlobe = view.projection === "globe";
  /** In widths of the map from its corner. */
  const at = (place: Geo): readonly [number, number] | null => {
    const found = project([place[0], place[1]]);
    return found !== null && found.every(Number.isFinite) ? found : null;
  };
  const inFrame = ([x, y]: readonly [number, number]): Point => ({
    x: box.x + x * box.w,
    y: box.y + y * box.w,
  });
  const isFar = ([x, y]: readonly [number, number]): boolean => Math.hypot(x, y) > REACH;
  const plane: MapPlane = {
    toMap(place) {
      if (isGlobe && geoDistance([...view.center], [...place]) > Math.PI / 2 + 1e-9)
        return null;
      const found = at(place);
      return found === null || isFar(found) ? null : inFrame(found);
    },
    toEdge(place) {
      const found = at(isGlobe ? horizon(view.center, place) : place) ?? [0, 0];
      const far = Math.hypot(...found);
      const less = Math.min(1, REACH / Math.max(far, 1));
      return inFrame([found[0] * less, found[1] * less]);
    },
    toGeo({ x, y }) {
      const point: [number, number] = [(x - box.x) / box.w, (y - box.y) / box.w];
      const found = project.invert?.(point);
      if (!found?.every(Number.isFinite)) return null;
      // Off the globe a projection gives a place that is not there.
      const back = at(found);
      if (back === null || Math.hypot(back[0] - point[0], back[1] - point[1]) > OFF_EARTH)
        return null;
      const longitude = short(found[0]);
      return [
        longitude > 180
          ? longitude - 360
          : longitude < -180
            ? longitude + 360
            : longitude,
        Math.max(-90, Math.min(90, short(found[1]))),
      ];
    },
    toDrawn({ at: place, in: into, out }) {
      const to = (one: Geo): Point => plane.toMap(one) ?? plane.toEdge(one);
      return {
        ...to(place),
        ...(into === undefined ? {} : { in: to(into) }),
        ...(out === undefined ? {} : { out: to(out) }),
      };
    },
    toRings(ring) {
      const pieces = areaRings(view, box.h / box.w, ring);
      return pieces?.map((piece) => piece.map(inFrame)) ?? [ring.map(plane.toDrawn)];
    },
  };
  return plane;
}
