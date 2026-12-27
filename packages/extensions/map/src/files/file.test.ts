// SPDX-License-Identifier: GPL-3.0-or-later

// What the user can choose of a map file, and what comes of it
// (docs/adr/0086-importing-map-files.md): years, names, what a map shows, areas that are
// others put together, and no more than there can be.

import { describe, expect, it, vi } from "vitest";
import type { MapWindow } from "../model.ts";
import { creditOf, yearInName, yearOf } from "./facts.ts";
import { around, MapFile, type FileChoice } from "./file.ts";
import { MOST } from "./file-limits.ts";
import { FileError } from "./json.ts";

vi.setConfig({ testTimeout: 60_000 });

type Properties = Record<string, unknown>;
const box = (west: number, south: number, east: number, north: number) => [
  [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ],
];
const area = (
  properties: Properties,
  ...sides: [west: number, south: number, east: number, north: number]
) => ({
  type: "Feature",
  properties,
  geometry: { type: "Polygon", coordinates: box(...sides) },
});
const point = (properties: Properties, x: number, y: number) => ({
  type: "Feature",
  properties,
  geometry: { type: "Point", coordinates: [x, y] },
});
const open = (features: unknown[], more: object = {}): MapFile =>
  new MapFile(
    new TextEncoder().encode(
      JSON.stringify({ type: "FeatureCollection", ...more, features }),
    ),
  );
const ALL: FileChoice = {
  year: null,
  name: "name",
  window: null,
  wholes: false,
  without: [],
  language: "en",
};
const namesOf = (file: MapFile, choice: Partial<FileChoice> = {}): string[] =>
  file.count({ ...ALL, ...choice }).list!.map(({ name }) => name);
const EUROPE: MapWindow = {
  projection: "equal-area",
  center: [15, 54],
  turn: 0,
  parallels: null,
  width: 0.75,
  offset: [0, 0],
};
const window = { view: EUROPE, aspect: 9 / 16 };

describe("the years of a file", () => {
  const empires = open([
    area({ Name: "Old", FromYear: -500, ToYear: 100 }, 0, 40, 10, 50),
    area({ Name: "New", FromYear: 101, ToYear: 1914 }, 0, 40, 10, 50),
    area({ Name: "Still", FromYear: 1900, ToYear: null }, 20, 40, 30, 50),
  ]);

  it("are from one to another for each, both with it", () => {
    expect(empires.facts("en").years).toEqual({ form: "span", first: -500, last: 1914 });
    const names = (year: number): string[] => namesOf(empires, { year, name: "Name" });
    expect(names(-501)).toEqual([]);
    expect(names(-500)).toEqual(["Old"]);
    expect(names(100)).toEqual(["Old"]);
    expect(names(101)).toEqual(["New"]);
    expect(names(1914)).toEqual(["New", "Still"]);
    expect(names(2026)).toEqual(["Still"]);
    expect(empires.make({ ...ALL, year: 1914, name: "Name" }).areas).toHaveLength(2);
  });

  it("are one for each thing", () => {
    const { years } = open([
      point({ year: "1914" }, 0, 0),
      point({ year: 1900 }, 0, 0),
      point({ year: "1914" }, 0, 0),
    ]).facts("en");
    expect(years).toEqual({ form: "list", years: [1900, 1914] });
  });

  it("are not asked for where all have the same, or few have any", () => {
    for (const all of [
      [{ start: 1914, end: 1918 }, { start: 1914, end: 1918 }], // prettier-ignore
      [{ from: "Oslo", to: "Bergen" }, { from: "Bergen", to: "Voss" }], // prettier-ignore
      [{ year: "a" }, { year: 7 }],
      [{ length: 12 }, {}],
    ] as Properties[][])
      expect(open(all.map((one) => point(one, 0, 0))).facts("en").years).toBeNull();
  });

  it("are read from numbers and dates", () => {
    const read = [1914, "1914", "-500", "1914-08-01", "1914.0", "-0044-03-15"].map(
      yearOf,
    );
    expect(read).toEqual([1914, 1914, -500, 1914, 1914, -44]);
    expect([null, "", undefined].map(yearOf)).toEqual([null, null, null]);
    for (const other of ["Oslo", 1e9, "19140801", {}, true, NaN, "1914 or so"])
      expect(yearOf(other), String(other)).toBeUndefined();
  });

  it("can be in the file's name", () => {
    expect(yearInName("world_1914.geojson")).toBe(1914);
    expect(yearInName("world_bc500.geojson")).toBe(-500);
    expect(yearInName("Europe 1815.json")).toBe(1815);
    for (const none of ["ne_110m_admin_0.geojson", "municipalities.geojson", "a12.json"])
      expect(yearInName(none), none).toBeNull();
  });
});

describe("the names of a file", () => {
  const first = (features: Properties[], language = "en"): string | undefined =>
    open(features.map((one) => point(one, 0, 0))).facts(language).names[0]?.key;

  it("are guessed by what the field is called, in the language of the program", () => {
    const land = { id: 7, NAME: "Norway", "name:nb": "Norge", ISO: "NOR" };
    expect(first([land])).toBe("NAME");
    expect(first([land], "nb")).toBe("name:nb");
    // Not a language that only a few are translated to.
    const few = [land, { NAME: "Sweden" }, { NAME: "Fiji" }, { NAME: "Chad" }];
    expect(first(few, "nb")).toBe("NAME");
    expect(first([{ kode: "0301", kommunenavn: "Oslo" }], "nb")).toBe("kommunenavn");
  });

  it("are else what is most like names", () => {
    const things = ["Bergen", "Oslo", "Voss"].map((sted, i) => ({
      type: "town",
      nr: String(i),
      sted,
    }));
    expect(first(things)).toBe("sted");
  });

  it("are texts and nothing else, and not too long", () => {
    const file = open([
      point({ name: `  a\n\tb \u0000${"x".repeat(1000)}` }, 0, 0),
      point({ name: "\ud800 broken" }, 0, 0),
      point({ name: { deep: 1 } }, 0, 0),
      point({ name: 12 }, 0, 0),
      point(JSON.parse('{"__proto__": {"name": "none"}}') as Properties, 0, 0),
    ]);
    const names = file.make(ALL).places.map(({ name }) => name);
    expect(names[0]).toHaveLength(200);
    expect(names[0]!.startsWith("a b xxx")).toBe(true);
    expect(names.slice(1)).toEqual(["\ufffd broken", "", "12", ""]);
  });
});

describe("what a map shows of a file", () => {
  const file = open([
    area({ name: "France" }, -2, 43, 7, 50),
    area({ name: "Brazil" }, -70, -30, -40, 0),
    // All of the map is inside it, and none of its corners on the map.
    area({ name: "Everywhere" }, -60, 0, 90, 85),
    point({ name: "Oslo" }, 10.75, 59.91),
    point({ name: "Lima" }, -77, -12),
    {
      type: "Feature",
      properties: { name: "Meridian" },
      geometry: { type: "LineString", coordinates: [[15, -80], [15, 80]] }, // prettier-ignore
    },
    // Its box goes round the globe, and it is far away.
    {
      type: "Feature",
      properties: { name: "Fiji" },
      geometry: {
        type: "MultiPolygon",
        coordinates: [box(177, -19, 180, -16), box(-180, -19, -178, -16)],
      },
    },
  ]);

  it("is what has a part of itself there", () => {
    expect(namesOf(file, { window })).toEqual([
      "Everywhere",
      "France",
      "Meridian",
      "Oslo",
    ]);
    const { areas, lines, places } = file.count({ ...ALL, window });
    expect([areas, lines, places]).toEqual([2, 1, 1]);
  });

  it("is told of a map on either side of the date line", () => {
    const pacific = { view: { ...EUROPE, center: [-179, -17] as const }, aspect: 1 };
    expect(namesOf(file, { window: pacific })).toEqual(["Fiji"]);
  });
});

describe("what comes of a choice", () => {
  it("is without what was taken out, which is listed still", () => {
    const file = open([point({ name: "a" }, 0, 0), point({ name: "b" }, 0, 0)]);
    const { id } = file.count(ALL).list![0]!;
    const counted = file.count({ ...ALL, without: [id] });
    expect([counted.places, counted.list!.length]).toEqual([1, 2]);
    expect(file.make({ ...ALL, without: [id] }).places.map(({ name }) => name)).toEqual([
      "b",
    ]);
  });

  it("is without areas that are others put together, unless they are wanted", () => {
    const file = open([
      area({ name: "England" }, -5, 50, 2, 55),
      area({ name: "(Empire)" }, -5, 50, 2, 59),
      area({ name: "Scotland" }, -5, 55, -2, 59),
      // As large as the one beside it.
      area({ name: "Fife" }, -2, 55, 1, 59),
      area({ name: "Angus" }, 1, 55, 2, 59),
      // The same again, by another name.
      area({ name: "Scots" }, -5, 55, -2, 59),
      area({ name: "France" }, -2, 43, 7, 50),
    ]);
    const { wholes, areas } = file.count(ALL);
    expect([wholes, areas]).toEqual([2, 5]);
    expect(namesOf(file)).toEqual(["Angus", "England", "Fife", "France", "Scots"]);
    expect(namesOf(file, { wholes: true })).toHaveLength(7);
    // Under what is in it.
    const order = file.make({ ...ALL, wholes: true }).areas.map(({ name }) => name);
    expect(order.indexOf("(Empire)")).toBeLessThan(order.indexOf("England"));
  });

  it("has neighbours in different colours, and the smallest last", () => {
    const file = open([
      area({ name: "small" }, 0, 0, 1, 1),
      area({ name: "large" }, 1, 0, 9, 9),
      area({ name: "middle" }, 0, 1, 1, 9),
    ]);
    const { areas } = file.make(ALL);
    expect(areas.map(({ name }) => name)).toEqual(["large", "middle", "small"]);
    expect(new Set(areas.map(({ tint }) => tint)).size).toBe(3);
  });

  it("is no more than there can be, and says how many were left out", () => {
    const many = Array.from({ length: MOST }, (_, i) => point({ name: `${i}` }, 0, 0));
    const file = open([
      ...many,
      area({ name: "large" }, 0, 0, 9, 9),
      area({ name: "small" }, 20, 0, 21, 1),
    ]);
    expect(file.count(ALL).list).toBeNull();
    const made = file.make(ALL);
    expect([made.areas.length, made.places.length, made.tooMany]).toEqual([
      2,
      MOST - 2,
      2,
    ]);
  });

  it("says what could not be drawn", () => {
    const { undrawn, areas } = open([
      area({}, -180, -90, 180, 90),
      area({}, 3, 3, 3, 3),
      area({}, 0, 0, 9, 9),
    ]).make(ALL);
    expect([undrawn, areas.length]).toEqual([2, 1]);
  });

  it("is shown by a new map about it", () => {
    const { look } = open([
      area({}, 170, 60, 180, 70),
      area({}, -180, 60, -170, 70),
    ]).make(ALL);
    expect(Math.abs(look.center[0])).toBeCloseTo(180, 3);
    expect(look.center[1]).toBeGreaterThan(60);
    expect(look.width).toBeLessThan(0.6);
    expect(around([[1, 2, 3, 4], [350, 0, 355, 1]])).toEqual([350, 0, 363, 4]); // prettier-ignore
    expect(around([[-180, -90, 180, 90]])).toEqual([-180, -90, 180, 90]);
  });
});

describe("a file in another coordinate system", () => {
  const problem = (more: object, x: number, y: number): [string, string] => {
    try {
      open([point({}, x, y)], more);
    } catch (error) {
      if (error instanceof FileError) return [error.problem, error.detail];
    }
    return ["none", ""];
  };
  const crs = (name: string) => ({ crs: { type: "name", properties: { name } } });

  it("is told by its name, and is never drawn at the wrong place", () => {
    for (const degrees of [
      "urn:ogc:def:crs:OGC:1.3:CRS84",
      "urn:ogc:def:crs:EPSG::4326",
      "EPSG:4258",
      "urn:ogc:def:crs:EPSG:9.8:4326",
    ])
      expect(problem(crs(degrees), 5, 60), degrees).toEqual(["none", ""]);
    for (const other of ["urn:ogc:def:crs:EPSG::3857", "EPSG:25833"])
      expect(problem(crs(other), 5, 60)).toEqual(["coordinates", other]);
    expect(
      problem({ crs: { type: "EPSG", properties: { code: 25833 } } }, 5, 60),
    ).toEqual(["coordinates", "EPSG:25833"]);
  });

  it("is told by its numbers where the file does not say", () => {
    expect(problem({}, 598_000, 6_643_000)).toEqual(["coordinates", ""]);
    expect(problem({ crs: null }, 598_000, 6_643_000)).toEqual(["coordinates", ""]);
    // One thing among many that is off the Earth is left out.
    const file = open([point({}, 5, 60), point({}, 0, 91)]);
    expect(file.facts("en").nowhere).toBe(1);
    expect(file.count(ALL).places).toBe(1);
  });
});

describe("the source of a file", () => {
  it("is what the file says, as text", () => {
    const about = (more: Properties): string => creditOf(new Map(Object.entries(more)));
    expect(about({ name: "x" })).toBe("");
    expect(about({ attribution: '© <a href="https://example.com">The makers</a>' })).toBe(
      "© The makers",
    );
    expect(
      about({
        license: "CC BY 4.0",
        metadata: { source: "Survey", license: "CC BY 4.0" },
      }),
    ).toBe("Survey. CC BY 4.0");
    expect(about({ copyright: { a: 1 }, credits: ["x"] })).toBe("");
    expect(about({ copyright: "x".repeat(1000) })).toHaveLength(200);
  });
});
