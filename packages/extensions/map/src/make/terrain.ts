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
  const project = projectionOf(view, aspect, 0);
  const about = Math.max(pixelOf(view, raster), field.cell);
  // Two each way are enough up to a cell; then one for every cell, but for a
  // map that is a strip, whose few pixels each hold a country.
  const looks = Math.max(2, Math.min(MOST_LOOKS, Math.ceil(about / field.cell)));
  const away = Array.from({ length: looks }, (_, i) => ((i + 0.5) / looks - 0.5) * about);
  const out = new Float32Array((width + 2) * (height + 2));
  const at: [number, number] = [0, 0];
  let next = 0;
  for (let y = -1; y <= height; y++) {
    const turn = pause();
    if (turn !== undefined) await turn;
    signal?.throwIfAborted();
    at[1] = ((y + 0.5) / height) * aspect;
    for (let x = -1; x <= width; x++) {
      at[0] = (x + 0.5) / width;
      const place = project.invert!(at);
      // Nothing is there: off the globe.
      if (place === null || !Number.isFinite(place[0]) || !Number.isFinite(place[1])) {
        out[next++] = 0;
        continue;
      }
      const [longitude, latitude] = place;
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
