// SPDX-License-Identifier: GPL-3.0-or-later

// The tool that picks countries, disputed areas and provinces of the selected
// map (docs/adr/0078-layers-colours-and-disputed-areas.md), for giving them
// colours: every click picks one, with Shift one more, a drag all it passes, and
// what lies on the map is not in the way. The selection tool does it with a
// click on a map that is selected already; here the map stays where it is.

import type {
  PartPicking,
  PickableElement,
  ToolDefinition,
  ToolPointerEvent,
} from "@galatsa/extension-api/editing";
import { pickPart } from "@galatsa/extension-api/editing";
import {
  CLICK_SLOP,
  drawParts,
  drawPicked,
  dropPicked,
  partUnder,
  removePicked,
  selectedPickable,
} from "@galatsa/extension-select";
import { areaPicking } from "./areas.ts";
import { MAP_COMMANDS } from "./commands.ts";
import { mapLabel } from "./view.ts";

export const areasTool: ToolDefinition = {
  name: "areas",
  label: mapLabel("areas.tool"),
  quick: true,
  unlisted: true,
  cursor: "pointer",
  commands: [MAP_COMMANDS.removeParts],
  start(session) {
    /** The press, and whether it has become a drag that picks what it passes. */
    let press: { readonly start: ToolPointerEvent; sweeps: boolean } | null = null;
    /** The area under the pointer, shown before it is picked. */
    let under: string | null = null;
    /** The names are not in the way: a country's is where most click on it. */
    const areaUnder = (element: PickableElement, event: ToolPointerEvent) =>
      partUnder(
        session,
        { ...element, picking: areaPicking as PartPicking<unknown> },
        event,
      );
    const pick = (event: ToolPointerEvent, how: "alone" | "more" | "add"): void => {
      const element = selectedPickable(session);
      if (element === null) return;
      const env = { ...session.environment(), extensions: session.extensions };
      const part = areaUnder(element, event);
      const isPicked = part !== null && env.services.parts.get()?.parts?.includes(part);
      // A drag is over countries; the lakes in them are clicked.
      if (how === "add" && (part === null || isPicked || part.startsWith("l:"))) return;
      pickPart(env, element, part, how !== "alone");
    };
    const isOnMap = (event: ToolPointerEvent): boolean => {
      const element = selectedPickable(session);
      if (element === null) return false;
      const { scene } = session.environment().services;
      const bounds = scene.bounds(element.id);
      if (bounds === null) return false;
      const { x, y } = event.world;
      return (
        x >= bounds.x &&
        y >= bounds.y &&
        x <= bounds.x + bounds.w &&
        y <= bounds.y + bounds.h
      );
    };
    const hover = (event: ToolPointerEvent): void => {
      const element = isOnMap(event) ? selectedPickable(session) : null;
      const part = element === null ? null : areaUnder(element, event);
      session.setCursor(element === null ? "default" : "pointer");
      if (part === under) return;
      under = part;
      session.requestOverlay();
    };
    return {
      pointerDown(event) {
        if (event.button !== 0) return;
        if (!isOnMap(event)) {
          session.done();
          return;
        }
        press = { start: event, sweeps: false };
      },
      pointerMove(event) {
        hover(event);
        if (press === null) return;
        const { start } = press;
        const far = Math.hypot(
          event.screen.x - start.screen.x,
          event.screen.y - start.screen.y,
        );
        if (!press.sweeps && far <= CLICK_SLOP) return;
        if (!press.sweeps) {
          press.sweeps = true;
          pick(start, start.modifiers.shift ? "add" : "alone");
        }
        pick(event, "add");
      },
      pointerUp(event) {
        if (press !== null && !press.sweeps)
          pick(press.start, event.modifiers.shift ? "more" : "alone");
        press = null;
      },
      pointerCancel() {
        press = null;
      },
      keyDown({ key }) {
        if (key === "Escape") {
          if (!dropPicked(session)) session.done();
          return true;
        }
        if (key === "Enter") {
          session.done();
          return true;
        }
        if (key === "Delete" || key === "Backspace") {
          removePicked(session);
          return true;
        }
        return false;
      },
      // Every press on the map is the tool's: a double click makes no text there.
      ownsPress: () => true,
      drawOverlay(ctx, inSpace) {
        const element = under === null ? null : selectedPickable(session);
        if (element !== null)
          ctx.withOpacity(0.5, () => drawParts(session, ctx, inSpace, element, [under!]));
        drawPicked(session, ctx, inSpace);
      },
      stop() {
        press = null;
        under = null;
      },
    };
  },
};
