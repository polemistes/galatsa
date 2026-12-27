// SPDX-License-Identifier: GPL-3.0-or-later

// The lines of the map data as a map has them (docs/adr/0085-following-lines-on-a-map.md):
// what is drawn along a border lies on it, also when the map comes to show another part
// of the world, whichever level of the data the map is made of.

import { readFile } from "node:fs/promises";
import type { ElementData, Point } from "@galatsa/core";
import { initDocument } from "@galatsa/core/ydoc";

import type { LineSpot, LinesUse } from "@galatsa/extension-api/editing";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { GRID, readCut } from "./cut.ts";
import { following } from "./following.ts";
import { LinesOfMap } from "./lines-on-map.ts";
import { makeCut } from "./make/cut.ts";
import { makeLines } from "./make/lines.ts";
import { nearest, type Side } from "./make/test-sides.ts";
import { WorldSource } from "./make/world.ts";
import { readMap, type MapView } from "./model.ts";
import { planeOf, type Geo } from "./pin.ts";
import { equip, type Maker } from "./workshop.ts";

vi.setConfig({ testTimeout: 120_000 });
const source = new WorldSource(async (file) => new Uint8Array(await readFile(file)));
const maker: Pick<Maker, "lines"> = { lines: (request) => makeLines(request, source) };
equip({ maker: maker as Maker });
afterAll(() => equip({ maker: null }));

const [W, H] = [1920, 1080];
const BOX = { x: 0, y: 0, w: W, h: H };
const REACH = 6;

const viewOf = (part: Partial<MapView>): MapView => ({
  id: "v",
  projection: "equal-area",
  auto: true,
  center: [0, 0],
  turn: 0,
  parallels: null,
  width: 1,
  offset: [0, 0],
  ...part,
});

const notices: string[] = [];
beforeEach(() => {
  notices.length = 0;
});

/** The lines of a map that shows `view`, when they have been read. */
async function linesOf(view: MapView, data: Record<string, unknown> = {}) {
  const model = readMap({ view, ...data } as unknown as ElementData, () => {});
  const plane = planeOf({ view, box: BOX })!;
  const doc = new Y.Doc();
  initDocument(doc);
  let isRead = (): void => {};
  const read = new Promise<void>((resolve) => (isRead = resolve));
  const use = {
    ctx: {
      doc,
      extensions: { elementType: () => undefined },
      services: {
        decoded: { get: () => ({ state: "loading" }) },
        language: { t: (key: string) => key },
        notices: { show: (message: string) => notices.push(message) },
      },
    },
    frame: "f",
    changed: () => isRead(),
  } as unknown as LinesUse;
  const lines = new LinesOfMap(model, BOX, use, plane);
  await read;
  /** The spots within reach of a place, seen from a few pixels off. */
  const at = (place: Geo, off: Point = { x: 2, y: -2 }): readonly LineSpot[] => {
    const { x, y } = plane.toMap(place)!;
    return lines.near({ x: x + off.x, y: y + off.y }, REACH);
  };
  return { lines, plane, at };
}

/** Two places on the border between Norway and Sweden, some 300 km apart. */
const SOUTH: Geo = [12.15, 63.0];
const NORTH: Geo = [14.1, 65.3];

/** The nearest place on a border, on a map that shows a part of the world close to. */
async function onLine(place: Geo): Promise<Geo> {
  const { lines, plane } = await linesOf(viewOf({ center: place, width: 0.02 }));
  const spot = lines
    .near({ x: W / 2, y: H / 2 }, W)
    .find(({ net }) => net?.kind === "border")!;
  return plane.toGeo(spot.at)!;
}

it.each([
  ["as close", { center: [13, 64.2], width: 0.12 }, { center: [13, 64], width: 0.09 }],
  [
    "then closer",
    { center: [13, 64], width: 0.6 },
    { center: [13.4, 64.4], width: 0.03 },
  ],
  // Of 1:50m, which is coarser than what is followed.
  [
    "then all of Europe",
    { center: [13, 64.2], width: 0.12 },
    { center: [15, 52], width: 1.02 },
  ],
  [
    "from a map of the world",
    { projection: "world", center: [11, 0], width: 5.6 },
    { center: [13, 64.2], width: 0.12 },
  ],
] as const)("lies on the border: %s", async (_, drawnOn, seenOn) => {
  const [south, north] = [await onLine(SOUTH), await onLine(NORTH)];
  const { lines, plane, at } = await linesOf(viewOf(drawnOn));
  const way = lines.way(at(south, { x: 1, y: 1 }), at(north, { x: 1, y: 1 }), 0)!;
  expect(following()).toBe("along");
  const points = [way.from.at, ...way.points!, way.to.at];
  expect(points.length).toBeGreaterThan(30);
  // Kept as places on Earth, as a pin is, and seen on another map.
  const places = points.map((point) => plane.toGeo(point)!);

  const view = viewOf(seenOn);
  const cut = (await readCut(
    await makeCut({ view, aspect: H / W, languages: [] }, source),
  ))!;
  const after = planeOf({ view, box: BOX })!;
  const line = places.map((place) => after.toMap(place)!);
  const off = nearest(
    line.slice(1).map((b, i): Side => [line[i]!.x, line[i]!.y, b.x, b.y]),
  );
  // The border as the map has it, between the two places.
  const [bottom, top] = [line[0]!.y, line.at(-1)!.y];
  let [worst, count] = [0, 0];
  for (const { between, parts } of cut.layers.get("borders")!) {
    if (![...(between ?? [])].sort().every((id, i) => id === ["c:NOR", "c:SWE"][i]))
      continue;
    for (const ref of parts.flatMap(({ arcs }) => arcs)) {
      const { points: all, start, count: length } = cut.arcs.at(-1, ref < 0 ? ~ref : ref);
      for (let i = start; i < start + length; i++) {
        const [x, y] = [(all[2 * i]! * W) / GRID, (all[2 * i + 1]! * W) / GRID];
        if (y > bottom - 1 || y < top + 1 || x < 1 || x > W - 1 || y < 1 || y > H - 1)
          continue;
        worst = Math.max(worst, off(x, y));
        count++;
      }
    }
  }
  expect(count).toBeGreaterThan(5);
  expect(worst).toBeLessThan(0.6);
});

it("gives the ways one after another, then none, and then the first again", async () => {
  const { lines, at } = await linesOf(viewOf({ center: [13, 64.2], width: 0.16 }));
  const [from, to] = [at(await onLine(SOUTH)), at(await onLine(NORTH))];
  const ways: (number | undefined)[] = [];
  for (let turn = 0; turn < 4; turn++)
    ways.push(lines.way(from, to, turn)?.points?.length);
  expect(ways[0]).toBeGreaterThan(30);
  // By the far north and the coast, back to the other end of the border.
  expect(ways[1]).toBeGreaterThan(2000);
  expect(ways[2]).toBeUndefined();
  expect(ways[3]).toBe(ways[0]);
});
