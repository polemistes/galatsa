// SPDX-License-Identifier: GPL-3.0-or-later

// The two handles of a place that is selected alone
// (docs/adr/0082-places-and-pins.md): one on its name, which is dragged round the
// symbol, and one on the symbol, which is made larger about its middle, so that the
// place stays where it is on Earth.

import { Resolver, type ElementId, type Point } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type { ElementBox } from "@galatsa/extension-api";
import type {
  ElementHandles,
  HandleDrag,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { pointIn } from "@galatsa/extension-select";
import { MAP_COMMANDS } from "./commands.ts";
import {
  MAX_MOVE,
  nameText,
  namePlace,
  seenPlace,
  sideNear,
  type PlaceModel,
} from "./place.ts";

/** A name let go this near a side of the symbol, in screen pixels, stands there. */
const SNAP = 8;
/** The smallest a symbol is dragged to, in screen pixels. */
const SMALLEST = 3;

/**
 * Where the handle of the name is, with the place in its own size: at the end of the
 * letters that is away from the symbol.
 */
function nameHandle(model: PlaceModel, box: ElementBox): Point {
  const { letters } = namePlace(model, box);
  const from = { x: box.w / 2, y: box.h / 2 };
  const middle = { x: letters.x + letters.w / 2, y: letters.y + letters.h / 2 };
  const isBeside = letters.x > from.x || letters.x + letters.w < from.x;
  if (isBeside)
    return {
      x: middle.x > from.x ? letters.x + letters.w : letters.x,
      y: middle.y,
    };
  return { x: middle.x, y: middle.y > from.y ? letters.y + letters.h : letters.y };
}

export function placeHandles(model: PlaceModel, box: ElementBox): ElementHandles {
  const hasName = model.side !== "none" && nameText(model) !== "";
  // Clear of the symbol, which is dragged to move the place, and away from the name.
  const away = box.h / 2 + model.look.fontSize;
  const under = {
    x: box.w / 2,
    y: box.h / 2 + (model.side.startsWith("s") ? -away : away),
  };
  const { point } = seenPlace(model, box);
  return {
    points: (hasName ? [under, nameHandle(model, box)] : [under]).map(point),
    drag: (session, id, index, event) =>
      index === 0
        ? dragSize(session, id, model, box, event)
        : dragName(session, id, model, box, event),
  };
}

const pixelOf = (session: ToolSession): number => {
  const { zoom } = session.environment().services.camera.get();
  return zoom > 0 && Number.isFinite(zoom) ? 1 / zoom : 1;
};

function dragName(
  session: ToolSession,
  id: ElementId,
  model: PlaceModel,
  box: ElementBox,
  start: ToolPointerEvent,
): HandleDrag {
  const { scene } = session.environment().services;
  const space = scene.placement(id)?.parent ?? null;
  const from = pointIn(scene, start, space);
  const { letters } = namePlace(model, box);
  const { times } = seenPlace(model, box);
  const size = model.look.fontSize;
  const gesture = session.gesture();
  let to = { side: model.side, move: model.move };
  const follow = (event: ToolPointerEvent): void => {
    const now = pointIn(scene, event, space);
    const found = sideNear(model, box, {
      x: letters.x + letters.w / 2 + (now.x - from.x) / times,
      y: letters.y + letters.h / 2 + (now.y - from.y) / times,
    });
    const far = Math.hypot(...found.move) * size * times;
    const isFree = event.modifiers.mod || far > SNAP * pixelOf(session);
    const held = (n: number): number =>
      Math.round(Math.max(-MAX_MOVE, Math.min(MAX_MOVE, n)) * 1e4) / 1e4 + 0;
    to = {
      side: found.side,
      move: isFree ? [held(found.move[0]), held(found.move[1])] : [0, 0],
    };
    gesture.preview({ [id]: { data: { side: to.side, move: [...to.move] } } });
  };
  return {
    move: follow,
    end(event) {
      follow(event);
      gesture.commit(MAP_COMMANDS.putName, { id, ...to });
    },
    cancel: () => gesture.cancel(),
  };
}

function dragSize(
  session: ToolSession,
  id: ElementId,
  model: PlaceModel,
  box: ElementBox,
  start: ToolPointerEvent,
): HandleDrag {
  const { doc, services } = session.environment();
  const { hold } = model;
  const { times } = seenPlace(model, box);
  const { scene } = services;
  const at = scene.placement(id);
  const gesture = session.gesture();
  if (at === null)
    return { move() {}, end: () => gesture.cancel(), cancel: () => gesture.cancel() };
  const middle = { x: at.x + at.w / 2, y: at.y + at.h / 2 };
  const reach = (event: ToolPointerEvent): number => {
    const point = pointIn(scene, event, at.parent);
    return Math.hypot(point.x - middle.x, point.y - middle.y);
  };
  const from = Math.max(reach(start), Number.MIN_VALUE);
  let size = { w: at.w, h: at.h };
  const follow = (event: ToolPointerEvent): void => {
    const least = (SMALLEST * pixelOf(session)) / (Math.max(at.w, at.h) * times);
    const factor = Math.max(least, reach(event) / from);
    size = { w: at.w * factor, h: at.h * factor };
    const { w, h } = size;
    gesture.preview({
      [id]: {
        x: middle.x - w / 2,
        y: middle.y - h / 2,
        w,
        h,
        // One that keeps its size on the screen gets another there.
        ...(hold === null ? {} : { data: { hold: hold * factor } }),
      },
    });
  };
  return {
    move: follow,
    end(event) {
      follow(event);
      const { w, h } = size;
      // The command takes the corner in the container the user sees it in.
      const r = new Resolver(yLookup(doc));
      const by = r.offset(r.parentOf(id), r.logicalParentOf(id));
      const corner = { x: middle.x - w / 2 + by.x, y: middle.y - h / 2 + by.y };
      gesture.commit(BASICS.resize, { id, w, h, ...corner });
    },
    cancel: () => gesture.cancel(),
  };
}
