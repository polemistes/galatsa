// SPDX-License-Identifier: GPL-3.0-or-later

// Which map the user worked with last: a new map of the same presentation gets
// its colour set, and the borders it follows
// (docs/adr/0078-layers-colours-and-disputed-areas.md).

import { Resolver, type ElementId } from "@galatsa/core";
import { roots, yLookup } from "@galatsa/core/ydoc";
import { readData, type CommandContext } from "@galatsa/extension-api/editing";
import type * as Y from "yjs";
import { MAP_TYPE, readMap, type MapModel } from "./model.ts";

const lastMaps = new WeakMap<Y.Doc, ElementId>();

/** Remembers which map the user worked with last. */
export function noteMap(doc: Y.Doc, id: ElementId): void {
  lastMaps.set(doc, id);
}

/** The map a new one follows: the one worked with last here, or the last there is. */
export function mapBefore(ctx: Pick<CommandContext, "doc">): MapModel | null {
  const r = new Resolver(yLookup(ctx.doc));
  const isMap = (id: ElementId | undefined): id is ElementId =>
    id !== undefined && r.get(id)?.type === MAP_TYPE && !r.isGone(id);
  const noted = lastMaps.get(ctx.doc);
  const id = isMap(noted)
    ? noted
    : [...roots(ctx.doc).elements.keys()].filter(isMap).at(-1);
  return id === undefined ? null : readMap(readData(ctx, id), () => {});
}
