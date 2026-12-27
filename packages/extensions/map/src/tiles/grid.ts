// SPDX-License-Identifier: GPL-3.0-or-later

// The squares that maps on the web are fetched in: the world in Mercator's projection,
// from 85° south to 85° north, is one square at level 0, and each square is four at the
// next level.

import type { MapWindow } from "../model.ts";
import { boundsOf, projectionOf, type DegreeBox } from "../make/project.ts";

export interface Tile {
  /** The level: there are 2 ** z tiles each way. */
  readonly z: number;
  /** From 180° west eastwards. */
  readonly x: number;
  /** From the north southwards. */
  readonly y: number;
}

/** The latitude the world of tiles ends at, north and south. */
export const TILE_EDGE = (Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI;

const RADIANS = Math.PI / 180;

/** The place of a longitude in the world of tiles, from 0 to 1. */
export const tileAcross = (longitude: number): number => {
  const x = longitude / 360 + 0.5;
  return x - Math.floor(x);
};

/** The place of a latitude in the world of tiles, from 0 in the north to 1; outside it past the edges. */
export const tileDown = (latitude: number): number =>
  0.5 - Math.asinh(Math.tan(latitude * RADIANS)) / (2 * Math.PI);

/** The latitude of a place in the world of tiles. */
export const latitudeAt = (down: number): number =>
  Math.atan(Math.sinh((0.5 - down) * 2 * Math.PI)) / RADIANS;

/** Between so many latitudes that are worked out, places are on straight lines. */
const STEPS = 4096;

/**
 * As `tileDown`, for a great many latitudes between two places in the world of tiles:
 * looked up, and right to a thousandth of a pixel of the finest tiles a view has.
 */
export function quickTileDown(top: number, foot: number): (latitude: number) => number {
  const north = latitudeAt(Math.max(0, top));
  const step = (north - latitudeAt(Math.min(1, foot))) / STEPS;
  const downs = Float64Array.from({ length: STEPS + 1 }, (_, i) =>
    tileDown(north - i * step),
  );
  return (latitude) => {
    const at = (north - latitude) / step;
    if (!(at >= 0 && at < STEPS)) return tileDown(latitude);
    const i = Math.floor(at);
    return downs[i]! + (downs[i + 1]! - downs[i]!) * (at - i);
  };
}

/** How many degrees of latitude the side of a tile is, at a latitude. */
export const tileHeight = (z: number, latitude: number): number =>
  (360 / 2 ** z) * Math.cos(Math.min(Math.abs(latitude), TILE_EDGE) * RADIANS);

/** How close the places on a view are that are looked up to find its tiles: so many across. */
const LOOKS = 128;

/** The places a view shows, on an even grid from a little outside it. Null: off the globe. */
export class ShownPlaces {
  readonly columns: number;
  readonly rows: number;
  readonly places: readonly (readonly [longitude: number, latitude: number] | null)[];
  /** The place in the middle of the view. */
  readonly middle: readonly [longitude: number, latitude: number] | null;
  /** A rectangle of the globe round all of it. */
  readonly box: DegreeBox;

  constructor(view: MapWindow, aspect: number, looks = LOOKS) {
    const project = projectionOf(view, aspect, Infinity);
    // One step outside the view on each side.
    const inner = Math.max(2, Math.ceil(aspect <= 1 ? looks : looks / aspect));
    const step = 1 / inner;
    const down = Math.max(2, Math.ceil(aspect / step));
    this.columns = inner + 3;
    this.rows = down + 3;
    this.places = Array.from({ length: this.columns * this.rows }, (_, i) => {
      const at: [number, number] = [
        ((i % this.columns) - 1) * step,
        ((Math.floor(i / this.columns) - 1) * aspect) / down,
      ];
      const found = project.invert?.(at);
      if (!found?.every(Number.isFinite)) return null;
      // Off the globe some projections give a place that is not there.
      const back = project(found);
      return back !== null && Math.hypot(back[0] - at[0], back[1] - at[1]) < 1e-6
        ? found
        : null;
    });
    const middle = Math.floor(this.rows / 2) * this.columns + (this.columns >> 1);
    this.middle = this.places[middle] ?? null;
    this.box = boundsOf(view, aspect);
  }
}

/** The tiles of a level that hold what a view shows, from the north-west, row by row. */
export function tilesOn({ columns, rows, places }: ShownPlaces, z: number): Tile[] {
  const count = 2 ** z;
  const found = new Set<number>();
  for (let row = 0; row + 1 < rows; row++)
    for (let column = 0; column + 1 < columns; column++) {
      const first = row * columns + column;
      const corners = [first, first + 1, first + columns, first + columns + 1].flatMap(
        (i) => {
          const place = places[i]!;
          return place === null ? [] : [place];
        },
      );
      if (corners.length === 0) continue;
      const downs = corners.map(([, latitude]) => tileDown(latitude) * count);
      const across = corners.map(([longitude]) => tileAcross(longitude) * count);
      let west = Math.min(...across);
      let east = Math.max(...across);
      // More than half round the globe the long way is over the date line.
      if (east - west > count / 2) {
        const over = across.map((x) => (x < count / 2 ? x + count : x));
        west = Math.min(...over);
        east = Math.max(...over);
      }
      const top = Math.max(0, Math.floor(Math.min(...downs)));
      const foot = Math.min(count - 1, Math.floor(Math.max(...downs)));
      for (let y = top; y <= foot; y++)
        for (let x = Math.floor(west); x <= Math.floor(east); x++)
          found.add(y * count + (x % count));
    }
  return [...found]
    .sort((a, b) => a - b)
    .map((at) => ({ z, x: at % count, y: Math.floor(at / count) }));
}
