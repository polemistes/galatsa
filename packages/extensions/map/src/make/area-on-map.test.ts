// SPDX-License-Identifier: GPL-3.0-or-later

// The outline of an area lies on the border in the map under it
// (docs/adr/0084-areas-on-a-map.md): every point of the border that a map shows is
// within about half a pixel of it, on a map 1 920 pixels wide, whichever level of the
// map data the map is made of.

import { readFile } from "node:fs/promises";
import type { ElementData } from "@galatsa/core";
import { expect, it, vi } from "vitest";
import { areasOf } from "../areas.ts";
import { GRID, readCut } from "../cut.ts";
import { readMap, type MapView } from "../model.ts";
import { planeOf } from "../pin.ts";
import { makeArea } from "./area.ts";
import { makeCut } from "./cut.ts";
import { WorldSource } from "./world.ts";

vi.setConfig({ testTimeout: 120_000 });
const source = new WorldSource(async (file) => new Uint8Array(await readFile(file)));

const [W, H] = [1920, 1080];
/** Where a line starts and ends. */
type Side = readonly [ax: number, ay: number, bx: number, by: number];

/** The sides, by the squares of 8 pixels they pass, and how far a point is from the nearest within one. */
function nearest(sides: readonly Side[]): (x: number, y: number) => number {
  const CELL = 8;
  const cells = new Map<string, Side[]>();
  const cell = (v: number): number => Math.floor(v / CELL);
  for (const side of sides) {
    const [ax, ay, bx, by] = side;
    for (let x = cell(Math.min(ax, bx)); x <= cell(Math.max(ax, bx)); x++)
      for (let y = cell(Math.min(ay, by)); y <= cell(Math.max(ay, by)); y++) {
        const list = cells.get(`${x} ${y}`);
        if (list === undefined) cells.set(`${x} ${y}`, [side]);
        else list.push(side);
      }
  }
  return (px, py) => {
    let best = Infinity;
    for (let x = cell(px) - 1; x <= cell(px) + 1; x++)
      for (let y = cell(py) - 1; y <= cell(py) + 1; y++)
        for (const [ax, ay, bx, by] of cells.get(`${x} ${y}`) ?? []) {
          const [dx, dy] = [bx - ax, by - ay];
          const long = dx * dx + dy * dy;
          const along = long === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / long;
          const t = Math.max(0, Math.min(1, along));
          best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
        }
    return best;
  };
}

it.each([
  // Of 1:10m: with the islands, and close to a part of it.
  ["Norway", "c:NOR", { center: [16, 64.8], width: 0.45 }, 0.3],
  ["the south of Norway", "c:NOR", { center: [8, 61], width: 0.15 }, 0.65],
  [
    "Egypt, with borders of many hundred kilometres",
    "c:EGY",
    { center: [30, 26], width: 0.3 },
    0.1,
  ],
  ["the Vatican", "c:VAT", { center: [12.4534, 41.9033], width: 0.0008 }, 0.01],
  // Of 1:50m, which is coarser than the area.
  ["Norway in Europe", "c:NOR", { center: [15, 52], width: 1.02 }, 0.6],
  ["Russia", "c:RUS", { center: [100, 65], width: 1.4 }, 0.6],
  [
    "Russia, over the edge of the world",
    "c:RUS",
    { projection: "world", center: [11, 0], width: 5.6 },
    0.3,
  ],
] as const)("lies on the border: %s", async (_, id, part, most) => {
  const view: MapView = {
    id: "v",
    projection: "equal-area",
    auto: true,
    turn: 0,
    parallels: null,
    offset: [0, 0],
    ...part,
  };
  const cut = (await readCut(
    await makeCut({ view, aspect: H / W, languages: [] }, source),
  ))!;
  const request = { ids: [id], recognition: "un", disputed: [], apart: [], most: 9_500 };
  const { rings } = (await makeArea(request, source))!;
  const plane = planeOf({ view, box: { x: 0, y: 0, w: W, h: H } })!;
  const off = nearest(
    rings
      .flatMap((ring) => plane.toRings(ring.map((at) => ({ at }))))
      .flatMap((points) =>
        points.map((a, i): Side => {
          const b = points[(i + 1) % points.length]!;
          return [a.x, a.y, b.x, b.y];
        }),
      ),
  );
  // The border as the map has it, with all its points: once where two areas have it.
  const model = readMap({ view } as unknown as ElementData, () => {});
  const uses = new Map<number, number>();
  for (const { parts } of areasOf(model, cut, id))
    for (const ref of parts.flatMap(({ arcs }) => arcs)) {
      const arc = ref < 0 ? ~ref : ref;
      uses.set(arc, (uses.get(arc) ?? 0) + 1);
    }
  let worst = 0;
  let count = 0;
  for (const [arc, times] of uses) {
    if (times > 1) continue;
    const { points, start, count: length } = cut.arcs.at(-1, arc);
    for (let i = start; i < start + length; i++) {
      const x = (points[2 * i]! * W) / GRID;
      const y = (points[2 * i + 1]! * W) / GRID;
      // Not along the edge the map is cut at.
      if (x < 1 || y < 1 || x > W - 1 || y > H - 1) continue;
      worst = Math.max(worst, off(x, y));
      count++;
    }
  }
  expect(count).toBeGreaterThan(5);
  expect(worst).toBeLessThan(most);
});
