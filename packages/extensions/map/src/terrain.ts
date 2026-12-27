// SPDX-License-Identifier: GPL-3.0-or-later

// A map's terrain, its relief and its height bands, in the document
// (docs/adr/0079-map-topography.md): what was made for a layer that is off is
// taken out, and when what is made looks blurred.

import { Resolver, type ElementId } from "@galatsa/core";
import { dataMap, setData, yLookup } from "@galatsa/core/ydoc";
import type { AfterCommand } from "@galatsa/extension-api/editing";
import { modelOf } from "./commands.ts";
import { TERRAIN, showsTerrain } from "./derive.ts";
import { MAP_TYPE, type MapModel } from "./model.ts";
import { cellsOf } from "./topography.ts";

/**
 * After a command: what was made for a layer a map no longer shows is taken
 * out of it, in the same undo step, whatever turned the layer off, another
 * colour set too. The file that is saved next is then without it, and an undo
 * has it back.
 */
export const dropHiddenTerrain: AfterCommand = {
  name: "drop-hidden-terrain",
  run(ctx, moved, edited) {
    const r = new Resolver(yLookup(ctx.doc));
    for (const id of new Set<ElementId>([...moved, ...edited])) {
      if (r.get(id)?.type !== MAP_TYPE || r.isGone(id)) continue;
      const data = dataMap(ctx.doc, id);
      const made = TERRAIN.filter((layer) => (data.get(layer) ?? null) !== null);
      if (made.length === 0) continue;
      const model = modelOf(ctx, id);
      for (const layer of made)
        if (!showsTerrain(model, layer)) setData(ctx.doc, id, layer, null);
    }
  },
};

/**
 * Mountains look blurred where a map is fewer cells of its heights wide than this, and a
 * cell is nine pixels on a full HD screen: under 400 km with the program's own.
 */
const FEWEST_CELLS = (400 / 6371) * cellsOf(null);

/** The layer whose heights look blurred on a map `width` radii of the globe wide; null for none. */
export function coarseTerrain(
  model: Pick<MapModel, "theme" | "layers" | (typeof TERRAIN)[number]>,
  width: number,
): (typeof TERRAIN)[number] | null {
  return (
    TERRAIN.find(
      (layer) =>
        showsTerrain(model, layer) && width * cellsOf(model[layer]) < FEWEST_CELLS,
    ) ?? null
  );
}
