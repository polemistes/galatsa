// SPDX-License-Identifier: GPL-3.0-or-later

// Which area a town lies in, and which box to show when somebody looks for something.

import { type Box, boxOf, joinBoxes } from "./boxes.ts";
import { Points, STEPS, toSteps, wrap } from "./grid.ts";
import { areaOfLabel, type Land } from "./land.ts";
import type { Feature } from "./natural-earth.ts";
import { squareKilometres } from "./thin.ts";
import {
  insideRing,
  type PolygonRefs,
  polygonsOf,
  ringMeasure,
  ringPoints,
} from "./topology.ts";

/** A place in steps. */
export type Place = readonly [x: number, y: number];

/** How far off the coast a town may lie: about 60 km. */
const OFF_THE_COAST = 15_000;

/** Finds the area a town lies in, or the nearest one for a town just off the coast. */
export class AreaFinder {
  readonly #land: Land;
  readonly #polygons: {
    readonly area: number;
    readonly rings: readonly (readonly number[])[];
    readonly box: Box;
  }[] = [];

  constructor(land: Land) {
    this.#land = land;
    for (const [area, polygons] of polygonsOf(land.points, land.arcs, areaOfLabel)) {
      for (const polygon of polygons) {
        const rings = polygon.map((ring) => ringPoints(land.arcs, ring));
        this.#polygons.push({ area, rings, box: boxOf(land.points, rings[0]!) });
      }
    }
  }

  at([x, y]: Place): string | undefined {
    const { points, areas } = this.#land;
    let best: number | undefined;
    let least = OFF_THE_COAST;
    for (const { area, rings, box } of this.#polygons) {
      if (outsideBy([x, y], box) > OFF_THE_COAST) continue;
      // Inside the outer ring and in none of the holes.
      const around = rings.filter((ring) => insideRing(points, ring, x, y));
      if (around.length === 1 && around[0] === rings[0]) return areas[area];
      for (const point of rings[0]!) {
        const distance = Math.hypot(wrap(points.xs[point]! - x), points.ys[point]! - y);
        if (distance < least) {
          least = distance;
          best = area;
        }
      }
    }
    return best === undefined ? undefined : areas[best];
  }
}

function outsideBy([x, y]: Place, box: Box): number {
  const from = (((x - box[0]) % STEPS) + STEPS) % STEPS;
  const besides = from <= box[2] ? 0 : Math.min(from - box[2], STEPS - from);
  return Math.max(besides, box[1] - y, y - (box[1] + box[3]));
}

/** The boxes to show when somebody looks for something by its name. */
export class ViewBoxes {
  readonly #land: Land;
  readonly #polygons: ReadonlyMap<number, readonly PolygonRefs[]>;

  constructor(land: Land) {
    this.#land = land;
    this.#polygons = polygonsOf(land.points, land.arcs, areaOfLabel);
  }

  /**
   * The main part of a country, given with the disputed areas that belong to it: France
   * in Europe, Norway without Svalbard, Ukraine with Crimea.
   */
  ofAreas(ids: readonly string[]): Box {
    const { points, arcs, areas } = this.#land;
    const rings = ids.flatMap((id) => {
      const polygons = this.#polygons.get(areas.indexOf(id));
      if (!polygons) throw new Error(`${id} has no land.`);
      return polygons.map(([outer]) => {
        const ring = ringPoints(arcs, outer!);
        return { box: boxOf(points, ring), size: landSize(points, ring) };
      });
    });
    return mainBox(rings.sort((a, b) => b.size - a.size).map(({ box }) => box));
  }

  /** The whole of something that comes in one or more pieces. */
  of(features: readonly Feature[]): Box {
    const points = new Points(0);
    const boxes: Box[] = [];
    const walk = (list: readonly unknown[]): void => {
      if (Array.isArray((list[0] as unknown[])[0])) {
        for (const inner of list) walk(inner as unknown[]);
        return;
      }
      const line = (list as [number, number][]).map(([x, y]) =>
        points.add(toSteps(x), toSteps(y)),
      );
      boxes.push(boxOf(points, line));
    };
    for (const feature of features) walk(feature.coordinates as unknown[]);
    return joinBoxes(boxes);
  }
}

/** Square kilometres, nearly; without end for what goes round the globe. */
function landSize(points: Points, ring: readonly number[]): number {
  const { area, round } = ringMeasure(points, ring);
  const [, bottom, , height] = boxOf(points, ring);
  return round ? Infinity : squareKilometres(area, bottom + height / 2);
}

/** The box round the first piece and those near it, and those near them. */
export function mainBox(boxes: readonly Box[]): Box {
  let box = boxes[0]!;
  let left = boxes.slice(1);
  for (;;) {
    // 150 km, or a tenth of what there is so far.
    const reach = Math.max(37_500, Math.hypot(box[2], box[3]) / 10);
    const near = left.filter((other) => gap(box, other) <= reach);
    if (near.length === 0) return box;
    left = left.filter((other) => !near.includes(other));
    box = joinBoxes([box, ...near]);
  }
}

function gap(a: Box, b: Box): number {
  const from = (((b[0] - a[0]) % STEPS) + STEPS) % STEPS;
  const x = from <= a[2] ? 0 : Math.max(0, Math.min(from - a[2], STEPS - from - b[2]));
  const y = Math.max(0, b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3]));
  const shrink = Math.cos(((a[1] + a[3] / 2) * 2 * Math.PI) / STEPS);
  return Math.hypot(x * shrink, y);
}
