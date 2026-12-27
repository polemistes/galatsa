// SPDX-License-Identifier: GPL-3.0-or-later

// The cut of a map of a small area (docs/adr/0089-details-for-a-map.md), from vector
// tiles with a small country in them that is made up in ../tiles/test-vector.ts.

import { describe, expect, it } from "vitest";
import { GRID, readCut, zoomOf, type CutItem, type MapCut } from "../cut.ts";
import type { ElementData } from "@galatsa/core";
import { readMap, type MapWindow } from "../model.ts";
import { namesOn } from "../names-on-map.ts";
import { TEST_VIEW } from "../test-world.ts";
import { ShownPlaces, tilesOn } from "../tiles/grid.ts";
import { detailLevel } from "../tiles/level.ts";
import {
  smallCountry,
  tileOf,
  vectorTile,
  type TestThing,
} from "../tiles/test-vector.ts";
import {
  Room,
  areasOn,
  fillGaps,
  makeDetails,
  namesOf,
  type DetailTiles,
} from "./details.ts";

const ASPECT = 0.5625;
const HERE: [number, number] = [10.4, 63.4];
const viewOf = (km: number, center = HERE): MapWindow => ({
  ...TEST_VIEW,
  center,
  width: km / 6371,
  offset: [0, 0],
});
const SOURCE = {
  name: "Test",
  license: "Test",
  credit: "© Test",
  required: true as const,
};
const LANGUAGES = ["nb", "nn", "en"];

const tilesFor = (view: MapWindow, things: readonly TestThing[]): DetailTiles => ({
  tiles: tilesOn(new ShownPlaces(view, ASPECT), detailLevel(view)).map((tile) => [
    tile,
    tileOf(tile, things),
  ]),
  data: "osm-20261220",
  sources: [SOURCE],
  countries: null,
  recognitions: [],
  disputed: () => [],
  seas: [],
});

async function cutOf(
  view: MapWindow,
  things = smallCountry(HERE),
  more: Partial<DetailTiles> = {},
): Promise<MapCut> {
  const from = { ...tilesFor(view, things), ...more };
  const request = { view, aspect: ASPECT, languages: LANGUAGES };
  return (await readCut(await makeDetails(request, from)))!;
}

/** The points of all of an item, in widths of the map. */
const pointsOf = (cut: MapCut, { parts }: CutItem): [number, number][] =>
  parts.flatMap(({ arcs }) =>
    arcs.flatMap((ref) => {
      const { points, start, count } = cut.arcs.at(-1, ref < 0 ? ~ref : ref);
      return Array.from({ length: count }, (_, i): [number, number] => [
        points[2 * (start + i)]! / GRID,
        points[2 * (start + i) + 1]! / GRID,
      ]);
    }),
  );
/** How much of the map the areas of a layer cover, those that lie over each other twice. */
const shareOf = (cut: MapCut, layer: string): number =>
  (cut.layers.get(layer) ?? [])
    .flatMap(({ parts }) => parts)
    .reduce((sum, { arcs }) => sum + cut.arcs.turn(arcs) / 2, 0) /
  (GRID * GRID * ASPECT);

describe("the cut of a map of a small area", () => {
  it.each([10, 40, 150])("has what is in the tiles, %i km wide", async (km) => {
    const view = viewOf(km);
    const { tiles } = tilesFor(view, []);
    expect(tiles.length).toBeGreaterThan(3);
    const cut = await cutOf(view);
    const classes = (layer: string): string[] => [
      ...new Set((cut.layers.get(layer) ?? []).map((item) => item.class ?? "")),
    ];
    expect(classes("roads").sort()).toEqual(["motorway", "secondary-road", "street"]);
    expect(classes("rivers")).toEqual(["river"]);
    expect(cut.layers.get("land")).toHaveLength(1);
    expect([cut.data, cut.sources]).toEqual(["osm-20261220", [SOURCE]]);
    expect(cut.kilometres![0]).toBeCloseTo(km, 0);
    expect(cut.layers.get("urban")!.length).toBeGreaterThan(0);
    if (km < 40) return;
    // The sea is all that is west of the coast, whatever tiles it is in.
    const sea = km === 40 ? (20 - 8) / 40 : ((60 - 8) / 150) * (60 / (150 * ASPECT));
    expect(shareOf(cut, "ocean")).toBeGreaterThan(0.95 * sea);
    // The pieces lie a little over each other, and go on a little outside the map.
    expect(shareOf(cut, "ocean")).toBeLessThan(1.3 * sea);
    const wood = (Math.PI * (5 ** 2 - 1.5 ** 2)) / (km * km * ASPECT);
    expect(shareOf(cut, "forest") / wood).toBeGreaterThan(0.95);
    expect(shareOf(cut, "forest") / wood).toBeLessThan(1.15);
  });

  it("joins what goes over the edges of tiles", async () => {
    const view = viewOf(40);
    const cut = await cutOf(view);
    const [motorway, ...others] = cut.layers
      .get("roads")!
      .filter((item) => item.class === "motorway");
    expect(others).toEqual([]);
    expect(motorway!.parts).toHaveLength(1);
    // From the top of the map to its foot, a little outside it.
    const [, top, , foot] = motorway!.box!;
    expect(top).toBeLessThan(0);
    expect(foot).toBeGreaterThan(GRID * ASPECT);
    // The same goes for the coast, which is a line of its own for what is drawn along it.
    const coast = cut.layers.get("shores")!.filter((item) => item.class === "coast");
    expect(coast).toHaveLength(1);
    // Nowhere along the edge of a tile, which would be a straight line across the map.
    const points = pointsOf(cut, coast[0]!);
    const steps = points
      .slice(1)
      .map(([x, y], i) => Math.hypot(x - points[i]![0], y - points[i]![1]));
    expect(Math.max(...steps)).toBeLessThan(0.05);
    const lake = cut.layers.get("shores")!.filter((item) => item.class === "lake");
    expect(lake).toHaveLength(1);
  });

  it("puts everything where it is", async () => {
    const view = viewOf(40);
    const cut = await cutOf(view);
    const town = cut.layers.get("places")!.find(({ names }) => names?.[0] === "Storby")!;
    // Three kilometres west of the middle and one north.
    expect(town.at![0] / GRID).toBeCloseTo(0.5 - 3 / 40, 3);
    expect(town.at![1] / GRID).toBeCloseTo(ASPECT / 2 - 1 / 40, 3);
    expect(town.id).toBe("p:o11");
    const [x0, y0, x1, y1] = cut.layers
      .get("shores")!
      .find((item) => item.class === "lake")!.box!;
    expect((x0 + x1) / 2 / GRID).toBeCloseTo(0.5 + 6 / 40, 2);
    expect((y0 + y1) / 2 / GRID).toBeCloseTo(ASPECT / 2 - 4 / 40, 2);
    expect((x1 - x0) / GRID).toBeCloseTo(3 / 40, 2);
  });

  it("has names in every language asked for, for rivers and waters too", async () => {
    const cut = await cutOf(viewOf(40));
    const river = cut.layers.get("rivers")!.find(({ names }) => names !== undefined)!;
    expect(river.names).toEqual(["Storelva", "Storelva", "Big River"]);
    const [fjord] = cut.layers.get("seas")!;
    expect([fjord!.names![0], fjord!.kind]).toEqual(["Vestfjorden", "point"]);
    // As far as to the edge of the map, five kilometres.
    expect((fjord!.room! / GRID) * 40).toBeCloseTo(5, 0);
    const lake = cut.layers.get("lakes")!.find(({ kind }) => kind === "point")!;
    expect((lake.room! / GRID) * 40).toBeGreaterThan(1.1);
    expect((lake.room! / GRID) * 40).toBeLessThan(1.7);
  });

  it("writes the names of waters on the water, and of its lakes and rivers when asked", async () => {
    const view = { ...viewOf(40), id: "v", auto: true };
    const cut = await cutOf(view);
    const box = { w: 960, h: 960 * ASPECT };
    const named = (layers: Record<string, unknown> = {}) => {
      const data = { view, language: "nb", layers: { $y: "map", entries: layers } };
      return namesOn(
        readMap(data as unknown as ElementData, () => {}),
        cut,
        box,
      );
    };
    const plain = named();
    const texts = plain.names.map(({ text }) => text);
    expect(texts).toEqual(
      expect.arrayContaining(["Vestfjorden", "Storby", "Skogen", "Lia"]),
    );
    expect(texts).not.toContain("Storvatnet");
    const fjord = plain.names.find(({ id }) => id === "w:o41")!;
    expect(plain.under(fjord.box)).toBe("open sea");
    const all = named({ "lakeNames/on": true, "riverNames/on": true });
    expect(all.names.map(({ id }) => id)).toContain("w:o51");
    expect(all.names.some(({ id }) => id.startsWith("w:r-"))).toBe(true);
  });

  it("has the seas of the program's own data where the tiles have no name for them", async () => {
    const view = viewOf(40);
    const all = [0, 0, 1, 0, 1, ASPECT, 0, ASPECT];
    const sea = (id: string, name: string) => ({
      item: { id, rank: 5, names: [name, name, name] },
      rings: [all],
    });
    const cut = await cutOf(view, undefined, {
      seas: [sea("w:1", "Norskehavet"), sea("w:2", "Vestfjorden")],
    });
    const names = cut.layers.get("seas")!.map((item) => [item.id, item.names![0]]);
    expect(names).toEqual([
      ["w:o41", "Vestfjorden"],
      ["w:1", "Norskehavet"],
    ]);
    const [x] = cut.layers.get("seas")![1]!.at!;
    expect(x / GRID).toBeLessThan(0.3);
  });

  it("is made of whatever is in the tiles", async () => {
    const view = viewOf(40);
    const { tiles } = tilesFor(view, smallCountry(HERE));
    const odd = vectorTile([
      {
        name: "water",
        features: [
          { type: "area", parts: [[0, 0, 0, 0, 0, 0]] },
          { type: "area", tags: { class: 7 }, parts: [[-9000, 5, 9000, 5, 9000, 9000]] },
        ],
      },
      {
        name: "transportation",
        features: [
          { type: "line", tags: { class: "__proto__" }, parts: [[0, 0, 100, 100]] },
          { type: "point", tags: { class: "motorway" }, parts: [[0, 0]] },
          { type: "line", tags: { class: "motorway" }, parts: [[5, 5, 5, 5]] },
        ],
      },
      {
        name: "place",
        features: [
          { type: "point", tags: { class: "constructor", name: "x" }, parts: [[1, 1]] },
          { type: "point", tags: { class: "city", name: "\u0007" }, parts: [[1, 1]] },
          {
            type: "point",
            tags: { class: "city", rank: Infinity, name: "Stor".repeat(500) },
            parts: [[2048, 2048]],
          },
        ],
      },
    ]);
    const mixed = tiles.map(([tile], i) => [tile, i % 2 === 0 ? odd : null] as const);
    const cut = await cutOf(view, [], { tiles: mixed });
    for (const { names } of cut.layers.get("places") ?? [])
      expect(names![0]!.length).toBeLessThanOrEqual(100);
    const text = new TextEncoder().encode("no tile at all");
    const none = await cutOf(view, [], { tiles: tiles.map(([tile]) => [tile, text]) });
    expect([...none.layers.keys()].sort()).toEqual(["land", "places"]);
  });

  it("is given up when nobody waits for it", async () => {
    const view = viewOf(150);
    const stop = new AbortController();
    const request = { view, aspect: ASPECT, languages: LANGUAGES };
    const making = makeDetails(request, tilesFor(view, smallCountry(HERE)), stop.signal);
    stop.abort();
    await expect(making).rejects.toThrow();
  });

  it("tells how much of the map is sea", async () => {
    const view = viewOf(40);
    const from = tilesFor(view, smallCountry(HERE));
    const sea = await areasOn({ view, aspect: ASPECT }, from, "ocean");
    expect(new Room(sea, ASPECT).at(0.1, 0.3)).toBeGreaterThan(0.09);
    expect(new Room(sea, ASPECT).at(0.9, 0.3)).toBe(0);
  });
});

describe("the names of a place", () => {
  const tags =
    (all: Record<string, string>) =>
    (key: string): string | undefined =>
      all[key];

  it("are its own in each language, else the ones on the spot, in letters that can be read", () => {
    const moscow = tags({
      name: "Москва",
      "name:latin": "Moskva",
      "name:en": "Moscow",
      "name:no": "Moskva",
      "name:de": "Moskau",
    });
    expect(namesOf(moscow, ["nb", "nn", "en", "de", "fr", "ru", "el"])).toEqual([
      "Moskva",
      "Moskva",
      "Moscow",
      "Moskau",
      "Moskva",
      "Москва",
      "Moskva",
    ]);
    expect(namesOf(tags({ name: "Lia" }), ["nb", "en", "ru"])).toEqual([
      "Lia",
      "Lia",
      "Lia",
    ]);
    expect(namesOf(tags({}), ["nb"])).toBeNull();
  });
});

describe("the places a map shows", () => {
  const place = (x: number, y: number, rank: number, kind = "village") => ({
    at: [x, y] as const,
    rank,
    kind,
    isCapital: false,
  });

  it("are the largest there are where there are no large ones", () => {
    const zoom = zoomOf(150 / 6371);
    const places = [
      place(0.05, 0.05, 9),
      place(0.06, 0.06, 11.6),
      // By itself, in another part of the map: the larger of two.
      place(0.6, 0.3, 11.9),
      place(0.61, 0.31, 11.6),
      // Part of a town is no place of its own.
      place(0.9, 0.05, 12, "suburb"),
    ];
    fillGaps(places, zoom);
    expect(places.map(({ rank }) => rank <= zoom - 0.5)).toEqual([
      true,
      false,
      false,
      true,
      false,
    ]);
    expect(places[0]!.rank).toBe(9);
  });
});
