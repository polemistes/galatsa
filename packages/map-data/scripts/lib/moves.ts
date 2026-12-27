// SPDX-License-Identifier: GPL-3.0-or-later

// Where the source has something in the wrong place (sources/fixes.json): towns that are
// far from where they are, and seas that go into a fjord which is not theirs. Each says
// what the source has now, so that the build stops when that is another.

import type { Feature } from "./natural-earth.ts";

type Degrees = readonly [longitude: number, latitude: number];

export interface PlacePosition {
  readonly id: string;
  /** Where the source has it. */
  readonly was: Degrees;
  /** Where it is. */
  readonly at: Degrees;
}

export interface SeaPoints {
  readonly id: string;
  /** The points of its outline in this box are left out: west, south, east, north. */
  readonly without: readonly [number, number, number, number];
}

/** How exact `was` is written: ten metres. */
const NEAR = 0.0001;

/** The towns, with those that are in the wrong place put where they are. */
export function movePlaces(
  places: readonly Feature[],
  positions: readonly PlacePosition[],
  idOf: (place: Feature) => string,
): Feature[] {
  const byId = new Map(positions.map((position) => [position.id, position]));
  return places.map((place) => {
    const position = byId.get(idOf(place));
    if (position === undefined) return place;
    const now = place.coordinates as Degrees;
    if (position.was.some((value, i) => Math.abs(value - now[i]!) > NEAR))
      throw new Error(
        `fixes.json moves ${position.id} from ${position.was.join(", ")}, but it is at ${now.join(", ")}: look at it again.`,
      );
    return { ...place, coordinates: position.at };
  });
}

/** The seas, without the parts of their outlines that are another water. */
export function leaveOutPoints(
  seas: readonly Feature[],
  cuts: readonly SeaPoints[],
  idOf: (sea: Feature) => string,
): Feature[] {
  const byId = new Map(cuts.map((cut) => [cut.id, cut.without]));
  return seas.map((sea) => {
    const box = byId.get(idOf(sea));
    if (box === undefined) return sea;
    const [west, south, east, north] = box;
    const rings = sea.coordinates as Degrees[][];
    const left = rings.map((ring) =>
      ring.filter(([x, y]) => !(x > west && x < east && y > south && y < north)),
    );
    if (sea.type !== "Polygon" || left.flat().length === rings.flat().length)
      throw new Error(`fixes.json leaves out points of ${idOf(sea)} that are not there.`);
    return { ...sea, coordinates: left };
  });
}
