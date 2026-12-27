// SPDX-License-Identifier: GPL-3.0-or-later

// Making a cut from the world's data: what is in it, that areas share their
// borders, how much each point matters, where names of seas go, and what of the
// world a view shows, also across the date line, at a pole and past the edge
// of the globe.

import { deepestPoint } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { FIXED, GRID, readCut, weightOf, type MapCut } from "../cut.ts";
import { WORLD_VIEW, type MapView } from "../model.ts";
import {
  FIJI_VIEW,
  LANGUAGES,
  TEST_LAYERS,
  TEST_SOURCE,
  TEST_VIEW,
} from "../test-world.ts";
import { Lines, shareArcs } from "./arcs.ts";
import { gridStep, makeCut } from "./cut.ts";
import { boundsOf, projectionOf } from "./project.ts";
import type { Position } from "./source.ts";
import { weigh } from "./thin.ts";

const make = async (view: MapView, aspect = 0.5625): Promise<MapCut> => {
  const cut = await readCut(
    await makeCut({ view, aspect, languages: LANGUAGES }, TEST_SOURCE),
  );
  expect(cut).not.toBeNull();
  return cut!;
};
const items = (cut: MapCut, layer: string) => cut.layers.get(layer) ?? [];
const byId = (cut: MapCut, layer: string, id: string) =>
  items(cut, layer).find((item) => item.id === id);
/** The points of a ring or a line, at full detail. */
const pointsOf = (cut: MapCut, arcs: readonly number[]): number[][] =>
  arcs.flatMap((ref, n) => {
    const { points, start, count } = cut.arcs.at(-1, ref < 0 ? ~ref : ref);
    const line = Array.from({ length: count }, (_, i) => [
      points[2 * (start + i)]!,
      points[2 * (start + i) + 1]!,
    ]);
    if (ref < 0) line.reverse();
    return n === 0 ? line : line.slice(1);
  });
/** Twice the area inside a ring, positive when it runs clockwise as seen. */
const turn = (ring: readonly number[][]): number =>
  ring.reduce((sum, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length]!;
    return sum + x! * ny! - nx! * y!;
  }, 0);

describe("makeCut", () => {
  it("gives up between the shapes when it is told to", async () => {
    const stop = new AbortController();
    let taken = 0;
    // An item that takes its time, and more after it.
    const slow = {
      get geometry() {
        taken++;
        const until = performance.now() + 20;
        while (performance.now() < until);
        if (taken === 3) stop.abort();
        return { type: "Point" as const, coordinates: [10, 60] as Position };
      },
    };
    const source = {
      ...TEST_SOURCE,
      layers: () => Promise.resolve(new Map([["places", new Array(100).fill(slow)]])),
    };
    const request = { view: TEST_VIEW, aspect: 0.5, languages: LANGUAGES };
    await expect(makeCut(request, source, stop.signal)).rejects.toThrow("abort");
    expect(taken).toBeLessThan(10);
    await expect(makeCut(request, TEST_SOURCE, stop.signal)).rejects.toThrow("abort");
  });

  it("has the layers in the view, projected, with what the map data says of them", async () => {
    const cut = await make(TEST_VIEW);
    expect(cut).toMatchObject({
      data: "test-1",
      sources: [{ name: "Hand", license: "CC0-1.0", credit: "Drawn by hand" }],
      aspect: 0.5625,
      languages: LANGUAGES,
      recognitions: [{ id: "un" }, { id: "eu" }, { id: "c:BBB" }],
    });
    // As wide as was asked for, and at nearly the same scale all over.
    const [least, most] = cut.kilometres!;
    expect(least).toBeGreaterThan(995);
    expect(most).toBeLessThan(1005);
    expect(most).toBeGreaterThan(least);
    const { id: _id, auto: _auto, ...window } = TEST_VIEW;
    expect(cut.projection).toEqual(window);
    expect([...cut.layers.keys()]).toEqual([
      "land",
      "borders",
      "coast",
      "lakes",
      "rivers",
      "roads",
      "places",
      "grid",
    ]);
    // The island is not in the view, and nobody here has to do with it.
    expect(items(cut, "land").map((item) => item.id)).toEqual([
      "c:AAA",
      "c:BBB",
      "d:ccc",
      "c:DDD",
    ]);
    expect(byId(cut, "land", "d:ccc")).toMatchObject({
      kind: "area",
      class: "disputed",
      names: ["C-land", "C-land", "Cland"],
      tint: 3,
      placements: { un: "of:c:AAA", "c:BBB": "of:c:BBB", eu: "marked" },
      controlledBy: ["c:BBB"],
      claimedBy: ["c:AAA", "c:DDD"],
    });
    // One who claims Cland is there with its name and colour, without a shape.
    expect(byId(cut, "land", "c:DDD")).toMatchObject({ tint: 0, parts: [], box: null });
    expect(items(cut, "borders").map((item) => item.between)).toEqual([
      ["c:AAA", "c:BBB"],
      ["c:AAA", "d:ccc"],
      ["d:ccc", "c:BBB"],
    ]);
    // A road far smaller than this map has room for is left out.
    expect(items(cut, "roads").map((item) => item.rank)).toEqual([5]);
    // The view's centre is the middle of the cut.
    const place = byId(cut, "places", "p:1")!;
    const [x, y] = projectionOf(TEST_VIEW, 0.5625, 0)([42.2, 43])!;
    expect(place).toMatchObject({
      kind: "point",
      class: "capital",
      rank: 1.7,
      in: "c:AAA",
    });
    expect(place.at).toEqual([Math.round(x * GRID), Math.round(y * GRID)]);
  });

  it("keeps a border once, whoever uses it, and areas the right way round", async () => {
    const cut = await make(TEST_VIEW);
    const a = byId(cut, "land", "c:AAA")!;
    const b = byId(cut, "land", "c:BBB")!;
    const c = byId(cut, "land", "d:ccc")!;
    const arcs = (item: typeof a) => new Set(item.parts.flatMap((part) => part.arcs));
    const shared = [...arcs(a)].filter((ref) => arcs(b).has(~ref));
    // The border south of Cland, and the hole's edge.
    expect(shared).toHaveLength(2);
    expect([...arcs(a)].filter((ref) => arcs(c).has(~ref))).toHaveLength(1);
    const [border, west, east] = items(cut, "borders");
    const used = (item: typeof a) =>
      item.parts.flatMap((part) => part.arcs.map((ref) => (ref < 0 ? ~ref : ref)));
    expect(new Set(used(border!))).toEqual(
      new Set(shared.map((ref) => (ref < 0 ? ~ref : ref))),
    );
    for (const line of [west!, east!]) expect(used(line)).toHaveLength(1);
    // All the land is four coasts and borders, the hole, and where the coast
    // leaves the view.
    const all = [a, b, c].flatMap(used);
    expect(new Set(all).size).toBeLessThan(12);
    // Outer rings one way, holes the other.
    expect(a.parts).toHaveLength(2);
    const turns = a.parts.map((part) => Math.sign(turn(pointsOf(cut, part.arcs))));
    expect(turns).toEqual([1, -1]);
    for (const part of [...b.parts, ...c.parts])
      expect(turn(pointsOf(cut, part.arcs))).toBeGreaterThan(0);
    // The same view gives the same bytes.
    const again = () =>
      makeCut({ view: TEST_VIEW, aspect: 0.5625, languages: LANGUAGES }, TEST_SOURCE);
    expect(await again()).toEqual(await again());
  });

  it("closes areas at the view's edge, a little outside what is seen", async () => {
    const near: MapView = { ...TEST_VIEW, width: 200 / 6371, center: [42.5, 41] };
    const cut = await make(near);
    const ring = pointsOf(cut, byId(cut, "land", "c:AAA")!.parts[0]!.arcs);
    const xs = ring.map(([x]) => x!);
    const ys = ring.map(([, y]) => y!);
    expect(Math.min(...xs)).toBe(-GRID / 64);
    expect(Math.min(...ys)).toBe(-GRID / 64);
    expect(Math.max(...ys)).toBe(Math.round((0.5625 + 1 / 64) * GRID));
    expect(ring[0]).toEqual(ring.at(-1));
    expect(byId(cut, "land", "c:BBB")).toBeUndefined();
  });

  it("keeps an area whole across the date line", async () => {
    const cut = await make(FIJI_VIEW);
    const island = byId(cut, "land", "c:FFF")!;
    expect(island.parts).toHaveLength(1);
    expect(island.box![0]).toBeGreaterThan(0);
    expect(island.box![2]).toBeLessThan(GRID);
    expect(items(cut, "land")).toHaveLength(1);
  });

  it("cuts the world open, has its outline, and an area on both sides of the cut", async () => {
    const cut = await make({ ...WORLD_VIEW, center: [0, 0] }, 0.5);
    const [sea] = items(cut, "sea");
    // The outline of Equal Earth, bent: far more points than its corners.
    expect(sea!.parts).toHaveLength(1);
    expect(pointsOf(cut, sea!.parts[0]!.arcs).length).toBeGreaterThan(50);
    expect(byId(cut, "land", "c:FFF")!.parts).toHaveLength(2);
    expect((await make(TEST_VIEW)).layers.has("sea")).toBe(false);
    const globe = await make({ ...TEST_VIEW, projection: "globe", width: 2.2 }, 1);
    expect(globe.layers.has("sea")).toBe(true);
    // The far side of the globe is not seen.
    expect(byId(globe, "land", "c:FFF")).toBeUndefined();
  });

  it("gives a sea a place for its name, with the room there is", async () => {
    const wide: MapView = { ...TEST_VIEW, width: 2000 / 6371, center: [44, 40] };
    const sea = byId(await make(wide), "seas", "m:1")!;
    expect(sea.kind).toBe("point");
    const [x, y] = sea.at!;
    // Cut at the lower edge of the view, so its middle is the middle of what is seen.
    expect(x / GRID).toBeGreaterThan(0.2);
    expect(x / GRID).toBeLessThan(0.8);
    expect(y).toBeLessThan(0.5625 * GRID);
    expect(sea.room!).toBeGreaterThan(0.05 * GRID);
  });

  it("makes every projection, turned and moved", async () => {
    for (const projection of [
      "equal-area",
      "world",
      "conformal",
      "mercator",
      "globe",
      "later",
    ]) {
      const view: MapView = {
        ...TEST_VIEW,
        projection,
        turn: 30,
        parallels: projection === "conformal" ? [40, 45] : null,
        offset: [0.01, -0.02],
      };
      const cut = await make(view);
      expect(byId(cut, "land", "d:ccc")!.box, projection).not.toBeNull();
      const project = projectionOf(view, 0.5625, 0);
      const [x, y] = project([44, 42.5])!;
      // The centre is off the middle of the box by the offset.
      expect(x, projection).toBeCloseTo(0.5 - 0.01 / view.width, 9);
      expect(y, projection).toBeCloseTo(0.5625 / 2 + 0.02 / view.width, 9);
      // Turned clockwise: north is up and to the right.
      const [nx, ny] = project([44, 42.6])!;
      expect((Math.atan2(nx - x, y - ny) * 180) / Math.PI, projection).toBeCloseTo(30, 0);
    }
  });

  it("asks only for what is near the view, and as fine as it needs", async () => {
    const asked: unknown[] = [];
    await makeCut(
      { view: TEST_VIEW, aspect: 0.5, languages: ["nb"] },
      {
        ...TEST_SOURCE,
        layers: (request) => {
          asked.push(request);
          return Promise.resolve(new Map());
        },
      },
    );
    const { box, width, rank, languages } = asked[0] as {
      box: number[];
      width: number;
      rank: number;
      languages: string[];
    };
    expect(width).toBe(TEST_VIEW.width);
    expect(rank).toBeCloseTo(8.2 + 3, 1);
    expect(languages).toEqual(["nb"]);
    expect(box[0]).toBeGreaterThan(36);
    expect(box[0]).toBeLessThan(38);
    expect(box[2]).toBeGreaterThan(50);
    expect(box[2]).toBeLessThan(52);
  });

  it("has none of the data's items when none are in view", async () => {
    const cut = await make({ ...TEST_VIEW, center: [-120, 10] });
    expect([...cut.layers.keys()]).toEqual(["grid"]);
    expect(TEST_LAYERS.size).toBeGreaterThan(1);
  });
});

describe("boundsOf", () => {
  const at = (
    center: [number, number],
    width: number,
    projection = "equal-area",
  ): readonly number[] =>
    boundsOf({ ...TEST_VIEW, projection, center, width }, 0.6).map(Math.round);
  it("holds what is seen, across the date line, at the poles and round the globe", () => {
    const [west, south, east, north] = at([0, 0], 0.2);
    expect([west, south, east, north]).toEqual([-6, -4, 6, 4]);
    const fiji = at([179, -18], 0.2);
    expect(fiji[0]).toBeGreaterThan(171);
    expect(fiji[2]).toBeGreaterThan(184);
    expect(at([0, 89], 0.2)).toEqual([-180, 82, 180, 90]);
    expect(at([0, -90], 0.2)).toEqual([-180, -90, 180, -83]);
    expect(at([11, 0], 5.6, "world")).toEqual([-180, -90, 180, 90]);
    // With the edge of the globe in view, all of it.
    expect(at([11, 0], 3, "globe")).toEqual([-180, -90, 180, 90]);
  });
});

describe("shareArcs", () => {
  const lines = (...all: [ring: boolean, ...points: [number, number][]][]): Lines => {
    const out = new Lines();
    for (const [ring, ...points] of all) {
      for (const [x, y] of points) out.add(x, y);
      out.end(ring);
    }
    return out;
  };
  it("cuts where lines meet and part, and finds the same line backwards", () => {
    // Two squares side by side, and a line along the side they share and on.
    const { arcs, refs } = shareArcs(
      lines(
        [true, [0, 0], [10, 0], [10, 10], [0, 10]],
        [true, [10, 0], [20, 0], [20, 10], [10, 10]],
        [false, [10, 10], [10, 0], [10, -5]],
      ),
    );
    expect(arcs.start.length - 1).toBe(4);
    const [left, right, line] = refs;
    const side = left!.find((ref) => right!.includes(~ref))!;
    expect(line).toHaveLength(2);
    expect([side, ~side]).toContain(line![0]);
  });
  it("finds a ring again whatever point it begins at, either way round", () => {
    const { arcs, refs } = shareArcs(
      lines(
        [true, [0, 0], [10, 0], [10, 10], [0, 10]],
        [true, [10, 10], [0, 10], [0, 0], [10, 0]],
        [true, [0, 10], [10, 10], [10, 0], [0, 0]],
      ),
    );
    expect(arcs.start.length - 1).toBe(1);
    expect(refs).toEqual([[0], [0], [~0]]);
  });
  it("leaves out points that are the same at the grid, and what is then nothing", () => {
    const gathered = lines(
      [true, [0, 0], [0, 0], [5, 0], [5, 0]],
      [false, [3, 3], [3, 3]],
      [false, [0, 0], [1, 1], [1, 1], [2, 0]],
    );
    expect(gathered.ring).toEqual([false]);
    expect(gathered.size).toBe(3);
  });
});

describe("weigh", () => {
  it("weighs points by the area they span, and never one taken out later for less", () => {
    // A spike of 100 by 10 on a line, and a bump of 2 on its side.
    const points = [0, 0, 100, 0, 105, 100, 110, 0, 160, 2, 210, 0];
    const weights = new Uint8Array(6);
    weigh(points, 0, 6, weights);
    expect([weights[0], weights[5]]).toEqual([FIXED, FIXED]);
    expect(weights[4]).toBe(weightOf(100));
    expect(weights[2]).toBeGreaterThanOrEqual(weightOf(500));
    const closed = new Uint8Array(5);
    weigh([0, 0, 10, 0, 10, 10, 0, 10, 0, 0], 0, 5, closed);
    // The last point of a ring to go spans no area by itself.
    expect(Math.min(...closed.slice(1, 4))).toBe(weightOf(50));
  });
});

describe("deepestPoint", () => {
  it("is inside an area whose centre is not", () => {
    // A horseshoe, thicker at the bottom.
    const horseshoe = [0, 0, 0, 100, 100, 100, 100, 0, 80, 0, 80, 60, 20, 60, 20, 0];
    const middle = deepestPoint([horseshoe])!;
    expect(middle.y).toBeGreaterThan(60);
    // Between the notch and the bottom, 40 apart.
    expect(middle.room).toBeGreaterThan(19.5);
    expect(middle.room).toBeLessThanOrEqual(24.5);
    expect(deepestPoint([[0, 0, 10, 0, 20, 0]])).toBeNull();
    expect(deepestPoint([])).toBeNull();
  });
});

describe("gridStep", () => {
  it("has at least six lines across", () => {
    for (const width of [0.001, 0.01, 0.157, 0.72, 2, 5.6]) {
      const across = Math.min(360, (width * 180) / Math.PI);
      expect(across / gridStep(width)).toBeGreaterThanOrEqual(5.7);
    }
  });
});
