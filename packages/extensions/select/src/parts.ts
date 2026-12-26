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
