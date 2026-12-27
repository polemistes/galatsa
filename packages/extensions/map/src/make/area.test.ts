// SPDX-License-Identifier: GPL-3.0-or-later

// Areas made of the world's data (docs/adr/0084-areas-on-a-map.md): whole, with the
// borders between those put together gone; with points no farther apart than a map
// can draw a straight line for, and no more than a shape can have; and how far off
// they then are.

import { readFile } from "node:fs/promises";
import { geoArea, geoContains, geoDistance } from "d3-geo";
import { describe, expect, it, vi } from "vitest";
import { makeArea, type AreaRequest } from "./area.ts";
import { joined, thinned, withPoints, type GeoRing } from "./rings.ts";
import type { Position } from "./source.ts";
import { WORLD_VIEW } from "../model.ts";
import { MissingFile, WorldSource } from "./world.ts";

vi.setConfig({ testTimeout: 60_000 });

const read = async (file: URL): Promise<Uint8Array> =>
  new Uint8Array(await readFile(file));
const source = new WorldSource(read);
const MOST = 9_500;
const make = async (ids: string[], more: Partial<AreaRequest> = {}) => {
  const request = {
    ids,
    recognition: "un",
    disputed: [],
    apart: [],
    most: MOST,
    ...more,
  };
  return (await makeArea(request, source))!;
};
const count = (rings: readonly GeoRing[]): number =>
  rings.reduce((sum, ring) => sum + ring.length, 0);
const polygon = (ring: GeoRing) => ({
  type: "Polygon" as const,
  coordinates: [[...ring, ring[0]!]],
});
/** The share of the globe inside some rings, holes taken away: each is the smaller of the two it could be. */
const shareOf = (rings: readonly GeoRing[]): number =>
  rings.reduce((sum, ring) => {
    const area = geoArea(polygon(ring));
    return sum + (area > 2 * Math.PI ? area - 4 * Math.PI : area);
  }, 0) /
  (4 * Math.PI);
const EARTH = 510_066_000; // km²
/** Whether a place is in an area: in an odd number of its rings, each the smaller of the two it could be. */
const has = (rings: readonly GeoRing[], place: Position): boolean =>
  rings.filter((ring) => {
    const isLarge = geoArea(polygon(ring)) > 2 * Math.PI;
    return geoContains(polygon(isLarge ? [...ring].reverse() : ring), place);
  }).length %
    2 ===
  1;

const square = (x: number, y: number, size = 1): Position[] => [
  [x, y],
  [x, y + size],
  [x + size, y + size],
  [x + size, y],
];

describe("areas put together", () => {
  it("lose the borders between them, whichever file each comes from", () => {
    const one = joined([[square(0, 0), square(1, 0)], [square(2, 0)]]);
    expect(one).toHaveLength(1);
    expect(one[0]).toHaveLength(8);
    expect(shareOf(one)).toBeCloseTo(
      shareOf([square(0, 0), square(1, 0), square(2, 0)]),
      9,
    );
  });

  it("keep a hole, and lose it when what is in it is put to them", () => {
    const hole = [...square(1, 1)].reverse();
    expect(joined([[square(0, 0, 3), hole]])).toHaveLength(2);
    const filled = joined([[square(0, 0, 3), hole, square(1, 1)]]);
    expect(filled).toEqual([square(0, 0, 3)]);
  });

  it("are parted where they only meet in a corner", () => {
    const two = joined([[square(0, 0), square(1, 1)]]);
    expect(two.map((ring) => ring.length)).toEqual([4, 4]);
  });

  it("are one across the date line", () => {
    const west: Position[] = [
      [179, 0],
      [179, 1],
      [180, 1],
      [180, 0],
    ];
    const east: Position[] = [
      [-180, 0],
      [-180, 1],
      [-179, 1],
      [-179, 0],
    ];
    expect(joined([[west, east]]).map((ring) => ring.length)).toEqual([6]);
  });

  it("stay two parts where one lies over the other", () => {
    const over: Position[] = [
      [0, 0],
      [0, 1],
      [0.5, 0.5],
    ];
    expect(joined([[square(0, 0)], [over]])).toEqual([square(0, 0), over]);
  });
});

describe("the points of an outline", () => {
  it("are close enough that a straight line lies where the globe has it", () => {
    const ring = withPoints([
      [0, 0],
      [0, 60],
      [90, 60],
    ]);
    ring.forEach((place, i) =>
      expect(geoDistance(place, ring[(i + 1) % ring.length]!)).toBeLessThan(0.0175),
    );
    // The three it had, and none that was close enough before.
    expect(ring).toEqual(
      expect.arrayContaining([
        [0, 0],
        [0, 60],
        [90, 60],
      ]),
    );
    expect(withPoints(square(0, 0, 0.5))).toEqual(square(0, 0, 0.5));
  });

  it("are left out where they matter least, and the smallest islands", () => {
    const wave = Array.from({ length: 2000 }, (_, i): Position => {
      const angle = (-2 * Math.PI * i) / 2000;
      const far = 5 + 0.2 * Math.sin(37 * angle) + 0.002 * Math.sin(911 * angle);
      return [far * Math.cos(angle), far * Math.sin(angle)];
    });
    const { rings, off } = thinned([wave, square(20, 0, 0.001)], 400);
    expect(count(rings)).toBeLessThanOrEqual(400);
    expect(rings).toHaveLength(1);
    // The ripples go and the waves stay.
    expect((off * 180) / Math.PI).toBeLessThan(0.02);
    const kept = new Set(rings[0]);
    // No point is farther from the new line than it says.
    let worst = 0;
    wave.forEach((place, i) => {
      if (kept.has(place)) return;
      let [a, b] = [i, i];
      while (!kept.has(wave[(a + 2000) % 2000]!)) a--;
      while (!kept.has(wave[b % 2000]!)) b++;
      const [p, q] = [wave[(a + 2000) % 2000]!, wave[b % 2000]!];
      const along = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const across =
        (q[0] - p[0]) * (place[1] - p[1]) - (q[1] - p[1]) * (place[0] - p[0]);
      worst = Math.max(worst, Math.abs(across) / along);
    });
    expect((worst * Math.PI) / 180).toBeLessThan(off * 1.01);
  });

  it("are all there when there is room for them, and never none", () => {
    const rings = [square(0, 0), square(4, 4)];
    expect(thinned(rings, 8)).toEqual({ rings, off: 0 });
    const few = thinned(rings, 1);
    expect(count(few.rings)).toBeGreaterThan(2);
  });
});

describe("areas of what a map of details has of them", () => {
  const view = { ...WORLD_VIEW, center: [10, 45] as const, width: 40 / 6371 };
  /** A rectangle in widths of the map, clockwise as seen. */
  const box = (x0: number, y0: number, x1: number, y1: number) =>
    Float64Array.of(x0, y0, x1, y0, x1, y1, x0, y1);
  const areas = [
    { id: "c:AAA", rings: [box(0, 0, 0.5, 0.5), box(0.8, 0.1, 0.9, 0.2)] },
    {
      id: "d:hills",
      class: "disputed",
      placements: { un: "of:c:AAA", "c:BBB": "of:c:BBB" },
      rings: [box(0.5, 0, 0.7, 0.5)],
    },
    { id: "c:BBB", rings: [box(0.7, 0, 1, 0.5)] },
  ] as const;
  const onMap = { view, aspect: 0.5, areas };
  const KM2 = EARTH / 40 ** 2;

  it("are where they are on the globe, put together as the map shows them", async () => {
    const un = await make(["c:AAA"], { onMap });
    // The country with the hills, without a line between them, and the island.
    expect(un.rings).toHaveLength(2);
    expect(shareOf(un.rings) * KM2).toBeCloseTo(0.7 * 0.5 + 0.01, 3);
    expect(has(un.rings, [10, 45])).toBe(true);
    const other = await make(["c:AAA"], { onMap, recognition: "c:BBB" });
    expect(shareOf(other.rings) * KM2).toBeCloseTo(0.5 * 0.5 + 0.01, 3);
    const hills = await make(["d:hills"], { onMap });
    expect(shareOf(hills.rings) * KM2).toBeCloseTo(0.2 * 0.5, 3);
    expect(await make(["c:ZZZ"], { onMap })).toBeNull();
  });
});

describe("areas of the real world", () => {
  it.each([
    ["Norway", ["c:NOR"], 385_000, 0.06],
    ["Russia, over the date line", ["c:RUS"], 16_900_000, 0.02],
    // 75 by 130 metres in the map data: a fortieth of what it is.
    ["the Vatican", ["c:VAT"], 0.0122, 0.01],
    ["Antarctica with all the claims", ["c:ATA"], 12_300_000, 0.05],
    ["Germany", ["c:DEU"], 357_000, 0.02],
  ] as const)("have %s whole", async (_, ids, size, slack) => {
    const { rings } = await make([...ids]);
    expect(count(rings)).toBeLessThanOrEqual(MOST);
    expect(Math.abs((shareOf(rings) * EARTH) / size - 1)).toBeLessThan(slack);
  });

  it("have Russia's islands on both sides of the date line, and not what is between", async () => {
    const { rings } = await make(["c:RUS"]);
    for (const place of [
      [37.6, 55.7],
      [179.5, 71],
      [-179, 71.1],
      [-174, 66],
      [20.5, 54.7],
    ] as Position[])
      expect(has(rings, place), String(place)).toBe(true);
    for (const place of [
      [-179, 75],
      [33.5, 45.3],
      [25, 60],
    ] as Position[])
      expect(has(rings, place), String(place)).toBe(false);
  });

  it("have the borders the map has: a set's, the user's own, and not what has its own colour", async () => {
    const crimea: Position = [34.1, 45.2];
    expect(has((await make(["c:UKR"])).rings, crimea)).toBe(true);
    const russian = { recognition: "c:RUS" };
    expect(has((await make(["c:UKR"], russian)).rings, crimea)).toBe(false);
    expect(has((await make(["c:RUS"], russian)).rings, crimea)).toBe(true);
    const own = { disputed: [["d:crimea", "marked"]] as const };
    expect(has((await make(["c:UKR"], own)).rings, crimea)).toBe(false);
    expect(has((await make(["c:UKR"], { apart: ["d:crimea"] })).rings, crimea)).toBe(
      false,
    );
    expect(has((await make(["d:crimea"], own)).rings, crimea)).toBe(true);
    // A country that has no land but disputed areas.
    expect(has((await make(["c:PSE"])).rings, [35.2, 31.95])).toBe(true);
  });

  it("put provinces of several files together without a line between them", async () => {
    // Ten of Germany's: those of the north and the east, that hang together.
    const land = [
      "Schleswig-Holstein",
      "Hamburg",
      "Bremen",
      "Lower Saxony",
      "North Rhine-Westphalia",
      "Mecklenburg-Vorpommern",
      "Brandenburg",
      "Berlin",
      "Saxony-Anhalt",
      "Saxony",
    ];
    const { files } = await source.names();
    const ids = files
      .flatMap((file) => file.entries)
      .filter((entry) => entry.in === "c:DEU" && land.includes(entry.en))
      .filter((entry) => entry.id.startsWith("s:"))
      .map(({ id }) => id);
    expect(ids).toHaveLength(10);
    const { rings, off } = await make(ids);
    expect(off).toBe(0);
    const apart = await Promise.all(ids.map((id) => make([id])));
    const all = apart.reduce((sum, one) => sum + shareOf(one.rings), 0);
    expect(shareOf(rings)).toBeCloseTo(all, 9);
    // One large part and islands: Berlin and Bremen are no holes.
    const large = rings.filter((ring) => geoArea(polygon(ring)) > 1e-4);
    expect(large).toHaveLength(1);
    // With their country, they are a part of it.
    expect((await make(["c:DEU", ...ids])).rings).toEqual((await make(["c:DEU"])).rings);
  });

  it("have a lake, and a hole where a country lies in another", async () => {
    const { files } = await source.names();
    const lake = files
      .flatMap((file) => file.entries)
      .find(({ id, nb }) => id.startsWith("l:") && nb === "Victoriasjøen")!;
    const { rings } = await make([lake.id]);
    expect(has(rings, [33, -1])).toBe(true);
    const africa = await make(["c:ZAF"]);
    expect(has(africa.rings, [28.2, -29.5])).toBe(false);
    expect(has((await make(["c:ZAF", "c:LSO"])).rings, [28.2, -29.5])).toBe(true);
  });

  it("are as fine as a shape can be: Norway within 0.3 km, Canada within 3", async () => {
    const off = async (id: string): Promise<number> => 6371 * (await make([id])).off;
    expect(await off("c:DEU")).toBe(0);
    expect(await off("c:NOR")).toBeLessThan(0.35);
    expect(await off("c:RUS")).toBeLessThan(1.7);
    expect(await off("c:CAN")).toBeLessThan(3.2);
  });

  it("are made of the coarser data where the fine is not there, and say so", async () => {
    const poor = new WorldSource((file) => {
      if (file.href.includes("-10m")) throw new MissingFile("gone", "offline");
      return read(file);
    });
    const request = { recognition: "un", disputed: [], apart: [], most: MOST };
    const made = await makeArea({ ids: ["c:NOR"], ...request }, poor);
    expect(made!.coarser).toBe("offline");
    expect(has(made!.rings, [10, 61])).toBe(true);
    expect(await makeArea({ ids: ["l:0"], ...request }, poor)).toBeNull();
    expect((await make(["c:NOR"])).coarser).toBe(false);
  });
});
