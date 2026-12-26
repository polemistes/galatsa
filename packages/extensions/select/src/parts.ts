// SPDX-License-Identifier: GPL-3.0-or-later

// Picking parts of an element one by one (`ElementTypeEditing.picking`,
// docs/adr/0078-layers-colours-and-disputed-areas.md): the countries of a map.
// The selection tool picks with a click on what is selected already, as a click
// in an open table goes to its cells; the map's own tool uses the same.

import type { ElementId } from "@galatsa/core";
import {
  partOf,
  pickPart,
  pickableIn,
  pickedParts,
  type DrawContext,
  type PickableElement,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import { contextIn, pointIn } from "./guides.ts";

/** How far from a small part (an island) a press still takes it, in CSS pixels: as for thin lines. */
export const PART_REACH = 8;

function envOf(session: Pick<ToolSession, "environment" | "extensions">) {
  return { ...session.environment(), extensions: session.extensions };
}

/** The element whose parts a press can pick: the one selected, or what fills it. */
export function selectedPickable(
  session: Pick<ToolSession, "environment" | "extensions">,
): PickableElement | null {
  const env = envOf(session);
  const ids = env.services.selection.get();
  return ids.length === 1 ? pickableIn(env, ids[0]!) : null;
}

/** The part of an element that is under the pointer. */
export function partUnder(
  session: Pick<ToolSession, "environment" | "extensions">,
  element: PickableElement,
  event: ToolPointerEvent,
): string | null {
  const env = envOf(session);
  const { scene, camera } = env.services;
  const { zoom } = camera.get();
  return partOf(env, element, pointIn(scene, event, element.space), PART_REACH / zoom);
}

/**
 * Picks the part under the pointer; none where there is none. With `add`, one
 * more beside those picked, or one less.
 */
export function pickUnder(
  session: Pick<ToolSession, "environment" | "extensions">,
  element: PickableElement,
  event: ToolPointerEvent,
  add: boolean,
): void {
  pickPart(envOf(session), element, partUnder(session, element, event), add);
}

/** Lets go of the parts that are picked; false when there are none. */
export function dropPicked(session: Pick<ToolSession, "environment">): boolean {
  const { parts } = session.environment().services;
  if (parts.get()?.parts === undefined) return false;
  parts.set(null);
  return true;
}

/**
 * Delete while parts are picked: what their type does with them, never the
 * element they are in. False when there are none.
 */
export function removePicked(session: ToolSession): boolean {
  const picked = pickedParts(envOf(session));
  if (picked === null) return false;
  const { element, parts } = picked;
  const { remove } = element.picking;
  if (remove !== undefined) session.run(remove, { id: element.id, parts });
  return true;
}

/** The parts that are picked and can be moved by themselves: the names on a map. */
function movable(
  session: Pick<ToolSession, "environment" | "extensions">,
): { readonly element: PickableElement; readonly parts: readonly string[] } | null {
  const picked = pickedParts(envOf(session));
  const move = picked?.element.picking.move;
  if (picked === null || move === undefined) return null;
  const parts = picked.parts.filter((part) => move.can(part));
  return parts.length === 0 ? null : { element: picked.element, parts };
}

/** A drag of the parts that are picked. */
export interface PartDrag {
  /** How far they are moved, shown and not written. */
  to(event: ToolPointerEvent): void;
  end(): void;
  cancel(): void;
}

/** Whether a press here takes hold of parts that are picked and can be moved. */
export function isOnMovable(
  session: Pick<ToolSession, "environment" | "extensions">,
  event: ToolPointerEvent,
): boolean {
  const found = movable(session);
  if (found === null) return false;
  const part = partUnder(session, found.element, event);
  return part !== null && found.parts.includes(part);
}

/** Starts a drag of the parts that are picked, where the press is on one of them. */
export function dragPicked(
  session: ToolSession,
  start: ToolPointerEvent,
): PartDrag | null {
  if (!isOnMovable(session, start)) return null;
  const { element, parts } = movable(session)!;
  const move = element.picking.move!;
  const { services } = session.environment();
  const from = pointIn(services.scene, start, element.space);
  const gesture = session.gesture();
  let by: readonly [number, number] | null = null;
  return {
    to(event) {
      const at = pointIn(services.scene, event, element.space);
      by = [at.x - from.x, at.y - from.y];
      const data = move.preview(element.model, element.box, parts, by, services.decoded);
      if (data !== null) gesture.preview({ [element.id]: { data } });
    },
    end() {
      if (by === null) gesture.cancel();
      else gesture.commit(move.command, { id: element.id, parts, by });
    },
    cancel: () => gesture.cancel(),
  };
}

/** Moves the parts that are picked by a step; false where none can be moved. */
export function nudgePicked(session: ToolSession, dx: number, dy: number): boolean {
  const found = movable(session);
  if (found === null) return false;
  const { element, parts } = found;
  session.run(element.picking.move!.command, { id: element.id, parts, by: [dx, dy] });
  return true;
}

/** Shows which parts are picked. */
export function drawPicked(
  session: Pick<ToolSession, "environment" | "extensions">,
  ctx: DrawContext,
  inSpace: ((space: ElementId | null) => DrawContext) | undefined,
): void {
  const env = envOf(session);
  const picked = pickedParts(env);
  if (picked === null) return;
  const { element, parts } = picked;
  drawParts(session, ctx, inSpace, element, parts);
}

/** Shows some of an element's parts as picked. */
export function drawParts(
  session: Pick<ToolSession, "environment">,
  ctx: DrawContext,
  inSpace: ((space: ElementId | null) => DrawContext) | undefined,
  { picking, model, box, space, x, y }: PickableElement,
  parts: readonly string[],
): void {
  const { scene } = session.environment().services;
  contextIn(ctx, inSpace, scene, space, (c) =>
    c.withOffset(x, y, () => picking.draw(c, model, box, parts)),
  );
}
