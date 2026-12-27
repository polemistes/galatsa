// SPDX-License-Identifier: GPL-3.0-or-later

// Height bands (docs/adr/0079-map-topography.md): the land above each of some
// heights, as areas, in a cut of its own with one layer. Areas and not a
// picture, so that they are sharp however far the camera flies in, and can have
// other colours without being made again.

import { breather } from "../breather.ts";
import { CUT_VERSION, GRID, type CutItemData, type CutSource } from "../cut.ts";
import { HEIGHT_BANDS } from "../model.ts";
import { BAND_PLACES } from "../topography.ts";
import { Lines, shareArcs } from "./arcs.ts";
import { areasOf, ringsOf, type Ring } from "./contour.ts";
import { boundsOf } from "./project.ts";
import { coverOf, type TerrainRequest } from "./relief.ts";
import type { HeightSource } from "./source.ts";
import { heightsUnder, rasterOf } from "./terrain.ts";
import { writeCut } from "./write.ts";

/** Hills and hollows smaller than this many of them are left out: they would be specks. */
const LEAST = 12;

export interface MadeBands {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** Where the heights come from. */
  readonly sources: readonly CutSource[];
}

/** Makes the bytes of a view's height bands. */
export async function makeBands(
  { view, aspect }: TerrainRequest,
  source: HeightSource,
  signal?: AbortSignal,
): Promise<MadeBands> {
  const area = { box: boundsOf(view, aspect), width: view.width };
  const [field, land] = await Promise.all([source.heights(area), source.land(area)]);
  signal?.throwIfAborted();
  const raster = rasterOf(view, aspect, field.cell, BAND_PLACES);
  const pause = breather();
  const heights = await heightsUnder(view, aspect, raster, field, pause, signal);
  const columns = raster.width + 2;
  // Nothing at sea, also where the heights know another coast than the map does.
  const cover = coverOf(land, view, aspect, raster);
  for (let i = 0; i < cover.length; i++) {
    const x = i % raster.width;
    if (cover[i]! < 0.5) heights[((i - x) / raster.width + 1) * columns + x + 1] = 0;
  }
  // The first height is in the middle of the pixel outside the corner.
  const across = GRID / raster.width;
  const down = (GRID * aspect) / raster.height;
  const lines = new Lines();
  const add = (ring: Ring): number[] => {
    for (let i = 0; i < ring.length; i += 2)
      lines.add(
        Math.round((ring[i]! - 0.5) * across),
        Math.round((ring[i + 1]! - 0.5) * down),
      );
    const line = lines.end(true);
    return line === null ? [] : [line];
  };
  const items: { readonly class: string; readonly lines: readonly number[] }[] = [];
  // The lowest band is all the land, which the map has already.
  for (const height of HEIGHT_BANDS.slice(1)) {
    for (const { outer, holes } of areasOf(ringsOf(heights, columns, height, LEAST))) {
      const own = add(outer);
      if (own.length > 0)
        items.push({ class: String(height), lines: [...own, ...holes.flatMap(add)] });
    }
    await pause();
    signal?.throwIfAborted();
  }
  const { arcs, refs } = shareArcs(lines);
  const sources = field.sources ?? source.heightSources;
  const bytes = await writeCut(
    {
      v: CUT_VERSION,
      data: source.data,
      sources,
      projection: {
        projection: view.projection,
        center: view.center,
        turn: view.turn,
        parallels: view.parallels,
        width: view.width,
        offset: view.offset,
      },
      aspect,
      languages: [],
      recognitions: [],
      layers: {
        heights: items.map(({ class: name, lines: own }): CutItemData => ({
          kind: "area",
          class: name,
          arcs: own.map((line) => refs[line]!),
        })),
      },
    },
    arcs,
  );
  return { bytes, sources };
}
