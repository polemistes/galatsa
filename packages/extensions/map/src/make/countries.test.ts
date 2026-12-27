// SPDX-License-Identifier: GPL-3.0-or-later

// Whose land is whose on a map of details (docs/adr/0090-fine-borders.md): told from
// borders, a coast and outlines that are made up here, on both sides of a coast, some
// 40 kilometres about a place.

import { describe, expect, it, vi } from "vitest";
import { GRID, readCut, type CutItem, type MapCut } from "../cut.ts";
import { TEST_VIEW } from "../test-world.ts";
import { ShownPlaces, tilesOn } from "../tiles/grid.ts";
import { detailLevel } from "../tiles/level.ts";
import { tileOf, type TestThing } from "../tiles/test-vector.ts";
import type { CountrySource, Outline } from "./countries.ts";
import { makeDetails } from "./details.ts";
import type { LandItem, Position, SourceItem } from "./source.ts";

const HERE = [10, 45] as const;
const ASPECT = 0.5625;
const VIEW = { ...TEST_VIEW, center: HERE, width: 40 / 6371, offset: [0, 0] as const };

type Place = readonly [east: number, north: number];
/** A place so many kilometres east and north of the middle. */
const at = ([east, north]: Place): Position => [
  HERE[0] + east / Math.cos((HERE[1] * Math.PI) / 180) / 111.2,
  HERE[1] + north / 111.2,
];
const line = (...places: Place[]): number[] => places.flatMap(at);
const box = (west: number, south: number, east: number, north: number): Place[] => [
  [west, south],
  [west, north],
  [east, north],
  [east, south],
];

/** The sea is west of 12 kilometres west of the middle, but for some islands. */
const sea = (...islands: Place[][]): TestThing => ({
  layer: "water",
  type: "area",
  tags: { class: "ocean" },
  parts: [
    line(...box(-60, -40, -12, 40)),
    ...islands.map((island) => line(...island.toReversed())),
  ],
});
const border = (
  places: Place[],
  left: string | null,
  right: string | null,
  more: Record<string, number> = {},
): TestThing => ({
  layer: "boundary",
  type: "line",
  tags: {
    admin_level: 2,
    maritime: 0,
    disputed: 0,
    ...(left === null ? {} : { adm0_l: left }),
    ...(right === null ? {} : { adm0_r: right }),
    ...more,
  },
  parts: [line(...places)],
});

/** A country or an area in the coarse data. */
const area = (id: string, places: Place[], more: Partial<LandItem> = {}): LandItem => ({
  id,
  names: [id],
  tint: 1,
  geometry: {
    type: "MultiPolygon",
    coordinates: [[[...places, places[0]!].map(at)]],
  },
  ...more,
});
const outline = (id: string, places: Place[]): Outline => ({
  id,
  rings: [[...places, places[0]!].map(at)],
});
const source = (
  land: LandItem[],
  outlines: Outline[] = [],
  borders: SourceItem[] = [],
): CountrySource => ({
  land,
  borders,
  outlines,
  outlined: new Set(outlines.map(({ id }) => id)),
});

/** West of 10 kilometres east of the middle there is one country, and east of it another; both a little off. */
const TWO = [area("c:WST", box(-13, -40, 9, 40)), area("c:EST", box(9, -40, 60, 40))];
const MIDDLE = border(
  [
    [10, -40],
    [10, 40],
  ],
  "WST",
  "EST",
);

async function cutOf(
  things: TestThing[],
  countries: CountrySource,
  view = VIEW,
): Promise<MapCut> {
  const tiles = tilesOn(new ShownPlaces(view, ASPECT), detailLevel(view)).map(
    (tile) => [tile, tileOf(tile, things)] as const,
  );
  const bytes = await makeDetails(
    { view, aspect: ASPECT, languages: ["en"] },
    {
      tiles,
      data: "osm-20261220",
      sources: [],
      seas: [],
      countries,
      recognitions: [{ id: "un", names: ["UN"] }],
      disputed: () => [],
    },
  );
  return (await readCut(bytes))!;
}

/** How many square kilometres each area has on the map, a little outside it too; "?" is nobody's. */
const landOf = (cut: MapCut): Record<string, number> =>
  Object.fromEntries(
    (cut.layers.get("land") ?? [])
      .filter(({ box: around }) => around !== null)
      .map(({ id = "?", parts }) => {
        const size = parts.reduce((sum, { arcs }) => sum + cut.arcs.turn(arcs) / 2, 0);
        return [id, Math.round(size * (40 / GRID) ** 2)];
      }),
  );
const bordersOf = (cut: MapCut): string[] =>
  (cut.layers.get("borders") ?? [])
    .map(({ between, class: kind }) => `${between?.join(" ") ?? "-"} ${kind}`)
    .sort();
/** From the edge of what the cut has: a 64th more than the map on each side. */
const [WIDE, TALL] = [40 * (1 + 1 / 32), 40 * (ASPECT + 1 / 32)];
const close = (size: number): unknown => expect.closeTo(size, -1);

describe("the countries of a map of details", () => {
  it("are all of the land where there is no border, and end at the shore", async () => {
    const cut = await cutOf([sea()], source([area("c:WST", box(-13, -40, 60, 40))]));
    expect(landOf(cut)).toEqual({ "c:WST": close((WIDE / 2 + 12) * TALL) });
    expect(bordersOf(cut)).toEqual([]);
    const [land] = cut.layers.get("land")!;
    expect([land!.names, land!.tint]).toEqual([["c:WST"], 1]);
    expect(cut.recognitions).toEqual([{ id: "un", names: ["UN"] }]);
  });

  it("are what the border says there is on its left and right, and share it", async () => {
    const cut = await cutOf([sea(), MIDDLE], source(TWO));
    expect(landOf(cut)).toEqual({
      "c:WST": close(22 * TALL),
      "c:EST": close((WIDE / 2 - 10) * TALL),
    });
    expect(bordersOf(cut)).toEqual(["c:EST c:WST border"]);
    const arcsOf = ({ parts }: CutItem): Set<number> =>
      new Set(parts.flatMap(({ arcs }) => arcs.map((ref) => (ref < 0 ? ~ref : ref))));
    const [one, other] = cut.layers.get("land")!.map(arcsOf);
    const own = [...arcsOf(cut.layers.get("borders")![0]!)];
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((arc) => one!.has(arc) && other!.has(arc))).toBe(true);
  });

  it("are told by the coarse data where the border does not say, and it says what sort of border it is", async () => {
    const places: Place[] = [
      [10, -40],
      [10, 40],
    ];
    const ceasefire: SourceItem = {
      class: "ceasefire",
      between: ["c:EST", "c:WST"],
      geometry: { type: "MultiLineString", coordinates: [places.map(at)] },
    };
    const silent = border(places, null, null, { disputed: 1 });
    const cut = await cutOf([sea(), silent], source(TWO, [], [ceasefire]));
    expect(Object.keys(landOf(cut)).sort()).toEqual(["c:EST", "c:WST"]);
    expect(bordersOf(cut)).toEqual(["c:EST c:WST ceasefire"]);
    // Without one there, as the tiles have it.
    expect(bordersOf(await cutOf([sea(), silent], source(TWO)))).toEqual([
      "c:EST c:WST unsettled",
    ]);
  });

  it("are two where the border stops a little before the shore, or has a gap", async () => {
    const short = border(
      [
        [-11.97, 3],
        [4, 3],
      ],
      "NOR",
      "SOU",
    );
    const rest = border(
      [
        [4.2, 3],
        [60, 3],
      ],
      "NOR",
      "SOU",
    );
    const land = [
      area("c:NOR", box(-13, 2, 60, 40)),
      area("c:SOU", box(-13, -40, 60, 2)),
    ];
    const cut = await cutOf([sea(), short, rest], source(land));
    const across = WIDE / 2 + 12;
    expect(landOf(cut)).toEqual({
      "c:NOR": close(across * (TALL / 2 - 3)),
      "c:SOU": close(across * (TALL / 2 + 3)),
    });
    expect(bordersOf(cut)).toEqual(["c:NOR c:SOU border"]);
  });

  it("have no country where the borders round a piece of land contradict each other, or lack a half", async () => {
    // The southern half is not closed: the border ends in the middle of the land.
    const half = border(
      [
        [10, 40],
        [10, 0],
      ],
      "EST",
      "WST",
    );
    const cut = await cutOf([sea(), half], source(TWO));
    expect(landOf(cut)).toEqual({ "?": close((WIDE / 2 + 12) * TALL) });
    expect(cut.layers.get("land")!.find(({ id }) => id === undefined)).not.toHaveProperty(
      "names",
    );
  });

  it("have an enclave the coarse data does not know, by what the border says; else it is nobody's", async () => {
    const places = box(-4, -4, 2, 2);
    // Round it with the enclave on the right.
    const round = [...places, places[0]!];
    const known = await cutOf([sea(), MIDDLE, border(round, "WST", "EST")], source(TWO));
    expect(landOf(known)).toEqual({
      "c:WST": close(22 * TALL - 36),
      "c:EST": close((WIDE / 2 - 10) * TALL + 36),
    });
    const silent = await cutOf([sea(), MIDDLE, border(round, null, null)], source(TWO));
    expect(landOf(silent)["?"]).toBeCloseTo(36, -1);
    expect(bordersOf(silent)).toEqual(["c:EST c:WST border", " c:WST border"].sort());
  });

  it("have a disputed area by its outline, once, where the tiles have its border beside it", async () => {
    const shape: Place[] = [
      [0, -5],
      [0, 5],
      [10, 5],
      [10, -5],
    ];
    // The tiles have two of its sides twenty metres off, and nothing of the others.
    const beside = border(
      [
        [10.02, -5.02],
        [10.02, 5.02],
        [-0.02, 5.02],
      ],
      null,
      null,
      { disputed: 1 },
    );
    const north = border(
      [
        [10, 5],
        [10, 40],
      ],
      "WST",
      "EST",
    );
    const south = border(
      [
        [10, -40],
        [10, -5],
      ],
      "WST",
      "EST",
    );
    const placements = { un: "of:c:EST", "c:WST": "of:c:WST" } as const;
    const valley = area("d:valley", box(1, -4, 9, 4), {
      class: "disputed",
      placements,
      controlledBy: ["c:WST"],
      claimedBy: ["c:EST", "c:FAR"],
      hasLandBorder: true,
    });
    const far: LandItem = { id: "c:FAR", names: ["Far"], geometry: null };
    const cut = await cutOf(
      [sea(), north, beside, south],
      source([...TWO, valley, far], [outline("d:valley", shape)]),
    );
    expect(landOf(cut)).toEqual({
      "c:WST": close(22 * TALL - 100),
      "c:EST": close((WIDE / 2 - 10) * TALL),
      "d:valley": close(100),
    });
    expect(bordersOf(cut)).toEqual([
      "c:EST c:WST border",
      "c:EST c:WST border",
      "c:EST d:valley border",
      "c:WST d:valley border",
    ]);
    const items = new Map(cut.layers.get("land")!.map((item) => [item.id, item]));
    expect(items.get("d:valley")).toMatchObject({ class: "disputed", placements });
    // Who claims it is there too, though it has no land here.
    expect(items.get("c:FAR")).toMatchObject({ names: ["Far"], box: null });
  });

  it("have an area without an outline as the United Nations do", async () => {
    const hills = area("d:hills", box(10, -5, 20, 5), {
      class: "disputed",
      placements: { un: "of:c:WST" },
      hasLandBorder: true,
    });
    const cut = await cutOf(
      [sea()],
      source([area("c:WST", box(-13, -40, 60, 40)), hills]),
    );
    expect(landOf(cut)).toEqual({ "c:WST": close((WIDE / 2 + 12) * TALL) });
  });

  it("have islands by their waters, by the side of the nearest border, or by what is near", async () => {
    const north = box(-17, 6, -15, 8);
    const south = box(-17, -8, -15, -6);
    const land = [
      area("c:NOR", box(-13, 0, 60, 40)),
      area("c:SOU", box(-13, -40, 60, 0)),
    ];
    const shore = border(
      [
        [-12, 0],
        [60, 0],
      ],
      "NOR",
      "SOU",
    );
    // A border at sea that goes far round the northern island, to the south of both of them.
    const waters = border(
      [
        [-60, -9],
        [-13, -9],
        [-12, 0],
      ],
      "NOR",
      "SOU",
      { maritime: 1 },
    );
    const own = await cutOf([sea(north, south), shore, waters], source(land));
    const [across, up] = [WIDE / 2 + 12, TALL / 2];
    expect(landOf(own)).toEqual({
      "c:NOR": close(across * up + 8),
      "c:SOU": close(across * up),
    });
    // The same without the waters closed, and then without them.
    const open = border(
      [
        [-40, -9],
        [-13, -9],
      ],
      "NOR",
      "SOU",
      { maritime: 1 },
    );
    for (const more of [[open], []]) {
      const cut = await cutOf([sea(north, south), shore, ...more], source(land));
      const sizes = landOf(cut);
      const islands = sizes["c:NOR"]! - across * up;
      if (more.length > 0) expect(islands).toBeCloseTo(8, -1);
      else expect(sizes["?"] ?? 0).toBeLessThan(5);
    }
  });

  it("belong to nobody on an island as near the one as the other", async () => {
    const land = [
      area("c:NOR", box(-13, 0, 60, 40)),
      area("c:SOU", box(-13, -40, 60, 0)),
    ];
    const shore = border(
      [
        [-12.5, 0],
        [60, 0],
      ],
      null,
      null,
    );
    const cut = await cutOf([sea(box(-18, -1, -16, 1)), shore], source(land));
    expect(landOf(cut)["?"]).toBeCloseTo(4, 0);
  });

  it("have no country where the coarse data has two far into it, and no border is there", async () => {
    // Fifteen kilometres of the other are more than a border that is a little off.
    const upTo = (east: number) =>
      source([
        area("c:WST", box(-13, -40, east, 40)),
        area("c:EST", box(east, -40, 60, 40)),
      ]);
    expect(Object.keys(landOf(await cutOf([sea()], upTo(5))))).toEqual(["?"]);
    // A few by the edge are not.
    expect(Object.keys(landOf(await cutOf([sea()], upTo(24))))).toEqual(["c:WST"]);
  });

  it("have no country on a map that is smaller than a coarse border can be wrong, unless it says so all over", async () => {
    const small = { ...VIEW, width: 2 / 6371 };
    const upTo = (east: number) =>
      source([
        area("c:WST", box(-40, -40, east, 40)),
        area("c:EST", box(east, -40, 60, 40)),
      ]);
    const told = async (east: number) =>
      (await cutOf([], upTo(east), small)).layers.get("land")!.map(({ id }) => id);
    expect(await told(0.5)).toEqual([undefined]);
    expect(await told(5)).toEqual(["c:WST"]);
  });

  it("have no country either where the borders there are speak of the one of two alone", async () => {
    const north = border(
      [
        [-12.5, 5],
        [60, 5],
      ],
      "NOR",
      "WST",
    );
    const land = (east: number) => [
      area("c:NOR", box(-13, 5, 60, 40)),
      area("c:WST", box(-13, -40, east, 5)),
      area("c:EST", box(east, -40, 60, 5)),
    ];
    const told = async (east: number) =>
      Object.keys(landOf(await cutOf([sea(), north], source(land(east))))).sort();
    expect(await told(5)).toEqual(["?", "c:NOR"]);
    expect(await told(24)).toEqual(["c:NOR", "c:WST"]);
  });

  it("are left out where thousands of borders lead nowhere, and it does not take long", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const stubs = Array.from({ length: 6000 }, (_, i): TestThing => {
      const [x, y] = [((i * 37) % 360) / 10 - 11, ((i * 101) % 200) / 10 - 10];
      return border(
        [
          [x, y],
          [x + 0.03, y + 0.02],
        ],
        "WST",
        "EST",
      );
    });
    const start = performance.now();
    const cut = await cutOf([sea(), ...stubs], source(TWO));
    expect(warn).toHaveBeenCalled();
    expect(cut.layers.get("land")!.map(({ id }) => id)).toEqual([undefined]);
    // On a busy machine too.
    expect(performance.now() - start).toBeLessThan(20_000);
    warn.mockRestore();
  });

  it("are left out where the lines are more than those of a map", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tangle = border(
      Array.from({ length: 3000 }, (_, i): Place => [
        (i % 2) * 38 - 19 + (i % 97) / 100,
        ((i * 7) % 200) / 10 - 10,
      ]),
      null,
      null,
    );
    const cut = await cutOf([sea(), tangle], source(TWO));
    expect(warn).toHaveBeenCalled();
    // Then it is all land, with the sea over it, and the borders are the tiles' own.
    const [land, ...others] = cut.layers.get("land")!;
    expect([others, land!.id]).toEqual([[], undefined]);
    expect(cut.layers.get("borders")!.length).toBeGreaterThan(0);
    expect(cut.layers.get("ocean")!.length).toBeGreaterThan(0);
    warn.mockRestore();
  });
});
