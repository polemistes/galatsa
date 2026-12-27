// SPDX-License-Identifier: GPL-3.0-or-later

// For tests: how large an area of a layer is, in square degrees. Not part of the program.

import { STEPS } from "./grid.ts";
import { ringMeasure } from "./topology.ts";
import type { Item, LayerFile } from "./write.ts";

export function polygonSize(
  { arcs, points }: Pick<LayerFile, "arcs" | "points">,
  { polygons = [] }: Item,
): number {
  let size = 0;
  for (const ring of polygons.flat()) {
    const line = ring.flatMap((ref, i) => {
      const arc = ref >= 0 ? arcs[ref]! : arcs[~ref]!.toReversed();
      return i === 0 ? [...arc] : arc.slice(1);
    });
    size -= ringMeasure(points, line).area;
  }
  return size * (360 / STEPS) ** 2;
}
