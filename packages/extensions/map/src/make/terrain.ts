// SPDX-License-Identifier: GPL-3.0-or-later

// The heights of the land laid out as a map shows it: a height for each pixel
// of a picture over the view, from which the relief is shaded (relief.ts) and
// the height bands are drawn (bands.ts). See docs/adr/0079-map-topography.md.

import type { breather } from "../breather.ts";
import type { MapWindow } from "../model.ts";
import { projectionOf } from "./project.ts";
import { pixelsAcross } from "../topography.ts";
import type { HeightField } from "./source.ts";

/** Degrees to a radius of the globe, along a meridian. */
const DEGREES = 180 / Math.PI;

/** A picture of a view, in pixels. */
export interface Raster {
  readonly width: number;
  readonly height: number;
}

/** The picture of a view, made of heights with a cell of `cell` degrees, with `most` pixels at the most. */
export function rasterOf(
  view: MapWindow,
  aspect: number,
  cell: number,
  most: number,
): Raster {
  const width = pixelsAcross((view.width * DEGREES) / cell, aspect, most);
  const whole = (side: number): number => Math.max(1, Math.round(side));
  return { width: whole(width), height: whole(width * aspect) };
}

/** How long a pixel of a picture is, in degrees of latitude. */
export function pixelOf(view: MapWindow, raster: Raster): number {
  return (view.width * DEGREES) / raster.width;
}

/** The length of a degree of latitude in metres. */
export const DEGREE_METRES = 111_195;

/** Near a pole a step to the east is any number of degrees: this many times that at the equator at the most. */
const MOST_EAST = 60;
const MOST_LOOKS = 8;

/**
 * Where on the globe each pixel is. d3-geo is asked for every eighth pixel each
 * way, and those between are on straight lines: that is right to some tens of
 * metres where a pixel is a kilometre, and takes a fraction of the time. Where the
 * globe is not that even, about the poles, at the date line and at the edge of the
 * world, it is asked for every one.
 */
class Places {
  readonly #invert: (at: [number, number]) => [number, number] | null;
  readonly #raster: Raster;
  readonly #aspect: number;
  /** The most degrees a square may span to be even. */
  readonly #even: number;
  /** Longitude and latitude of the corners along the top and the foot of a row of squares. */
  #top: Float64Array;
  #foot: Float64Array;
  #row = NaN;
  /** The place last asked for. */
  longitude = 0;
  latitude = 0;

  constructor(view: MapWindow, aspect: number, raster: Raster) {
    const project = projectionOf(view, aspect, 0);
    this.#invert = (at) => project.invert!(at);
    this.#raster = raster;
    this.#aspect = aspect;
    this.#even = EVEN * SQUARE * pixelOf(view, raster);
    const corners = Math.ceil((raster.width + 2) / SQUARE) + 2;
    this.#top = new Float64Array(2 * corners);
    this.#foot = new Float64Array(2 * corners);
  }

  /** Off the globe there is no place: NaN. */
  #exact(x: number, y: number): [number, number] {
    const { width, height } = this.#raster;
    const place = this.#invert([(x + 0.5) / width, ((y + 0.5) / height) * this.#aspect]);
    return place ?? [NaN, NaN];
  }

  #corners(into: Float64Array, y: number): void {
    for (let i = 0; i < into.length; i += 2)
      into.set(this.#exact(-1 + (i / 2) * SQUARE, y), i);
  }

  /** Finds the place of a pixel, row by row from -1, -1. Whether there is one. */
  find(x: number, y: number): boolean {
    const row = Math.floor((y + 1) / SQUARE);
    if (row !== this.#row) {
      if (row === this.#row + 1) [this.#top, this.#foot] = [this.#foot, this.#top];
      else this.#corners(this.#top, row * SQUARE - 1);
      this.#corners(this.#foot, (row + 1) * SQUARE - 1);
      this.#row = row;
    }
    const column = Math.floor((x + 1) / SQUARE);
    const [a, b] = [2 * column, 2 * column + 2];
    const [top, foot] = [this.#top, this.#foot];
    const span = (i: number, j: number): number =>
      Math.max(top[i]!, top[j]!, foot[i]!, foot[j]!) -
      Math.min(top[i]!, top[j]!, foot[i]!, foot[j]!);
    const far = Math.max(Math.abs(top[a + 1]!), Math.abs(foot[b + 1]!));
    // Not so either where one of them is no number.
    if (
      far < EVEN_NORTH &&
      span(a, b) * Math.cos(far / DEGREES) < this.#even &&
      span(a + 1, b + 1) < this.#even
    ) {
      const right = (x + 1) / SQUARE - column;
      const down = (y + 1) / SQUARE - row;
      const between = (i: number, j: number): number => {
        const above = top[i]! + (top[j]! - top[i]!) * right;
        return above + (foot[i]! + (foot[j]! - foot[i]!) * right - above) * down;
      };
      this.longitude = between(a, b);
      this.latitude = between(a + 1, b + 1);
      return true;
    }
    [this.longitude, this.latitude] = this.#exact(x, y);
    return Number.isFinite(this.longitude) && Number.isFinite(this.latitude);
  }
}
/**
 * The squares of pixels whose corners are asked for; how much further apart
 * than the pixels are they may be on the globe; and how many degrees from the
 * equator.
 */
const SQUARE = 8;
const EVEN = 1.5;
const EVEN_NORTH = 80;

/**
 * The heights under the pixels of a picture, in metres, row by row, with one
 * more on each side, for the slopes at the edge.
 *
 * Each is the mean of the heights about the middle of the pixel, over as much
 * as the pixel has, or as a cell of the data has where that is more: a picture
 * coarser than the data would pick one height here and another there and
 * flicker, and one that is finer would show the corners of the data's cells.
 */
export async function heightsUnder(
  view: MapWindow,
  aspect: number,
  raster: Raster,
  field: HeightField,
  pause: ReturnType<typeof breather>,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const { width, height } = raster;
  const places = new Places(view, aspect, raster);
  const about = Math.max(pixelOf(view, raster), field.cell);
  // Two each way are enough up to a cell; then one for every cell, but for a
  // map that is a strip, whose few pixels each hold a country.
  const looks = Math.max(2, Math.min(MOST_LOOKS, Math.ceil(about / field.cell)));
  const away = Array.from({ length: looks }, (_, i) => ((i + 0.5) / looks - 0.5) * about);
  const out = new Float32Array((width + 2) * (height + 2));
  let next = 0;
  for (let y = -1; y <= height; y++) {
    const turn = pause();
    if (turn !== undefined) await turn;
    signal?.throwIfAborted();
    for (let x = -1; x <= width; x++) {
      // Off the globe there is nothing.
      if (!places.find(x, y)) {
        out[next++] = 0;
        continue;
      }
      const { longitude, latitude } = places;
      const east = Math.min(MOST_EAST, 1 / Math.cos(latitude / DEGREES));
      let sum = 0;
      for (const north of away) {
        const on = Math.max(-90, Math.min(90, latitude + north));
        for (const step of away) sum += field.at(longitude + step * east, on);
      }
      out[next++] = sum / (looks * looks);
    }
  }
  return out;
}
