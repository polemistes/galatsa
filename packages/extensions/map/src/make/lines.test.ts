// SPDX-License-Identifier: GPL-3.0-or-later

// The lines of the world put together to a net, and the ways along them
// (docs/adr/0085-following-lines-on-a-map.md): lines drawn by hand, and the map data.

import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { LineNet, type NetSpot, type NetWay } from "../line-net.ts";
import type { Geo } from "../pin.ts";
import { Lakes, makeLines, netOf } from "./lines.ts";
import type { LinesRequest, Position, SourceLine } from "./source.ts";
import { MissingFile, WorldSource } from "./world.ts";

vi.setConfig({ testTimeout: 120_000 });

/** A degree is a degree both ways. */
const PLAIN = { east: [1, 0], north: [0, 1] } as const;

function spotAt(net: LineNet, place: Geo, kind?: string): NetSpot {
  const wide = Math.cos((place[1] * Math.PI) / 180);
  const spots = net.near(place, { east: [wide, 0], north: [0, 1] }, 0.3);
  const found = spots.find((spot) => kind === undefined || spot.kind === kind);
  if (found === undefined) throw new Error(`No line at ${place.join(" ")}`);
  return found;
}

const placesOf = (net: LineNet, { stretches }: NetWay): Geo[] =>
  stretches.flatMap(({ line, from, to }) => {
    const out: Geo[] = [];
    const isOn = to >= from;
    for (
      let i = isOn ? Math.ceil(from) : Math.floor(from);
      isOn ? i <= to : i >= to;
      i += isOn ? 1 : -1
    )
      out.push(net.placeAt(line, i));
    return out;
  });
const kilometres = (way: NetWay | null): number => (way?.length ?? NaN) * 6371;

describe("lines drawn by hand", () => {
  //        B         A coast round a country and a half, with the border
  //    /   |   \     between them from D to B, and an island.
  //  A     |     C
  //    \   |   /
  //        D
  const [A, B, C, D]: Position[] = [
    [-3, 0],
    [0, 1],
    [3, 0],
    [0, -1],
  ] as never;
  const island: Position[] = [
    [5, 0],
    [6, 0],
    [6, 1],
    [5, 0],
  ];
  const lines: SourceLine[] = [
    { kind: "coast", places: [D!, A!, B!] },
    { kind: "coast", places: [B!, C!, D!] },
    { kind: "border", places: [D!, [0, -0.5], [0, 0.4], B!] },
    { kind: "coast", places: island },
  ];
  const net = new LineNet(netOf(lines));

  it("finds the nearest spot on each line within reach", () => {
    const spots = net.near([0.05, 0], PLAIN, 1);
    expect(spots.map(({ kind }) => kind)).toEqual(["border", "coast", "coast"]);
    expect(spots[0]).toMatchObject({ far: 0.05, place: [0, 0] });
    expect(net.near([4, 0], PLAIN, 0.8)).toEqual([]);
  });

  it("follows the same kind of line where there is one, and then the others", () => {
    const [from, to] = [
      spotAt(net, [-1.5, -0.5], "coast"),
      spotAt(net, [1.5, 0.5], "coast"),
    ];
    const degrees = ({ length }: NetWay): number => (length * 180) / Math.PI;
    const side = Math.sqrt(10);
    // By the coast, though it is shorter over the border.
    const way = net.way(from, to)!;
    expect(degrees(way)).toBeCloseTo(2 * side, 2);
    const ways = net.ways(from, to);
    expect(ways[0]).toEqual(way);
    expect(degrees(ways[1]!)).toBeCloseTo(side + 2, 2);
    expect(degrees(ways[2]!)).toBeCloseTo(2 * side, 2);
  });

  it("goes the shortest way round, and then the other", () => {
    const [from, to] = [spotAt(net, [5.2, 0]), spotAt(net, [5.8, 0])];
    const [short, long, ...more] = net.ways(from, to);
    expect(more).toEqual([]);
    expect((short!.length * 180) / Math.PI).toBeCloseTo(0.6, 6);
    expect((long!.length * 180) / Math.PI).toBeCloseTo(0.4 + 1 + Math.SQRT2, 3);
    // With one put in, where it is longer than a degree.
    const round = placesOf(net, long!);
    expect(round.length).toBe(5);
    expect(round.filter((_, i) => i !== 2)).toEqual([
      [5, 0],
      [5, 0],
      [6, 1],
      [6, 0],
    ]);
  });

  it("goes from a coast to a border", () => {
    const way = net.way(spotAt(net, [-0.3, -0.9]), spotAt(net, [0, 0], "border"))!;
    expect(placesOf(net, way)).toEqual([D, D, [0, -0.5]]);
  });

  it("finds none to an island", () => {
    expect(net.way(spotAt(net, [0, 0]), spotAt(net, [5.5, 0]))).toBeNull();
    expect(net.ways(spotAt(net, [0, 0]), spotAt(net, [5.5, 0]))).toEqual([]);
  });

  it("goes over a gap in a river, and from one river to the next", () => {
    const rivers = new LineNet(
      netOf([
        {
          kind: "river",
          places: [
            [0, 0],
            [1, 0],
            [2, 0],
          ],
        },
        // Runs out in the middle of a side of the first, and stops just before it.
        {
          kind: "river",
          places: [
            [1.5, 0.004],
            [1.5, 1],
          ],
        },
        // Too far off.
        {
          kind: "river",
          places: [
            [0.5, 0.02],
            [0.5, 1],
          ],
        },
      ]),
    );
    const from = spotAt(rivers, [0.2, 0]);
    const way = rivers.way(from, spotAt(rivers, [1.5, 0.8]))!;
    expect((way.length * 180) / Math.PI).toBeCloseTo(1.3 + 0.8, 3);
    expect(rivers.way(from, spotAt(rivers, [0.5, 0.8]))).toBeNull();
    // The bridge is no river to point at.
    expect(rivers.near([1.5, 0.002], PLAIN, 0.0015)).toEqual([]);
  });

  it("has a river in the stretches that are seen and those in a lake, whose islands are none of it", () => {
    const square = (x0: number, y0: number, x1: number, y1: number): Position[] => [
      [x0, y0],
      [x0, y1],
      [x1, y1],
      [x1, y0],
      [x0, y0],
    ];
    const lakes = new Lakes();
    lakes.add([square(2, -1, 8, 1), square(4, -0.5, 6, 0.5)]);
    lakes.add([]);
    const river = Array.from({ length: 11 }, (_, x): Position => [x, 0]);
    const parts = lakes.parts(river);
    expect(
      parts.map(({ places, isHidden }) => [places[0]![0], places.at(-1)![0], isHidden]),
    ).toEqual([
      [0, 2, false],
      [2, 4, true],
      [4, 6, false],
      [6, 8, true],
      [8, 10, false],
    ]);
    // Together they are the river, and it is followed as one.
    const net = new LineNet(netOf(parts.map((part) => ({ kind: "river", ...part }))));
    const way = net.way(spotAt(net, [1, 0]), spotAt(net, [9, 0]))!;
    expect((way.length * 180) / Math.PI).toBeCloseTo(8, 2);
    expect(net.near([3, 0.05], PLAIN, 0.1)).toEqual([]);
  });

  it("finds and follows a line over the date line", () => {
    const over = new LineNet(
      netOf([
        {
          kind: "coast",
          places: [
            [178, 10],
            [179.9, 10],
            [-179.8, 10],
            [-178, 10],
          ],
        },
      ]),
    );
    const [spot] = over.near([-179.95, 10.02], PLAIN, 0.1);
    expect(spot?.place[0]).toBeCloseTo(-179.95, 9);
    const way = over.way(spotAt(over, [178.5, 10]), spotAt(over, [-178.5, 10]))!;
    expect((way.length * 180) / Math.PI).toBeCloseTo(
      3 * Math.cos((10 * Math.PI) / 180),
      3,
    );
  });
});

describe("the map data", () => {
  const source = new WorldSource(async (file) => new Uint8Array(await readFile(file)));
  const request: LinesRequest = {
    box: [4, 57, 32, 72],
    recognition: "un",
    disputed: [],
    borders: true,
    provinces: false,
    lakes: 5,
    rivers: 6,
  };
  const net = makeLines(request, source).then((made) => {
    expect(made.coarser).toBe(false);
    return new LineNet(made);
  });

  it("follows the border between Norway and Sweden", async () => {
    const lines = await net;
    // Some 300 km of it, from the south of Trøndelag.
    const [from, to] = [
      spotAt(lines, [12.15, 63.0], "border"),
      spotAt(lines, [14.1, 65.3], "border"),
    ];
    const way = lines.way(from, to)!;
    expect(kilometres(way)).toBeGreaterThan(280);
    expect(kilometres(way)).toBeLessThan(420);
    expect(placesOf(lines, way).length).toBeGreaterThan(30);
  });

  it("follows the coast from Oslo to Kirkenes as a coast, and then the border", async () => {
    const lines = await net;
    const [oslo, kirkenes] = [
      spotAt(lines, [10.7, 59.9], "coast"),
      spotAt(lines, [30.05, 69.75], "coast"),
    ];
    const [coast, border] = lines.ways(oslo, kirkenes);
    expect(kilometres(coast!)).toBeGreaterThan(8_000);
    expect(kilometres(border!)).toBeLessThan(6_000);
    expect(placesOf(lines, coast!).length).toBeGreaterThan(5_000);
  });

  it("follows Glomma through its lakes", async () => {
    const lines = await net;
    const way = lines.way(
      spotAt(lines, [11.38, 62.57], "river"),
      spotAt(lines, [11.16, 59.6], "river"),
    );
    expect(kilometres(way)).toBeGreaterThan(330);
    expect(kilometres(way)).toBeLessThan(700);
  });

  it("has no river to point at where a lake is drawn over it", async () => {
    const { lines } = await source.lines({ ...request, lakes: 7 });
    const lakes = lines.filter(({ kind }) => kind === "lake").map(({ places }) => places);
    const boxes = lakes.map((ring) => {
      const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)];
      return [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ] as const;
    });
    /** How many lakes' shores go round a place, islands' too. */
    const round = (x: number, y: number): number =>
      lakes.filter((ring, n) => {
        const [x0, y0, x1, y1] = boxes[n]!;
        if (x < x0 || x > x1 || y < y0 || y > y1) return false;
        let isIn = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i++) {
          const [ax, ay] = ring[j]!;
          const [bx, by] = ring[i]!;
          if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay))
            isIn = !isIn;
        }
        return isIn;
      }).length;
    let [seen, hidden] = [0, 0];
    for (const { kind, isHidden, places } of lines) {
      if (kind !== "river") continue;
      for (let i = 1; i < places.length; i++) {
        const [a, b] = [places[i - 1]!, places[i]!];
        const isIn = round((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) % 2 === 1;
        if (isHidden) hidden++;
        else if (isIn) seen++;
      }
    }
    expect(seen).toBe(0);
    expect(hidden).toBeGreaterThan(1000);
  });

  it("finds no way from Gotland to the mainland", async () => {
    const lines = await net;
    expect(
      lines.way(
        spotAt(lines, [18.28, 57.64], "coast"),
        spotAt(lines, [16.4, 57.2], "coast"),
      ),
    ).toBeNull();
  });

  it("has no border inside what the map shows as one", async () => {
    const crimea = { ...request, box: [30, 43, 38, 48] as const, rivers: null };
    const at: Geo = [34.0, 46.1];
    const near = async (disputed: LinesRequest["disputed"]) => {
      const made = await makeLines({ ...crimea, disputed }, source);
      return new LineNet(made).near(at, PLAIN, 0.25).filter((s) => s.kind === "border");
    };
    expect(await near([])).toEqual([]);
    expect((await near([["d:crimea", "own"]])).length).toBeGreaterThan(0);
  });

  it("has the coarse lines, and says so, without the fine data", async () => {
    const poor = new WorldSource(async (file) => {
      if (file.href.includes("-10m")) throw new MissingFile(file.href, "absent");
      return new Uint8Array(await readFile(file));
    });
    const made = await makeLines(request, poor);
    expect(made.coarser).toBe("absent");
    const lines = new LineNet(made);
    const way = lines.way(
      spotAt(lines, [12.15, 63.0], "border"),
      spotAt(lines, [14.1, 65.3], "border"),
    );
    expect(kilometres(way)).toBeGreaterThan(260);
  });
});
