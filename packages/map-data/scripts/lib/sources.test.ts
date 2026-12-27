// SPDX-License-Identifier: GPL-3.0-or-later

import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Downloads, type SourceCollection } from "./download.ts";
import { checkIds, type KnownId, parseIds } from "./ids.ts";
import { asName, fromCapitals, namesOf, ofProvince } from "./names.ts";
import type { Feature } from "./natural-earth.ts";
import { riverIds } from "./rivers.ts";

describe("the ids that have been given out", () => {
  const id = (name: string, wikidata = ""): KnownId => ({
    id: `c:${name}`,
    name,
    wikidata,
  });
  const list = [id("NOR", "Q20"), id("SWE", "Q34"), { ...id("DDR"), retired: true }];

  it("stop a build that loses one, reuses one or adds one unasked", () => {
    expect(checkIds(list, [id("NOR", "Q20"), id("SWE", "Q34")], false)).toEqual([]);
    expect(checkIds(list, [id("NOR", "Q20")], true)[0]).toMatch(/c:SWE .* is gone/);
    const all = [id("NOR", "Q20"), id("SWE", "Q34")];
    expect(checkIds(list, [...all, id("DNK")], false)[0]).toMatch(/c:DNK .* is new/);
    expect(checkIds(list, [...all, id("DNK")], true)).toEqual([]);
    expect(checkIds(list, [...all, id("DDR")], true)[0]).toMatch(/retired/);
    expect(checkIds(list, [...all, id("NOR", "Q20")], true)[0]).toMatch(/twice/);
  });

  it("stop a build where one has come to mean something else", () => {
    const other = { id: "c:SWE", name: "Finland", wikidata: "Q33" };
    expect(checkIds(list, [id("NOR", "Q20"), other], true)[0]).toMatch(/was SWE/);
    // A new name for the same thing is no other thing.
    const renamed = { id: "c:SWE", name: "Sverige", wikidata: "Q34" };
    expect(checkIds(list, [id("NOR", "Q20"), renamed], true)).toEqual([]);
  });

  it("are read from the list", () => {
    expect(
      parseIds("# id\nc:NOR\tNorway\tQ20\nc:DDR\tEast Germany\t\tretired\n"),
    ).toEqual([
      { id: "c:NOR", name: "Norway", wikidata: "Q20" },
      { id: "c:DDR", name: "East Germany", wikidata: "", retired: true },
    ]);
  });
});

describe("the source files", () => {
  const folders: string[] = [];
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true });
  });
  const setUp = async (
    content: string,
  ): Promise<{ folder: string; downloads: Downloads }> => {
    const folder = await mkdtemp(join(tmpdir(), "map-data-"));
    folders.push(folder);
    const collection: SourceCollection = {
      name: "Test",
      version: "1",
      address: "https://example.invalid/",
      license: "",
      licenseAddress: "",
      files: [
        {
          name: "a.json",
          bytes: content.length,
          sha256: createHash("sha256").update(content).digest("hex"),
        },
      ],
    };
    return { folder, downloads: new Downloads(folder, collection) };
  };

  it("are fetched once, and used only when they are the ones they should be", async () => {
    const { downloads } = await setUp("{}");
    const fetched = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetched);
    expect(await downloads.text("a.json")).toBe("{}");
    expect(await downloads.text("a.json")).toBe("{}");
    expect(fetched).toHaveBeenCalledTimes(1);
    await expect(downloads.text("b.json")).rejects.toThrow(/not in sources.json/);
  });

  it("stop the build when they have changed, on the way or on the disk", async () => {
    const { folder, downloads } = await setUp("{}");
    vi.stubGlobal("fetch", async () => new Response("[]"));
    await expect(downloads.text("a.json")).rejects.toThrow(/is not the file/);
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await downloads.text("a.json");
    const sha = createHash("sha256").update("{}").digest("hex").slice(0, 16);
    await writeFile(join(folder, sha, "a.json"), "[]");
    await expect(downloads.text("a.json")).rejects.toThrow(/is not the file/);
  });
});

describe("names", () => {
  const feature = (properties: Record<string, unknown>): Feature => ({
    properties,
    type: "Point",
    coordinates: [0, 0],
  });

  it("are only the name of what Wikidata tells apart from others", () => {
    expect(asName("Sinop, Tyrkia")).toBe("Sinop");
    expect(asName("Rusken (innsjø)")).toBe("Rusken");
    expect(asName("Brest i Frankrike")).toBe("Brest");
    expect(asName("Mo i Rana", true)).toBe("Mo i Rana");
    expect(asName("altiplano")).toBe("Altiplano");
    expect(asName("八德區")).toBeUndefined();
    expect(asName("Byen Puebla")).toBe("Puebla");
    expect(asName("Elva Lot")).toBe("Lot");
    expect(asName("Karasu ved Eufrat")).toBe("Karasu");
    expect(asName("Kategori:Regionen Korçë")).toBeUndefined();
  });

  it("of provinces are without the word for what kind they are", () => {
    for (const [label, name] of [
      ["Lima provins", "Lima"],
      ["Provinsen Lima", "Lima"],
      ["Lima-regionen", "Lima"],
      ["Rogatec Kommune", "Rogatec"],
      ["London Borough of Bexley", "Bexley"],
      // A name that is nothing without it.
      ["Sør provins", "Sør provins"],
      ["Schlesiske voivodskap", "Schlesiske voivodskap"],
      ["Den jødiske autonome oblast", "Den jødiske autonome oblast"],
      ["Østprovinsen", "Østprovinsen"],
    ])
      expect(ofProvince(label!, "Lima")).toBe(name);
    expect(ofProvince("Hallands län", "Halland")).toBe("Halland");
    expect(ofProvince("Free State", "Free State")).toBe("Free State");
    const province = feature({ name: "Halland", adm1_code: "SWE-1" });
    expect(namesOf(province, { nb: "Hallands län", en: "Halland County" }, undefined))
      // English keeps the word: there the names are made with it.
      .toMatchObject({ nb: "Halland", en: "Halland County" });
  });

  it("come from our own list, then Wikidata, then Natural Earth", () => {
    const town = feature({ name: "Nizhneyansk", featurecla: "Populated place" });
    expect(namesOf(town, undefined, undefined)).toMatchObject({ en: "Nizhneyansk" });
    expect(namesOf(town, undefined, undefined).nb).toBeUndefined();
    const own = { id: "p:1", nb: "Nizjnejansk" };
    expect(namesOf(town, { nb: "Noe annet" }, own).nb).toBe("Nizjnejansk");
    // The same name in every language, and one that only Nynorsk has.
    expect(namesOf(town, { mul: "Oslo" }, undefined)).toMatchObject({
      nb: "Oslo",
      en: "Oslo",
    });
    expect(namesOf(town, { nn: "Obbukta" }, undefined).nb).toBe("Obbukta");
    // The district round a town is not the town.
    const names = namesOf(
      town,
      { nb: "Yizhou distrikt", en: "Yizhou District" },
      undefined,
    );
    expect(names).toMatchObject({ en: "Nizhneyansk" });
    // What belongs to another thing is not used, in any language.
    const wrong = feature({ name: "Prizren", name_en: "Plužine", name_de: "Plužine" });
    expect(namesOf(wrong, undefined, undefined, true)).toMatchObject({
      en: "Prizren",
      others: {},
    });
  });

  it("are not in capitals, and not without their letters", () => {
    expect(fromCapitals("SOMALI PENINSULA")).toBe("Somali Peninsula");
    expect(fromCapitals("PENINSULA OF THE NORTH")).toBe("Peninsula of the North");
    expect(fromCapitals("Mount McKinley")).toBe("Mount McKinley");
    const river = feature({ name: "Göta älv", name_en: "Gta lv" });
    expect(namesOf(river, undefined, undefined).en).toBe("Göta älv");
  });
});

describe("rivers", () => {
  const river = (
    main: boolean,
    properties: Record<string, unknown>,
    ...line: [number, number][]
  ) => ({ main, feature: { properties, type: "LineString", coordinates: line } });

  it("are one where lines of the same name meet, or have the same number", () => {
    const sources = [
      river(true, { name: "Rhine", rivernum: 150 }, [0, 0], [1, 0]),
      river(true, { name: "Rhine", rivernum: 105 }, [1, 0], [2, 0]),
      river(true, { name: "Rhein", rivernum: 105 }, [5, 0], [6, 0]),
      river(false, { name: "Oka", ne_id: 7 }, [0, 9], [1, 9]),
      river(true, { name: null, rivernum: 9 }, [0, 5], [1, 5]),
    ];
    const ids = riverIds(sources);
    expect(sources.map(({ feature }) => ids.get(feature))).toEqual([
      "r:105",
      "r:105",
      "r:105",
      "r:7",
      undefined,
    ]);
  });
});
