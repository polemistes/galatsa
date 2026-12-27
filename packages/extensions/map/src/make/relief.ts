// SPDX-License-Identifier: GPL-3.0-or-later

// Shaded relief (docs/adr/0079-map-topography.md): a picture of the light and
// the shade that lie on the land when it is lit from the upper left, black and
// white with transparency, so that it can be laid over any colours with any
// strength, in a picture, a PDF and a web page alike.

import { geoStream, type GeoStream } from "d3-geo";
import { breather } from "../breather.ts";
import type { CutSource } from "../cut.ts";
import type { MapWindow } from "../model.ts";
import { RELIEF_PIXELS } from "../topography.ts";
import { Coverage } from "./coverage.ts";
import { writePng } from "./png.ts";
import { boundsOf, projectionOf } from "./project.ts";
import type { HeightSource, SourceGeometry } from "./source.ts";
import {
  DEGREE_METRES,
  heightsUnder,
  pixelOf,
  rasterOf,
  type Raster,
} from "./terrain.ts";

export interface TerrainRequest {
  readonly view: MapWindow;
  /** The height of the map divided by its width. */
  readonly aspect: number;
  /** Of heights fetched from this service, where they are here (fetched-heights.ts). */
  readonly service?: string;
  /** For a map of details fetched from this service (fetched-details.ts): on its land. */
  readonly details?: string;
}

/**
 * How much the heights are exaggerated. By their own slopes: they are made so
 * much steeper that a tenth of the land is steeper than TYPICAL. All the way
 * there the Netherlands would look like the Alps, so only some of it (EVENNESS):
 * flat land stays flatter than mountains, but shows what there is. The slopes
 * get gentler the more of the world a pixel holds, so this follows the width of
 * the map too.
 */
const TYPICAL = 1;
const EVENNESS = 0.7;
/** Land flatter than this is taken to be as steep as this, or it would be all noise. */
const FLATTEST = 0.003;
/** Which slope is measured: a tenth of the land is steeper. */
const STEEP = 0.9;

/**
 * Whole mountain ranges stand out more than the ridges in them: heights evened
 * out over a 240th of the map's width to each side are added, so many times.
 */
const RANGES = 1.5;
const RANGE_PART = 240;

/** The light: from the upper left, 45 degrees up. Its share across, down and up. */
const ACROSS = 0.5;
const DOWN = 0.5;
const UP = Math.SQRT1_2;

/** The number of the colour that is nothing: flat land. Lower is shade, higher is light. */
const FLAT = 128;

/** Black from all to none, then white from none to all. */
export const RELIEF_COLOURS = Uint8Array.from({ length: 4 * 256 }, (_, i) => {
  const n = i >> 2;
  if (i % 4 < 3) return n <= FLAT ? 0 : 255;
  return Math.round(255 * (n <= FLAT ? 1 - n / FLAT : (n - FLAT) / (255 - FLAT)));
});

export interface MadeRelief extends Raster {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** Where the heights come from. */
  readonly sources: readonly CutSource[];
}

/** Makes the relief of a view. */
export async function makeRelief(
  { view, aspect }: TerrainRequest,
  source: HeightSource,
  signal?: AbortSignal,
): Promise<MadeRelief> {
  const field = await source.heights({ box: boundsOf(view, aspect), width: view.width });
  signal?.throwIfAborted();
  const raster = rasterOf(view, aspect, field.cell, RELIEF_PIXELS);
  const pause = breather();
  const heights = await heightsUnder(view, aspect, raster, field, pause, signal);
  const cover = await landUnder(view, aspect, raster, source);
  await pause();
  signal?.throwIfAborted();
  const metres = pixelOf(view, raster) * DEGREE_METRES;
  const pixels = shade(heights, cover, raster, metres);
  signal?.throwIfAborted();
  const bytes = await writePng(pixels, raster.width, raster.height, RELIEF_COLOURS);
  return { bytes, ...raster, sources: field.sources ?? source.heightSources };
}

/** How much of each pixel of a map's picture is land, as the map has it. */
export async function landUnder(
  view: MapWindow,
  aspect: number,
  raster: Raster,
  source: HeightSource,
): Promise<Float32Array> {
  const own = await source.landCover?.(raster);
  if (own != null) return own;
  const land = await source.land({ box: boundsOf(view, aspect), width: view.width });
  return coverOf(land, view, aspect, raster);
}

/** How much of each pixel is land. */
export function coverOf(
  land: readonly SourceGeometry[],
  view: MapWindow,
  aspect: number,
  { width, height }: Raster,
): Float32Array {
  const cover = new Coverage(width, height);
  let ring: number[] = [];
  const sink: GeoStream = {
    point: (x, y) => ring.push(x, y),
    lineStart: () => {
      ring = [];
    },
    lineEnd: () => {
      if (ring.length >= 6) cover.add(ring, width);
    },
    polygonStart: () => {},
    polygonEnd: () => {},
    sphere: () => {},
  };
  // Cut a little outside the picture, so that the cut is not seen.
  const stream = projectionOf(view, aspect, 1 / 64).stream(sink);
  for (const geometry of land)
    if (geometry.type === "MultiPolygon")
      geoStream(geometry as Parameters<typeof geoStream>[0], stream);
  return cover.done();
}

/** The means of the numbers up to `reach` to each side, both ways, twice over. */
export function evened(from: Float32Array, columns: number, reach: number): Float32Array {
  const rows = from.length / columns;
  const across = (source: Float32Array, step: number, count: number, line: number) => {
    const out = new Float32Array(source.length);
    const lines = source.length / count;
    for (let n = 0; n < lines; n++) {
      const start = n * line;
      const at = (i: number): number =>
        source[start + step * Math.max(0, Math.min(count - 1, i))]!;
      let sum = 0;
      for (let i = -reach; i <= reach; i++) sum += at(i);
      for (let i = 0; i < count; i++) {
        out[start + step * i] = sum / (2 * reach + 1);
        sum += at(i + reach + 1) - at(i - reach);
      }
    }
    return out;
  };
  let out = from;
  for (let pass = 0; pass < 2; pass++)
    out = across(across(out, 1, columns, columns), columns, rows, 1);
  return out;
}

/** The colours' numbers of the relief of `heights`, which have one more on each side than `raster`. */
export function shade(
  heights: Float32Array,
  cover: Float32Array,
  { width, height }: Raster,
  metres: number,
): Uint8Array {
  const row = width + 2;
  const wide = evened(heights, row, Math.max(1, Math.round(width / RANGE_PART)));
  const z = heights.map((value, i) => value + RANGES * wide[i]!);
  /** How much it rises to the right and downwards, in metres to a metre (Horn's way). */
  const slope = (i: number): [number, number] => {
    const [a, b, c] = [z[i - row - 1]!, z[i - row]!, z[i - row + 1]!];
    const [d, f] = [z[i - 1]!, z[i + 1]!];
    const [g, h, k] = [z[i + row - 1]!, z[i + row]!, z[i + row + 1]!];
    return [
      (c + 2 * f + k - (a + 2 * d + g)) / (8 * metres),
      (g + 2 * h + k - (a + 2 * b + c)) / (8 * metres),
    ];
  };
  const times = exaggeration(cover, (i) => {
    const x = i % width;
    return Math.hypot(...slope(((i - x) / width + 1) * row + x + 1));
  });
  const out = new Uint8Array(width * height).fill(FLAT);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const land = cover[at]!;
      if (land === 0) continue;
      const [across, down] = slope((y + 1) * row + x + 1);
      const light =
        (ACROSS * across * times + DOWN * down * times + UP) /
        Math.hypot(across * times, down * times, 1);
      // Beside what flat land has: from -1, no light at all, to 1, facing it.
      const beside = light < UP ? Math.max(-1, light / UP - 1) : (light - UP) / (1 - UP);
      out[at] = Math.round(FLAT + land * beside * (beside < 0 ? FLAT : 255 - FLAT));
    }
  return out;
}

/** How many of the pixels are looked at to tell how steep the land is. */
const LOOKS = 200_000;

function exaggeration(cover: Float32Array, slope: (at: number) => number): number {
  // A step that is not a divisor of the width: not the same columns over again.
  let step = Math.max(1, Math.floor(cover.length / LOOKS));
  if (step % 2 === 0) step++;
  const slopes: number[] = [];
  for (let i = 0; i < cover.length; i += step) if (cover[i] === 1) slopes.push(slope(i));
  if (slopes.length === 0) return 1;
  const steep =
    Float32Array.from(slopes).sort()[Math.floor(STEEP * (slopes.length - 1))]!;
  return TYPICAL / Math.max(FLATTEST, steep) ** EVENNESS;
}
