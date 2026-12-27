// SPDX-License-Identifier: GPL-3.0-or-later

// The map's reader (model.ts, part of the file format): every key read,
// missing keys as their defaults, unknown ones kept without a report, and
// total on whatever JSON the data holds.

import type { ElementData } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import {
  LAYERS,
  WORLD_VIEW,
  isLayerValue,
  isView,
  readMap,
  type MapModel,
  type MapView,
} from "./model.ts";
import { THEMES } from "./theme.ts";

const map = (entries: Record<string, unknown>) => ({ $y: "map", entries });
const ASSET = `sha256-${"0a".repeat(32)}`;
const VIEW: MapView = {
  id: "aB3_-",
  projection: "conformal",
  auto: false,
  center: [44, 41.8],
  turn: 12.5,
  parallels: [40, 43.5],
  width: 0.157,
  offset: [0.01, -0.02],
};

function read(data: Record<string, unknown>): { model: MapModel; reports: string[] } {
  const reports: string[] = [];
  const model = readMap(data as ElementData, (key) => reports.push(key));
  return { model, reports };
}

/** A source as something made for a map has it. */
const SOURCE = { name: "S", license: "L", credit: "© S", required: true };

describe("reading a map", () => {
  it("reads every key without reports", () => {
    const { model, reports } = read({
      view: VIEW,
      cut: {
        asset: ASSET,
        for: "aB3_-",
        aspect: 0.5625,
        language: "de",
        fetch: "zW1",
        level: 11,
      },
      relief: { asset: ASSET, for: "old", sources: [SOURCE, { name: "no credit" }, 4] },
      heights: { asset: ASSET, for: "aB3_-", aspect: 0.5, fetch: "xY9", cell: 0.0002 },
      heightsFrom: { service: "mapterhorn", id: "xY9" },
      detailsFrom: { service: "openfreemap", id: "zW1" },
      theme: "atlas",
      layers: map({
        "sea/fill": "#112233",
        "land/fill": "palette:3",
        "land/by": "country",
        "forest/on": false,
        "roads/width": 1.5,
        "roads/dash": "dot",
        "roads/rank": -1,
        "relief/strength": 0.4,
        "places/capitals": false,
        "credit/corner": "nw",
      }),
      areas: map({
        "c:NOR": { fill: "#ff0000" },
        "d:x": {
          fill: { kind: "linear", from: "#000000", to: "#ffffff", angle: 90 },
        },
      }),
      recognition: "c:NOR",
      disputed: map({ "d:x": "marked", "d:y": "own", "d:z": "of:c:NOR" }),
      names: map({
        "p:1/hide": true,
        "p:1/text": "Oslo by",
        "p:2/move": [0.5, -1],
      }),
      language: "de",
    });
    expect(reports).toEqual([]);
    expect(model).toEqual({
      view: VIEW,
      cut: {
        asset: ASSET,
        for: "aB3_-",
        aspect: 0.5625,
        language: "de",
        fetch: "zW1",
        level: 11,
      },
      // Without the shape it was made for: not known.
      relief: { asset: ASSET, for: "old", aspect: 0, sources: [SOURCE] },
      heights: { asset: ASSET, for: "aB3_-", aspect: 0.5, fetch: "xY9", cell: 0.0002 },
      heightsFrom: { service: "mapterhorn", id: "xY9" },
      detailsFrom: { service: "openfreemap", id: "zW1" },
      theme: "atlas",
      layers: {
        sea: { fill: "#112233" },
        land: { fill: "palette:3", by: "country" },
        forest: { on: false },
        roads: { width: 1.5, dash: "dot", rank: -1 },
        relief: { strength: 0.4 },
        places: { capitals: false },
        credit: { corner: "nw" },
      },
      areas: new Map([
        ["c:NOR", { fill: "#ff0000" }],
        ["d:x", { fill: { kind: "linear", from: "#000000", to: "#ffffff", angle: 90 } }],
      ]),
      recognition: "c:NOR",
      disputed: new Map([
        ["d:x", "marked"],
        ["d:y", "own"],
        ["d:z", "of:c:NOR"],
      ]),
      names: new Map([
        ["p:1", { hide: true, text: "Oslo by" }],
        ["p:2", { move: [0.5, -1] }],
      ]),
      language: "de",
    });
  });

  it("reads missing keys as the whole world with no data, as the UN has it", () => {
    const { model, reports } = read({});
    expect(reports).toEqual([]);
    expect(model).toEqual({
      view: WORLD_VIEW,
      cut: null,
      relief: null,
      heights: null,
      theme: "atlas",
      layers: {},
      areas: new Map(),
      recognition: "un",
      disputed: new Map(),
      heightsFrom: null,
      detailsFrom: null,
      names: new Map(),
      language: "en",
    });
    expect(isView(WORLD_VIEW)).toBe(true);
  });

  it("has the program's own data where it cannot tell whose it is", () => {
    for (const from of ["mapterhorn", { service: "mapterhorn" }, { id: "a" }, 4]) {
      const made = { asset: ASSET, for: "a", aspect: 1 };
      const { model, reports } = read({
        heightsFrom: from,
        detailsFrom: from,
        relief: { ...made, fetch: "no id!", cell: -1 },
        cut: { ...made, fetch: 7, level: "11" },
      });
      expect([model.heightsFrom, model.detailsFrom]).toEqual([null, null]);
      expect([model.relief, model.cut]).toEqual([made, made]);
      expect(reports).toEqual(["heightsFrom", "detailsFrom"]);
    }
  });

  it("keeps what a later version may write, without reports", () => {
    const { model, reports } = read({
      theme: "midnight",
      recognition: "au",
      view: { ...VIEW, projection: "winkel", later: true },
      layers: map({ "currents/on": true, "sea/depth": 3, "roads/a/b": 1, odd: 2 }),
      names: map({ "p:1/angle": 3, odd: 1 }),
      language: "sr-Latn",
      more: { any: "thing" },
    });
    expect(reports).toEqual([]);
    expect(model).toMatchObject({
      theme: "midnight",
      recognition: "au",
      view: { projection: "winkel" },
      layers: {},
      language: "sr-Latn",
    });
    expect(model.names.size).toBe(0);
  });

  it("reads what does not fit as the default, and says so", () => {
    const { model, reports } = read({
      view: { ...VIEW, width: 0 },
      cut: { asset: "x", for: "y" },
      relief: 3,
      theme: "",
      layers: map({ "sea/fill": "blue", "roads/on": 1, "roads/width": -1 }),
      areas: map({ "c:NOR": "#ff0000", "c:SWE": { fill: null } }),
      recognition: 4,
      disputed: map({ "d:x": "of:", "d:y": true }),
      names: map({ "p:1/hide": false, "p:1/move": [1], "p:1/text": 3 }),
      language: "Norwegian",
    });
    expect(model).toEqual(read({}).model);
    expect(reports.sort()).toEqual(
      [
        "view",
        "cut",
        "relief",
        "theme",
        "layers.sea/fill",
        "layers.roads/on",
        "layers.roads/width",
        "areas.c:NOR",
        "areas.c:SWE",
        "recognition",
        "disputed.d:x",
        "disputed.d:y",
        "names.p:1/hide",
        "names.p:1/move",
        "names.p:1/text",
        "language",
      ].sort(),
    );
    expect(read({ layers: {}, areas: [], disputed: "x", names: 1 }).reports).toEqual([
      "areas",
      "disputed",
      "layers",
      "names",
    ]);
  });

  it("refuses views that no projection can show", () => {
    for (const wrong of [
      { center: [0, 91] },
      { center: [181, 0] },
      { center: [0] },
      { center: [NaN, 0] },
      { width: Infinity },
      { width: "1" },
      { offset: [0, null] },
      { turn: 400 },
      { parallels: [1] },
      { id: "" },
      { id: "a b" },
      { auto: 1 },
      { projection: 3 },
    ])
      expect(isView({ ...VIEW, ...wrong }), JSON.stringify(wrong)).toBe(false);
  });

  it("never throws, whatever the data holds", () => {
    let seed = 7;
    const next = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
    const keys = [
      ...["view", "cut", "relief", "heights", "theme", "layers", "areas"],
      ...["recognition", "disputed", "names", "language", "$y", "entries", "fill"],
      ...["asset", "for", "sea/fill", "c:NOR", "p:1/move", "__proto__", "constructor"],
    ];
    const value = (depth: number): unknown => {
      const kind = Math.floor(next() * (depth > 3 ? 7 : 10));
      if (kind === 0) return null;
      if (kind === 1) return next() < 0.5;
      if (kind === 2) return pick([0, -1, 1e308, NaN, Infinity, next()]);
      if (kind === 3) return pick(["", "map", "atlas", ASSET, "of:c:NOR", "#ffffff"]);
      if (kind === 4) return pick([VIEW, WORLD_VIEW, { asset: ASSET, for: "x" }]);
      if (kind === 5) return undefined;
      if (kind === 6) return pick(keys);
      if (kind === 7) return Array.from({ length: 3 }, () => value(depth + 1));
      const entries = Array.from({ length: 5 }, () => [pick(keys), value(depth + 1)]);
      const object = Object.fromEntries(entries) as Record<string, unknown>;
      return kind === 8 ? { $y: "map", entries: object } : object;
    };
    for (let i = 0; i < 3000; i++) {
      const data = Object.fromEntries(
        keys.slice(0, 11).map((key) => [key, value(0)]),
      ) as Record<string, unknown>;
      const first = read(data);
      // The same again: a pure function.
      expect(read(data)).toEqual(first);
      expect(isView(first.model.view)).toBe(true);
    }
  });
});

describe("the themes", () => {
  it("give every layer all its properties, each with a value that can be stored", () => {
    for (const { layers } of Object.values(THEMES)) {
      expect(Object.keys(layers).sort()).toEqual(Object.keys(LAYERS).sort());
      for (const [layer, properties] of Object.entries(LAYERS)) {
        const values = layers[layer as keyof typeof LAYERS] as Record<string, unknown>;
        expect(Object.keys(values).sort(), layer).toEqual([...properties].sort());
        for (const [property, value] of Object.entries(values))
          expect(isLayerValue(layer, property, value), `${layer}/${property}`).toBe(true);
      }
    }
    expect(isLayerValue("sea", "on", true)).toBe(false);
    expect(isLayerValue("toString", "on", true)).toBe(false);
  });
});
