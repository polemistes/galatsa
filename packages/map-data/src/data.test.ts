// SPDX-License-Identifier: GPL-3.0-or-later

// What the data files in the repository must be, whatever they are made from.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { geoArea } from "d3-geo";
import { beforeAll, describe, expect, it } from "vitest";
import { parseIds } from "../scripts/lib/ids.ts";
import { languagesFile, layerFile, type LayerName, LEVELS, namesFile } from "./files.ts";
import { type MapItem, type MapLayer, openLayer } from "./layer.ts";
import { type MapNames, openLanguages, openNames, searchNames } from "./names.ts";
import { MAP_DATA_SOURCES } from "./sources.ts";
import { DEFAULT_RECOGNITION, shownAs, standings, type Standings } from "./standings.ts";
import type { Result } from "./unpack.ts";

const own = <T>(path: string): T =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8")) as T;
const bytes = (url: URL): Uint8Array => readFileSync(fileURLToPath(url));
const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.problem);
  return result.value;
};

const LAYERS: readonly LayerName[] = [
  "land",
  "provinces",
  "lakes",
  "ice",
  "urban",
  "rivers",
  "roads",
  "ferries",
  "rail",
  "places",
  "seas",
  "regions",
];

interface AreasFile {
  recognitions: { id: string }[];
  disputed: {
    id: string;
    names: { source: string };
    placements: Record<string, { as: string; sources: { url: string }[]; read: string }>;
    controlledBy: string[];
    claimedBy: string[];
    sources: { url: string }[];
  }[];
  territories: { id: string; of: string }[];
  land: { area: string; source: string }[];
}

const areas = own<AreasFile>("../sources/areas.json");
const members = own<{ members: string[]; observers: string[] }>(
  "../sources/un-members.json",
);
const layers = new Map<string, MapLayer>();
let names: MapNames[] = [];
let all: Standings;
const layer = (name: string): MapLayer => layers.get(name)!;

beforeAll(async () => {
  for (const name of LAYERS) {
    for (const level of LEVELS) {
      const file = layerFile(name, level);
      if (file) layers.set(`${name}-${level}`, value(await openLayer(bytes(file))));
    }
  }
  names = [
    value(await openNames(bytes(namesFile("50m")))),
    value(await openNames(bytes(namesFile("10m")))),
  ];
  all = standings(layer("land-10m"));
});

const levelsOf = (name: string): string[] =>
  [...layers.keys()].filter((key) => key.startsWith(`${name}-`));

describe("the data files", () => {
  it("are the ones the script wrote, and files.ts has an address for each", () => {
    const manifest = own<Record<string, { bytes: number; sha256: string }>>(
      "../data/manifest.json",
    );
    const folder = fileURLToPath(new URL("../data/", import.meta.url));
    const there = readdirSync(folder).filter((name) => name.endsWith(".gmd"));
    expect(there.sort()).toEqual(Object.keys(manifest).sort());
    const known = [
      ...layers.keys(),
      ...["names-50m", "names-10m", "languages-50m", "languages-10m"],
    ].map((name) => `${name}.gmd`);
    expect(known.sort()).toEqual(there.sort());
    for (const [name, { sha256 }] of Object.entries(manifest)) {
      const file = readFileSync(new URL(`../data/${name}`, import.meta.url));
      expect(createHash("sha256").update(file).digest("hex"), name).toBe(sha256);
    }
  });

  it("say what they are", () => {
    for (const [name, { layer, level, data }] of layers) {
      expect(`${layer}-${level}`).toBe(name);
      expect(data).toBe(names[0]!.data);
    }
  });

  it("have every area closed and the right way round for d3-geo", () => {
    const problems: string[] = [];
    for (const [name, file] of layers) {
      for (const item of file.items) {
        const shape = file.geometry(item);
        if (shape.type !== "MultiPolygon") continue;
        if (shape.coordinates.length === 0) problems.push(`${name} ${item.id} is empty`);
        for (const polygon of shape.coordinates) {
          for (const ring of polygon) {
            const [first, last] = [ring[0]!, ring.at(-1)!];
            const closed = first[0] === last[0] && first[1] === last[1];
            if (!closed || ring.length < 4) problems.push(`${name} ${item.id} is open`);
          }
          // The wrong way round, an area is all of the globe but itself.
          const size = geoArea({ type: "Polygon", coordinates: polygon });
          if (!(size < 2 * Math.PI)) problems.push(`${name} ${item.id} is inside out`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("have lines without long steps along a parallel, which the globe would bend", () => {
    for (const name of ["land-10m", "land-50m", "land-110m", "provinces-10m"]) {
      const file = layer(name);
      const allowed = { "10m": 1, "50m": 3, "110m": 7 }[file.level]!;
      for (let ref = 0; ref < file.arcCount; ref++) {
        const arc = file.arc(ref);
        for (let i = 1; i < arc.length; i++) {
          const [x, y] = arc[i - 1]!;
          const [nextX, nextY] = arc[i]!;
          const step = ((nextX - x + 540) % 360) - 180;
          if (Math.abs(step) < 1 || Math.abs(nextY - y) > 0.01) continue;
          // How far the middle of the way on the globe is north or south of the line.
          const radians = Math.PI / 180;
          const middle = Math.atan(
            Math.tan(y * radians) / Math.cos((step / 2) * radians),
          );
          expect(Math.abs(middle / radians - y) * 111, `${name} ${ref}`).toBeLessThan(
            allowed,
          );
        }
      }
    }
  });
});

describe("the land", () => {
  it("has the same areas at every level, each once", () => {
    const ids = (name: string): (string | undefined)[] =>
      layer(name)
        .items.filter(({ kind }) => kind === "area")
        .map(({ id }) => id);
    const fine = ids("land-10m");
    expect(new Set(fine).size).toBe(fine.length);
    expect(ids("land-50m")).toEqual(fine);
    expect(ids("land-110m")).toEqual(fine);
  });

  it("lets neighbours share their border, with each on its own side of it", () => {
    for (const name of [...levelsOf("land"), ...levelsOf("provinces")]) {
      const file = layer(name);
      // Which area has each side of each arc: `n` on the right, `~n` on the left.
      const sides = new Map<number, string>();
      for (const item of file.items) {
        for (const ref of file.polygons(item).flat(2)) {
          expect(sides.has(ref), `${name} ${item.id}`).toBe(false);
          sides.set(ref, item.id!);
        }
      }
      for (const item of file.items) {
        for (const ref of file.lines(item)) {
          const [left, right] = item.between!;
          expect(sides.get(~ref), name).toBe(left);
          expect(sides.get(ref), name).toBe(right);
          expect(left).not.toBe(right);
        }
      }
      if (!name.startsWith("land")) continue;
      // Every side of every area is a border or a coast, once.
      const drawn = file.items.flatMap((item) => file.lines(item));
      expect(new Set(drawn).size).toBe(drawn.length);
      expect(new Set(drawn).size).toBe(file.arcCount);
    }
  });

  it("has provinces whose outer edge is the edge of their country", () => {
    for (const level of ["10m", "50m"]) {
      const points = (file: MapLayer, item: MapItem): string[] =>
        file
          .polygons(item)
          .flat(2)
          .flatMap((ref) => file.arc(ref).map(String));
      const land = layer(`land-${level}`);
      const provinces = layer(`provinces-${level}`);
      const own = (id: string): MapItem[] =>
        provinces.items.filter((item) => item.kind === "area" && item.in === id);
      for (const id of ["c:NOR", "c:CHE", "c:FJI", "d:kosovo", "d:crimea"]) {
        const mine = new Set(own(id).flatMap((item) => points(provinces, item)));
        const missing = points(land, land.find(id)!).filter((point) => !mine.has(point));
        expect(missing, id).toEqual([]);
      }
    }
  });

  it("reaches across the date line without a line there", () => {
    const land = layer("land-10m");
    for (const id of ["c:RUS", "c:FJI", "c:ATA"]) {
      for (const ref of land.polygons(land.find(id)!).flat(2)) {
        const arc = land.arc(ref);
        for (let i = 1; i < arc.length; i++) {
          const [[x, y], [nextX, nextY]] = [arc[i - 1]!, arc[i]!];
          // The two halves of a source can meet a few hundred metres off.
          if (x === -180 && nextX === -180)
            expect(Math.abs(nextY - y)).toBeLessThan(0.02);
        }
      }
    }
    const [west, , east] = land.find("c:FJI")!.box;
    expect(east - west).toBeLessThan(10);
    expect(land.inside([-179.9, -20, -179, -15]).map(({ id }) => id)).toContain("c:FJI");
    expect(land.inside([170, -20, 190, -15]).map(({ id }) => id)).toContain("c:FJI");
    expect(land.inside([0, -20, 10, -15]).map(({ id }) => id)).not.toContain("c:FJI");
  });

  it("gives no two neighbours the same number, whoever has the disputed areas", () => {
    const land = layer("land-10m");
    const neighbours = new Map<string, Set<string>>();
    for (const { between } of land.items) {
      const [a, b] = between ?? [];
      if (a === undefined || b === undefined) continue;
      neighbours.set(a, (neighbours.get(a) ?? new Set()).add(b));
      neighbours.set(b, (neighbours.get(b) ?? new Set()).add(a));
    }
    for (const [id, own] of neighbours) {
      const { tint } = land.find(id)!;
      for (const other of own)
        expect(land.find(other)!.tint, `${id} ${other}`).not.toBe(tint);
      if (!id.startsWith("d:")) continue;
      const around = [...own].map((other) => land.find(other)!.tint);
      expect(new Set(around).size, id).toBe(around.length);
    }
  });
});

describe("the borders the United Nations go by", () => {
  /** What each area is shown as when the user has chosen nothing. */
  const shown = (): Map<string, string> =>
    new Map(
      layer("land-10m")
        .items.filter(({ kind }) => kind === "area")
        .map(({ id }) => [id!, shownAs(id!, all).as]),
    );

  it("make every member and observer one country", () => {
    const countries = new Set(shown().values());
    for (const code of [...members.members, ...members.observers]) {
      expect(countries, code).toContain(`c:${code}`);
    }
    expect(members.members).toHaveLength(193);
  });

  it("leave nothing else than what is known not to be a member", () => {
    const known = new Set([
      ...[...members.members, ...members.observers].map((code) => `c:${code}`),
      ...areas.territories.map(({ id }) => id),
      // Self-governing in association with New Zealand, and no state's.
      ...["c:COK", "c:NIU", "c:ATA"],
    ]);
    const others = [...new Set(shown().values())].filter((id) => !known.has(id));
    // What is left is what the United Nations leave open.
    const marked = areas.disputed
      .filter(({ placements }) => placements["un"]!.as === "marked")
      .map(({ id }) => id);
    expect(others.sort()).toEqual(marked.sort());
  });

  it("draw borders only between what is shown as two", () => {
    const as = shown();
    const drawn = new Set<string>();
    const gone = new Set<string>();
    for (const { between } of layer("land-10m").items) {
      if (!between || between.includes(undefined)) continue;
      const pair = between.map((id) => as.get(id!)!).sort();
      (pair[0] === pair[1] ? gone : drawn).add(pair.join(" "));
    }
    // Kosovo's border with Serbia is not drawn, and its border with Albania is Serbia's.
    expect(gone).toContain("c:SRB c:SRB");
    expect(drawn).toContain("c:ALB c:SRB");
    expect(gone).toContain("c:UKR c:UKR");
    expect(drawn).toContain("c:ISR c:PSE");
    expect(drawn).toContain("c:IND d:jammu-and-kashmir");
  });

  it("have a source for every placing that is not simply how it is held", () => {
    for (const { id, placements } of areas.disputed) {
      for (const [set, { as, sources, read }] of Object.entries(placements)) {
        expect(read, `${id} ${set}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        // The one area nothing was found for.
        if (id === "d:liancourt-rocks" && set === "un") expect(as).toBe("of:c:KOR");
        else expect(sources.length, `${id} ${set}`).toBeGreaterThan(0);
      }
    }
  });
});

describe("the disputed areas", () => {
  it("are in the data with what the source file says of them", () => {
    const sets = areas.recognitions.map(({ id }) => id);
    expect(all.recognitions.map(({ id }) => id)).toEqual(sets);
    expect(sets[0]).toBe(DEFAULT_RECOGNITION);
    for (const { id, placements, controlledBy, claimedBy } of areas.disputed) {
      expect(all.areas[id]).toMatchObject({ controlledBy, claimedBy });
      for (const [set, { as }] of Object.entries(placements)) {
        expect(all.areas[id]!.placements[set]).toBe(as);
      }
    }
    for (const name of levelsOf("land")) expect(standings(layer(name))).toEqual(all);
  });

  it("are placed, held and claimed only by countries there are", () => {
    const land = layer("land-10m");
    const landless = ["c:PSE", "c:ESH", "c:TWN"];
    const isCountry = (id: string): boolean =>
      id.startsWith("c:") && (land.find(id) !== undefined || landless.includes(id));
    for (const [id, standing] of Object.entries(all.areas)) {
      expect(land.find(id), id).toBeDefined();
      for (const other of [...standing.controlledBy, ...standing.claimedBy]) {
        expect(other === "self" || isCountry(other), `${id} ${other}`).toBe(true);
      }
      for (const placing of Object.values(standing.placements)) {
        if (placing.startsWith("of:")) expect(isCountry(placing.slice(3)), id).toBe(true);
      }
      if (standing.country) expect(landless).toContain(standing.country);
    }
  });

  it("each have pages to read more on, and so have our own names and fixes", () => {
    const link = expect.stringMatching(/^https:\/\//);
    for (const { sources } of areas.disputed) {
      expect(sources.length).toBeGreaterThan(0);
      for (const { url } of sources) expect(url).toEqual(link);
    }
    for (const { source } of areas.land) expect(source).toEqual(link);
    const { names } = own<{ names: { source: string }[] }>("../sources/names.json");
    for (const { source } of names) expect(source).not.toBe("");
    const fixes = own<Record<string, { source: string }[]>>("../sources/fixes.json");
    for (const { source } of Object.values(fixes).flat()) expect(source).toEqual(link);
  });
});

describe("the ids", () => {
  const list = parseIds(
    readFileSync(fileURLToPath(new URL("../sources/ids.tsv", import.meta.url)), "utf8"),
  );

  it("are all on the list of ids that have been given out, and the other way round", () => {
    const given = new Set(all.recognitions.map(({ id }) => id));
    for (const { id } of names.flatMap(({ entries }) => entries)) given.add(id);
    for (const file of layers.values()) {
      for (const { id } of file.items) if (id !== undefined) given.add(id);
    }
    const kept = list.filter(({ retired }) => !retired).map(({ id }) => id);
    expect(new Set(list.map(({ id }) => id)).size).toBe(list.length);
    expect([...given].sort()).toEqual(kept.sort());
  });

  it("mean what they meant when they were given out", () => {
    const now = new Map(
      names.flatMap(({ entries }) => entries).map((entry) => [entry.id, entry.en]),
    );
    for (const { id, name, retired } of list) {
      if (!retired && now.has(id)) expect(now.get(id), id).toBe(name);
    }
    // A few that maps are sure to have in them.
    expect(now.get("c:NOR")).toBe("Norway");
    expect(now.get("p:1159151281")).toBe("Oslo");
    expect(now.get("d:crimea")).toBe("Crimea");
    expect(now.get("s:no-trondelag")).toBe("Trøndelag");
  });

  it("name one thing in a layer, but for rivers, which can have several parts", () => {
    for (const [name, file] of layers) {
      const ids = file.items.flatMap(({ id }) => id ?? []);
      if (!name.startsWith("rivers")) expect(new Set(ids).size, name).toBe(ids.length);
    }
  });
});

describe("the names", () => {
  const entries = () => names.flatMap((file) => file.entries);

  it("are Norwegian for every country, disputed area and large town", () => {
    for (const { id, rank, nb, en } of entries()) {
      const wanted = /^[cd]:/.test(id) || (id.startsWith("p:") && rank <= 5);
      if (wanted) expect(nb, `${id} ${en}`).toBeTruthy();
    }
  });

  it("are written with Latin letters, and only the name", () => {
    for (const { id, nb, nn, en } of entries()) {
      for (const name of [nb, nn, en]) {
        if (name === undefined) continue;
        expect(name, id).toMatch(/^[\p{Script=Latin}\p{Lm}\p{M}\p{N}\p{P}\p{S}\s]+$/u);
        expect(name, id).toBe(name.trim());
        expect(name, id).not.toMatch(/\(.*\)$/);
      }
    }
  });

  it("of the coarser levels are all in one file", () => {
    for (const [name, file] of layers) {
      if (name.endsWith("-10m")) continue;
      for (const { id } of file.items) {
        // A lake without a name has an id and no entry.
        if (id === undefined || id.startsWith("l:")) continue;
        expect(names[0]!.get(id), `${name} ${id}`).toBeDefined();
      }
    }
  });

  it("are found the way people write them", () => {
    const first = (written: string): string | undefined =>
      searchNames(names, written)[0]?.en;
    expect(first("Kaukasus")).toBe("Caucasus Mountains");
    expect(first("norge")).toBe("Norway");
    expect(first("Noreg")).toBe("Norway");
    expect(first("Tromso")).toBe("Tromsø");
    expect(first("Kiev")).toBe("Kyiv");
    expect(first("Middelhavet")).toBe("Mediterranean Sea");
    expect(first("elfenben")).toBe("Ivory Coast");
    expect(first("sao paulo")).toBe("São Paulo");
    expect(first("Europa")).toBe("Europe");
    // France is shown without its islands in other seas, and Norway without Svalbard.
    const [france] = searchNames(names, "Frankrike", { kinds: ["c"] });
    expect(france!.box[0]).toBeGreaterThan(-6);
    const [norway] = searchNames(names, "Norge", { kinds: ["c"] });
    expect(norway!.box[3]).toBeLessThan(72);
  });

  it("are there in the other languages of Natural Earth", async () => {
    const languages = value(await openLanguages(bytes(languagesFile("50m"))));
    expect(languages.languages).toContain("sv");
    expect(languages.get("c:NOR", "sv")).toBe("Norge");
    expect(languages.get("c:NOR", "ja")).toBe("ノルウェー");
    expect(languages.get("c:NOR", "xx")).toBeUndefined();
    value(await openLanguages(bytes(languagesFile("10m"))));
  });
});

it("the sources are named with their terms", () => {
  const { naturalEarth } = own<{ naturalEarth: { version: string; license: string } }>(
    "../sources/sources.json",
  );
  const [natural, wikidata] = MAP_DATA_SOURCES;
  expect(natural).toMatchObject({
    version: naturalEarth.version,
    license: naturalEarth.license,
  });
  const labels = readFileSync(
    fileURLToPath(new URL("../sources/wikidata.tsv", import.meta.url)),
    "utf8",
  );
  expect(labels.split("\n")[0]).toContain(wikidata!.version);
});
