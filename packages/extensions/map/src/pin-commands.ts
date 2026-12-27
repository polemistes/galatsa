// SPDX-License-Identifier: GPL-3.0-or-later

// "Loosen from the map" and "Fasten to the map" (docs/adr/0082-places-and-pins.md):
// a title or a legend stays where it is in the frame when the map shows something
// else. What is loosened is each thing in a group, and in a frame that draws
// nothing, with the frame.

import type { ElementId } from "@galatsa/core";
import { edit, setExt } from "@galatsa/core/ydoc";
import {
  defineCommand,
  type CommandContext,
  type ElementsThen,
} from "@galatsa/extension-api/editing";
import { idsOf } from "./commands.ts";
import { elementsNow, liesIn, pinOn } from "./on-map.ts";
import { PIN_SLOT, writePin } from "./pin.ts";
import { mapLabel } from "./view.ts";

/** What of some elements lies on a map, loosened from it (`isLoose`) or not. */
function onMaps(state: ElementsThen, ids: unknown, isLoose: boolean): ElementId[] {
  if (!Array.isArray(ids)) return [];
  const found = new Set((ids as ElementId[]).flatMap((id) => liesIn(state, id)));
  return [...found].filter((id) => {
    const form = pinOn(state, id)?.form;
    return (form === "off" || form === "away") === isLoose;
  });
}

function pinCommand(name: "loosen" | "fasten", isLoose: boolean) {
  const among = (ctx: CommandContext, ids: unknown): ElementId[] =>
    onMaps(elementsNow(ctx), ids, isLoose);
  return defineCommand<unknown, void>({
    name,
    label: mapLabel(name),
    description: mapLabel(`${name}.description`),
    undoLabel: mapLabel(`${name}.step`),
    quick: true,
    search: true,
    selectionMenu: { group: "map" },
    visible: (ctx) => among(ctx, ctx.services.selection.get()).length > 0,
    enabled: (ctx, args) => among(ctx, idsOf(args)).length > 0,
    execute(ctx, args) {
      const ids = among(ctx, idsOf(args));
      // Without a pin, it is pinned where it is when the command is done (follow.ts).
      const pin = isLoose ? null : writePin({ form: "off" });
      edit(ctx.doc, () => {
        for (const id of ids) setExt(ctx.doc, id, PIN_SLOT, pin);
      });
    },
  });
}

export const pinCommands = [pinCommand("loosen", false), pinCommand("fasten", true)];
