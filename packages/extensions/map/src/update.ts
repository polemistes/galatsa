// SPDX-License-Identifier: GPL-3.0-or-later

// Newer or finer data for a map that is there
// (docs/adr/0081-map-data-in-the-editions.md). A map keeps the data it was made
// of, whatever data the program has got since, so that it does not change by
// itself. "Update the map data" makes it anew of what there is now: the same
// view with another id, so that the editor has its data, its relief and its
// height bands made as for a view that was chosen (derive.ts). All the user has
// chosen for the map is by ids that last, and is not touched.
//
// The new data is made before the map is: a map is never given anything coarser
// than it has, and one whose data cannot be had is left as it is.

import type { ElementId } from "@galatsa/core";
import { isOlderData } from "@galatsa/map-data";
import {
  defineCommand,
  throwIfCancelled,
  updateElementData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import { MAP_COMMANDS, changeable, idsOf, mapOf, modelOf, sameView } from "./commands.ts";
import { coarserText } from "./coarser.ts";
import { cutDecoder, type MapCut } from "./cut.ts";
import { cutLanguages, signalOf } from "./derive.ts";
import { newViewId } from "./fit.ts";
import { isView, type MapModel, type MapView } from "./model.ts";
import { mapLabel } from "./view.ts";
import { shelvedCut } from "./workshop.ts";

/**
 * Why a map can get better data: some of it was made of the coarse data for want
 * of the fine, or all of it of an older data set. Null: it has the best there is.
 */
export function outdated(
  { cut, relief, heights }: Pick<MapModel, "cut" | "relief" | "heights">,
  data: Pick<MapCut, "data"> | null,
): "coarse" | "older" | null {
  // The details the user has fetched are not to be lost for this: they may not be here
  // (docs/adr/0089-details-for-a-map.md).
  if (cut?.level !== undefined) return null;
  if ([cut, relief, heights].some((made) => made?.coarse === true)) return "coarse";
  return data !== null && isOlderData(data.data) ? "older" : null;
}

/** Why the map with an id can get better data; null too while its data is not read yet. */
function outdatedMap(ctx: CommandContext, id: ElementId): ReturnType<typeof outdated> {
  const model = modelOf(ctx, id);
  if (model.cut === null) return null;
  const read = ctx.services.decoded.get(model.cut.asset, cutDecoder);
  return outdated(model, read.state === "ready" ? read.value : null);
}

interface RenewArgs {
  readonly id: ElementId;
  /** The view the data was made for: the map's own, with a new id. */
  readonly view: MapView;
}

function isRenewal(ctx: CommandContext, args: unknown): args is RenewArgs {
  if (args === null || typeof args !== "object") return false;
  const { id, view } = args as Partial<RenewArgs>;
  return (
    typeof id === "string" &&
    isView(view) &&
    changeable(ctx, id) &&
    // Another view was chosen meanwhile: that one gets the data there is now.
    sameView(view, modelOf(ctx, id).view)
  );
}

/** The map gets its data anew, as one undo step. */
const renewData = defineCommand<unknown, void>({
  name: "renew-data",
  label: mapLabel("update"),
  undoLabel: mapLabel("update.step"),
  quick: true,
  internal: true,
  enabled: isRenewal,
  execute(ctx, args) {
    const { id, view } = args as RenewArgs;
    updateElementData(ctx, id, { view } as never);
  },
});

/** What the user asks for: makes the data, and gives it to the map if it is better. */
const updateData = defineCommand<unknown, boolean>({
  name: "update-data",
  label: mapLabel("update"),
  quick: true,
  selectionMenu: { group: "map" },
  // `renew-data` is the undo step.
  undoable: false,
  visible(ctx) {
    const found = mapOf(ctx, ctx.services.selection.get());
    if (found === null) return false;
    const why = outdatedMap(ctx, found.id);
    // Coarse data is something that is missing; that there is newer is for
    // those who look for it.
    return why === "coarse" || (why === "older" && ctx.mode === "advanced");
  },
  enabled(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    return (
      found !== null &&
      changeable(ctx, found.id) &&
      outdatedMap(ctx, found.id) !== null &&
      !ctx.services.imports.running()
    );
  },
  execute(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    if (found === null) return false;
    const { id } = found;
    const { services } = ctx;
    const model = modelOf(ctx, id);
    const box = services.scene.placement(id);
    if (box === null || !(box.w > 0) || !(box.h > 0)) return false;
    const view: MapView = { ...model.view, id: newViewId() };
    // The very shape its data was made for, where it is the box's still: the
    // data that is made now is then found again for the map (workshop.ts).
    const aspect = box.h / box.w;
    const languages = cutLanguages(model.language);
    return services.imports.start({
      async read({ cancellation }) {
        const { coarser } = await shelvedCut(
          { view, aspect, languages },
          signalOf(cancellation),
        ).catch((error: unknown) => {
          throwIfCancelled(cancellation);
          throw error;
        });
        if (coarser !== false) {
          const { message, values } = coarserText(
            (key) => services.language.t(key),
            "update.coarser",
            coarser,
          );
          services.notices.show(message, values);
          return { command: null, notices: [] };
        }
        return {
          command: MAP_COMMANDS.renewData,
          args: { id, view } satisfies RenewArgs,
          notices: [],
        };
      },
    });
  },
});

export const updateCommands = [updateData, renewData];
