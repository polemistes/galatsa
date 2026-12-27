// SPDX-License-Identifier: GPL-3.0-or-later

// Drawing a map from its cut (draw.ts): the order of the layers, how disputed
// areas are shown by the set of borders the map follows and by the user's own
// choice, that no line shows between areas of one country, what is left out at
// a scale and outside the view, and where a cut goes that was made for another
// view.

import type { ElementData } from "@galatsa/core";
import {
  createRecordingDrawContext,
  type DrawCall,
} from "@galatsa/extension-api/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { GRID, readCut, zoomOf, type MapCut } from "./cut.ts";
import {
  closeness,
  drawMap,
  hatchOf,
  lineUnit,
  mapScene,
  placeCut,
  roadScale,
  shownAs,
} from "./draw.ts";
import { makeCut } from "./make/cut.ts";
import { projectionOf } from "./make/project.ts";
import type { MapSource, Position, SourceItem } from "./make/source.ts";
import { readMap, type MapModel, type MapView } from "./model.ts";
import {
  LANGUAGES,
  TEST_LAYERS,
  TEST_SOURCE,
  TEST_VIEW,
  WORLD_VIEW,
} from "./test-world.ts";
import { keepDraft } from "./drafts.ts";
import { themeOf } from "./theme.ts";

const ASSET = `sha256-${"0".repeat(64)}`;
const BOX = { id: "m", w: 1920, h: 1080 };
const atlas = themeOf("atlas");
const { sea, land, disputed, borders, coast } = atlas.layers;

let cut: MapCut;
let world: MapCut;
beforeAll(async () => {
  const make = async (view: MapView, aspect: number): Promise<MapCut> =>
    (await readCut(await makeCut({ view, aspect, languages: LANGUAGES }, TEST_SOURCE)))!;
  cut = await make(TEST_VIEW, 0.5625);
  world = await make(WORLD_VIEW, 0.5);
});

const entries = (values: Record<string, unknown>) => ({ $y: "map", entries: values });
/** The names have tests of their own (names.test.ts). */
const NO_NAMES = Object.fromEntries(
  ["places", "countryNames", "seaNames", "regionNames"].map((l) => [`${l}/on`, false]),
);
function model(data: Record<string, unknown> = {}): MapModel {
  const { layers } = data as { layers?: { entries: object } };
  return readMap(
    {
      view: TEST_VIEW,
      cut: { asset: ASSET, for: "v1" },
      ...data,
      layers: entries({ ...NO_NAMES, ...layers?.entries }),
    } as unknown as ElementData,
    (key, problem) => {
      throw new Error(`${key}: ${problem}`);
    },
  );
}

type Options = Parameters<typeof createRecordingDrawContext>[0];
function draw(map: MapModel, options: Options = {}, from = cut): readonly DrawCall[] {
  const ctx = createRecordingDrawContext({ decoded: { [ASSET]: from }, ...options });
  drawMap(map, ctx, BOX);
  return ctx.calls;
}
const fills = (calls: readonly DrawCall[]) => calls.filter((call) => call.op === "fill");
const strokes = (calls: readonly DrawCall[]) =>
  calls.filter((call) => call.op === "stroke");
/** The ids of the areas filled in each step of a scene, with the fill. */
const landSteps = (map: MapModel): [unknown, (string | undefined)[]][] =>
  mapScene(map, cut).steps.flatMap((step) => {
    if (step.kind === "heights" || step.kind === "relief") return [];
    const items = step.items.filter(({ id }) => id?.startsWith("c:") || id === "d:ccc");
    if (items.length === 0 || step.kind === "line") return [];
    return [[step.kind === "fill" ? step.fill : "hatch", items.map((item) => item.id)]];
  });
const borderSteps = (map: MapModel): Record<string, unknown[]> => {
  const out: Record<string, unknown[]> = {};
  for (const step of mapScene(map, cut).steps)
    if (step.kind === "line")
      for (const { between } of step.items)
        if (between?.every((side) => side !== null))
          (out[step.dash] ??= []).push(between.join(" "));
  return out;
};

describe("a draft, until a map's data is made", () => {
  const next = { ...TEST_VIEW, id: "next" };
  /** How many cuts were drawn: each has its land. */
  const drawn = (calls: readonly DrawCall[]) =>
    fills(calls).filter((c) => c.color === land.fill).length;

  it("stands in for the data where there is none, or it is of another projection", () => {
    const moved = { ...next, id: "moved", center: [45, 41] as const };
    keepDraft("moved", { cut: world, beside: false });
    // Without a draft, what was there is drawn by its own projection.
    const before = { cut: { asset: ASSET, for: "v1", aspect: 0.5625 } };
    expect(draw(model({ view: next, ...before }))).toEqual(draw(model(before)));
    for (const data of [{ cut: null }, before]) {
      const calls = draw(model({ view: moved, ...data }));
      // The outline of the world, which only the draft has.
      expect(fills(calls)[0]!.path.length).toBeGreaterThan(30);
      expect(drawn(calls)).toBe(1);
    }
  });

  it("lies under what there was where the map only got more at its sides", () => {
    const wider = { ...TEST_VIEW, id: "wider", width: 1.5 * TEST_VIEW.width };
    const data = { view: wider, cut: { asset: ASSET, for: "v1", aspect: 0.5625 } };
    keepDraft("wider", { cut, beside: true });
    const calls = draw(model(data));
    expect(drawn(calls)).toBe(2);
    const clips = calls.filter((c) => c.op === "begin-clip");
    expect(clips).toHaveLength(2);
    // Two thirds of the box, in its middle.
    expect(clips[1]!.path).toEqual([expect.stringMatching(/^rect\(320,/)]);
    // While all of the world moves, the draft alone: no fine patch in the coarse.
    keepDraft("wider", { cut, beside: false });
    expect(drawn(draw(model(data)))).toBe(1);
  });

  it("gives way to finer data that has all that is shown, and to the map's own", () => {
    const nearer = { ...TEST_VIEW, id: "nearer", width: TEST_VIEW.width / 2 };
    keepDraft("nearer", { cut: world, beside: false });
    const old = { asset: ASSET, for: "v1", aspect: 0.5625 };
    const near = draw(model({ view: nearer, cut: old }));
    expect(fills(near)[0]!.path).toEqual(["rect(0,0,1920,1080)"]);
    keepDraft("own", { cut: world, beside: false });
    const own = draw(
      model({ view: { ...TEST_VIEW, id: "own" }, cut: { ...old, for: "own" } }),
    );
    expect(fills(own)[0]!.path).toEqual(["rect(0,0,1920,1080)"]);
  });
});

describe("the picture", () => {
  it("is clipped to the box: the sea, the land, the coast, water, roads and borders in order", () => {
    const calls = draw(model());
    expect(calls[0]).toEqual({ op: "begin-clip", path: ["rect(0,0,1920,1080)"] });
    expect(calls.at(-1)).toEqual({ op: "end-clip" });
    expect(
      calls.slice(1, -1).map((c) => (c.op === "stroke" ? c.style.color : c)),
    ).toEqual([
      {
        op: "fill",
        path: ["rect(0,0,1920,1080)"],
        color: sea.fill,
        box: expect.anything(),
      },
      expect.objectContaining({ op: "fill", color: land.fill }),
      coast.color,
      atlas.layers.rivers.color,
      expect.objectContaining({ op: "fill", color: atlas.layers.lakes.fill }),
      atlas.roads.road.thin,
      borders.color,
    ]);
    // A border is two pixels wide on a map of full HD; with round joins only
    // where the pixels are fine enough to see them.
    const borderOf = (drawn: readonly DrawCall[]) =>
      strokes(drawn).find((c) => c.style.color === borders.color)!;
    const border = borderOf(calls);
    expect(border.style).toMatchObject({ width: 2, join: "bevel", cap: "butt" });
    const fine = borderOf(draw(model(), { scale: 2 }));
    expect(fine.style).toMatchObject({ width: 2, join: "round", cap: "round" });
    expect(border.style.dash).toBeUndefined();
  });

  it("fills only the outline of the world where the map goes past it", () => {
    const calls = draw(model({ view: WORLD_VIEW }), {}, world);
    const [first] = fills(calls);
    expect(first!.color).toBe(sea.fill);
    expect(first!.path.length).toBeGreaterThan(30);
    expect(first!.path[0]).toMatch(/^moveTo/);
  });

  it("is the sea while the data is read, and says so when it is missing", () => {
    for (const [data, options, words] of [
      [{}, { loading: [ASSET as never] }, 0],
      [{ cut: null }, {}, 0],
      [{}, { decoded: {} }, 1],
      [{}, { decoded: {}, detail: "reduced" }, 0],
      // Too small to be more than a spot of its colour.
      [{}, { detail: "box" }, 0],
    ] as const) {
      const calls = draw(model(data), options);
      expect(fills(calls).map((c) => c.color)).toEqual([sea.fill]);
      const texts = calls.filter((call) => call.op === "text");
      expect(texts.map((c) => c.text)).toEqual(
        words === 0 ? [] : ["galatsa.map:missing"],
      );
    }
  });

  it("follows the user's layers, colours and widths", () => {
    const calls = draw(
      model({
        layers: entries({
          "sea/fill": "#000011",
          "lakes/on": false,
          "rivers/color": "#0000ff",
          "rivers/width": 3,
          "borders/dash": "dot",
          "coast/on": false,
          "grid/on": true,
          // Twenty is far beyond, but two more than this map would show.
          "roads/rank": 20,
        }),
        areas: entries({ "c:BBB": { fill: "#ff0000" }, "l:1": { fill: "#00ff00" } }),
      }),
    );
    expect(fills(calls).map((c) => c.color)).toEqual(["#000011", land.fill, "#ff0000"]);
    const river = strokes(calls).find((c) => c.style.color === "#0000ff")!;
    expect(river.style.width).toBeCloseTo(3 * atlas.widths.rivers, 9);
    const border = strokes(calls).find((c) => c.style.color === borders.color)!;
    expect(border.style).toMatchObject({ dash: [2, 2], cap: "butt" });
    expect(strokes(calls).some((c) => c.style.color === coast.color)).toBe(false);
    expect(strokes(calls).at(-1)!.style.color).toBe(atlas.layers.grid.color);
  });

  it("spans a gradient over the country it is on, and over the map as the land's", () => {
    const gradient = { kind: "linear", from: "#000000", to: "#ffffff", angle: 0 };
    const one = draw(model({ areas: entries({ "c:BBB": { fill: gradient } }) }));
    const filled = fills(one).find((c) => typeof c.color !== "string")!;
    // From its enclave in Aland to its coast in the east.
    expect(filled.box!.x).toBeGreaterThan(400);
    expect(filled.box!.x).toBeLessThan(600);
    const all = draw(model({ layers: entries({ "land/fill": gradient }) }));
    expect(fills(all).find((c) => typeof c.color !== "string")!.box).toEqual({
      x: 0,
      y: 0,
      w: 1920,
      h: 1080,
    });
  });
});

describe("the hatching", () => {
  it("is seen as hatching at any size of the map, its lines at the same places", () => {
    const base = hatchOf(1, 1);
    for (const scale of [1e-4, 0.05, 0.3, 1, 1.5, 8, 300, 2 ** 20]) {
      const apart = hatchOf(1, scale);
      expect(apart * scale, String(scale)).toBeGreaterThanOrEqual(7);
      expect(apart * scale, String(scale)).toBeLessThan(56);
      expect(Number.isInteger(Math.log2(apart / base)), String(scale)).toBe(true);
    }
    for (const scale of [0, NaN, Infinity]) expect(hatchOf(1, scale)).toBeGreaterThan(0);
  });
});

describe("disputed areas and sets of borders", () => {
  it("follows the UN: part of a country, in its colour, without a line between them", () => {
    expect(landSteps(model())).toEqual([[land.fill, ["c:AAA", "c:BBB", "d:ccc"]]]);
    // A line that was a ceasefire line is a border like others once the area is placed.
    expect(borderSteps(model())).toEqual({ solid: ["c:AAA c:BBB", "d:ccc c:BBB"] });
    const byCountry = model({ layers: entries({ "land/by": "country" }) });
    expect(landSteps(byCountry)).toEqual([
      [atlas.tints[1], ["c:AAA", "d:ccc"]],
      [atlas.tints[2], ["c:BBB"]],
    ]);
  });

  it("follows the set the map says, and the UN where that set says nothing", () => {
    const by = (recognition: string) =>
      model({ recognition, layers: entries({ "land/by": "country" }) });
    expect(landSteps(by("c:BBB"))).toEqual([
      [atlas.tints[1], ["c:AAA"]],
      [atlas.tints[2], ["c:BBB", "d:ccc"]],
    ]);
    expect(borderSteps(by("c:BBB"))).toEqual({ solid: ["c:AAA c:BBB", "c:AAA d:ccc"] });
    expect(landSteps(by("c:XYZ"))).toEqual(landSteps(by("un")));
    expect(landSteps(by("constructor"))).toEqual(landSteps(by("un")));
  });

  it("hatches an area the set leaves open, over the land, with dashed borders round it", () => {
    const open = model({ recognition: "eu" });
    expect(landSteps(open)).toEqual([
      [land.fill, ["c:AAA", "c:BBB", "d:ccc"]],
      ["hatch", ["d:ccc"]],
    ]);
    expect(borderSteps(open)).toEqual({
      solid: ["c:AAA c:BBB"],
      dash: ["c:AAA d:ccc", "d:ccc c:BBB"],
    });
    const calls = draw(open);
    expect(fills(calls).map((c) => c.color)).toContainEqual({
      kind: "pattern",
      pattern: "hatch",
      color: disputed.color,
      background: null,
      scale: 9,
      angle: 45,
    });
  });

  it("lets the user's own choice for an area go before the set", () => {
    const chosen = (placing: string, recognition = "eu") =>
      model({
        recognition,
        disputed: entries({ "d:ccc": placing }),
        layers: entries({ "land/by": "country" }),
      });
    expect(landSteps(chosen("own"))).toEqual([
      [atlas.tints[1], ["c:AAA"]],
      [atlas.tints[2], ["c:BBB"]],
      [atlas.tints[3], ["d:ccc"]],
    ]);
    expect(borderSteps(chosen("own")).dash).toBeUndefined();
    expect(landSteps(chosen("marked", "un")).at(-1)).toEqual(["hatch", ["d:ccc"]]);
    // Part of a country that is not in view: its colour, with a border to both others.
    expect(landSteps(chosen("of:c:DDD"))).toContainEqual([atlas.tints[0], ["d:ccc"]]);
    expect(borderSteps(chosen("of:c:DDD")).solid).toHaveLength(3);
    // It takes the colour the user gave the country it is part of.
    const coloured = model({
      disputed: entries({ "d:ccc": "of:c:BBB" }),
      areas: entries({ "c:BBB": { fill: "#ff0000" } }),
    });
    expect(landSteps(coloured)).toEqual([
      [land.fill, ["c:AAA"]],
      ["#ff0000", ["c:BBB", "d:ccc"]],
    ]);
  });

  it("shows areas that are one country when they stand alone as that country", () => {
    const own = model({ disputed: entries({ "d:west": "own", "d:strip": "own" }) });
    for (const id of ["d:west", "d:strip"])
      expect(shownAs(own, { id, country: "c:PPP" })).toEqual({
        as: "c:PPP",
        marked: false,
      });
    expect(shownAs(own, { id: "c:AAA" })).toEqual({ as: "c:AAA", marked: false });
  });
});

/** A cut of the view with these layers alone. */
async function cutWith(
  layers: Record<string, readonly SourceItem[]>,
  view = TEST_VIEW,
): Promise<MapCut> {
  const source: MapSource = {
    ...TEST_SOURCE,
    layers: () => Promise.resolve(new Map(Object.entries(layers))),
  };
  const request = { view, aspect: 0.5625, languages: [] };
  return (await readCut(await makeCut(request, source)))!;
}
const lineAt = (y: number, more: Partial<SourceItem> = {}): SourceItem => ({
  ...more,
  geometry: {
    type: "MultiLineString",
    coordinates: [
      [
        [43.9, y],
        [44.1, y],
      ],
    ],
  },
});

describe("roads", () => {
  const classes = ["street", "road", "secondary-road", "major-road", "motorway"] as const;
  const all = classes.map((name, i) => lineAt(42.45 + i / 100, { class: name, rank: 1 }));
  const { roads } = atlas;
  const linesOf = (map: MapModel, from: MapCut): unknown[][] =>
    mapScene(map, from).steps.flatMap((step) =>
      step.kind === "line"
        ? [[step.items.map((one) => one.class).join(" "), step.color, step.width]]
        : [],
    );
  /** 40 km across, where roads are as wide as the colour sets say. */
  const NEAR: MapView = { ...TEST_VIEW, id: "near", width: 40 / 6371 };

  it("have edges under all that is between them, and streets have none", async () => {
    const made = await cutWith({ roads: all }, NEAR);
    const scale = roadScale(zoomOf(NEAR.width));
    expect(scale).toBeCloseTo(1, 1);
    const wide = classes.map((name) => roads[name].width * scale);
    const edged = classes.slice(1);
    expect(linesOf(model({ view: NEAR }), made)).toEqual([
      ...edged.map((name, i) => [
        name,
        roads[name].edge,
        expect.closeTo(wide[i + 1]! + 1.3, 6),
      ]),
      ...classes.map((name, i) => [name, roads[name].color, expect.closeTo(wide[i]!, 6)]),
    ]);
    expect(roads.street.edge).toBeNull();
    expect([...wide].sort((a, b) => a - b)).toEqual(wide);
  });

  it("are one thin line each on a map of a country, and in a colour or dashes of the user's own", async () => {
    const made = await cutWith({ roads: all });
    const wide = 0.55;
    expect(linesOf(model(), made)).toEqual(
      classes.map((name) => [
        name,
        roads[name].thin,
        expect.closeTo(wide * roads[name].width, 6),
      ]),
    );
    const near = await cutWith({ roads: all }, NEAR);
    const own = { "roads/color": "#aa0000", "roads/width": 2 };
    const coloured = linesOf(model({ view: NEAR, layers: entries(own) }), near);
    expect(coloured).toHaveLength(classes.length);
    expect(new Set(coloured.map(([, color]) => color))).toEqual(new Set(["#aa0000"]));
    const dashed = mapScene(
      model({ view: NEAR, layers: entries({ "roads/dash": "dash" }) }),
      near,
    ).steps;
    expect(dashed).toHaveLength(classes.length);
    for (const step of dashed) expect(step).toMatchObject({ dash: "dash" });
  });

  it("that are tracks are drawn as streets, and those of a class that is not known as roads", async () => {
    const made = await cutWith({
      roads: ["track", "ox-road"].map((name) => lineAt(42.5, { class: name })),
    });
    expect(linesOf(model(), made).map(([name, color]) => [name, color])).toEqual([
      ["track", roads.street.thin],
      ["ox-road", roads.road.thin],
    ]);
  });

  it("leaves out streets that are a haze, and only them", async () => {
    const made = await cutWith({ roads: all }, NEAR);
    const drawn = (scale: number): unknown[] =>
      strokes(draw(model({ view: NEAR }), { scale }, made)).map((c) => c.style.color);
    expect(drawn(1)).toContain(roads.street.color);
    expect(drawn(0.2)).not.toContain(roads.street.color);
    expect(drawn(0.2)).toContain(roads.road.color);
  });
});

describe("the sea as areas", () => {
  it("lies over the land and the rivers, in the colour of the sea", async () => {
    const made = await cutWith({
      land: TEST_LAYERS.get("land")!,
      rivers: [lineAt(42.5)],
      ocean: TEST_LAYERS.get("lakes")!,
      roads: [lineAt(42.6)],
    });
    const map = model({
      layers: entries({ "sea/fill": "#112233", "lakes/on": false, "coast/on": false }),
    });
    const steps = mapScene(map, made).steps.map((step) =>
      step.kind === "fill" ? step.fill : step.kind === "line" ? step.color : step.kind,
    );
    expect(steps.slice(-3)).toEqual([
      atlas.layers.rivers.color,
      "#112233",
      atlas.roads.road.thin,
    ]);
  });
});

describe("areas in pieces", () => {
  const square = (x: number, y: number, side: number): SourceItem => ({
    geometry: {
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [x, y],
            [x, y + side],
            [x + side, y + side],
            [x + side, y],
            [x, y],
          ],
        ],
      ],
    },
  });
  const rings = (calls: readonly DrawCall[], color: string): number[] =>
    fills(calls)
      .filter((c) => c.color === color)
      .map(({ path }) => path.filter((p) => p.startsWith("moveTo")).length)
      .filter((count) => count > 0);

  it("are filled some at a time, the largest first; as one where something shows through", async () => {
    const lakes = Array.from({ length: 70 }, (_, i) =>
      square(42 + 0.4 * (i % 10), 40.5 + 0.4 * Math.floor(i / 10), 0.1 + i / 700),
    );
    const made = await cutWith({ lakes });
    const { fill } = atlas.layers.lakes;
    expect(rings(draw(model(), {}, made), fill as string)).toEqual([50, 20]);
    const first = mapScene(model(), made).steps[0]!;
    expect(first).toMatchObject({ kind: "fill", apart: true });
    // So small that only the largest are left: one path of them.
    const far = rings(draw(model(), { scale: 0.05 }, made), fill as string);
    expect(far).toHaveLength(1);
    expect(far[0]).toBeLessThan(50);
    const see = model({ layers: entries({ "lakes/fill": "#d3bfae80" }) });
    expect(rings(draw(see, {}, made), "#d3bfae80")).toEqual([70]);
  });
});

describe("rivers", () => {
  it("run under all water, and thinner where they run dry and where they are streams", async () => {
    const river = (kind: string | undefined, y: number): SourceItem => ({
      ...(kind === undefined ? {} : { class: kind }),
      geometry: {
        type: "MultiLineString",
        coordinates: [
          [
            [43, y],
            [45, y],
          ],
        ],
      },
    });
    const source: MapSource = {
      ...TEST_SOURCE,
      layers: () =>
        Promise.resolve(
          new Map([
            ["lakes", TEST_LAYERS.get("lakes")!],
            [
              "rivers",
              [
                river("lake-centerline", 42.5),
                river("intermittent-river", 42),
                river("stream", 42.2),
                river(undefined, 43),
              ],
            ],
          ]),
        ),
    };
    const request = { view: TEST_VIEW, aspect: 0.5625, languages: [] };
    const made = (await readCut(await makeCut(request, source)))!;
    const steps = mapScene(model(), made).steps.map((step) =>
      step.kind === "line"
        ? [...step.items.map((one) => one.class), step.width]
        : "lakes",
    );
    const width = atlas.widths.rivers;
    expect(steps).toEqual([
      ["lake-centerline", undefined, width],
      ["stream", 0.75 * width],
      ["intermittent-river", 0.6 * width],
      "lakes",
    ]);
  });
});

describe("what is left out", () => {
  const points = (calls: readonly DrawCall[]): number =>
    calls.reduce(
      (n, c) => n + (c.op === "fill" || c.op === "stroke" ? c.path.length : 0),
      0,
    );

  it("draws fewer points the smaller the map is on screen, and all of them close up", () => {
    const at = [0.05, 0.25, 1, 4, 64].map((scale) => points(draw(model(), { scale })));
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeGreaterThanOrEqual(at[i - 1]!);
    expect(at[0]!).toBeLessThan(at[4]! / 2);
  });

  it("puts every point where it is on the globe, exactly, however close", () => {
    // Where the two countries and the disputed area meet, at a zoom of a million.
    const [x, y] = projectionOf(TEST_VIEW, 0.5625, 0)([44, 43])!;
    const [cx, cy] = [x * BOX.w, y * BOX.w];
    const calls = draw(model(), {
      scale: 2 ** 20,
      view: { x: cx - 0.001, y: cy - 0.0005, w: 0.002, h: 0.001 },
    });
    const border = strokes(calls).find((c) => c.style.color === borders.color)!;
    const nearest = Math.min(
      ...border.path.map((op) => {
        const [px, py] = op.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number) as [
          number,
          number,
        ];
        return Math.hypot(px - cx, py - cy);
      }),
    );
    // Half a step of the grid each way, and nothing lost in the drawing.
    expect(nearest).toBeLessThan((Math.SQRT1_2 * BOX.w) / GRID);
  });

  it("fills islands some at a time, and an area with a hole in one piece", async () => {
    const square = (x: number, y: number, side: number): Position[] => [
      [x, y],
      [x, y + side],
      [x + side, y + side],
      [x + side, y],
      [x, y],
    ];
    const many = Array.from({ length: 120 }, (_, i) => [
      square(40 + (i % 12) * 0.7, 40 + Math.floor(i / 12) * 0.4, 0.2),
    ]);
    const hole = [...square(45, 44.4, 0.3)].reverse();
    const source = (coordinates: Position[][][]): MapSource => ({
      ...TEST_SOURCE,
      layers: () =>
        Promise.resolve(
          new Map([
            ["land", [{ id: "c:AAA", geometry: { type: "MultiPolygon", coordinates } }]],
          ]),
        ),
    });
    const paths = async (coordinates: Position[][][]): Promise<number[]> => {
      const request = { view: TEST_VIEW, aspect: 0.5625, languages: [] };
      const made = await readCut(await makeCut(request, source(coordinates)));
      return fills(draw(model(), {}, made!))
        .slice(1)
        .map((c) => c.path.filter((op) => op.startsWith("moveTo")).length);
    };
    const apart = await paths(many);
    expect(apart.reduce((a, b) => a + b, 0)).toBe(120);
    expect(Math.max(...apart)).toBeLessThanOrEqual(50);
    expect(await paths([...many, [square(44.9, 44.2, 0.8), hole]])).toEqual([122]);
  });

  it("leaves out what is not in view, and draws the hidden part of a ring by its ends", () => {
    const whole = draw(model());
    const all = points(whole);
    const corner = { x: 1500, y: 800, w: 100, h: 60 };
    const near = draw(model(), { view: corner });
    expect(points(near)).toBeLessThan(all / 3);
    // Outside the map nothing but the sea is drawn.
    const beside = draw(model(), { view: { x: -500, y: 0, w: 400, h: 400 } });
    expect(beside.filter((c) => c.op === "fill" || c.op === "stroke")).toHaveLength(1);
  });

  it("keeps the same land in the view when it leaves out what is outside", () => {
    /** Whether a point is inside the filled paths, by how often they wind round it. */
    const inside = (calls: readonly DrawCall[], x: number, y: number): boolean => {
      const land_ = fills(calls).find((c) => c.color === land.fill);
      let winding = 0;
      let start: number[] = [0, 0];
      let at: number[] = [0, 0];
      const edge = (from: number[], to: number[]): void => {
        const side =
          (to[0]! - from[0]!) * (y - from[1]!) - (x - from[0]!) * (to[1]! - from[1]!);
        if (from[1]! <= y && to[1]! > y && side > 0) winding++;
        if (from[1]! > y && to[1]! <= y && side < 0) winding--;
      };
      for (const op of land_?.path ?? []) {
        const numbers = op.match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number) ?? [];
        if (op.startsWith("closePath")) {
          edge(at, start);
          at = start;
          continue;
        }
        if (op.startsWith("moveTo")) start = numbers;
        else edge(at, numbers);
        at = numbers;
      }
      return winding !== 0;
    };
    const whole = draw(model());
    let some = 0;
    for (let i = 0; i < 40; i++) {
      const view = { x: (i * 397) % 1800, y: (i * 211) % 1000, w: 120, h: 80 };
      const part = draw(model(), { view });
      for (const [dx, dy] of [
        [0.1, 0.1],
        [0.5, 0.5],
        [0.9, 0.8],
      ] as const) {
        const [x, y] = [view.x + dx * view.w, view.y + dy * view.h];
        expect(inside(part, x, y), `${x} ${y}`).toBe(inside(whole, x, y));
        if (inside(whole, x, y)) some++;
      }
    }
    expect(some).toBeGreaterThan(20);
  });

  it("draws dashed lines whole and through all their points, so that they do not creep", () => {
    const open = model({ recognition: "eu" });
    const dashed = (options: Options) =>
      strokes(draw(open, options)).find((c) => c.style.dash !== undefined)!;
    const far = dashed({ scale: 0.3 });
    const near = dashed({ scale: 6, view: { x: 800, y: 0, w: 320, h: 180 } });
    expect(near.path).toEqual(far.path);
    expect(near.style.dash).toEqual(far.style.dash);
    // The line itself is thinner close up.
    expect(near.style.width).toBeLessThan(far.style.width);
  });
});

describe("where a cut goes", () => {
  it("fills the box it was made for", () => {
    const at = placeCut(TEST_VIEW, cut, BOX);
    expect(at.k * GRID).toBeCloseTo(1920, 9);
    expect(at.dx).toBeCloseTo(0, 9);
    expect(at.dy).toBeCloseTo(0, 9);
  });

  it("stays where it is on the globe when the view is wider and its new cut not yet made", () => {
    // A side was dragged: the box twice as wide, the view with it, to the right.
    const wider: MapView = {
      ...TEST_VIEW,
      id: "v9",
      width: 2 * TEST_VIEW.width,
      offset: [TEST_VIEW.width / 2, 0],
    };
    const box = { w: 3840, h: 1080 };
    const at = placeCut(wider, cut, box);
    const project = projectionOf(wider, box.h / box.w, 0);
    const old = projectionOf(TEST_VIEW, 0.5625, 0);
    for (const place of [
      [44, 42],
      [41, 44],
    ] as const) {
      const [x, y] = old([...place])!;
      const [wx, wy] = project([...place])!;
      expect(x * GRID * at.k + at.dx).toBeCloseTo(wx * box.w, 6);
      expect(y * GRID * at.k + at.dy).toBeCloseTo(wy * box.w, 6);
    }
  });

  it("is drawn by its own projection when the view has another", () => {
    const other: MapView = { ...TEST_VIEW, id: "v9", projection: "mercator", width: 3 };
    expect(placeCut(other, cut, BOX)).toEqual(placeCut(TEST_VIEW, cut, BOX));
  });

  it("measures lines by the size of the map, and draws them thinner close up", () => {
    expect(lineUnit(BOX)).toBe(1);
    expect(lineUnit({ w: 3840, h: 2160 })).toBeCloseTo(2, 9);
    expect(closeness({ x: 0, y: 0, w: 1, h: 2000 }, BOX)).toBe(1);
    expect(closeness({ x: 0, y: 0, w: 1, h: 1080 / 16 }, BOX)).toBeCloseTo(1 / 4, 9);
  });
});
