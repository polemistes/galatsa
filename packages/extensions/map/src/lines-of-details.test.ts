// SPDX-License-Identifier: GPL-3.0-or-later

// What is drawn on a map of fetched details goes to and along the lines of the map
// itself, and not of the coarser data of the world (docs/adr/0089-details-for-a-map.md).

import type { ElementData, Point } from "@galatsa/core";
import { initDocument } from "@galatsa/core/ydoc";
import type { LinesUse } from "@galatsa/extension-api/editing";
import { afterAll, expect, it } from "vitest";
import * as Y from "yjs";
import { GRID, readCut, type CutItem, type MapCut } from "./cut.ts";
import { bordersShown } from "./draw.ts";
import { following } from "./following.ts";
import { OwnGlobe } from "./lines-of-details.ts";
import { LinesOfMap, forgetLines } from "./lines-on-map.ts";
import { makeDetails } from "./make/details.ts";
import { netOnMap } from "./make/lines.ts";
import { readMap, type MapView } from "./model.ts";
import { planeOf } from "./pin.ts";
import { TEST_VIEW } from "./test-world.ts";
import { ShownPlaces, tilesOn } from "./tiles/grid.ts";
import { detailLevel } from "./tiles/level.ts";
import { smallCountry, tileOf } from "./tiles/test-vector.ts";
import { equip, type Maker } from "./workshop.ts";

const maker: Pick<Maker, "lines"> = {
  async lines(request) {
    // The world's lines are not asked for.
    if (!("points" in request)) throw new Error("Not the map's own");
    return { ...netOnMap(request), coarser: false };
  },
};
equip({ maker: maker as Maker });
afterAll(() => equip({ maker: null }));

/** Not at the corner of the canvas, nor as large as the grid. */
const BOX = { x: 100, y: 50, w: 1920, h: 1080 };
const HERE: [number, number] = [10.4, 63.4];
const VIEW: MapView = {
  ...TEST_VIEW,
  id: "v",
  center: HERE,
  width: 40 / 6371,
  offset: [0, 0],
};
const KM = 1920 / 40;
/** The place so many kilometres east and north of the middle. */
const at = (east: number, north: number): Point => ({
  x: BOX.x + 960 + east * KM,
  y: BOX.y + 540 - north * KM,
});
const REACH = 6;

async function setting(layers: Record<string, unknown> = {}) {
  forgetLines();
  const things = smallCountry(HERE);
  const aspect = BOX.h / BOX.w;
  const z = detailLevel(VIEW);
  const tiles = tilesOn(new ShownPlaces(VIEW, aspect), z).map(
    (tile) => [tile, tileOf(tile, things)] as const,
  );
  const cut = (await readCut(
    await makeDetails(
      { view: VIEW, aspect, languages: ["en"] },
      {
        tiles,
        data: "osm-20261220",
        sources: [],
        countries: null,
        recognitions: [],
        disputed: () => [],
        seas: [],
      },
    ),
  ))!;
  const model = readMap(
    {
      view: VIEW,
      cut: { asset: `sha256-${"0".repeat(64)}`, for: "v", aspect, level: z, fetch: "f" },
      layers: { $y: "map", entries: layers },
    } as unknown as ElementData,
    () => {},
  );
  const doc = new Y.Doc();
  initDocument(doc);
  let read: { state: string; value?: MapCut } = { state: "loading" };
  let isRead = (): void => {};
  const reading = new Promise<void>((resolve) => (isRead = resolve));
  const use = {
    ctx: {
      doc,
      extensions: { elementType: () => undefined },
      services: { decoded: { get: () => read } },
    },
    frame: "f",
    changed: () => isRead(),
  } as unknown as LinesUse;
  const lines = new LinesOfMap(model, BOX, use, planeOf({ view: VIEW, box: BOX })!);
  // Nothing to follow before the map is seen, and then all of it.
  expect(lines.near(at(-3, -3), REACH)).toEqual([]);
  expect(following()).toBe("reading");
  read = { state: "ready", value: cut };
  lines.near(at(-3, -3), REACH);
  await reading;
  return { lines, cut };
}
const kinds = (spots: readonly { readonly net?: { readonly kind: string } }[]) =>
  spots.map(({ net }) => net?.kind);

it("the coast, the river, the shore of the lake and the larger roads are followed where they are drawn", async () => {
  const { lines, cut } = await setting();
  const [road] = cut.layers.get("roads")!.filter((item) => item.class === "motorway");
  const box = road!.box!;
  expect((box[1] / GRID) * BOX.w).toBeLessThan(0);
  // Between two points of the motorway that are on straight stretches of it.
  const [from, to] = [lines.near(at(-3.875, 7), 20), lines.near(at(-3.57, -5), 20)];
  expect(kinds(from)).toContain("road");
  const way = lines.way(
    from.filter(({ net }) => net?.kind === "road"),
    to.filter(({ net }) => net?.kind === "road"),
    0,
  )!;
  // It goes by the town, where it bends.
  const bend = way.points!.find(
    ({ x, y }) => Math.hypot(x - at(-3, 1).x, y - at(-3, 1).y) < 3,
  );
  expect(bend).toBeDefined();

  // The coast, as the small country has it, to a pixel.
  const coast = (north: number): Point => at(-8 + 1.5 * Math.sin(north / 2), north);
  const [south, north] = [lines.near(coast(-9.5), 8), lines.near(coast(9.5), 8)];
  expect(kinds(south)).toContain("coast");
  const shore = lines.way(south, north, 0)!;
  expect(shore.points!.length).toBeGreaterThan(30);
  for (const { x, y } of shore.points!) {
    const there = coast((BOX.y + 540 - y) / KM);
    expect(Math.abs(x - there.x)).toBeLessThan(3);
  }
  expect(kinds(lines.near(at(6, 5.5), 10))).toContain("lake");
  expect(kinds(lines.near(at(15.25, 5.75), 10))).toContain("river");
  // In the lake the river is not seen, and streets are not gone to.
  expect(kinds(lines.near(at(6, 4), 10))).not.toContain("river");
  expect(lines.near(at(-4.9, 2.98), 4)).toEqual([]);
});

it("what the map does not show is not followed", async () => {
  const { lines } = await setting({ "roads/on": false, "lakes/on": false });
  expect(kinds(lines.near(at(-3.875, 7), 20))).not.toContain("road");
  expect(kinds(lines.near(at(6, 5.5), 10))).not.toContain("lake");
  // Then the river is seen all the way.
  expect(kinds(lines.near(at(6, 4), 10))).toContain("river");
});

it("only the borders the map draws are followed, whoever has a disputed area", () => {
  const item = (more: Partial<CutItem>): CutItem => ({
    kind: "area",
    rank: 0,
    parts: [],
    box: [0, 0, 1, 1],
    ...more,
  });
  const hills = item({
    id: "d:hills",
    class: "disputed",
    placements: { un: "of:c:AAA", "c:BBB": "of:c:BBB" },
  });
  const border = (one: string, other: string) =>
    item({ kind: "line", class: "border", between: [one, other] });
  const borders = [border("c:AAA", "d:hills"), border("c:BBB", "d:hills")];
  const layers = new Map([
    ["land", [item({ id: "c:AAA" }), item({ id: "c:BBB" }), hills]],
    ["borders", borders],
  ]);
  const shownTo = (recognition: string): readonly CutItem[] =>
    bordersShown({ recognition, disputed: new Map() }, { layers });
  expect(shownTo("un")).toEqual([borders[1]]);
  expect(shownTo("c:BBB")).toEqual([borders[0]]);
  expect(shownTo("marked")).toHaveLength(2);
});

it.each([0.01, 0.5625, 1, 40])(
  "a map %f as tall as it is wide is a small part of its own globe",
  (aspect) => {
    const globe = new OwnGlobe(aspect);
    const box = { x: 5, y: -3, w: 100, h: 100 * aspect };
    for (const point of [
      { x: 5, y: -3 },
      { x: 105, y: -3 + 100 * aspect },
    ]) {
      const [longitude, latitude] = globe.toGeo(point, box);
      expect(Math.max(Math.abs(longitude), Math.abs(latitude))).toBeLessThanOrEqual(
        10.001,
      );
      const back = globe.toMap([longitude, latitude], box);
      expect(Math.hypot(back.x - point.x, back.y - point.y)).toBeLessThan(1e-6);
    }
  },
);
