// SPDX-License-Identifier: GPL-3.0-or-later

// A layer divided into files has what it had, each thing whole in one of them, and a
// file's rectangle has all that is in it.

import { describe, expect, it } from "vitest";
import { SOURCE_SET } from "../../src/format.ts";
import { boxesMeet, type MapLayer, openLayer } from "../../src/layer.ts";
import { boxOf } from "./boxes.ts";
import { boxAround, divide } from "./divide.ts";
import { Points } from "./grid.ts";
import { type Item, type LayerFile, writeLayer } from "./write.ts";

/** Numbers that look random and are the same each time. */
function* numbers(): Generator<number> {
  for (let state = 7; ;) {
    state = (state * 48271) % 2147483647;
    yield state / 2147483647;
  }
}

/** Crooked lines all over the globe, also over the date line, in some of them a border. */
function scattered(count: number): LayerFile {
  const random = numbers();
  const next = (): number => random.next().value as number;
  const points = new Points(0);
  const arcs: number[][] = [];
  const items: Item[] = [];
  for (let i = 0; i < count; i++) {
    let x = Math.round((next() - 0.5) * 1e7);
    let y = Math.round((next() - 0.5) * 4e6);
    const arc: number[] = [];
    // One is a hundred times as large as the others.
    const reach = i === 3 ? 2e6 : 2e4;
    for (let p = 0; p < 20; p++) {
      arc.push(points.add(x, y));
      x += Math.round((next() - 0.4) * reach);
      y += Math.round((next() - 0.5) * reach);
    }
    arcs.push(arc);
    items.push({
      class: "border",
      rank: i % 7,
      lines: [i],
      box: boxOf(points, arc),
      between: [`s:${i}`, i % 2 === 0 ? undefined : `s:${i + 1}`],
    });
  }
  const refs = Array.from({ length: count + 1 }, (_, i) => `s:${i}`);
  return {
    data: SOURCE_SET,
    layer: "provinces",
    level: "10m",
    classes: [["border", "line"]],
    items,
    arcs,
    points,
    refs,
  };
}

const TARGET = 2_000;
const open = async (bytes: Uint8Array): Promise<MapLayer> => {
  const result = await openLayer(bytes);
  if (!result.ok) throw new Error(result.problem);
  return result.value;
};
/** All that can be told of the things in a layer. */
const told = (layer: MapLayer): string[] =>
  layer.items.map((item) => {
    const { index: _, ...rest } = item;
    return JSON.stringify([rest, rest.between, layer.geometry(item)]);
  });

describe("a divided layer", () => {
  it("has each thing whole in one file, in the order they had", async () => {
    const file = scattered(500);
    const whole = await open(writeLayer(file));
    const parts = await Promise.all(divide(file, TARGET).map(open));
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.flatMap(told).sort()).toEqual(told(whole).sort());
    const order = told(whole);
    for (const part of parts) {
      const places = told(part).map((one) => order.indexOf(one));
      expect(places).toEqual([...places].sort((a, b) => a - b));
    }
    // The same bytes each time, which the check of the data files rests on.
    expect(divide(scattered(500), TARGET)).toEqual(divide(file, TARGET));
  });

  it("gives a map that shows a part of the world few of the files, and all it needs", async () => {
    const file = scattered(500);
    const whole = await open(writeLayer(file));
    const parts = await Promise.all(divide(file, TARGET).map(open));
    let asked = 0;
    let all = 0;
    for (const box of [
      [36, 38, 52, 46],
      [170, -20, 190, -5],
      [-180, -90, 180, 90],
      [5, 45, 11, 48],
    ] as const) {
      const near = parts.filter((part) => boxesMeet(boxAround(part) as never, box));
      const inside = (layer: MapLayer): string[] => {
        const told = layer.inside(box).map((item) => layer.geometry(item));
        return told.map((shape) => JSON.stringify(shape));
      };
      expect(near.flatMap(inside).sort()).toEqual(inside(whole).sort());
      if (box[2] - box[0] === 360) expect(near).toHaveLength(parts.length);
      else {
        asked += near.length;
        all += parts.length;
      }
    }
    expect(asked).toBeLessThan(all / 2);
  });
});
