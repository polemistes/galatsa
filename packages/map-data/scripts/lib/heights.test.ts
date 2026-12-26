// SPDX-License-Identifier: GPL-3.0-or-later

// From the source's heights to those of the land, and to the files and back.

import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { heightFiles as filesOf, HEIGHT_LEVELS } from "../../src/files.ts";
import { Heights, type HeightTile, openHeights } from "../../src/heights.ts";
import { type MapLayer, openLayer } from "../../src/layer.ts";
import { boxOf } from "./boxes.ts";
import { Points, toSteps } from "./grid.ts";
import { heightAddresses, heightFile, heightFiles, landHeights } from "./heights.ts";
import { cellsInside, widened } from "./raster.ts";
import { polygonsOf } from "./topology.ts";
import { type HeightRaster, readHeightTiff } from "./tiff.ts";
import { pack, writeLayer } from "./write.ts";

type Corners = readonly [west: number, south: number, east: number, north: number];

/** A layer with one rectangle, as an area and as a coast; perhaps with holes in it. */
async function rectangle(
  layer: string,
  id: string,
  corners: Corners,
  ...holes: Corners[]
): Promise<MapLayer> {
  const points = new Points(0);
  const rings = [corners, ...holes].map(([west, south, east, north], i) => {
    const ring = [
      [west, south],
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ].map(([x, y]) => points.add(toSteps(x!), toSteps(y!)));
    return i === 0 ? ring : ring.reverse();
  });
  const arcs = rings.map((ring) => ({ points: ring, left: -1, right: 0 }));
  const box = boxOf(points, rings[0]!);
  const opened = await openLayer(
    writeLayer({
      data: "test-1",
      layer,
      level: "10m",
      classes: [
        ["area", "area"],
        ["coast", "line"],
      ],
      items: [
        {
          id,
          class: "area",
          rank: 0,
          polygons: polygonsOf(points, arcs, (n) => n).get(0)!,
          box,
        },
        {
          class: "coast",
          rank: 0,
          lines: [...arcs.keys()],
          box,
          between: [undefined, id],
        },
      ],
      arcs: rings,
      points,
    }),
  );
  if (!opened.ok) throw new Error(opened.problem);
  return opened.value;
}

const raster = (
  height: (longitude: number, latitude: number) => number,
): HeightRaster => ({
  width: 360,
  height: 180,
  cell: 1,
  west: -180,
  north: 90,
  values: Float32Array.from({ length: 360 * 180 }, (_, i) =>
    height((i % 360) - 179.5, 89.5 - Math.floor(i / 360)),
  ),
});

const opened = async (file: Uint8Array): Promise<HeightTile> => {
  const result = await openHeights(file);
  if (!result.ok) throw new Error(result.problem);
  return result.value;
};

describe("the cells inside an area", () => {
  it("are those whose middle is, also across the date line", () => {
    const ring = [
      [170.2, 10.2],
      [170.2, 20.2],
      [-170.2, 20.2],
      [-170.2, 10.2],
      [170.2, 10.2],
    ] as const;
    const cells = cellsInside([ring], 1);
    expect(cells.reduce((sum, cell) => sum + cell, 0)).toBe(20 * 10);
    const at = (x: number, y: number): number | undefined =>
      cells[Math.floor(90 - y) * 360 + Math.floor(x + 180)];
    expect([at(170.5, 15.5), at(-170.5, 15.5), at(169.5, 15.5)]).toEqual([1, 1, 0]);
    expect([at(175.5, 19.5), at(175.5, 20.5)]).toEqual([1, 0]);
    const wide = widened(cells, 360, 2);
    expect(wide.reduce((sum, cell) => sum + cell, 0)).toBe(24 * 14);
  });
});

describe("the heights of the land", () => {
  it("have the sea at zero, the lakes at their surface, and deep land as deep as it is", async () => {
    // Land from 0 to 40 east and north, a lake in it whose bottom the source has, a
    // fjord that our coast does not have, and a place on land below the sea.
    const source = raster((x, y) => {
      if (x > 20 && x < 30 && y > 20 && y < 30) return -500;
      if (y > 9 && y < 11 && x < 10) return -300;
      if (x > 34 && x < 36 && y > 34 && y < 36) return -400;
      if (x > 1 && x < 2 && y > 30 && y < 31) return -5;
      return x > 0 && x < 40 && y > 0 && y < 40 ? 700 : -3000;
    });
    const layers = {
      land: await rectangle("land", "c:AAA", [0, 0, 40, 40]),
      lakes: await rectangle("lakes", "l:1", [21, 21, 29, 29]),
      seas: await rectangle("seas", "m:1", [-50, 0, -40, 10]),
    };
    const { values } = landHeights(source, layers, [
      { id: "l:1", name: "Deep Lake", level: 183, source: "" },
    ]);
    const at = (x: number, y: number): number | undefined =>
      values[Math.floor(90 - y) * 360 + Math.floor(x + 180)];
    expect(at(-60.5, 0.5)).toBe(0);
    expect(at(25.5, 25.5)).toBe(183);
    // The shore of the source is a cell outside ours, and that is not a pit.
    expect(at(20.5, 25.5)).toBe(183);
    expect(at(18.5, 25.5)).toBe(700);
    expect(at(5.5, 10.5)).toBe(0);
    expect(at(35.5, 35.5)).toBe(-400);
    expect(at(1.5, 30.5)).toBe(-5);
    expect(at(1.5, 20.5)).toBe(700);
    expect(() =>
      landHeights(source, layers, [{ id: "l:2", name: "No Lake", level: 1, source: "" }]),
    ).toThrow(/no No Lake/);
  });

  it("have an inland sea at its own level, with its inlets and the low land by it", async () => {
    // The sea is drawn roughly in its layer, and an inlet is cut off from it.
    const inland = [
      [10, 10, 20, 20],
      [22, 14, 24, 16],
    ] as const;
    const isIn = (x: number, y: number, [west, south, east, north]: Corners): boolean =>
      x > west && x < east && y > south && y < north;
    const source = raster((x, y) => {
      if (inland.some((corners) => isIn(x, y, corners))) return -600;
      if (isIn(x, y, [5, 5, 30, 30])) return -20;
      return isIn(x, y, [0, 0, 40, 40]) ? 100 : -3000;
    });
    const layers = {
      land: await rectangle("land", "c:AAA", [0, 0, 40, 40], ...inland),
      lakes: await rectangle("lakes", "l:1", [35, 35, 36, 36]),
      seas: await rectangle("seas", "m:1", [12, 12, 22, 18]),
    };
    const { values } = landHeights(source, layers, [
      { id: "m:1", name: "Inland Sea", level: -28, source: "" },
    ]);
    const at = (x: number, y: number): number | undefined =>
      values[Math.floor(90 - y) * 360 + Math.floor(x + 180)];
    expect([at(10.5, 10.5), at(15.5, 15.5), at(23.5, 15.5)]).toEqual([-28, -28, -28]);
    expect([at(20.5, 15.5), at(28.5, 28.5), at(6.5, 6.5)]).toEqual([-20, -20, -20]);
    expect([at(35.5, 5.5), at(-5.5, 5.5)]).toEqual([100, 0]);
  });
});

describe("the files of heights", () => {
  const hilly = (x: number, y: number): number =>
    Math.round(3000 * Math.sin(x / 7) * Math.cos(y / 5) + x);
  const heights = { perDegree: 1, values: raster(hilly).values };

  it("are read as they were written, whichever file a place is taken from", async () => {
    const west = await opened(heightFile(heights, "test", [0, 40, 10, 50])!);
    const east = await opened(heightFile(heights, "test", [10, 40, 20, 50])!);
    expect(west).toMatchObject({
      west: 0,
      north: 50,
      perDegree: 1,
      columns: 12,
      rows: 12,
    });
    expect(west.at(4.5, 44.5)).toBe(hilly(4.5, 44.5));
    // Between two cells, and at the edge of both files.
    expect(west.at(5, 44.5)).toBeCloseTo((hilly(4.5, 44.5) + hilly(5.5, 44.5)) / 2);
    expect(west.at(10, 43.2)).toBeCloseTo(east.at(10, 43.2));
    expect(west.at(10, 44.5)).toBeCloseTo((hilly(9.5, 44.5) + hilly(10.5, 44.5)) / 2);
    const both = new Heights([west, east]);
    expect(both.at(14.5, 41.5)).toBe(hilly(14.5, 41.5));
    expect(both.at(374.5, 41.5)).toBe(hilly(14.5, 41.5));
    expect(both.at(14.5, 60)).toBe(0);
    expect(new Heights([]).at(0, 0)).toBe(0);
  });

  it("go on across the date line, and stop at the poles", async () => {
    const [east, west] = await Promise.all(
      (
        [
          [170, 80, 180, 90],
          [-180, 80, -170, 90],
        ] as const
      ).map((box) => opened(heightFile(heights, "test", box)!)),
    );
    expect(east!.at(180, 84.5)).toBeCloseTo(west!.at(-180, 84.5));
    expect(east!.at(175.5, 90)).toBe(hilly(175.5, 89.5));
  });

  it("are not made where there is only sea", () => {
    const { values } = raster((x, y) => (x > 12 && x < 13 && y > -5 && y < -4 ? 9 : 0));
    const files = heightFiles({ perDegree: 4, values: new Float32Array(1440 * 720) });
    // The file of the whole globe is always there.
    expect([...files.keys()]).toEqual(["heights-240s.gmd"]);
    expect(
      heightFile({ perDegree: 1, values }, "test", [20, -10, 30, 0]),
    ).toBeUndefined();
    expect(heightFile({ perDegree: 1, values }, "test", [10, -10, 20, 0])).toBeDefined();
  });

  it("never throw when they are damaged", async () => {
    const good = heightFile(heights, "test", [0, 40, 10, 50])!;
    for (let length = 0; length < good.length; length += 7) {
      expect((await openHeights(good.subarray(0, length))).ok).toBe(false);
    }
    let seed = 1;
    for (let i = 0; i < 200; i++) {
      const bad = good.slice();
      for (let n = 0; n < 3; n++) {
        seed = (seed * 48_271) % 2_147_483_647;
        bad[seed % bad.length] = seed >> 8;
      }
      await expect(openHeights(bad)).resolves.toHaveProperty("ok");
    }
    const header = { v: 1, data: "t", layer: "heights", level: "60s", ids: [], step: 1 };
    const huge = { west: -180, south: -90, east: 180, north: 90, perDegree: 1e9 };
    const block = new Uint8Array(4);
    for (const box of [huge, { ...huge, perDegree: 0 }, { ...huge, west: 180 }, {}]) {
      const file = pack({ ...header, ...box, blocks: [["heights", 4]] }, [block]);
      expect(await openHeights(file)).toEqual({ ok: false, problem: "damaged" });
    }
  });

  it("have an address each, found by the rectangle a map shows", () => {
    expect(heightAddresses(["heights-240s.gmd", "heights-60s/S10W020.gmd"])).toContain(
      `  S10W020: new URL("../data/heights-60s/S10W020.gmd?no-inline", import.meta.url),\n`,
    );
    const names = (box: Corners): string[] =>
      filesOf(box, "60s").map(({ pathname }) => pathname.replace(/^.*\/|\.gmd$/g, ""));
    expect(names([8, 58, 12, 61])).toEqual(["N50E000", "N50E010", "N60E000", "N60E010"]);
    // Fiji, and the same place counted from the other side.
    expect(names([177, -19, 181, -16])).toEqual(["S20E170", "S20W180"]);
    expect(names([-183, -19, -179, -16])).toEqual(["S20E170", "S20W180"]);
    expect(names([-128, 12, -122, 18])).toEqual([]);
    const all = new Set(names([-180, -90, 180, 90]));
    expect(new Set(names([-200, -95, 400, 95]))).toEqual(all);
    expect(names([-200, -95, 400, 95])).toHaveLength(all.size);
    expect(HEIGHT_LEVELS.map((level) => filesOf([0, 0, 1, 1], level).length)).toEqual([
      1, 1,
    ]);
  });
});

/** A file of the kind the heights come as, its cells one degree. */
function tiff(width: number, height: number, side: number, values: number[]): Uint8Array {
  const tiles: Uint8Array[] = [];
  for (let top = 0; top < height; top += side) {
    for (let left = 0; left < width; left += side) {
      const plain = new Uint8Array(side * side * 4);
      for (let y = 0; y < side; y++) {
        const line = plain.subarray(y * side * 4, (y + 1) * side * 4);
        for (let x = 0; x < side; x++) {
          const isThere = top + y < height && left + x < width;
          const number = new DataView(new ArrayBuffer(4));
          number.setFloat32(0, isThere ? values[(top + y) * width + left + x]! : 0);
          for (let byte = 0; byte < 4; byte++)
            line[byte * side + x] = number.getUint8(byte);
        }
        for (let i = line.length - 1; i > 0; i--) line[i] = line[i]! - line[i - 1]!;
      }
      tiles.push(zlibSync(plain));
    }
  }
  const tags: [tag: number, type: 3 | 4 | 12, values: number[]][] = [
    [256, 3, [width]],
    [257, 3, [height]],
    [258, 3, [32]],
    [259, 3, [8]],
    [277, 3, [1]],
    [317, 3, [3]],
    [322, 3, [side]],
    [323, 3, [side]],
    [324, 4, tiles.map(() => 0)],
    [325, 4, tiles.map((tile) => tile.length)],
    [339, 3, [3]],
    [33550, 12, [1, 1, 1]],
    [33922, 12, [0, 0, 0, -180, 90, 0]],
  ];
  const file = new Uint8Array(4000 + tiles.reduce((sum, tile) => sum + tile.length, 0));
  const view = new DataView(file.buffer);
  file.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  view.setUint16(8, tags.length, true);
  let free = 4000;
  tags[8]![2] = tiles.map((tile) => {
    file.set(tile, free);
    free += tile.length;
    return free - tile.length;
  });
  let spare = 1000;
  for (const [i, [tag, type, list]] of tags.entries()) {
    const at = 10 + 12 * i;
    const size = { 3: 2, 4: 4, 12: 8 }[type];
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, list.length, true);
    let place = at + 8;
    if (size * list.length > 4) {
      view.setUint32(place, spare, true);
      place = spare;
      spare += size * list.length;
    }
    for (const [n, value] of list.entries()) {
      if (type === 3) view.setUint16(place + n * size, value, true);
      else if (type === 4) view.setUint32(place + n * size, value, true);
      else view.setFloat64(place + n * size, value, true);
    }
  }
  return file;
}

describe("the source's file", () => {
  it("is read tile by tile", () => {
    const values = Array.from({ length: 35 }, (_, i) => i * 123.5 - 1000);
    const read = readHeightTiff(tiff(7, 5, 4, values));
    expect(read).toMatchObject({ width: 7, height: 5, cell: 1, west: -180, north: 90 });
    expect([...read.values]).toEqual(values);
  });

  it("is refused when it is of another kind", () => {
    expect(() =>
      readHeightTiff(new TextEncoder().encode("<html>Not found</html>")),
    ).toThrow(/Not a TIFF/);
    const other = tiff(
      4,
      4,
      4,
      Array.from({ length: 16 }, () => 1),
    );
    new DataView(other.buffer).setUint16(10 + 12 * 5 + 8, 2, true);
    expect(() => readHeightTiff(other)).toThrow(/floating point/);
  });
});
