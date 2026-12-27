// SPDX-License-Identifier: GPL-3.0-or-later

// Heights from tiles: pictures whose colours are numbers ("terrarium": red is 256 metres
// a step, green one, blue 1/256, from 32 768 metres below the sea).

import type { HeightField } from "../make/source.ts";
import { quickTileDown, tileAcross, tileHeight, type Tile } from "./grid.ts";
import { readWebp } from "./webp.ts";

/** Pixels to the side of a tile of heights. */
export const TILE_SIDE = 512;

/** What no place on land is outside of, in metres: what is further off is no height. */
const LOWEST = -12_000;
const HIGHEST = 9_000;

/** The heights in a tile's file, in metres, row by row from the north-west; null for anything else. */
export function openHeightTile(file: Uint8Array): Float32Array | null {
  const picture = readWebp(
    file,
    (width, height) => width === TILE_SIDE && height === TILE_SIDE,
  );
  if (picture === null) return null;
  const heights = new Float32Array(picture.argb.length);
  for (const [i, pixel] of picture.argb.entries()) {
    const height = (pixel & 0xffffff) / 256 - 32_768;
    if (height < LOWEST || height > HIGHEST) return null;
    heights[i] = height;
  }
  return heights;
}

/**
 * The heights of a level of tiles, between the four pixels round a place. Where there is
 * no tile, at sea and near the poles, those of `beside`.
 */
export class TileHeights implements HeightField {
  readonly cell: number;
  readonly coarser = false;
  /** How many tiles there are each way. */
  readonly #across: number;
  /** By their place in the level, row by row. */
  readonly #tiles: ReadonlyMap<number, Float32Array>;
  readonly #beside: Pick<HeightField, "at">;
  readonly #down: (latitude: number) => number;
  /** The tile asked for last, and where it is. */
  #last: Float32Array | undefined;
  #at = -1;
  /** The latitude asked for last, and where it is: rows of places are asked for. */
  #latitude = NaN;
  #y = 0;

  constructor(
    z: number,
    tiles: readonly (readonly [Tile, Float32Array])[],
    /** The latitude in the middle of what is shown, for how long a cell is. */
    latitude: number,
    beside: Pick<HeightField, "at">,
  ) {
    this.#across = 2 ** z;
    this.cell = tileHeight(z, latitude) / TILE_SIDE;
    this.#tiles = new Map(
      tiles.map(([{ x, y }, heights]) => [y * this.#across + x, heights]),
    );
    const rows = tiles.map(([{ y }]) => y);
    this.#down = quickTileDown(
      Math.min(...rows) / this.#across,
      (Math.max(...rows) + 1) / this.#across,
    );
    this.#beside = beside;
  }

  /** The tile a pixel of the whole level is in; undefined where there is none. */
  #tile(x: number, y: number): Float32Array | undefined {
    const at = (y >> 9) * this.#across + (x >> 9);
    if (at !== this.#at) {
      this.#at = at;
      this.#last = this.#tiles.get(at);
    }
    return this.#last;
  }

  #pixel(x: number, y: number): number | undefined {
    return this.#tile(x, y)?.[(y & 511) * TILE_SIDE + (x & 511)];
  }

  at(longitude: number, latitude: number): number {
    const side = this.#across * TILE_SIDE;
    if (latitude !== this.#latitude) {
      this.#latitude = latitude;
      this.#y = this.#down(latitude) * side - 0.5;
    }
    const y = this.#y;
    const x = tileAcross(longitude) * side - 0.5;
    const [west, north] = [Math.floor(x), Math.floor(y)];
    if (!(north >= 0 && north < side - 1)) return this.#beside.at(longitude, latitude);
    const right = x - west;
    const down = y - north;
    // The first pixel in the west is beside the last in the east.
    const first = (west + side) % side;
    if ((first & 511) < 511 && (north & 511) < 511) {
      const tile = this.#tile(first, north);
      if (tile === undefined) return this.#beside.at(longitude, latitude);
      const i = (north & 511) * TILE_SIDE + (first & 511);
      const above = tile[i]! + (tile[i + 1]! - tile[i]!) * right;
      const j = i + TILE_SIDE;
      return above + (tile[j]! + (tile[j + 1]! - tile[j]!) * right - above) * down;
    }
    const second = (west + 1) % side;
    const a = this.#pixel(first, north);
    const b = this.#pixel(second, north);
    const c = this.#pixel(first, north + 1);
    const d = this.#pixel(second, north + 1);
    if (a === undefined || b === undefined || c === undefined || d === undefined)
      return a ?? b ?? c ?? d ?? this.#beside.at(longitude, latitude);
    const above = a + (b - a) * right;
    return above + (c + (d - c) * right - above) * down;
  }
}
