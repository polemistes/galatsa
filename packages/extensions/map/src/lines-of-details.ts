// SPDX-License-Identifier: GPL-3.0-or-later

// The lines of a map of fetched details as something to follow
// (docs/adr/0089-details-for-a-map.md): its own, since the world's are so much coarser
// that they lie beside them. They are not placed on the globe again for that: each map
// is a globe of its own to the net of lines (line-net.ts), a part of it that is small
// enough to be flat.

import type { Point, Rect } from "@galatsa/core";
import { GRID, type CutItem, type MapCut } from "./cut.ts";
import { bordersShown, itemsShown, layersOf } from "./draw.ts";
import { LINE_KINDS, WATER, type FlatLines } from "./make/lines.ts";
import type { LineKind } from "./make/source.ts";
import type { MapModel } from "./model.ts";
import type { Geo } from "./pin.ts";
import { themeOf } from "./theme.ts";

/** How many degrees of its own globe the longer side of a map is. */
const LONGEST = 20;

/** From places on a map to its own globe and back, for a map whose height is `aspect` of its width. */
export class OwnGlobe {
  /** How many degrees the map is wide. */
  readonly width: number;
  readonly #aspect: number;

  constructor(aspect: number) {
    this.width = LONGEST / Math.max(1, aspect);
    this.#aspect = aspect;
  }

  /** From widths of the map, across and down. */
  place(x: number, y: number): Geo {
    return [(x - 0.5) * this.width, (this.#aspect / 2 - y) * this.width];
  }

  toGeo({ x, y }: Point, box: Rect): Geo {
    return this.place((x - box.x) / box.w, (y - box.y) / box.w);
  }

  toMap([longitude, latitude]: Geo, box: Rect): Point {
    return {
      x: box.x + (longitude / this.width + 0.5) * box.w,
      y: box.y + (this.#aspect / 2 - latitude / this.width) * box.w,
    };
  }
}

/** Smaller roads are too close to each other: a point would go to one wherever it was put. */
const SMALL_ROADS: readonly (string | undefined)[] = ["street", "track"];

/** The lines a map shows of its own details. */
export function linesOfDetails(model: MapModel, cut: MapCut): FlatLines {
  const look = layersOf(model, themeOf(model.theme));
  const globe = new OwnGlobe(cut.aspect);
  const points: number[] = [];
  const starts: number[] = [0];
  const kinds: number[] = [];
  const waters: number[] = [];
  const add = (items: readonly CutItem[], kind: number, isWater = false): void => {
    for (const { parts } of items) {
      const water = isWater ? waters.length + 1 : 0;
      for (const { arcs } of parts) {
        const from = points.length;
        for (const ref of arcs) {
          const { points: all, start, count } = cut.arcs.at(-1, ref < 0 ? ~ref : ref);
          for (let n = 0; n < count; n++) {
            const i = 2 * (start + (ref < 0 ? count - 1 - n : n));
            const [x, y] = globe.place(all[i]! / GRID, all[i + 1]! / GRID);
            // One arc begins where the other ends.
            if (n === 0 && points.length > from) continue;
            points.push(x, y);
          }
        }
        starts.push(points.length / 2);
        kinds.push(kind);
        waters.push(water);
      }
    }
  };
  const as = (kind: LineKind): number => LINE_KINDS.indexOf(kind);
  const all = (layer: string): readonly CutItem[] => cut.layers.get(layer) ?? [];
  const isLake = ({ class: kind }: CutItem): boolean => kind === "lake";
  add(
    all("shores").filter((item) => !isLake(item)),
    as("coast"),
  );
  add(all("ocean"), WATER, true);
  if (look.lakes.on) {
    add(all("shores").filter(isLake), as("lake"));
    add(all("lakes"), WATER, true);
  }
  if (look.borders.on) add(bordersShown(model, cut), as("border"));
  if (look.provinces.on) add(all("provinces"), as("province"));
  if (look.rivers.on) add(itemsShown(model, cut, "rivers"), as("river"));
  if (look.roads.on)
    add(
      itemsShown(model, cut, "roads").filter(
        ({ class: kind }) => !SMALL_ROADS.includes(kind),
      ),
      as("road"),
    );
  return {
    points: Float64Array.from(points),
    starts: Uint32Array.from(starts),
    kinds: Uint8Array.from(kinds),
    waters: Uint32Array.from(waters),
  };
}
