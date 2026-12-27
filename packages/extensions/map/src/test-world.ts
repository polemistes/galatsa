// SPDX-License-Identifier: GPL-3.0-or-later

// A small world drawn by hand, for the tests: two countries (Aland to the west,
// Bland to the east) that share a jagged border, a disputed area (Cland)
// between them in the north, a hole in Aland (an enclave of Bland), an island
// across the date line, a lake, a river, a road and a ferry, two towns and a
// sea that is only a name. Not exported from the package.

import type {
  AreaShape,
  AreaSource,
  HeightSource,
  LineKind,
  LineSource,
  MapSource,
  Position,
  SourceItem,
  SourceLine,
} from "./make/source.ts";
import { WORLD_VIEW, type MapView } from "./model.ts";

/** A line with `count` steps between two points, jagged by `by` degrees, the same each time. */
export function jagged(
  from: Position,
  to: Position,
  count: number,
  by: number,
): Position[] {
  const line: Position[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const out =
      i === 0 || i === count ? 0 : by * Math.sin(i * 12.9898) * Math.cos(i * 4.1);
    line.push([
      from[0] + (to[0] - from[0]) * t + out,
      from[1] + (to[1] - from[1]) * t + out / 2,
    ]);
  }
  return line;
}

const back = (line: readonly Position[]): Position[] => [...line].reverse();
/** One line after another, without the points where they meet twice. */
const joined = (...lines: readonly (readonly Position[])[]): Position[] =>
  lines.flatMap((line, i) => (i === 0 ? line : line.slice(1)));

const WEST: Position = [40, 45];
const TOP: Position = [44, 45];
const EAST: Position = [48, 45];
const FORK: Position = [44, 43];
const FOOT: Position = [44, 40];
/** Cland's sides, towards Aland and towards Bland, and the border further south. */
const westOfC = jagged(TOP, FORK, 40, 0.15).map(([x, y], i): Position => [
  x - 0.8 * Math.sin((Math.PI * i) / 40),
  y,
]);
const eastOfC = westOfC.map(([x, y]): Position => [88 - x, y]);
const border = jagged(FORK, FOOT, 200, 0.12);
const coastA = joined(
  jagged(FOOT, [40, 40], 60, 0.1),
  jagged([40, 40], WEST, 60, 0.1),
  jagged(WEST, TOP, 60, 0.1),
);
const coastB = joined(
  jagged(TOP, EAST, 60, 0.1),
  jagged(EAST, [48, 40], 60, 0.1),
  jagged([48, 40], FOOT, 60, 0.1),
);
const hole: Position[] = [
  [41, 42],
  [41, 42.6],
  [41.8, 42.5],
  [41.7, 42],
  [41, 42],
];

export const NAMES = {
  "c:AAA": ["A-land", "A-land", "Aland"],
  "c:BBB": ["B-land", "B-land", "Bland"],
  "c:DDD": ["D-land", "", "Dland"],
  "c:FFF": ["F-øya", "F-øya", "Fland"],
  "d:ccc": ["C-land", "C-land", "Cland"],
} as const;

const item = (
  id: keyof typeof NAMES | undefined,
  more: Partial<SourceItem> & Pick<SourceItem, "geometry">,
): SourceItem => ({ ...(id ? { id, names: NAMES[id] } : {}), ...more });

export const TEST_LAYERS: ReadonlyMap<string, readonly SourceItem[]> = new Map([
  [
    "land",
    [
      item("c:AAA", {
        class: "country",
        tint: 1,
        geometry: {
          type: "MultiPolygon",
          coordinates: [[joined(coastA, westOfC, border), back(hole)]],
        },
      }),
      item("c:BBB", {
        class: "country",
        tint: 2,
        geometry: {
          type: "MultiPolygon",
          coordinates: [[joined(coastB, back(border), back(eastOfC))], [hole]],
        },
      }),
      item("d:ccc", {
        class: "disputed",
        tint: 3,
        placements: { un: "of:c:AAA", "c:BBB": "of:c:BBB", eu: "marked" },
        controlledBy: ["c:BBB"],
        claimedBy: ["c:AAA", "c:DDD"],
        geometry: {
          type: "MultiPolygon",
          coordinates: [[joined(eastOfC, back(westOfC))]],
        },
      }),
      // Far away, but one of those that claim Cland.
      item("c:DDD", { class: "country", tint: 0, geometry: null }),
      item("c:FFF", {
        class: "country",
        tint: 0,
        geometry: {
          type: "MultiPolygon",
          coordinates: [
            [
              [
                [177, -19],
                [177, -16],
                [-178, -16],
                [-178, -19],
                [177, -19],
              ],
            ],
          ],
        },
      }),
    ],
  ],
  [
    "borders",
    [
      item(undefined, {
        class: "border",
        between: ["c:AAA", "c:BBB"],
        geometry: { type: "MultiLineString", coordinates: [border, hole] },
      }),
      item(undefined, {
        class: "ceasefire",
        between: ["c:AAA", "d:ccc"],
        geometry: { type: "MultiLineString", coordinates: [westOfC] },
      }),
      item(undefined, {
        class: "border",
        between: ["d:ccc", "c:BBB"],
        geometry: { type: "MultiLineString", coordinates: [eastOfC] },
      }),
    ],
  ],
  [
    "coast",
    [
      item(undefined, {
        between: ["c:AAA", null],
        geometry: { type: "MultiLineString", coordinates: [coastA] },
      }),
      item(undefined, {
        between: ["c:BBB", null],
        geometry: { type: "MultiLineString", coordinates: [coastB] },
      }),
    ],
  ],
  [
    "lakes",
    [
      item(undefined, {
        id: "l:1",
        rank: 2,
        names: ["Innsjøen", "Innsjøen", "The lake"],
        geometry: {
          type: "MultiPolygon",
          coordinates: [
            [
              [
                [45.5, 42],
                [45.5, 43],
                [46.5, 42.8],
                [46.2, 42],
                [45.5, 42],
              ],
            ],
          ],
        },
      }),
    ],
  ],
  [
    "rivers",
    [
      item(undefined, {
        id: "r:1",
        rank: 3,
        geometry: {
          type: "MultiLineString",
          coordinates: [jagged([46.2, 42], [47.9, 41], 50, 0.1)],
        },
      }),
    ],
  ],
  [
    "roads",
    [
      item(undefined, {
        class: "road",
        rank: 5,
        geometry: {
          type: "MultiLineString",
          coordinates: [jagged([40.5, 41], [47.5, 41.5], 80, 0.05)],
        },
      }),
      item(undefined, {
        class: "road",
        rank: 20,
        geometry: {
          type: "MultiLineString",
          coordinates: [jagged([41, 44], [43, 44], 10, 0.05)],
        },
      }),
    ],
  ],
  [
    "places",
    [
      item(undefined, {
        id: "p:1",
        class: "capital",
        rank: 1.7,
        in: "c:AAA",
        names: ["Aby", "Aby", "Acity"],
        geometry: { type: "Point", coordinates: [42.2, 43] },
      }),
      item(undefined, {
        id: "p:2",
        class: "town",
        rank: 5,
        in: "c:BBB",
        names: ["Bby", "Bby", "Bcity"],
        geometry: { type: "Point", coordinates: [46, 41] },
      }),
    ],
  ],
  [
    "seas",
    [
      item(undefined, {
        id: "m:1",
        rank: 1,
        names: ["Sørhavet", "Sørhavet", "The southern sea"],
        nameOnly: true,
        geometry: {
          type: "MultiPolygon",
          coordinates: [
            [
              [
                [38, 36],
                [38, 39.5],
                [50, 39.5],
                [50, 36],
                [38, 36],
              ],
            ],
          ],
        },
      }),
    ],
  ],
]);

export const TEST_SOURCE: MapSource = {
  data: "test-1",
  sources: [{ name: "Hand", license: "CC0-1.0", credit: "Drawn by hand" }],
  recognitions: () =>
    Promise.resolve([
      { id: "un", names: ["FN", "FN", "UN"] },
      { id: "eu", names: ["EU", "EU", "EU"] },
      { id: "c:BBB", names: ["B-land", "B-land", "Bland"] },
    ]),
  layers: () => Promise.resolve(TEST_LAYERS),
};

/** The areas of the small world. */
export const TEST_AREAS: AreaSource = {
  shapes(ids) {
    const all = (layer: string): AreaShape[] =>
      TEST_LAYERS.get(layer)!.flatMap(({ geometry, names: _, rank: _r, ...facts }) =>
        geometry?.type === "MultiPolygon"
          ? {
              ...facts,
              rings: () => geometry.coordinates.flat().map((r) => r.slice(0, -1)),
            }
          : [],
      );
    return Promise.resolve({
      land: all("land"),
      provinces: [],
      lakes: all("lakes").filter(({ id }) => id !== undefined && ids.includes(id)),
      coarser: false,
    });
  },
};

/** The lines of the small world, all of them whatever the map shows. */
export const TEST_LINES: LineSource = {
  lines() {
    const kinds: readonly (readonly [layer: string, kind: LineKind])[] = [
      ["coast", "coast"],
      ["borders", "border"],
      ["lakes", "lake"],
      ["rivers", "river"],
    ];
    const lines = kinds.flatMap(([layer, kind]) =>
      TEST_LAYERS.get(layer)!.flatMap(({ geometry }): SourceLine[] =>
        geometry === null || geometry.type === "Point"
          ? []
          : (geometry.coordinates as Position[][] | Position[][][])
              .flat(geometry.type === "MultiPolygon" ? 1 : 0)
              .map((places) => ({ kind, places: places as Position[] })),
      ),
    );
    return Promise.resolve({ lines, coarser: false });
  },
};

/** The top of the mountain in Aland, 3 000 m high and 1.4 degrees round. */
export const PEAK: Position = [42.6, 43.4];

/**
 * A mountain in Aland, a plain in Bland with a hollow below the sea, a cliff
 * that goes on over the sea in the south, as data that knows another coast has
 * it, and a hill on each side of the date line.
 */
function testHeight(longitude: number, latitude: number): number {
  const cone = ([x, y]: Position, top: number, wide: number): number => {
    const across = longitude - x - 360 * Math.round((longitude - x) / 360);
    const far = Math.hypot(across * Math.cos((latitude * Math.PI) / 180), latitude - y);
    return Math.max(0, top * (1 - far / wide));
  };
  const east = longitude > 44 && longitude < 60;
  return (
    cone(PEAK, 3000, 1.4) +
    cone([180, -17.5], 1200, 1) +
    (east && latitude > 41
      ? Math.hypot(longitude - 46, latitude - 43) < 0.5
        ? -20
        : 30
      : 0) +
    (east && latitude <= 41 && latitude > 39 ? 600 : 0)
  );
}

/** The heights and the land of the small world, with a height every `cell` degrees. */
export const testHeights = (cell: number): HeightSource => ({
  data: "test-1",
  heightSources: [{ name: "Hills", license: "CC0-1.0", credit: "Made up" }],
  heights: () => Promise.resolve({ cell, coarser: false, at: testHeight }),
  land: () =>
    Promise.resolve(TEST_LAYERS.get("land")!.flatMap(({ geometry }) => geometry ?? [])),
});

export const LANGUAGES = ["nb", "nn", "en"];

/** A view of both countries: 1 000 km across, about 44° E 42.5° N. */
export const TEST_VIEW: MapView = {
  id: "v1",
  projection: "equal-area",
  auto: true,
  center: [44, 42.5],
  turn: 0,
  parallels: null,
  width: 1000 / 6371,
  offset: [0, 0],
};
/** The island across the date line. */
export const FIJI_VIEW: MapView = {
  ...TEST_VIEW,
  id: "v2",
  center: [179.5, -17.5],
};
export { WORLD_VIEW };
