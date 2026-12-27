// SPDX-License-Identifier: GPL-3.0-or-later

// The tool that puts places on a map (docs/adr/0082-places-and-pins.md): a click
// makes one there, and its name is written at once. A town is found by its name in
// the panel over the canvas (PlacePanel.svelte), which puts it where it is. On an
// image, or on the canvas, a click makes one as well: it is then an element as
// others are.

import type { ElementId } from "@galatsa/core";
import type { ToolDefinition } from "@galatsa/extension-api/editing";
import { drawingParent, pointIn } from "@galatsa/extension-select";
import { MAP_COMMANDS } from "./commands.ts";
import type { InsertPlaceArgs } from "./place-commands.ts";
import { mapLabel } from "./view.ts";

/** A letter typed on the canvas begins a search in the panel. */
let typed: ((text: string) => void) | null = null;

/** The panel's field takes what is typed on the canvas. */
export function onPlaceTyped(listener: (text: string) => void): () => void {
  typed = listener;
  return () => {
    if (typed === listener) typed = null;
  };
}

export const placeTool: ToolDefinition = {
  name: "place",
  label: mapLabel("place.tool"),
  description: mapLabel("place.tool.description"),
  icon: "map-place",
  shortcuts: ["s"],
  quick: true,
  group: "insert",
  insert: true,
  cursor: "crosshair",
  commands: [MAP_COMMANDS.insertPlace],
  start(session) {
    let isDown = false;
    return {
      pointerDown(event) {
        isDown = event.button === 0;
      },
      // Where it is let go, so that a hand that slips a little is not wrong.
      pointerUp(event) {
        if (!isDown) return;
        isDown = false;
        const { doc, services } = session.environment();
        const parent = drawingParent(doc, services, event);
        const { x, y } = pointIn(services.scene, event, parent);
        const args: InsertPlaceArgs = { x, y, parent };
        const made = session.run<ElementId>(MAP_COMMANDS.insertPlace, args);
        if (made.ok) session.editText(made.value);
        session.done();
      },
      pointerCancel() {
        isDown = false;
      },
      keyDown({ key, modifiers }) {
        if (key === "Escape") {
          session.done();
          return true;
        }
        const { mod, ctrl, meta, alt } = modifiers;
        if (mod || ctrl || meta || alt || typed === null) return false;
        if ([...key].length !== 1 || !/[\p{Letter}\p{Number}]/u.test(key)) return false;
        typed(key);
        return true;
      },
      // A quick second click is a click, not one that opens what is there.
      ownsPress: () => true,
    };
  },
};
