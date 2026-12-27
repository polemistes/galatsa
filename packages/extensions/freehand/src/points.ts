// SPDX-License-Identifier: GPL-3.0-or-later

// The points a stroke is drawn through, for what moves each of them by itself:
// what is drawn on a map follows the world when the map shows another part of it
// (docs/adr/0082-places-and-pins.md).

import type { ElementData } from "@galatsa/core";
import { intoBox, outOfBox, type ElementPoints } from "@galatsa/extension-api/editing";
import { POINT_VALUES, isPoints, type StrokeModel } from "./model.ts";

export const strokePoints: ElementPoints<StrokeModel> = {
  at({ points }, place, data) {
    // Points a later version wrote more of are left as they are.
    if (!isPoints(data["points"])) return null;
    const run = [];
    for (let i = 0; i < points.length; i += POINT_VALUES)
      run.push(
        outOfBox(place, { x: points[i]! * place.w, y: points[i + 1]! * place.h }),
      );
    return { form: "runs", runs: [run] };
  },
  moveTo({ points }, place, runs) {
    // The room between the points and the edge of the box is the ink's: it stays.
    const [left, right] = room(points, 0, place.w);
    const [top, bottom] = room(points, 1, place.h);
    const local = runs[0]!.map((point) => intoBox(place, point));
    const [x0, x1] = spanOf(local.map(({ x }) => x));
    const [y0, y1] = spanOf(local.map(({ y }) => y));
    const w = x1 - x0 + left + right;
    const h = y1 - y0 + top + bottom;
    if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) return null;
    const out = local.flatMap(({ x, y }, i) => [
      (x - x0 + left) / w,
      (y - y0 + top) / h,
      points[i * POINT_VALUES + 2]!,
    ]);
    // The new box's middle, from the old box's corner, wherever that is turned to.
    const middle = outOfBox(place, { x: x0 - left + w / 2, y: y0 - top + h / 2 });
    return {
      place: { x: middle.x - w / 2, y: middle.y - h / 2, w, h, rot: place.rot },
      data: { points: out } as ElementData,
    };
  },
};

/** The least and the largest of some numbers. */
function spanOf(values: readonly number[]): [least: number, largest: number] {
  let [least, largest] = [Infinity, -Infinity];
  for (const value of values) {
    least = Math.min(least, value);
    largest = Math.max(largest, value);
  }
  return [least, largest];
}

/** How far the points are from the two edges of a box `size` long, along x (0) or y (1). */
function room(points: readonly number[], axis: 0 | 1, size: number): [number, number] {
  const [least, largest] = spanOf(points.filter((_, i) => i % POINT_VALUES === axis));
  return [Math.max(0, least * size), Math.max(0, (1 - largest) * size)];
}
