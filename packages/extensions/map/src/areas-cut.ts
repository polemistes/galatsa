// SPDX-License-Identifier: GPL-3.0-or-later

// An area on a map that cuts the world open through it (docs/adr/0084-areas-on-a-map.md):
// Russia, where a map of the world has its edge in the Pacific, or Antarctica, which
// goes round a pole. d3-geo cuts it there, and it is drawn as the pieces that makes.
// The globe cuts nothing: what is behind it has its points on its edge (pin.ts).

import { geoArea, geoContains, geoStream, type GeoStream } from "d3-geo";
import { projectionOf } from "./make/project.ts";
import type { MapWindow } from "./model.ts";
import type { Geo, PinnedPoint } from "./pin.ts";

type XY = readonly [x: number, y: number];

/** Further out than this many widths of the map, nothing is shown: a pole of a conic projection. */
export const REACH = 1e6;
/** How many points a curve between two is drawn through where it is cut. */
const CURVE = 8;
/** How many points more than it has a ring is given along the edge of the world. */
const ROOM = 200;

const wrapped = (degrees: number): number => degrees - 360 * Math.round(degrees / 360);

/** The places round a ring, with some along each curve. */
function placesOf(ring: readonly PinnedPoint[]): Geo[] {
  return ring.flatMap((a, i): Geo[] => {
    const b = ring[(i + 1) % ring.length]!;
    if (a.out === undefined && b.in === undefined) return [a.at];
    // Beside each other in degrees, whichever side of the date line each is.
    const beside = ([longitude, latitude]: Geo): Geo => [
      a.at[0] + wrapped(longitude - a.at[0]),
      latitude,
    ];
    const line = [
      a.at,
      beside(a.out ?? a.at),
      beside(b.in ?? b.at),
      beside(b.at),
    ] as const;
    return Array.from({ length: CURVE }, (_, k): Geo => {
      const t = k / CURVE;
      const share = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
      const at = (n: 0 | 1): number =>
        share.reduce((sum, part, j) => sum + part * line[j]![n], 0);
      return [wrapped(at(0)), at(1)];
    });
  });
}

type Polygon = { readonly type: "Polygon"; readonly coordinates: [number, number][][] };

/** A ring for d3-geo, which has the area on the right of the way: the smaller of the two it could be. */
function polygonOf(places: readonly Geo[]): {
  readonly polygon: Polygon;
  readonly isTurned: boolean;
} {
  const ring = [...places, places[0]!].map((place): [number, number] => [...place]);
  const polygon: Polygon = { type: "Polygon", coordinates: [ring] };
  const isTurned = geoArea(polygon as Parameters<typeof geoArea>[0]) > 2 * Math.PI;
  if (isTurned) ring.reverse();
  return { polygon, isTurned };
}

/**
 * Whether a map with its middle at `center` has the edge of the world through a ring:
 * the meridian behind it, or the one point behind it.
 */
function isCut({ projection, center }: MapWindow, ring: readonly PinnedPoint[]): boolean {
  if (projection === "globe") return false;
  if (projection !== "equal-area") {
    const from = (at: Geo): number => wrapped(at[0] - center[0]);
    let before = from(ring[ring.length - 1]!.at);
    return ring.some(({ at }) => {
      const here = from(at);
      const crosses = Math.abs(here - before) > 180;
      before = here;
      return crosses;
    });
  }
  // How far a line from the middle to a point of the ring turns on the way round.
  const radians = Math.PI / 180;
  const [cos, sin] = [Math.cos(center[1] * radians), Math.sin(center[1] * radians)];
  const way = ([longitude, latitude]: Geo): number => {
    const l = (longitude - center[0]) * radians;
    const p = latitude * radians;
    return Math.atan2(
      cos * Math.sin(p) - sin * Math.cos(p) * Math.cos(l),
      Math.cos(p) * Math.sin(l),
    );
  };
  let turned = 0;
  let before = way(ring[ring.length - 1]!.at);
  for (const { at } of ring) {
    const here = way(at);
    turned += here - before - 2 * Math.PI * Math.round((here - before) / (2 * Math.PI));
    before = here;
  }
  if (Math.abs(turned) < Math.PI) return false;
  // Round the middle, or round what is right behind it.
  const behind: [number, number] = [wrapped(center[0] + 180), -center[1]];
  const { polygon } = polygonOf(placesOf(ring));
  return geoContains(polygon as Parameters<typeof geoContains>[0], behind);
}

/**
 * The pieces a ring is cut in on a map, in widths of the map from its corner; null
 * where it is whole.
 */
export function areaRings(
  view: MapWindow,
  aspect: number,
  ring: readonly PinnedPoint[],
): XY[][] | null {
  if (ring.length < 3 || !isCut(view, ring)) return null;
  const { polygon, isTurned } = polygonOf(placesOf(ring));
  const pieces = (bend?: number): XY[][] => {
    const out: XY[][] = [];
    let piece: XY[] = [];
    const sink: GeoStream = {
      point(x, y) {
        const last = piece[piece.length - 1];
        if (last?.[0] !== x || last[1] !== y) piece.push([x, y]);
      },
      lineStart: () => (piece = []),
      lineEnd() {
        if (piece.length > 2) out.push(isTurned ? piece.reverse() : piece);
      },
      polygonStart() {},
      polygonEnd() {},
    };
    const project = projectionOf(view, aspect, REACH, bend);
    geoStream(polygon as Parameters<typeof geoStream>[0], project.stream(sink));
    return out;
  };
  const bent = pieces();
  const count = bent.reduce((sum, { length }) => sum + length, 0);
  // A line that is bent the whole way round the world: straight between its own points.
  const found = count > polygon.coordinates[0]!.length + ROOM ? pieces(0) : bent;
  return found.length === 0 ? null : found;
}
