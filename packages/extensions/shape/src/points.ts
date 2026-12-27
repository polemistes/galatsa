// SPDX-License-Identifier: GPL-3.0-or-later

// The points a shape is drawn through, for what moves each of them by itself:
// what lies on a map that shows another part of the world
// (docs/adr/0082-places-and-pins.md). A line has its two ends, a free shape and a
// curved arrow all the points they have; any other shape is one thing.

import type { ElementData, Json } from "@galatsa/core";
import {
  intoBox,
  mapDrawnPoint,
  outOfBox,
  type ElementPoints,
} from "@galatsa/extension-api/editing";
import { placeLine } from "./connect.ts";
import { nodesEditable, nodesParam, nodesRewrite } from "./convert.ts";
import { boxToParent, endsOf, fastenings } from "./kinds/ends.ts";
import { NODES_KEY } from "./kinds/path.ts";
import type { KindTable, ShapeModel } from "./model.ts";
import { nodesToLocal, type PathNodes } from "./nodes.ts";

export function shapePoints(table: KindTable): ElementPoints<ShapeModel> {
  return {
    at({ kind: name, params }, place, data) {
      const kind = table.kinds.get(name);
      const ends = kind && endsOf(kind);
      const [first, last] = fastenings(params);
      const fastenedTo =
        ends === undefined
          ? {}
          : { fastenedTo: [first?.el ?? null, last?.el ?? null] as const };
      if (nodesParam(kind) !== undefined) {
        if (!nodesEditable(data, kind)) return null;
        const nodes = nodesToLocal(params[NODES_KEY] as PathNodes, place.w, place.h);
        const runs = nodes.map((run) =>
          run.points.map((point) => mapDrawnPoint(point, (p) => outOfBox(place, p))),
        );
        return { form: "runs", runs, ...fastenedTo };
      }
      if (ends === undefined) return null;
      const points = ends.at(place.w, place.h, params).map((p) => boxToParent(place, p));
      return { form: "ends", runs: [points], ...fastenedTo };
    },
    moveTo({ kind: name, params }, place, runs) {
      const kind = table.kinds.get(name);
      if (kind === undefined) return null;
      if (nodesParam(kind) !== undefined) {
        const nodes = (params[NODES_KEY] as PathNodes).map((run, i) => ({
          ...run,
          points: runs[i]!.map((point) => mapDrawnPoint(point, (p) => intoBox(place, p))),
        }));
        const next = nodesRewrite(nodes, place, kind);
        return next === undefined ? null : { place: next.box, data: next.writes };
      }
      const [a, b] = runs[0]!;
      const { params: writes, ...next } = placeLine(
        kind,
        params,
        place,
        [a!, b!],
        [null, null],
      );
      const changed = Object.entries(writes).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(params[key] as Json),
      );
      return { place: next, data: Object.fromEntries(changed) as ElementData };
    },
  };
}
