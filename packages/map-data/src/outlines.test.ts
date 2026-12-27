// SPDX-License-Identifier: GPL-3.0-or-later

// The fine outlines of the disputed areas (docs/adr/0090-fine-borders.md): that each is
// of the same area as the coarse one, on the right side of its line, and that what has
// none can do without.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { layerFiles, OUTLINES_FILE } from "./files.ts";
import { type MapItem, type MapLayer, openLayer, type Position } from "./layer.ts";
import { standings } from "./standings.ts";

vi.setConfig({ testTimeout: 60_000 });

const open = async (file: URL): Promise<MapLayer> => {
  const opened = await openLayer(readFileSync(fileURLToPath(file)));
  if (!opened.ok) throw new Error(opened.problem);
  return opened.value;
};
let fine: MapLayer;
let land: MapLayer;
beforeAll(async () => {
  fine = await open(OUTLINES_FILE);
  land = await open(layerFiles("land", "10m")[0]!);
});

type Rings = readonly (readonly Position[])[];
const ringsOf = (layer: MapLayer, item: MapItem): Rings => {
  const shape = layer.geometry(item);
  return shape.type === "MultiPolygon" ? shape.coordinates.flat() : [];
};
const shortest = (degrees: number): number => degrees - 360 * Math.round(degrees / 360);
const isIn = (rings: Rings, x: number, y: number): boolean => {
  let inside = false;
  for (const ring of rings)
    for (let i = 1; i < ring.length; i++) {
      const [[ax, ay], [bx, by]] = [ring[i - 1]!, ring[i]!];
      if (ay > y === by > y) continue;
      // From the place's own meridian, wherever the date line is.
      const from = shortest(ax - x);
      if (from + ((y - ay) / (by - ay)) * shortest(bx - ax) > 0) inside = !inside;
    }
  return inside;
};
const known = new Map<string, Rings>();
const outlineOf = (item: MapItem): Rings => {
  const rings = known.get(item.id!) ?? ringsOf(fine, item);
  known.set(item.id!, rings);
  return rings;
};
const outlinesAt = (x: number, y: number): string[] =>
  fine
    .inside([x, y, x, y])
    .filter((item) => isIn(outlineOf(item), x, y))
    .map(({ id }) => id!);

/** These cannot be drawn on a fine map: there is no line, or only a part of one, that somebody has said. */
const WITHOUT = ["d:junagadh", "d:north-west-bhutan", "d:sabah"];

describe("the fine outlines", () => {
  it("are there of every disputed area with a border on land, but for three", () => {
    const outlined = new Set(fine.items.map(({ id }) => id));
    const onLand = new Set(
      land.items.flatMap(({ between: [a, b] = [undefined, undefined] }) =>
        a === undefined || b === undefined ? [] : [a, b],
      ),
    );
    const disputed = land.items.filter((item) => item.class === "disputed");
    expect(disputed).toHaveLength(66);
    const missing = disputed.filter(({ id }) => onLand.has(id!) && !outlined.has(id));
    expect(missing.map(({ id }) => id).sort()).toEqual(WITHOUT);
    expect([...outlined].every((id) => land.find(id!) !== undefined)).toBe(true);
    // Those the United Nations have as a part of a country: so it is shown.
    const { areas } = standings(land);
    for (const id of WITHOUT) expect(areas[id]!.placements["un"], id).toMatch(/^of:c:/);
  });

  it("are of the same areas as the coarse ones", () => {
    /** What OpenStreetMap has otherwise, and more like what is claimed (docs/adr/0090). */
    const least: Record<string, number> = {
      // A part of what Natural Earth has is ordinary China.
      "d:demchok": 0.55,
      // A few towns: a small part of a kilometre is much of them.
      "d:ceuta-and-melilla": 0.4,
    };
    const count = 40;
    for (const item of fine.items) {
      const own = land.find(item.id!)!;
      const [coarse, outline] = [ringsOf(land, own), outlineOf(item)];
      let [both, all] = [0, 0];
      for (const ring of coarse) {
        const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)];
        const [west, east] = [Math.min(...xs), Math.max(...xs)];
        const [south, north] = [Math.min(...ys), Math.max(...ys)];
        // Rocks, and what lies on both sides of the date line.
        if (ring.length < 8 || east - west > 300) continue;
        for (let i = 0; i < count; i++)
          for (let j = 0; j < count; j++) {
            const x = west + ((i + 0.5) / count) * (east - west);
            const y = south + ((j + 0.5) / count) * (north - south);
            if (!isIn([ring], x, y)) continue;
            const size = (east - west) * (north - south);
            all += size;
            if (isIn(outline, x, y)) both += size;
          }
      }
      if (all === 0) continue;
      expect(both / all, item.id).toBeGreaterThan(least[item.id!] ?? 0.8);
    }
  });

  it("have places on the right side of the line", () => {
    for (const [id, x, y] of [
      ["d:golan-heights", 35.69, 32.99], // Katzrin
      ["d:golan-heights", 35.65, 32.72], // Hamat Gader, on the south-western tip
      [null, 35.57, 33.21], // Kiryat Shmona
      [null, 35.9, 33.0], // Khan Arnabah, east of the line
      ["d:west-bank", 35.2, 31.9], // Ramallah
      ["d:east-jerusalem", 35.2345, 31.777], // The Old City
      [null, 35.205, 31.777], // The Knesset
      ["d:gaza-strip", 34.46, 31.5], // Gaza
      ["d:kosovo", 20.87, 42.89], // Mitrovica
      ["d:kosovo", 20.8, 43.1], // Leposavić
      [null, 20.52, 43.14], // Novi Pazar
      ["d:northern-cyprus", 33.36, 35.19], // Nicosia, north
      [null, 33.36, 35.165], // Nicosia, south
      ["d:crimea", 36.47, 45.35], // Kerch
      ["d:crimea", 33.52, 44.61], // Sevastopol
      [null, 36.72, 45.21], // Taman
      ["d:kherson", 34.4, 46.17], // Henichesk
      ["d:donetsk", 37.55, 47.1], // Mariupol
      ["d:luhansk", 39.3, 48.57], // Luhansk
      ["d:zaporizhzhia", 35.14, 47.84], // Zaporizhzhia
      ["d:abkhazia", 41.73, 42.63], // Gali
      [null, 41.87, 42.51], // Zugdidi
      ["d:south-ossetia", 43.97, 42.23], // Tskhinvali
      [null, 44.11, 41.98], // Gori
      ["d:transnistria", 29.63, 46.84], // Tiraspol
      ["d:western-sahara-west", -13.2, 27.15], // El Aaiún
      ["d:western-sahara-east", -10.57, 26.16], // Tifariti
      ["d:western-sahara-east", -17.09, 20.83], // La Güera
      ["d:jammu-and-kashmir", 74.8, 34.09], // Srinagar
      ["d:azad-kashmir", 73.47, 34.37], // Muzaffarabad
      ["d:gilgit-baltistan", 75.63, 35.3], // Skardu
      ["d:aksai-chin", 79.5, 35.2],
      ["d:siachen-glacier", 77.1, 35.42],
      ["d:shaksgam-valley", 76.3, 36.1],
      ["d:arunachal-pradesh", 93.6, 27.1], // Itanagar
      ["d:arunachal-pradesh", 91.87, 27.59], // Tawang
      [null, 94.9, 27.48], // Dibrugarh
      ["d:somaliland", 44.06, 9.56], // Hargeisa
      [null, 49.18, 11.28], // Bosaso
      ["d:abyei", 28.44, 9.6], // Abyei
      ["d:halaib-triangle", 36.65, 22.22], // Halaib
      ["d:bir-tawil", 33.7, 21.87],
      ["d:essequibo", -59.62, 6.0],
      [null, -58.16, 6.8], // Georgetown
      ["d:southern-belize", -88.8, 16.1], // Punta Gorda
      [null, -88.77, 17.25], // Belmopan
      ["d:taiwan", 118.32, 24.44], // Kinmen
      [null, 118.09, 24.48], // Xiamen
      ["d:southern-kurils", 145.86, 44.03], // Yuzhno-Kurilsk
      ["d:iturup", 147.88, 45.23], // Kurilsk
      [null, 145.58, 43.33], // Nemuro
      ["d:ceuta-and-melilla", -5.32, 35.89], // Ceuta
      ["d:dronning-maud-land", 2.5, -72.0], // Troll
      ["d:ross-dependency", 166.67, -77.85], // McMurdo
    ] as const)
      expect(outlinesAt(x, y), `${id} at ${x}, ${y}`).toEqual(id === null ? [] : [id]);
  });

  it("lie nowhere over each other", () => {
    for (let x = -179.7; x < 180; x += 1.3)
      for (let y = -80; y < 60; y += 0.9)
        expect(outlinesAt(x, y).length, `${x}, ${y}`).toBeLessThan(2);
    // And closely where they meet, all over Kashmir and the Holy Land.
    for (const [west, south, east, north] of [
      [73, 32, 80, 37],
      [34, 31, 36, 33.5],
      [32, 44, 40, 50],
    ] as const)
      for (let i = 0; i < 60; i++)
        for (let j = 0; j < 60; j++)
          expect(
            outlinesAt(
              west + ((i + 0.5) / 60) * (east - west),
              south + ((j + 0.5) / 60) * (north - south),
            ).length,
          ).toBeLessThan(2);
  });

  it("have the area on the right of the way, and holes the other way round", () => {
    for (const item of fine.items) {
      const shape = fine.geometry(item);
      if (shape.type !== "MultiPolygon") throw new Error("Not an area");
      for (const [outer, ...holes] of shape.coordinates)
        for (const [ring, isHole] of [
          [outer!, false],
          ...holes.map((hole) => [hole, true] as const),
        ] as const) {
          let [sum, x] = [0, 0];
          for (let i = 1; i < ring.length; i++) {
            const [a, b] = [ring[i - 1]!, ring[i]!];
            const dx = b[0] - a[0] - 360 * Math.round((b[0] - a[0]) / 360);
            sum += x * (b[1] - ring[0]![1]) - (x + dx) * (a[1] - ring[0]![1]);
            x += dx;
          }
          // Clockwise as seen on a map: less than nothing.
          expect(sum < 0, item.id).toBe(!isHole);
        }
    }
  });

  it("say whose they are and on what terms", () => {
    expect(fine.data).toBe("osm-2026-11-01");
    expect(fine.extra["license"]).toContain("ODbL-1.0");
    expect(fine.extra["source"]).toContain("OpenStreetMap");
    const note = readFileSync(fileURLToPath(`${OUTLINES_FILE.href}.license`), "utf8");
    expect(note).toContain("SPDX-License-Identifier: ODbL-1.0");
  });
});
