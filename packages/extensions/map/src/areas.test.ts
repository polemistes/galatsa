// SPDX-License-Identifier: GPL-3.0-or-later

// Which country is at a point of a map, and the line round it
// (docs/adr/0078-layers-colours-and-disputed-areas.md), in the small world of
// the tests: a country with a hole, an area between two countries, an island.

import type { ElementData } from "@galatsa/core";
import { createRecordingDrawContext } from "@galatsa/extension-api/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { areaAt, areaPicking, areasOf, drawPickedAreas } from "./areas.ts";
import { readCut, type MapCut } from "./cut.ts";
import { makeCut } from "./make/cut.ts";
import { projectionOf } from "./make/project.ts";
import type { MapSource } from "./make/source.ts";
import { readMap, type MapModel, type MapView } from "./model.ts";
import {
  FIJI_VIEW,
  LANGUAGES,
  TEST_LAYERS,
  TEST_SOURCE,
  TEST_VIEW,
} from "./test-world.ts";

const ASSET = `sha256-${"0".repeat(64)}`;
const BOX = { id: "m", w: 1920, h: 1080 };
const make = async (view: MapView, source: MapSource = TEST_SOURCE): Promise<MapCut> =>
  (await readCut(await makeCut({ view, aspect: 0.5625, languages: LANGUAGES }, source)))!;
let cut: MapCut;
beforeAll(async () => {
  cut = await make(TEST_VIEW);
});

const map = (entries: object) => ({ $y: "map", entries });
const model = (data: Record<string, unknown> = {}): MapModel =>
  readMap(
    {
      view: TEST_VIEW,
      cut: { asset: ASSET, for: "v1" },
      ...data,
    } as unknown as ElementData,
    () => {},
  );
const at = (
  place: [number, number],
  { data = {}, view = TEST_VIEW, from = cut, reach = 0 } = {},
): string | null => {
  const [x, y] = projectionOf(view, BOX.h / BOX.w, Infinity)(place)!;
  const point = { x: x * BOX.w, y: y * BOX.w };
  return areaAt(model({ view, ...data }), from, BOX, point, reach);
};

describe("the area at a point", () => {
  it("is the country there, the one in its hole, the disputed area, or none in the sea", () => {
    expect(at([42, 41])).toBe("c:AAA");
    expect(at([46, 44])).toBe("c:BBB");
    expect(at([41.4, 42.3])).toBe("c:BBB");
    expect(at([44, 44.2])).toBe("d:ccc");
    expect(at([44, 39.6])).toBeNull();
  });

  it("is a small island also from beside it, and across the date line", async () => {
    const from = await make(FIJI_VIEW);
    const near = { view: FIJI_VIEW, from };
    expect(at([179.9, -17.5], near)).toBe("c:FFF");
    expect(at([-179, -17.5], near)).toBe("c:FFF");
    expect(at([177, -13], near)).toBeNull();
    const [w] = from.layers.get("land")!.flatMap(({ box }) => (box ? [box] : []));
    expect(w).toBeDefined();
    // Taken from outside it only when it is no larger than the reach.
    const beside = { ...near, view: { ...FIJI_VIEW, width: 40 * FIJI_VIEW.width } };
    const far = await make(beside.view);
    expect(at([170, -17.5], { ...beside, from: far, reach: 60 })).toBe("c:FFF");
    expect(at([170, -17.5], { ...beside, from: far, reach: 5 })).toBeNull();
  });

  it("is the province where provinces are shown", async () => {
    const [a] = TEST_LAYERS.get("land")!;
    const from = await make(TEST_VIEW, {
      ...TEST_SOURCE,
      layers: async () =>
        new Map([
          ...TEST_LAYERS,
          ["provinces", [{ id: "s:west", in: "c:AAA", geometry: a!.geometry }]],
        ]),
    });
    expect(at([42, 41], { from })).toBe("c:AAA");
    const on = { layers: map({ "provinces/on": true }) };
    expect(at([42, 41], { from, data: on })).toBe("s:west");
    expect(at([46, 44], { from, data: on })).toBe("c:BBB");
  });

  it("is not known before the map's data has been read", () => {
    const picking = areaPicking("x/y");
    const of = (state: "loading" | "missing", data = {}) =>
      picking.partAt(model(data), BOX, { x: 900, y: 500 }, 0, {
        get: () => ({ state }),
        settled: async () => {},
      });
    expect(of("loading")).toBeNull();
    expect(of("missing")).toBeNull();
    expect(of("missing", { cut: null })).toBeNull();
  });
});

describe("the areas a colour is for", () => {
  const ids = (id: string, data = {}): (string | undefined)[] =>
    areasOf(model(data), cut, id).map((item) => item.id);

  it("are all that is shown as the country, but for what has its own colour", () => {
    expect(ids("c:AAA").sort()).toEqual(["c:AAA", "d:ccc"]);
    expect(ids("c:BBB")).toEqual(["c:BBB"]);
    expect(ids("c:BBB", { recognition: "c:BBB" }).sort()).toEqual(["c:BBB", "d:ccc"]);
    expect(ids("c:AAA", { areas: map({ "d:ccc": { fill: "#123456" } }) })).toEqual([
      "c:AAA",
    ]);
    expect(ids("d:ccc")).toEqual(["d:ccc"]);
    expect(ids("c:ZZZ")).toEqual([]);
  });

  it("are outlined together, with no line where two of them meet", () => {
    const points = (data: Record<string, unknown>): readonly string[] => {
      const ctx = createRecordingDrawContext({ decoded: { [ASSET]: cut }, scale: 1 });
      drawPickedAreas(ctx, model(data), BOX, ["c:AAA"]);
      const line = ctx.calls.find((call) => call.op === "stroke");
      return line?.op === "stroke" ? line.path : [];
    };
    const together = points({});
    const alone = points({ disputed: map({ "d:ccc": "own" }) });
    expect(alone.length).toBeGreaterThan(100);
    // The border to the disputed area is gone, and its other side has come.
    expect(together).not.toEqual(alone);
    const ctx = createRecordingDrawContext({ decoded: {} });
    drawPickedAreas(ctx, model(), BOX, ["c:AAA"]);
    expect(ctx.calls).toEqual([]);
  });
});
