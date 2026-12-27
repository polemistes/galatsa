// SPDX-License-Identifier: GPL-3.0-or-later

// A map in the size of a button, for the choice of colour set
// (docs/adr/0078-layers-colours-and-disputed-areas.md): the user's own map in the
// colours of each set, as shapes for an SVG picture. What is drawn, in which
// order and in which colours, is what the map's own drawing says (`mapScene`).

import { GRID, type Arcs, type CutItem, type MapCut } from "./cut.ts";
import { mapScene } from "./draw.ts";
import type { MapModel } from "./model.ts";
import { themeOf } from "./theme.ts";

/** One path of the picture: filled, or a line. */
export interface SmallShape {
  readonly d: string;
  readonly fill?: string;
  readonly stroke?: string;
  readonly width?: number;
}

export interface SmallMap {
  readonly sea: string;
  readonly shapes: readonly SmallShape[];
}

/** Rings smaller than this both ways, in units of the picture, are left out. */
const SMALLEST = 1;
/** Rivers, roads, towns and mountains would be a haze at this size. */
const LEFT_OUT = { on: false } as const;

/** A sketch where there is no map yet: a coast from corner to corner, and a border. */
function sketch(theme: string, w: number, h: number): SmallMap {
  const { layers, tints } = themeOf(theme);
  const [other] = tints;
  const own = layers.land.by === "country";
  const at = (x: number, y: number): string =>
    `${(x * w).toFixed(1)} ${(y * h).toFixed(1)}`;
  const land = own ? tints[1]! : (layers.land.fill as string);
  return {
    sea: layers.sea.fill as string,
    shapes: [
      {
        d: `M${at(0, 0)}H${w}V${h}H${0.75 * w}Q${at(0.3, 0.9)} ${at(0.35, 0.5)}Z`,
        fill: land,
      },
      ...(own
        ? [{ d: `M${at(0.55, 0)}Q${at(0.75, 0.4)} ${at(0.6, 1)}H${w}V0Z`, fill: other! }]
        : []),
      {
        d: `M${at(0.55, 0)}Q${at(0.75, 0.4)} ${at(0.6, 1)}`,
        stroke: layers.borders.color,
        width: 1,
      },
    ],
  };
}

/** The map in the colours of a set, `w` by `h`; a sketch without the map's data. */
export function smallMap(
  model: Pick<MapModel, "recognition" | "disputed" | "view">,
  cut: MapCut | null,
  theme: string,
  w: number,
  h: number,
): SmallMap {
  if (cut === null) return sketch(theme, w, h);
  const plain: MapModel = {
    ...model,
    cut: null,
    relief: null,
    heights: null,
    theme,
    layers: {
      rivers: LEFT_OUT,
      roads: LEFT_OUT,
      urban: LEFT_OUT,
      forest: LEFT_OUT,
      relief: LEFT_OUT,
      heights: LEFT_OUT,
    },
    areas: new Map(),
    heightsFrom: null,
    detailsFrom: null,
    names: new Map(),
    language: "en",
  };
  const { sea, seaFill, steps } = mapScene(plain, cut);
  // All of the picture is map: what does not fit is cut off at the sides.
  const k = Math.max(w, h / cut.aspect) / GRID;
  const left = (w - GRID * k) / 2;
  const top = (h - GRID * cut.aspect * k) / 2;
  const level = Math.floor(2 * Math.log2(1 / k)) - 1;
  const lineOf = (item: CutItem, arcs: Arcs, isRing: boolean): string => {
    let d = "";
    for (const { arcs: refs, box } of item.parts) {
      const [x0, y0, x1, y1] = box;
      if ((x1 - x0) * k < SMALLEST && (y1 - y0) * k < SMALLEST) continue;
      if (x1 * k + left < 0 || x0 * k + left > w || y1 * k + top < 0 || y0 * k + top > h)
        continue;
      let lifted = true;
      for (const ref of refs) {
        const { points, start, count } = arcs.at(level, ref < 0 ? ~ref : ref);
        for (let n = lifted ? 0 : 1; n < count; n++) {
          const i = 2 * (start + (ref < 0 ? count - 1 - n : n));
          const x = (points[i]! * k + left).toFixed(1);
          const y = (points[i + 1]! * k + top).toFixed(1);
          d += `${lifted ? "M" : "L"}${x} ${y}`;
          lifted = false;
        }
      }
      if (isRing) d += "Z";
    }
    return d;
  };
  const all = (items: readonly CutItem[], isRing: boolean): string =>
    items.map((item) => lineOf(item, cut.arcs, isRing)).join("");
  const shapes: SmallShape[] = [];
  const sea_ = String(seaFill);
  if (sea !== null) shapes.push({ d: all(sea, true), fill: sea_ });
  for (const step of steps) {
    if (step.kind !== "fill" && step.kind !== "line") continue;
    const d = all(step.items, step.kind === "fill");
    if (d === "") continue;
    if (step.kind === "fill") shapes.push({ d, fill: String(step.fill) });
    else shapes.push({ d, stroke: step.color, width: Math.max(0.35, step.width * 0.35) });
  }
  return { sea: sea === null ? sea_ : "#ffffff", shapes };
}
