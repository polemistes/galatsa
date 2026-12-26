// SPDX-License-Identifier: GPL-3.0-or-later

// What is written is what is read, and damaged bytes give a problem, never an error.

import { describe, expect, it } from "vitest";
import { MAGIC } from "../../src/format.ts";
import { type MapLayer, openLayer } from "../../src/layer.ts";
import { openLanguages, openNames, searchNames } from "../../src/names.ts";
import {
  disagreements,
  placingOf,
  shownAs,
  type Standing,
  standings,
} from "../../src/standings.ts";
import { boxOf } from "./boxes.ts";
import { Points, toSteps } from "./grid.ts";
import { namesFiles } from "./names-files.ts";
import { polygonsOf } from "./topology.ts";
import { pack, writeLayer } from "./write.ts";

const point = (points: Points, [x, y]: readonly [number, number]): number =>
  points.add(toSteps(x), toSteps(y));

/**
 * Two countries side by side across the date line, 170 to 180 and 180 to 190 east, from
 * the equator to 9 north, and an island of the second at 200 east.
 */
function twoCountries(extra: Record<string, unknown> = {}): Uint8Array {
  const points = new Points(0);
  const line = (...places: (readonly [number, number])[]): number[] =>
    places.map((place) => point(points, place));
  const arcs = [
    // The border, going north, with the first country on its left.
    { points: line([180, 0], [180, 9]), left: 0, right: 1 },
    { points: line([180, 9], [170, 9], [170, 0], [180, 0]), left: 0, right: -1 },
    { points: line([180, 0], [-170, 0], [-170, 9], [180, 9]), left: 1, right: -1 },
    {
      points: line([-160, 0], [-160, 1], [-159, 1], [-159, 0], [-160, 0]),
      left: -1,
      right: 1,
    },
  ];
  const polygons = polygonsOf(points, arcs, (label) => label);
  const box = (index: number) => boxOf(points, arcs[index]!.points);
  return writeLayer({
    data: "test-1",
    layer: "land",
    level: "10m",
    classes: [
      ["country", "area"],
      ["border", "line"],
      ["capital", "point"],
    ],
    items: [
      {
        id: "c:AAA",
        class: "country",
        rank: 1.7,
        tint: 0,
        polygons: polygons.get(0)!,
        box: box(1),
      },
      {
        id: "c:BBB",
        class: "country",
        rank: 3,
        tint: 1,
        polygons: polygons.get(1)!,
        box: box(2),
      },
      { class: "border", rank: 0, lines: [0], box: box(0), between: ["c:AAA", "c:BBB"] },
    ],
    arcs: arcs.map((arc) => arc.points),
    points,
    extra,
  });
}

const open = async (file: Uint8Array): Promise<MapLayer> => {
  const result = await openLayer(file);
  if (!result.ok) throw new Error(result.problem);
  return result.value;
};

describe("a layer", () => {
  it("is read as it was written", async () => {
    const layer = await open(twoCountries());
    expect(layer).toMatchObject({ data: "test-1", layer: "land", level: "10m" });
    expect(
      layer.items.map(({ id, kind, rank, tint }) => ({ id, kind, rank, tint })),
    ).toEqual([
      { id: "c:AAA", kind: "area", rank: 1.7, tint: 0 },
      { id: "c:BBB", kind: "area", rank: 3, tint: 1 },
      { id: undefined, kind: "line", rank: 0, tint: undefined },
    ]);
    const border = layer.items[2]!;
    expect(border.between).toEqual(["c:AAA", "c:BBB"]);
    expect(layer.geometry(border)).toEqual({
      type: "MultiLineString",
      coordinates: [
        [
          [-180, 0],
          [-180, 9],
        ],
      ],
    });
  });

  it("has both countries use the arc between them, one of them backwards", async () => {
    const layer = await open(twoCountries());
    const [first, second] = ["c:AAA", "c:BBB"].map((id) =>
      layer.polygons(layer.find(id)!).flat(2),
    );
    const [border] = layer.lines(layer.items[2]!);
    expect(first).toContain(~border!);
    expect(second).toContain(border);
  });

  it("gives what is in a box, also across the date line", async () => {
    const layer = await open(twoCountries());
    const ids = (box: [number, number, number, number]): (string | undefined)[] =>
      layer.inside(box).map(({ id }) => id);
    expect(ids([172, 2, 174, 4])).toEqual(["c:AAA"]);
    expect(ids([-175, 2, -174, 4])).toEqual(["c:BBB"]);
    expect(ids([175, 2, 185, 4])).toEqual(["c:AAA", "c:BBB", undefined]);
    expect(ids([-180, -90, 180, 90])).toHaveLength(3);
    expect(ids([0, 0, 10, 10])).toEqual([]);
    expect(ids([174, 2, 172, 4])).toEqual([]);
    expect(ids([NaN, 0, 1, 1])).toEqual([]);
  });

  it("gives only the pieces of a country that meet a box", async () => {
    const layer = await open(twoCountries());
    const country = layer.find("c:BBB")!;
    const count = (box?: [number, number, number, number]): number =>
      layer.geometry(country, box).coordinates.length;
    expect(count()).toBe(2);
    expect(count([-178, 1, -177, 2])).toBe(1);
    // Inside the country, where none of its lines is.
    expect(count([-174, 4, -173, 5])).toBe(1);
    expect(count([-161, -1, -158, 2])).toBe(1);
    expect(count([0, 0, 1, 1])).toBe(0);
  });
});

describe("damaged files", () => {
  it("are told apart", async () => {
    const file = twoCountries();
    const problem = async (bytes: Uint8Array): Promise<unknown> => {
      const result = await openLayer(bytes);
      return result.ok ? "none" : result.problem;
    };
    expect(await problem(new TextEncoder().encode("<!doctype html>"))).toBe(
      "not-map-data",
    );
    expect(await problem(new Uint8Array())).toBe("not-map-data");
    expect(await problem(file.subarray(0, file.length - 5))).toBe("damaged");
    expect(await problem(pack({ v: 2 }, []))).toBe("too-new");
    expect(await problem(pack({ v: 1, data: "x" }, []))).toBe("damaged");
    expect(await problem(file)).toBe("none");
  });

  it("never make the reader throw", { timeout: 30_000 }, async () => {
    const names = namesFiles(
      [
        {
          id: "c:AAA",
          names: { nb: "Ålland", en: "Alland", also: ["Olland"], others: { sv: "Å" } },
          rank: 2,
          box: [0, 0, 10, 10],
        },
      ],
      new Set(["c:AAA"]),
      [],
    );
    const files = [
      twoCountries({ standings: { areas: { "d:x": { placements: { un: "own" } } } } }),
      names.get("names-50m.gmd")!,
      names.get("languages-50m.gmd")!,
    ];
    // The same numbers every time.
    let seed = 7;
    const random = (below: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed % below;
    };
    const { inflateSync, deflateSync } = await import("fflate");
    const tryAll = async (bytes: Uint8Array): Promise<void> => {
      const layer = await openLayer(bytes);
      if (layer.ok) {
        for (const item of layer.value.items) layer.value.geometry(item, [0, 0, 180, 10]);
        layer.value.arc(1e9);
        standings(layer.value);
      }
      const read = await openNames(bytes);
      if (read.ok) searchNames([read.value], "a");
      const languages = await openLanguages(bytes);
      if (languages.ok) languages.value.get("c:AAA", "sv");
    };
    for (let round = 0; round < 1500; round++) {
      const file = files[round % files.length]!;
      const packed = file.slice(MAGIC.length);
      // Half of them damaged before packing, so that the damage gets past the unpacking.
      const isInside = round % 2 === 0;
      const bytes = isInside ? inflateSync(packed) : packed;
      for (let change = 0; change <= random(3); change++) {
        bytes[random(bytes.length)] = random(256);
      }
      const cut = random(4) === 0 ? bytes.subarray(0, random(bytes.length)) : bytes;
      const body = isInside ? deflateSync(cut) : cut;
      const damaged = new Uint8Array(MAGIC.length + body.length);
      damaged.set(new TextEncoder().encode(MAGIC));
      damaged.set(body, MAGIC.length);
      await tryAll(damaged);
    }
  });
});

describe("sets of borders", () => {
  const areas: Record<string, Standing> = {
    // As a set of a later edition could have it: Norway sees the first one differently.
    "c:AAA": {
      placements: { un: "of:c:BBB", "c:NOR": "own" },
      controlledBy: ["self"],
      claimedBy: ["c:BBB"],
    },
    "c:BBB": { placements: { un: "marked" }, controlledBy: [], claimedBy: [] },
  };
  const name = (nb: string) => ({ nb, nn: nb, en: nb });
  const recognitions = [
    { id: "un", names: name("FN") },
    { id: "c:NOR", names: name("Norge") },
  ];

  it("are read, with the areas they do not agree on", async () => {
    const layer = await open(
      twoCountries({
        standings: { recognitions, areas, replaced: { "d:x": ["c:AAA"] } },
      }),
    );
    const all = standings(layer);
    expect(all).toEqual({ recognitions, areas, replaced: { "d:x": ["c:AAA"] } });
    const differ = (box: [number, number, number, number]): (string | undefined)[] =>
      disagreements(layer, all, box).map(({ id }) => id);
    expect(differ([170, 0, 190, 10])).toEqual(["c:AAA"]);
    expect(differ([-175, 2, -174, 4])).toEqual([]);
  });

  it("follow the UN where a set says nothing, and the user before any set", async () => {
    const all = { recognitions, areas, replaced: {} };
    expect(placingOf(areas["c:BBB"]!, "c:NOR")).toBe("marked");
    expect(shownAs("c:AAA", all)).toEqual({ as: "c:BBB", marked: false });
    expect(shownAs("c:AAA", all, "c:NOR")).toEqual({ as: "c:AAA", marked: false });
    expect(shownAs("c:AAA", all, "of a later edition")).toEqual({
      as: "c:BBB",
      marked: false,
    });
    expect(shownAs("c:AAA", all, "c:NOR", "marked")).toEqual({
      as: "c:AAA",
      marked: true,
    });
    expect(shownAs("c:CCC", all, "c:NOR")).toEqual({ as: "c:CCC", marked: false });
    expect(shownAs("constructor", all)).toEqual({ as: "constructor", marked: false });
  });

  it("leave out what is damaged", async () => {
    const layer = await open(
      twoCountries({
        standings: {
          recognitions: [...recognitions, { id: 3 }, null],
          areas: { ...areas, "d:x": { placements: { un: "somewhere" } }, "d:y": 4 },
          replaced: { "d:x": "c:AAA" },
        },
      }),
    );
    expect(standings(layer)).toEqual({ recognitions, areas, replaced: {} });
    expect(standings(await open(twoCountries()))).toEqual({
      recognitions: [],
      areas: {},
      replaced: {},
    });
  });
});
