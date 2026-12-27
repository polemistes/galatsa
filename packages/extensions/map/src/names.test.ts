// SPDX-License-Identifier: GPL-3.0-or-later

// The names on maps of the real map data (names-on-map.ts, place-names.ts,
// docs/adr/0080-names-on-a-map.md): what is named and what is not, that no name is
// over another whatever the map shows, that the language, the size of the map and
// what is hidden move nothing, and that what the user moves and rewrites stays.

import { readFile } from "node:fs/promises";
import type { ElementData } from "@galatsa/core";
import { createRecordingDrawContext } from "@galatsa/extension-api/testing";
import { describe, expect, it, vi } from "vitest";
import { readCut, type MapCut } from "./cut.ts";
import { drawMap } from "./draw.ts";
import { nameTexts } from "./draw-names.ts";
import { makeCut } from "./make/cut.ts";
import type { SourceLevel } from "./make/source.ts";
import { WorldSource } from "./make/world.ts";
import { WORLD_VIEW, readMap, type MapModel, type MapView } from "./model.ts";
import { MORE_LANGUAGES } from "./languages.ts";
import { nameAt, namesOn, type NamesOnMap } from "./names-on-map.ts";
import { movedNames } from "./name-parts.ts";
import { collide, type MapName } from "./place-names.ts";
import { LANGUAGES, TEST_SOURCE, TEST_VIEW } from "./test-world.ts";
import { THEMES } from "./theme.ts";

// Reading the world takes seconds on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const source = new WorldSource(async (file) => new Uint8Array(await readFile(file)));
const near = (longitude: number, latitude: number, kilometres: number): MapView => ({
  ...WORLD_VIEW,
  id: "near",
  projection: "equal-area",
  center: [longitude, latitude],
  width: kilometres / 6371,
});
const BOX = { id: "m", w: 1920, h: 1080 };
const ASSET = `sha256-${"0".repeat(64)}`;

const cuts = new Map<string, Promise<MapCut>>();
function cutOf(
  view: MapView,
  languages = LANGUAGES,
  level?: SourceLevel,
): Promise<MapCut> {
  const key = JSON.stringify([view, languages]);
  let cut = cuts.get(key);
  if (cut === undefined) {
    const aspect = BOX.h / BOX.w;
    cut = makeCut({ view, aspect, languages, ...(level && { level }) }, source)
      .then(readCut)
      .then((read) => read!);
    cuts.set(key, cut);
  }
  return cut;
}

const map = (entries: object) => ({ $y: "map", entries });
function model(view: MapView, data: Record<string, unknown> = {}): MapModel {
  return readMap(
    {
      view,
      cut: { asset: ASSET, for: view.id, aspect: BOX.h / BOX.w },
      language: "nb",
      ...data,
    } as unknown as ElementData,
    (key, problem) => {
      throw new Error(`${key}: ${problem}`);
    },
  );
}
const textOf = (plan: NamesOnMap, id: string): string | undefined =>
  plan.names.find((name) => name.id === id)?.text;
/** Where everything is, without the words. */
const places = ({ names, towns }: NamesOnMap) => [
  names.map(({ id, size }) => [id, size]),
  towns,
];

const NORDIC = near(17, 64, 2900);
const EUROPE = near(15, 54, 4600);
const CAUCASUS = near(44, 41.8, 1000);

describe("what is named", () => {
  it("is land, sea, towns and mountains in the Nordic countries, in Norwegian", async () => {
    const plan = namesOn(model(NORDIC), await cutOf(NORDIC), BOX);
    for (const [id, name] of [
      ["c:NOR", "Norge"],
      ["c:SWE", "Sverige"],
      ["c:FIN", "Finland"],
      ["m:1159115675", "Norskehavet"],
      ["m:1159115879", "Nordsjøen"],
      ["p:1159151281", "Oslo"],
      ["p:1159150643", "Bergen"],
      ["g:1159103935", "De skandinaviske fjellene"],
    ] as const)
      expect(textOf(plan, id), name).toBe(name);
    // All that is written has a name of its own in Norwegian, or the same in English.
    const cut = await cutOf(NORDIC);
    const items = new Map([...cut.layers.values()].flat().map((item) => [item.id, item]));
    for (const { id, text } of plan.names) {
      expect(items.get(id)!.names![0], id).toBe(text);
      expect(text, id).not.toMatch(/\b(?:Lowland|Peninsula|Mountains|Plain|Gulf|Sea)\b/);
    }
  });

  it("is no part of a country, and every country and disputed area that stands alone", async () => {
    const view = near(34, 47.5, 1800);
    const cut = await cutOf(view);
    const named = (data: object) => {
      const plan = namesOn(model(view, { ...data }), cut, BOX);
      const [crimea, ukraine] = ["d:crimea", "c:UKR"].map((id) =>
        plan.names.find((name) => name.id === id),
      );
      return { crimea, ukraine };
    };
    const byUn = named({});
    expect(byUn.crimea).toBeUndefined();
    expect(byUn.ukraine).toMatchObject({ text: "Ukraina", face: "sans-bold" });
    expect(named({ recognition: "c:RUS" }).crimea).toBeUndefined();
    const alone = named({ disputed: map({ "d:crimea": "own" }) });
    expect(alone.crimea).toMatchObject({ text: "Krim", face: "sans-bold" });
    // Hatched, it has its name, but not as a country.
    const marked = named({ disputed: map({ "d:crimea": "marked" }) });
    expect(marked.crimea).toMatchObject({ text: "Krim", face: "sans" });
  });

  it("is no country across a small area that is all in it, and every one where a border is seen", async () => {
    const countriesOn = async (view: MapView): Promise<(string | undefined)[]> => {
      const plan = namesOn(model(view), await cutOf(view), BOX);
      return plan.names.filter(({ id }) => id.startsWith("c:")).map(({ text }) => text);
    };
    expect(await countriesOn(near(10.4, 63.3, 60))).toEqual([]);
    expect((await countriesOn(near(12.1, 63.3, 60))).sort()).toEqual([
      "Norge",
      "Sverige",
    ]);
    // A larger map says which country it is of.
    expect(await countriesOn(near(8.5, 60.5, 320))).toEqual(["Norge"]);
  });

  it("is a country by the areas shown as it, though it has no other land", async () => {
    const view = near(35.2, 31.7, 400);
    const plan = namesOn(model(view), await cutOf(view), BOX);
    expect(textOf(plan, "c:PSE")).toBe("Palestina");
    expect(textOf(plan, "d:west-bank")).toBeUndefined();
    const sahara = near(-12, 24, 1800);
    const names = namesOn(model(sahara), await cutOf(sahara), BOX).names.map(
      ({ text }) => text,
    );
    // Two areas that are one country: its name, once.
    expect(names.filter((name) => name.startsWith("Vest-Sahara"))).toEqual([
      "Vest-Sahara",
    ]);
  });

  it("follows what is on, how many towns are asked for, and their capitals", async () => {
    const cut = await cutOf(NORDIC);
    const count = (layers: object, prefix: string): number => {
      const { names } = namesOn(model(NORDIC, { layers: map(layers) }), cut, BOX);
      return names.filter(({ id }) => id.startsWith(prefix)).length;
    };
    for (const [layer, prefix] of [
      ["countryNames", "c:"],
      ["seaNames", "m:"],
      ["regionNames", "g:"],
      ["places", "p:"],
    ] as const) {
      expect(count({}, prefix), layer).toBeGreaterThan(3);
      expect(count({ [`${layer}/on`]: false }, prefix), layer).toBe(0);
    }
    for (const [layer, prefix] of [
      ["lakeNames", "l:"],
      ["riverNames", "r:"],
    ] as const) {
      expect(count({}, prefix), layer).toBe(0);
      expect(count({ [`${layer}/on`]: true }, prefix), layer).toBeGreaterThan(3);
    }
    const towns = [-3, -1.5, 0, 1.5].map((rank) => count({ "places/rank": rank }, "p:"));
    expect(towns).toEqual([...towns].sort((a, b) => a - b));
    expect(towns[3]).toBeGreaterThan(2 * towns[1]!);

    const silent = namesOn(
      model(NORDIC, { layers: map({ "placeNames/on": false }) }),
      cut,
      BOX,
    );
    expect(silent.names.some(({ id }) => id.startsWith("p:"))).toBe(false);
    expect(silent.towns.length).toBeGreaterThan(50);
    const symbols = (layers: object) =>
      namesOn(model(NORDIC, { layers: map(layers) }), cut, BOX)
        .towns.filter(({ symbol }) => symbol === "capital")
        .map(({ id }) => id);
    expect(symbols({})).toContain("p:1159151281");
    expect(symbols({ "places/capitals": false })).toEqual([]);
  });
});

/** Numbers that look random, the same in every run. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) | 0;
    return (state >>> 0) / 2 ** 32;
  };
}

describe("room", () => {
  it("is found for no two names at the same place, on fifty maps of anywhere", async () => {
    const next = numbers(20_261_226);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
    let written = 0;
    for (let i = 0; i < 50; i++) {
      // Mostly land; from a small country's size to a continent's.
      const view = near(next() * 360 - 180, next() * 130 - 55, 300 * 30 ** next());
      const cut = await cutOf(view, [...LANGUAGES, "uk"], "50m");
      cuts.delete([...cuts.keys()].at(-1)!);
      const all = ["regionNames", "lakeNames", "riverNames", "provinceNames"];
      const layers = map({
        ...Object.fromEntries(all.map((layer) => [`${layer}/on`, next() < 0.6])),
        "places/rank": Math.round(next() * 6 - 3),
        "countryNames/size": 0.6 + next() * 1.4,
        "placeNames/size": 0.6 + next() * 1.4,
      });
      const look = { layers, language: pick(["nb", "en", "uk"]) };
      const plan = namesOn(model(view, look), cut, BOX);
      written += plan.names.length;
      const where = `map ${i}, ${JSON.stringify([view.center, view.width, look])}`;
      expectApart(plan, where);
      // Some hidden, moved and rewritten: the rest still keep clear of each other and of them.
      const changed = Object.fromEntries(
        plan.names.flatMap(({ id }): [string, unknown][] => {
          const kind = next();
          if (kind < 0.05) return [[`${id}/hide`, true]];
          if (kind < 0.1) return [[`${id}/text`, "Et ganske annet navn"]];
          if (kind < 0.13) return [[`${id}/move`, [next() * 8 - 4, next() * 8 - 4]]];
          return [];
        }),
      );
      const own = new Set(Object.keys(changed).map((key) => key.split("/")[0]!));
      expectApart(
        namesOn(model(view, { ...look, names: map(changed) }), cut, BOX),
        where,
        own,
      );
    }
    expect(written).toBeGreaterThan(1000);
  });

  /** No name is over another, none over a town's symbol but its own, and all are on the map. */
  function expectApart(
    { names, towns }: NamesOnMap,
    where: string,
    own: ReadonlySet<string> = new Set(),
  ): void {
    for (const [i, a] of names.entries()) {
      for (const b of names.slice(0, i))
        if (!(own.has(a.id) && own.has(b.id)) && collide(a.box, b.box))
          throw new Error(`${a.text} and ${b.text} are one over the other: ${where}`);
      if (own.has(a.id)) continue;
      const [x0, y0, x1, y1] = a.box;
      expect(
        Math.min(x0, y0, 1920 - x1, 1080 - y1),
        `${a.text}: ${where}`,
      ).toBeGreaterThan(0);
      for (const { id, x, y, radius } of towns)
        if (id !== a.id && x + radius > x0 && x - radius < x1)
          expect(y + radius > y0 && y - radius < y1, `${a.text} on ${id}: ${where}`).toBe(
            false,
          );
    }
  }

  it("does not depend on the size of the map, nor on how near it is seen", async () => {
    const cut = await cutOf(EUROPE);
    const plan = namesOn(model(EUROPE), cut, BOX);
    for (const w of [1, 333.3, 7919, 1e7 / 3])
      expect(places(namesOn(model(EUROPE), cut, { w, h: (w * 9) / 16 }))).toEqual(
        places(plan),
      );
    // On a strip too low for a word, and a box that is none, there are none.
    for (const box of [
      { w: 1e6, h: 1 },
      { w: 1, h: 1e6 },
      { w: 0, h: 0 },
      { w: 1920, h: 0 },
    ])
      expect(namesOn(model(EUROPE), cut, box).names).toEqual([]);
    // What is drawn is the same text at the same places close up, but for what is not seen.
    const texts = (view: object, scale: number) => {
      const ctx = createRecordingDrawContext({
        decoded: { [ASSET]: cut },
        scale,
        ...view,
      });
      drawMap(model(EUROPE), ctx, BOX);
      return ctx.calls.flatMap((call) => (call.op === "text" ? [call] : []));
    };
    const whole = texts({}, 1);
    const close = texts({ view: { x: 700, y: 300, w: 480, h: 270 } }, 4);
    expect(close.length).toBeGreaterThan(5);
    expect(close.length).toBeLessThan(whole.length / 2);
    for (const call of close) expect(whole).toContainEqual(call);
    // Too small to be read, nothing is written.
    expect(texts({}, 0.1)).toEqual([]);
  });

  it("is the same in Bokmål, Nynorsk and English, and for the same towns in every language", async () => {
    const all = ["lakeNames", "riverNames", "provinceNames", "regionNames"];
    const layers = map(Object.fromEntries(all.map((layer) => [`${layer}/on`, true])));
    for (const view of [EUROPE, CAUCASUS, NORDIC, near(33, 35, 900)]) {
      const cut = await cutOf(view, [...LANGUAGES, ...MORE_LANGUAGES], "50m");
      const inLanguage = (language: string) =>
        namesOn(model(view, { language, layers }), cut, BOX);
      const plan = inLanguage("nb");
      for (const language of ["nn", "en"]) {
        const other = inLanguage(language);
        expect(places(other), language).toEqual(places(plan));
        // The middle of each, or the end that is at the town, is where it was.
        for (const [i, name] of other.names.entries())
          expect(name.lines[0]!.x, name.text).toBe(plan.names[i]!.lines[0]!.x);
      }
      for (const language of MORE_LANGUAGES) {
        const { towns, names } = inLanguage(language);
        expect(towns, language).toEqual(plan.towns);
        for (const { id } of towns)
          expect(names.some((name) => name.id === id)).toBe(true);
      }
    }
  });

  it("is found again as fast as a drag asks for it", async () => {
    const cut = await cutOf(EUROPE);
    namesOn(model(EUROPE), cut, BOX);
    const times = Array.from({ length: 20 }, (_, i) => {
      const names = map({ "c:DEU/move": [i / 10, 0] });
      const start = performance.now();
      namesOn(model(EUROPE, { names }), cut, BOX);
      return performance.now() - start;
    });
    // A tripwire: it is under a millisecond; finding room for all of them takes ten.
    expect(times.sort((a, b) => a - b)[10]).toBeLessThan(8);
  });
});

describe("what the user does with a name", () => {
  const at = (plan: NamesOnMap, id: string): MapName =>
    plan.names.find((name) => name.id === id)!;

  it("hides it and nothing else, and no other name comes in its place", async () => {
    const cut = await cutOf(EUROPE);
    const plan = namesOn(model(EUROPE), cut, BOX);
    for (const id of ["c:DEU", "p:1159151281", "m:1159115879"]) {
      const names = map({ [`${id}/hide`]: true });
      const hidden = namesOn(model(EUROPE, { names }), cut, BOX);
      expect(hidden.names).toEqual(plan.names.filter((name) => name.id !== id));
      expect(hidden.towns).toEqual(plan.towns.filter((town) => town.id !== id));
    }
  });

  it("moves it, and only what is in the way of it", async () => {
    const cut = await cutOf(EUROPE);
    const plan = namesOn(model(EUROPE), cut, BOX);
    const move = (id: string, by: readonly [number, number]) =>
      namesOn(
        model(EUROPE, { names: map(movedNames(model(EUROPE), cut, BOX, [id], by)) }),
        cut,
        BOX,
      );
    for (const id of ["c:POL", "p:1159151281", "m:1159115879"]) {
      const moved = move(id, [90, -40]);
      const [before, after] = [at(plan, id), at(moved, id)];
      expect(after.box[0] - before.box[0], id).toBeCloseTo(90, 1);
      expect(after.box[1] - before.box[1], id).toBeCloseTo(-40, 1);
      expect(after.size).toBe(before.size);
      for (const name of plan.names) {
        if (name.id === id || collide(name.box, after.box)) continue;
        const symbol = moved.towns.some(({ id: town }) => town === id);
        // Where it was, unless the town itself now stands there.
        if (!symbol) expect(at(moved, name.id), name.text).toEqual(name);
      }
      // Moved nowhere, everything is where it was.
      const still = move(id, [0, 0]);
      expect(still.names.map(({ id: one }) => one).sort()).toEqual(
        plan.names.map(({ id: one }) => one).sort(),
      );
      expect(at(still, id).box[0]).toBeCloseTo(before.box[0], 1);
    }
  });

  it("keeps it where it was moved to when other things on the map change", async () => {
    const cut = await cutOf(EUROPE);
    const names = map({ "c:POL/move": [3, 2], "p:1159151281/move": [-5, 1] });
    const [one, other] = [
      {},
      { "places/rank": 2, "riverNames/on": true, "regionNames/on": false },
    ].map((layers) => namesOn(model(EUROPE, { names, layers: map(layers) }), cut, BOX));
    for (const id of ["c:POL", "p:1159151281"])
      expect(at(other!, id).lines).toEqual(at(one!, id).lines);
  });

  it("writes it in other words, over as few lines as it needs, and it is not left out", async () => {
    const cut = await cutOf(EUROPE);
    const plan = namesOn(model(EUROPE), cut, BOX);
    const written = (id: string, text: string) =>
      at(namesOn(model(EUROPE, { names: map({ [`${id}/text`]: text }) }), cut, BOX), id);
    expect(written("c:POL", "Republikken Polen")).toMatchObject({
      text: "Republikken Polen",
      lines: [{ text: "Republikken" }, { text: "Polen" }],
    });
    // About the same middle.
    const middle = ({ box }: MapName) => (box[1] + box[3]) / 2;
    expect(middle(written("c:POL", "Republikken Polen"))).toBeCloseTo(
      middle(at(plan, "c:POL")),
      6,
    );
    expect(written("p:1159151281", "Christiania fra 1624")).toMatchObject({
      text: "Christiania fra 1624",
      lines: [{ text: "Christiania fra 1624" }],
    });
    // Nothing written is the map's own name.
    expect(written("c:POL", "  ").text).toBe("Polen");
  });
});

describe("the names as they are drawn", () => {
  it("have a line round them in the colour they stand on, or one they can be read on", async () => {
    const cut = (await readCut(
      await makeCut(
        { view: TEST_VIEW, aspect: 0.5625, languages: LANGUAGES },
        TEST_SOURCE,
      ),
    ))!;
    /** The colour of the line round each name; undefined where there is none. */
    const outlines = (
      data: Record<string, unknown>,
      layers: object = {},
      view = TEST_VIEW,
      from = cut,
    ) => {
      const ctx = createRecordingDrawContext({ decoded: { [ASSET]: from } });
      const found: Record<string, string | undefined> = {};
      let text = "";
      const { layoutText } = ctx;
      ctx.layoutText = (content, ...rest) => {
        text = content as string;
        return layoutText.call(ctx, content, ...rest);
      };
      ctx.drawText = (_layout, _x, _y, options) => {
        found[text] = options?.outline?.color;
      };
      drawMap(model(view, { language: "en", ...data, layers: map(layers) }), ctx, BOX);
      return found;
    };
    const { land } = THEMES.atlas.layers;
    const small = { "countryNames/size": 0.6, "lakes/on": false };
    const plain = Object.entries(outlines({}, small));
    const on = plain.filter(([, colour]) => colour === land.fill);
    expect(on.map(([text]) => text).sort()).toEqual(["Acity", "Aland", "Bcity", "Bland"]);
    // Nothing but water under it: nothing to part it from. A town's name may be over a coast.
    const seas = outlines({}, {}, EUROPE, await cutOf(EUROPE));
    expect(seas).toHaveProperty("North Atlantic Ocean", undefined);
    expect(Object.values(seas)).toContain(THEMES.atlas.layers.sea.fill);
    const areas = map({ "c:AAA": { fill: "#f0d0d0" }, "c:BBB": { fill: "#301010" } });
    const coloured = outlines({ areas }, small);
    expect(coloured["Aland"]).toBe("#f0d0d0");
    // Dark letters on a dark country: a light line, not the country's colour.
    expect(coloured["Bland"]).toBe(land.fill);
    // Letters so large are read without, but not on a country that dark.
    const large = outlines({ areas }, { "lakes/on": false });
    expect(large).toMatchObject({ Aland: undefined, Bland: land.fill });
    // On a lake, the lake's.
    const lake = { "countryNames/size": 0.6, "lakes/fill": "#c0ffc0" };
    expect(outlines({}, lake)["Bland"]).toBe("#c0ffc0");
  });

  it("say all their letters to a page that is exported, however small the map is", async () => {
    const cut = await cutOf(NORDIC);
    const texts = nameTexts(
      model(NORDIC),
      { id: "m", w: 40, h: 22.5 },
      {
        decoded: () => ({ state: "ready", value: cut }) as never,
      },
    );
    const said = texts.map(({ content }) => content);
    for (const name of ["Norge", "Tórshavn", "Østersjøen", "Tromsø"])
      expect(said).toContain(name);
    expect(texts.find(({ content }) => content === "Østersjøen")!.style).toMatchObject({
      fontFamily: "serif",
      italic: true,
    });
    expect(
      nameTexts(model(NORDIC), BOX, { decoded: () => ({ state: "loading" }) }),
    ).toEqual([]);
  });

  it("are found by the pointer: the name, or the town's symbol, before the land", async () => {
    const cut = await cutOf(NORDIC);
    const plan = namesOn(model(NORDIC), cut, BOX);
    const norway = plan.names.find(({ id }) => id === "c:NOR")!;
    const [x0, y0, x1, y1] = norway.box;
    // On a map half as large.
    const half = { w: BOX.w / 2, h: BOX.h / 2 };
    const middle = { x: (x0 + x1) / 4, y: (y0 + y1) / 4 };
    expect(nameAt(plan, half, middle, 0)).toBe("c:NOR");
    expect(nameAt(plan, BOX, { x: x0 - 40, y: y0 - 2 }, 0)).toBeNull();
    const oslo = plan.towns.find(({ id }) => id === "p:1159151281")!;
    expect(nameAt(plan, BOX, oslo, 0)).toBe(oslo.id);
  });
});
