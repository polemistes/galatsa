// SPDX-License-Identifier: GPL-3.0-or-later

// Finer heights for one map, when the user asks for them
// (docs/adr/0088-finer-heights.md). The panel says what will be fetched, from whom and
// what they get to see (FineHeights.svelte); `fetch-heights` fetches it, as work the
// editor shows the progress of and can cancel; and `use-heights` is the one undo step:
// the map says where its heights are from, and the editor has its relief and height
// bands made anew from what is here (derive.ts). Nothing on the map changes before all
// of it has come.

import type { ElementId, Json } from "@galatsa/core";
import {
  defineCommand,
  throwIfCancelled,
  updateElementData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import { MAP_COMMANDS, changeable, idsOf, mapOf, modelOf } from "./commands.ts";
import { TERRAIN, showsTerrain, signalOf } from "./derive.ts";
import { newViewId } from "./fit.ts";
import type { TerrainRequest } from "./make/relief.ts";
import { isHeightsFrom, type HeightsFrom, type MapModel } from "./model.ts";
import { cellWanted, isWorth } from "./tiles/level.ts";
import { KeptTiles } from "./tiles/kept.ts";
import { MAPTERHORN } from "./tiles/service.ts";
import { mapLabel } from "./view.ts";
import { mapMaker } from "./workshop.ts";

/**
 * Where a map's heights stand: it shows none; they are the program's own; what is made of
 * fetched ones is on its way; it is there; or they are not here for what the map shows now.
 */
export type HeightsState = "off" | "own" | "making" | "fetched" | "gone";

export function heightsState(
  model: Pick<
    MapModel,
    "theme" | "layers" | "heightsFrom" | "view" | (typeof TERRAIN)[number]
  >,
): HeightsState {
  const layers = TERRAIN.filter((layer) => showsTerrain(model, layer));
  if (layers.length === 0) return "off";
  if (model.heightsFrom === null) return "own";
  const { view, heightsFrom } = model;
  const made = layers.map((layer) => model[layer]);
  if (made.some((one) => one?.for !== view.id || one.fetch !== heightsFrom.id))
    return "making";
  const missing = made.find((one) => one?.cell === undefined);
  if (missing == null) return "fetched";
  // A map of half the world does without them.
  return isWorth(cellWanted(view, missing.aspect)) ? "gone" : "own";
}

/** How long a cell of the heights a map shows is, in degrees; null for the program's own. */
export function cellNow(model: Pick<MapModel, "relief" | "heights">): number | null {
  const cells = TERRAIN.flatMap((layer) => model[layer]?.cell ?? []);
  return cells.length === 0 ? null : Math.max(...cells);
}

/** What is asked of the maker of maps for a map; null for one without a size. */
export function heightsRequest(
  ctx: CommandContext,
  id: ElementId,
): TerrainRequest | null {
  const box = ctx.services.scene.placement(id);
  if (box === null || !(box.w > 0) || !(box.h > 0)) return null;
  return { view: modelOf(ctx, id).view, aspect: box.h / box.w };
}

/** Run by the panel's button, which says what is fetched from whom. */
const fetchFiner = defineCommand<unknown, boolean>({
  name: "fetch-heights",
  label: mapLabel("heights.fetch"),
  quick: true,
  // Nothing else may run it: the user has to have read what the panel says.
  internal: true,
  // `use-heights` is the undo step.
  undoable: false,
  enabled(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    return found !== null && changeable(ctx, found.id) && !ctx.services.imports.running();
  },
  execute(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    if (found === null) return false;
    const { id } = found;
    const { imports, notices } = ctx.services;
    const request = heightsRequest(ctx, id);
    if (request === null) return false;
    return imports.start({
      async read({ cancellation, progress }) {
        const problem = await mapMaker()
          .fetchHeights(request, signalOf(cancellation), (done, all) =>
            progress(all === 0 ? undefined : done / all),
          )
          .catch((error: unknown) => {
            throwIfCancelled(cancellation);
            throw error;
          });
        if (problem !== null) {
          notices.show(mapLabel(`heights.problem.${problem}`), { name: MAPTERHORN.name });
          return { command: null, notices: [] };
        }
        const heightsFrom: HeightsFrom = { service: MAPTERHORN.id, id: newViewId() };
        return {
          command: MAP_COMMANDS.useHeights,
          args: { id, heightsFrom },
          notices: [],
        };
      },
    });
  },
});

interface UseHeightsArgs {
  readonly id: ElementId;
  /** Null: the program's own. */
  readonly heightsFrom: HeightsFrom | null;
}

function isUse(ctx: CommandContext, args: unknown): args is UseHeightsArgs {
  if (args === null || typeof args !== "object") return false;
  const { id, heightsFrom } = args as Partial<UseHeightsArgs>;
  return (
    typeof id === "string" &&
    changeable(ctx, id) &&
    (heightsFrom === null || isHeightsFrom(heightsFrom))
  );
}

/** A map gets its heights from somewhere else, as one undo step. */
const useHeights = defineCommand<unknown, void>({
  name: "use-heights",
  label: mapLabel("heights.fetch"),
  undoLabel: mapLabel("heights.step"),
  quick: true,
  internal: true,
  enabled: isUse,
  execute(ctx, args) {
    const { id, heightsFrom } = args as UseHeightsArgs;
    updateElementData(ctx, id, { heightsFrom: heightsFrom as unknown as Json } as never);
  },
});

/** The heights that have been fetched and are kept on this machine, for the settings. */
export const fetchedHeights = {
  name: MAPTERHORN.name,
  size: (): Promise<number> => new KeptTiles(MAPTERHORN).size(),
  // By the maker of maps, which has some of them in memory as well.
  remove: (): Promise<void> => mapMaker().forgetHeights(),
};

export const heightCommands = [fetchFiner, useHeights];
