// SPDX-License-Identifier: GPL-3.0-or-later

// The heights of the land, for the shading and the height bands of a map. A file has the
// heights of a rectangle in a grid of longitudes and latitudes; a map asks for the
// height at the place under each of its own points.
//
// The sea is zero, and so is a place that no file covers: rectangles with nothing but
// sea have no file. Lakes have the level of their surface. Nothing here throws on
// damaged data.

import { failed, isCount, type Result, unpack } from "./unpack.ts";

/** Metres to a step in the files. */
export const HEIGHT_STEP = 1;
/** Cells outside the rectangle of a file that it has on each side. */
export const HEIGHT_MARGIN = 1;

/** The heights of a rectangle. */
export class HeightTile {
  /** Whole degrees. */
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
  /** Cells to a degree, both ways. */
  readonly perDegree: number;
  /** Cells from west to east, with a margin of one cell on each side. */
  readonly columns: number;
  readonly rows: number;
  /** Metres to one of `steps`. */
  readonly step: number;
  /** The height in the middle of each cell, row by row from the north-west corner. */
  readonly steps: Int16Array;

  /** Use openHeights(). */
  constructor(parts: Omit<HeightTile, "at">) {
    this.west = parts.west;
    this.south = parts.south;
    this.east = parts.east;
    this.north = parts.north;
    this.perDegree = parts.perDegree;
    this.columns = parts.columns;
    this.rows = parts.rows;
    this.step = parts.step;
    this.steps = parts.steps;
  }

  /**
   * Metres above the sea at a place inside the rectangle, between the cells round it; at
   * a place outside, that of the nearest edge.
   */
  at(longitude: number, latitude: number): number {
    // In cells from the middle of the first one, which is in the margin.
    const x = (longitude - this.west) * this.perDegree + HEIGHT_MARGIN - 0.5;
    const y = (this.north - latitude) * this.perDegree + HEIGHT_MARGIN - 0.5;
    const column = Math.max(0, Math.min(this.columns - 2, Math.floor(x)));
    const row = Math.max(0, Math.min(this.rows - 2, Math.floor(y)));
    const east = Math.max(0, Math.min(1, x - column));
    const south = Math.max(0, Math.min(1, y - row));
    const { steps } = this;
    const first = row * this.columns + column;
    const second = first + this.columns;
    const above = steps[first]! + (steps[first + 1]! - steps[first]!) * east;
    const below = steps[second]! + (steps[second + 1]! - steps[second]!) * east;
    return (above + (below - above) * south) * this.step;
  }
}

/** The heights of a map, from the files that cover it (heightFiles() in files.ts). */
export class Heights {
  readonly #tiles: readonly HeightTile[];
  #last: HeightTile | undefined;

  constructor(tiles: readonly HeightTile[]) {
    this.#tiles = tiles;
    this.#last = tiles[0];
  }

  /** Metres above the sea; zero at sea and where there is no file. */
  at(longitude: number, latitude: number): number {
    const x = longitude - 360 * Math.floor((longitude + 180) / 360);
    if (!this.#last || !covers(this.#last, x, latitude)) {
      this.#last = this.#tiles.find((tile) => covers(tile, x, latitude));
    }
    return this.#last ? this.#last.at(x, latitude) : 0;
  }
}

const covers = (tile: HeightTile, x: number, y: number): boolean =>
  x >= tile.west && x <= tile.east && y >= tile.south && y <= tile.north;

/** Reads the heights of a rectangle from the bytes of their file. */
export async function openHeights(file: Uint8Array): Promise<Result<HeightTile>> {
  const unpacked = await unpack(file);
  if (!unpacked.ok) return unpacked;
  const { header, layer, block } = unpacked.value;
  const { west, south, east, north, perDegree, step } = header;
  if (
    layer !== "heights" ||
    !isWhole(west) ||
    !isWhole(south) ||
    !isWhole(east) ||
    !isWhole(north) ||
    !isCount(perDegree) ||
    typeof step !== "number"
  ) {
    return failed("damaged");
  }
  if (!(west >= -180 && west < east && east <= 180)) return failed("damaged");
  if (!(south >= -90 && south < north && north <= 90)) return failed("damaged");
  if (!(perDegree > 0 && step > 0)) return failed("damaged");
  const columns = (east - west) * perDegree + 2 * HEIGHT_MARGIN;
  const rows = (north - south) * perDegree + 2 * HEIGHT_MARGIN;
  const numbers = block("heights");
  // Every height takes a byte at least.
  if (columns * rows > numbers.size) return failed("damaged");
  const steps = new Int16Array(columns * rows);
  for (let at = 0; at < steps.length; at++) {
    steps[at] = predictedHeight(steps, columns, at) + numbers.folded();
  }
  if (numbers.short || numbers.more) return failed("damaged");
  return {
    ok: true,
    value: new HeightTile({
      west,
      south,
      east,
      north,
      perDegree,
      columns,
      rows,
      step,
      steps,
    }),
  };
}

const isWhole = (value: unknown): value is number => Number.isSafeInteger(value);

/**
 * What a height is expected to be from those before it; the files have the difference.
 * On an even slope it goes on as the three beside it do, and at an edge it follows the
 * edge (the median predictor of the picture format JPEG-LS).
 */
export function predictedHeight(steps: Int16Array, columns: number, at: number): number {
  if (at === 0) return 0;
  if (at < columns) return steps[at - 1]!;
  const north = steps[at - columns]!;
  if (at % columns === 0) return north;
  const west = steps[at - 1]!;
  const corner = steps[at - columns - 1]!;
  if (corner >= Math.max(west, north)) return Math.min(west, north);
  if (corner <= Math.min(west, north)) return Math.max(west, north);
  return west + north - corner;
}
