// SPDX-License-Identifier: GPL-3.0-or-later

// Cuts made from the real map data (world.ts, @galatsa/map-data): the borders'
// neighbours are there, every disputed area has its placements, the names are
// in the languages asked for, the land has no holes along the borders, an area
// shown as part of a country is drawn as one with it, and nothing is asked for
// that the view does not need.

import { readFile } from "node:fs/promises";
import { standings, openLayer } from "@galatsa/map-data";
import { layerFiles, type LayerName } from "@galatsa/map-data/files";
import { describe, expect, it, vi } from "vitest";
import { readCut, type CutItem, type MapCut } from "../cut.ts";
import { mapScene } from "../draw.ts";
import { WORLD_VIEW, readMap, type MapView } from "../model.ts";
import { TEST_VIEW } from "../test-world.ts";
import { makeCut } from "./cut.ts";
import { MissingFile, WorldSource, readFile as readFileOf } from "./world.ts";

// Reading the world takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const asked: string[] = [];
const source = new WorldSource(async (file) => {
  asked.push(file.href.slice(file.href.indexOf("/data/") + "/data/".length));
  return new Uint8Array(await readFile(file));
});

const near = (longitude: number, latitude: number, kilometres: number): MapView => ({
  ...TEST_VIEW,
  center: [longitude, latitude],
  width: kilometres / 6371,
});

async function make(
  view: MapView,
  languages = ["nb", "nn", "en"],
  aspect = 0.5625,
): Promise<MapCut> {
  const cut = await readCut(await makeCut({ view, aspect, languages }, source));
  expect(cut).not.toBeNull();
  return cut!;
}
const items = (cut: MapCut, layer: string): readonly CutItem[] =>
  cut.layers.get(layer) ?? [];
const nameOf = (cut: MapCut, id: string, language: string): string | undefined =>
  [...cut.layers.values()].flat().find((item) => item.id === id)?.names?.[
    cut.languages.indexOf(language)
  ];

describe("cuts of the real map data", () => {
  it("have the countries, the disputed areas and the borders of the Caucasus", async () => {
    const cut = await make(near(44, 41.8, 1000));
    const land = items(cut, "land");
    const ids = land.filter((item) => item.box !== null).map((item) => item.id);
    for (const id of ["c:GEO", "c:ARM", "c:AZE", "c:TUR", "c:RUS", "d:abkhazia"])
      expect(ids).toContain(id);
    // Each border knows two areas that are there, and the coast one.
    for (const { between } of items(cut, "borders")) {
      expect(between).toHaveLength(2);
      for (const id of between!) expect(ids).toContain(id);
    }
    for (const { between } of items(cut, "coast")) expect(between).toContain(null);
    // Every disputed area is placed by the UN, in a country that is there by
    // name and colour, if not by shape; and says who holds it.
    const known = new Map(land.map((item) => [item.id, item]));
    const placed = land.filter((item) => item.placements !== undefined);
    expect(placed.length).toBeGreaterThan(1);
    for (const item of placed) {
      expect(item.placements!["un"], item.id).toBeDefined();
      for (const placing of Object.values(item.placements!))
        if (placing.startsWith("of:")) {
          const country = known.get(placing.slice(3));
          expect(
            country?.names?.every((name) => name !== ""),
            item.id,
          ).toBe(true);
          expect(country?.tint, item.id).toBeDefined();
        }
      expect(item.controlledBy!.length + item.claimedBy!.length).toBeGreaterThan(0);
    }
    expect(cut.recognitions[0]).toMatchObject({ id: "un", names: ["FN", "FN", "UN"] });
    // Those its layers come from, and no others the map data has.
    expect(cut.sources.map((s) => s.name)).toEqual([
      "Natural Earth",
      "Wikidata",
      "MODIS Land Cover Type (MCD12Q1)",
    ]);
    for (const layer of [
      "forest",
      "lakes",
      "ice",
      "urban",
      "rivers",
      "roads",
      "rail",
      "places",
    ])
      expect(items(cut, layer).length, layer).toBeGreaterThan(0);
    // The highways here are roads like others in the source, but shown on maps of a continent.
    const roads = items(cut, "roads");
    const kinds = new Set(roads.map((item) => item.class));
    expect([...kinds].sort()).toEqual(["major-road", "road", "secondary-road"]);
    for (const road of roads) if (road.rank <= 5) expect(road.class).not.toBe("road");
    expect(
      roads.filter((item) => item.class === "secondary-road").length,
    ).toBeGreaterThan(30);
    expect(items(cut, "provinces").length).toBeGreaterThan(20);
    expect(nameOf(cut, "c:GEO", "en")).toBe("Georgia");
    // Seas are places for a name, not shapes.
    for (const sea of items(cut, "seas")) {
      expect(sea.kind).toBe("point");
      expect(sea.room).toBeGreaterThan(0);
    }
  });

  it("has names in the language asked for, and in Norwegian and English", async () => {
    const norway = near(10, 61, 900);
    expect(nameOf(await make(norway), "c:NOR", "nb")).toBe("Norge");
    expect(nameOf(await make(norway), "c:NOR", "nn")).toBe("Noreg");
    expect(nameOf(await make(norway, ["nb", "de"]), "c:NOR", "de")).toBe("Norwegen");
  });

  it("shows every UN set's areas somewhere: a disputed area the size of Kashmir is marked", async () => {
    const land = items(await make(near(76, 34, 1500)), "land");
    const { areas } = standings(await landLayer());
    const open = land.filter((item) => item.placements?.["un"] === "marked");
    expect(open.length).toBeGreaterThan(0);
    for (const item of open) expect(areas[item.id!]!.placements["un"]).toBe("marked");
  });

  it("has the name and a colour of a country that is only disputed areas", async () => {
    const land = items(await make(near(35.2, 31.8, 600)), "land");
    const palestine = land.find((item) => item.id === "c:PSE")!;
    expect(palestine).toMatchObject({ box: null, parts: [] });
    expect(palestine.names![0]).toBe("Palestina");
    const areas = land.filter((item) => item.country === "c:PSE");
    expect(areas.length).toBeGreaterThan(1);
    // Its colour is none of its neighbours'.
    for (const id of ["c:ISR", "c:JOR", "c:EGY"])
      expect(land.find((item) => item.id === id)!.tint, id).not.toBe(palestine.tint);
  });

  it("has every set's placing of an area as the data has it, and the countries they name", async () => {
    // A part of Queen Maud Land, with nothing of what the UN has as Antarctica alone.
    const cut = await make(near(15, -72, 900));
    const land = items(cut, "land");
    expect(land.filter((item) => item.box !== null).map((item) => item.id)).toEqual([
      "d:dronning-maud-land",
    ]);
    const { placements } = land.find((item) => item.box !== null)!;
    const { areas } = standings(await landLayer());
    // Also which sets say nothing: a map can then tell that nothing was found.
    expect(placements).toEqual(areas["d:dronning-maud-land"]!.placements);
    expect(placements).toMatchObject({ un: "of:c:ATA", "c:NOR": "of:c:NOR" });
    expect(Object.keys(placements!).length).toBeLessThan(cut.recognitions.length);
    // Antarctica neither holds nor claims it, but it can be shown as part of it.
    for (const id of ["c:ATA", "c:NOR"]) {
      const country = land.find((item) => item.id === id)!;
      expect(country.names!.every((name) => name !== "")).toBe(true);
      expect(country.tint).toBeDefined();
    }
  });

  it("fills an area and the country it is shown as part of as one, without a border", async () => {
    const drawn = (cut: MapCut, recognition: string, country: string) => {
      const model = readMap(
        {
          recognition,
          areas: { $y: "map", entries: { [country]: { fill: "#123456" } } },
        } as never,
        () => {},
      );
      const { steps } = mapScene(model, cut);
      return {
        /** What is filled in the country's colour, for each time it is used. */
        filled: steps.flatMap((step) =>
          step.kind === "fill" && step.fill === "#123456"
            ? [new Set(step.items.map((item) => item.id))]
            : [],
        ),
        /** The areas the borders drawn lie between; the coast is no border. */
        borders: steps.flatMap((step) =>
          step.kind === "line"
            ? step.items.flatMap(({ between }) =>
                between && !between.includes(null) ? [between.join(" ")] : [],
              )
            : [],
        ),
      };
    };
    const south = await make(near(0, -90, 6000));
    const claims = items(south, "land").flatMap(({ id, box, placements }) =>
      box !== null && placements?.["un"] === "of:c:ATA" ? [id] : [],
    );
    expect(claims.length).toBeGreaterThan(7);
    const un = drawn(south, "un", "c:ATA");
    expect(un.filled[0]).toEqual(new Set(["c:ATA", ...claims]));
    expect(un.borders).toEqual([]);
    const norway = drawn(south, "c:NOR", "c:ATA");
    expect(norway.filled[0]).not.toContain("d:dronning-maud-land");
    expect(norway.borders).toContain("d:dronning-maud-land c:ATA");
    const ukraine = drawn(await make(near(34, 46.5, 700)), "un", "c:UKR");
    expect(ukraine.filled[0]).toContain("c:UKR");
    expect(ukraine.filled[0]).toContain("d:crimea");
    expect(ukraine.borders.filter((ends) => ends.includes("d:crimea"))).toEqual([]);
  });

  it("makes a map of the world of the coarser data, whole", async () => {
    asked.length = 0;
    const cut = await make(WORLD_VIEW, ["nb"], 0.5);
    expect(asked.filter((file) => file.includes("-10m"))).toEqual([]);
    const ids = new Set(items(cut, "land").map((item) => item.id));
    // The smallest states too, or there would be holes in their neighbours.
    for (const id of ["c:VAT", "c:SMR", "c:MCO", "c:LIE", "c:FJI", "c:ATA", "c:RUS"])
      expect(ids).toContain(id);
    expect(ids.size).toBe(items(cut, "land").length);
    expect(items(cut, "sea")).toHaveLength(1);
  });

  it("asks for the parts of the world that are near the map, and not the rest", async () => {
    const files: string[] = [];
    const fresh = new WorldSource(async (file) => {
      files.push(file.pathname.slice(file.pathname.indexOf("/data/") + 6));
      return new Uint8Array(await readFile(file));
    });
    const request = {
      view: near(44, 41.8, 1000),
      aspect: 0.5625,
      languages: ["nb"],
    };
    await makeCut(request, fresh);
    for (const layer of ["forest", "provinces", "rail", "roads", "rivers", "urban"]) {
      const all = layerFiles(layer as LayerName, "10m");
      const mine = files.filter((file) => file.startsWith(`${layer}-10m/`));
      expect(mine.length, layer).toBeGreaterThan(0);
      expect(mine.length, layer).toBeLessThanOrEqual(all.length / 3);
    }
  });

  it("is made of the coarser data where the fine is not to be had, and tells why", async () => {
    const request = {
      box: [40, 40, 46, 44] as const,
      width: 0.1,
      rank: 5,
      languages: ["nb"],
    };
    const page = new TextEncoder().encode("<!doctype html><title>Galatsa</title>");
    const isFine = (file: URL): boolean => /-10m|heights-60s/.test(file.href);
    for (const [why, instead] of [
      ["offline", () => Promise.reject(new MissingFile("no network"))],
      ["absent", () => Promise.reject(new MissingFile("404", "absent"))],
      // The desktop app gives its page in place of a file that is not installed.
      ["absent", () => Promise.resolve(page)],
      // And a file can be cut short.
      ["absent", async () => (await landBytes()).subarray(0, 5000)],
    ] as const) {
      const some = new WorldSource(async (file) =>
        isFine(file) ? instead() : new Uint8Array(await readFile(file)),
      );
      const { layers, coarser } = await some.found(request);
      expect(coarser).toBe(why);
      expect(layers.get("land")!.length).toBeGreaterThan(3);
      expect((await some.heights(request)).coarser).toBe(why);
      expect(await some.names()).toMatchObject({ coarser: why, files: [{}] });
      // A map of a continent needs nothing of it.
      expect((await some.found({ ...request, width: 1.5 })).coarser).toBe(false);
    }
  });

  it("tells a server that has no such file from one that does not answer", async () => {
    const file = new URL("https://example.test/maps/land-10m.0a1b.gmd");
    const answers = vi.spyOn(globalThis, "fetch");
    for (const [answer, why] of [
      [() => Promise.reject(new TypeError("Failed to fetch")), "offline"],
      [() => Promise.resolve(new Response("", { status: 503 })), "offline"],
      [() => Promise.resolve(new Response("", { status: 404 })), "absent"],
    ] as const) {
      answers.mockImplementation(answer);
      await expect(readFileOf(file)).rejects.toMatchObject({ why });
    }
    answers.mockRestore();
  });

  it("reads each file once", async () => {
    asked.length = 0;
    await make(near(44, 41.8, 1000));
    await make(near(10, 61, 900));
    expect(asked).toEqual([]);
  });

  it("says so when the data cannot be read, and reads it again the next time", async () => {
    let broken = true;
    const uncertain = new WorldSource(async (file) => {
      if (broken) throw new Error("no network");
      return new Uint8Array(await readFile(file));
    });
    const request = { view: near(178, -17, 900), aspect: 0.5, languages: ["en"] };
    await expect(makeCut(request, uncertain)).rejects.toThrow("no network");
    broken = false;
    expect((await makeCut(request, uncertain)).length).toBeGreaterThan(1000);
    const damaged = new WorldSource(() => Promise.resolve(new Uint8Array(10)));
    await expect(makeCut(request, damaged)).rejects.toThrow("not-map-data");
  });
});

async function landBytes(): Promise<Uint8Array> {
  return new Uint8Array(await readFile(layerFiles("land", "10m")[0]!));
}

async function landLayer() {
  const opened = await openLayer(await landBytes());
  if (!opened.ok) throw new Error(opened.problem);
  return opened.value;
}
