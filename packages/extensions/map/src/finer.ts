// SPDX-License-Identifier: GPL-3.0-or-later

// Finer data for one map than comes with the program, when the user asks for it: the
// details of a small area (docs/adr/0089-details-for-a-map.md) and finer heights
// (docs/adr/0088-finer-heights.md). The panel says what will be fetched, from whom and
// what they get to see (FinerData.svelte); `fetch-finer` fetches it, as work the editor
// shows the progress of and can cancel; and `use-finer` is the one undo step: the map
// says where its data is from, and the editor has it made anew from what is here
// (derive.ts). Nothing on the map changes before all of it has come.

import type { ElementId, Json } from "@galatsa/core";
import {
  defineCommand,
  throwIfCancelled,
  updateElementData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import { MAP_COMMANDS, changeable, idsOf, mapOf, modelOf } from "./commands.ts";
import { isSmallArea } from "./cut.ts";
import { TERRAIN, showsTerrain, signalOf, terrainOf } from "./derive.ts";
import { newViewId } from "./fit.ts";
import type { FinerRequest, FinerWanted } from "./make/worker.ts";
import { isFetchedFrom, type FetchedFrom, type MapModel } from "./model.ts";
import { cellWanted, detailLevel, isWorth } from "./tiles/level.ts";
import { KeptTiles } from "./tiles/kept.ts";
import { MAPTERHORN, OPENFREEMAP } from "./tiles/service.ts";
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
    "theme" | "layers" | "heightsFrom" | "detailsFrom" | "view" | (typeof TERRAIN)[number]
  >,
): HeightsState {
  const layers = TERRAIN.filter((layer) => showsTerrain(model, layer));
  if (layers.length === 0) return "off";
  if (model.heightsFrom === null) return "own";
  const { view } = model;
  const made = layers.map((layer) => model[layer]);
  if (made.some((one) => one?.for !== view.id || one.fetch !== terrainOf(model)))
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

/**
 * Where a map's details stand, as its heights; "off" where it shows more than they are
 * for, and "fewer" where they were fetched for a larger area than it shows now.
 */
export type DetailsState = HeightsState | "fewer";

export function detailsState({
  view,
  cut,
  detailsFrom,
}: Pick<MapModel, "view" | "cut" | "detailsFrom">): DetailsState {
  if (!isSmallArea(view)) return "off";
  if (detailsFrom === null) return "own";
  if (cut?.for !== view.id || cut.fetch !== detailsFrom.id) return "making";
  if (cut.level === undefined) return "gone";
  return cut.level < detailLevel(view) ? "fewer" : "fetched";
}

/** What is to be fetched, as the command is told it. */
function wantedIn(args: unknown): FinerWanted {
  const { details, heights } = (args ?? {}) as Partial<FinerWanted>;
  return { details: details === true, heights: heights === true };
}

/** What is asked of the maker of maps for a map; null for one without a size. */
export function finerRequest(
  ctx: CommandContext,
  id: ElementId,
  wanted: FinerWanted,
): FinerRequest | null {
  const box = ctx.services.scene.placement(id);
  if (box === null || !(box.w > 0) || !(box.h > 0)) return null;
  return { view: modelOf(ctx, id).view, aspect: box.h / box.w, wanted };
}

const nameOf = (service: string): string =>
  [MAPTERHORN, OPENFREEMAP].find(({ id }) => id === service)?.name ?? service;

/** Run by the panel's button, which says what is fetched from whom. */
const fetchFiner = defineCommand<unknown, boolean>({
  name: "fetch-finer",
  label: mapLabel("details.fetch"),
  quick: true,
  // Nothing else may run it: the user has to have read what the panel says.
  internal: true,
  // `use-finer` is the undo step.
  undoable: false,
  enabled(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    const { details, heights } = wantedIn(args);
    return (
      found !== null &&
      (details || heights) &&
      changeable(ctx, found.id) &&
      !ctx.services.imports.running()
    );
  },
  execute(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    if (found === null) return false;
    const { id } = found;
    const { imports, notices } = ctx.services;
    const wanted = wantedIn(args);
    const request = finerRequest(ctx, id, wanted);
    if (request === null) return false;
    return imports.start({
      async read({ cancellation, progress }) {
        const failure = await mapMaker()
          .fetchFiner(request, signalOf(cancellation), (done, all) =>
            progress(all === 0 ? undefined : done / all),
          )
          .catch((error: unknown) => {
            throwIfCancelled(cancellation);
            throw error;
          });
        if (failure !== null) {
          const { service, why } = failure;
          notices.show(mapLabel(`finer.problem.${why}`), {
            name: nameOf(service),
            // Some block it without being told to by whoever reads this.
            host: service === OPENFREEMAP.id ? OPENFREEMAP.host : MAPTERHORN.host,
          });
          return { command: null, notices: [] };
        }
        const from = ({ id: service }: { readonly id: string }): FetchedFrom => ({
          service,
          id: newViewId(),
        });
        const use: UseFinerArgs = {
          id,
          ...(wanted.details ? { detailsFrom: from(OPENFREEMAP) } : {}),
          ...(wanted.heights ? { heightsFrom: from(MAPTERHORN) } : {}),
        };
        return { command: MAP_COMMANDS.useFiner, args: use, notices: [] };
      },
    });
  },
});

export interface UseFinerArgs {
  readonly id: ElementId;
  /** Null: the program's own data; missing: as it is. */
  readonly detailsFrom?: FetchedFrom | null;
  readonly heightsFrom?: FetchedFrom | null;
}

function isUse(ctx: CommandContext, args: unknown): args is UseFinerArgs {
  if (args === null || typeof args !== "object") return false;
  const { id, detailsFrom, heightsFrom } = args as Partial<UseFinerArgs>;
  const all = [detailsFrom, heightsFrom].filter((from) => from !== undefined);
  return (
    typeof id === "string" &&
    changeable(ctx, id) &&
    all.length > 0 &&
    all.every((from) => from === null || isFetchedFrom(from))
  );
}

/** A map gets its data from somewhere else, as one undo step. */
const useFiner = defineCommand<unknown, void>({
  name: "use-finer",
  label: mapLabel("details.fetch"),
  undoLabel: mapLabel("details.step"),
  quick: true,
  internal: true,
  enabled: isUse,
  execute(ctx, args) {
    const { id, detailsFrom, heightsFrom } = args as UseFinerArgs;
    updateElementData(ctx, id, {
      ...(detailsFrom === undefined
        ? {}
        : { detailsFrom: detailsFrom as unknown as Json }),
      ...(heightsFrom === undefined
        ? {}
        : { heightsFrom: heightsFrom as unknown as Json }),
    } as never);
  },
});

/** What has been fetched from each service and is kept on this machine, for the settings. */
export const fetchedMapData = [OPENFREEMAP, MAPTERHORN].map((service) => ({
  name: service.name,
  size: (): Promise<number> => new KeptTiles(service).size(),
  // By the maker of maps, which has some of it in memory as well.
  remove: (): Promise<void> => mapMaker().forgetFetched(service.id),
}));

export const finerCommands = [fetchFiner, useFiner];
