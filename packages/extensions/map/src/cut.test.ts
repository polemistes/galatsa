// SPDX-License-Identifier: GPL-3.0-or-later

// Reading a cut (cut.ts, part of the file format): what is written is read
// back; bytes that are cut short, changed or made up never make the reader
// throw, and never give a cut that cannot be drawn; the points that matter at
// a scale.

import { createRecordingDrawContext } from "@galatsa/extension-api/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  CUT_MAGIC,
  ENDS_ONLY,
  FIXED,
  readCut,
  weightOf,
  zoomOf,
  type CutHeader,
  type MapCut,
} from "./cut.ts";
import { drawMap } from "./draw.ts";
import { makeCut } from "./make/cut.ts";
import { writeCut, type ArcList } from "./make/write.ts";
import { readMap } from "./model.ts";
import { LANGUAGES, TEST_SOURCE, TEST_VIEW } from "./test-world.ts";

const HEADER: CutHeader = {
  v: 1,
  data: "d-1",
  sources: [
    { name: "S", license: "L", credit: "C" },
    { name: "O", license: "L", credit: "© O", required: true },
  ],
  kilometres: [990, 1010.5],
  projection: {
    projection: "equal-area",
    center: [10, 60],
    turn: 0,
    parallels: null,
    width: 0.5,
    offset: [0, 0],
  },
  aspect: 0.5,
  languages: ["nb", "en"],
  recognitions: [{ id: "un", names: ["FN", "UN"] }],
  layers: {
    land: [
      { id: "c:A", kind: "area", arcs: [[0, 1]], tint: 2, names: ["A", "A"] },
      { id: "c:B", kind: "area", arcs: [[~1, 2]] },
      { id: "c:C", kind: "area", arcs: [] },
    ],
    borders: [{ kind: "line", arcs: [[1]], between: ["c:A", null], class: "ceasefire" }],
    places: [{ id: "p:1", kind: "point", at: [5, 6], rank: 2.5, room: 3 }],
  },
};
/** Two triangles that share their upright side: three arcs, the middle one with a point in it. */
const ARCS: ArcList = {
  points: [100, 0, 0, 50, 100, 100, 100, 100, 101, 50, 100, 0, 100, 100, 200, 50, 100, 0],
  weights: new Uint8Array([FIXED, 13, FIXED, FIXED, 6, FIXED, FIXED, 13, FIXED]),
  start: [0, 3, 6, 9],
};

/** Draws a cut that was read: whatever it holds, nothing may go wrong. */
function draws(cut: MapCut): number {
  const asset = `sha256-${"a".repeat(64)}`;
  const model = readMap(
    {
      cut: { asset, for: "x" },
      disputed: { $y: "map", entries: { "d:ccc": "marked" } },
      layers: { $y: "map", entries: { "provinces/on": true, "land/by": "country" } },
    } as never,
    () => {},
  );
  const ctx = createRecordingDrawContext({ decoded: { [asset]: cut }, scale: 0.7 });
  drawMap(model, ctx, { id: "m", w: 1600, h: 900 });
  return ctx.calls.length;
}

/** The unpacked inside of a cut, and a cut of other insides. */
async function unpack(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice(4)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function pack(plain: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([plain.slice()])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const packed = await new Response(stream).arrayBuffer();
  return new Uint8Array(await new Blob([CUT_MAGIC, packed]).arrayBuffer());
}

/** The same numbers every time (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

describe("readCut", () => {
  it("reads what was written", async () => {
    const cut = (await readCut(await writeCut(HEADER, ARCS)))!;
    const { layers, ...rest } = HEADER;
    expect(cut).toMatchObject(rest);
    expect([...cut.layers.keys()]).toEqual(Object.keys(layers));
    const [a, b, c] = cut.layers.get("land")!;
    expect(a).toMatchObject({
      id: "c:A",
      kind: "area",
      tint: 2,
      names: ["A", "A"],
      rank: 0,
    });
    expect(a!.parts).toEqual([{ arcs: [0, 1], box: [0, 0, 101, 100] }]);
    expect(b!.parts).toEqual([{ arcs: [~1, 2], box: [100, 0, 200, 100] }]);
    expect(b!.box).toEqual([100, 0, 200, 100]);
    expect(c).toMatchObject({ parts: [], box: null });
    expect(cut.layers.get("borders")![0]).toMatchObject({
      between: ["c:A", null],
      class: "ceasefire",
    });
    expect(cut.layers.get("places")![0]).toMatchObject({
      at: [5, 6],
      rank: 2.5,
      room: 3,
    });
    expect(cut.arcs.length).toBe(3);
    expect(cut.arcs.size).toBe(9);
    expect(cut.bytes).toBeGreaterThan(200);
  });

  it("leaves out the points that matter less than the level, never an arc's ends", async () => {
    const cut = (await readCut(await writeCut(HEADER, ARCS)))!;
    const at = (level: number, arc: number): number[] => {
      const { points, start, count } = cut.arcs.at(level, arc);
      return [...points.slice(2 * start, 2 * (start + count))];
    };
    expect(at(-1, 1)).toEqual([100, 100, 101, 50, 100, 0]);
    // Its middle point spans 2^5 to 2^6 squares.
    expect(at(5, 1)).toEqual([100, 100, 101, 50, 100, 0]);
    expect(at(6, 1)).toEqual([100, 100, 100, 0]);
    expect(at(12, 0)).toEqual([100, 0, 0, 50, 100, 100]);
    expect(at(40, 0)).toEqual([100, 0, 100, 100]);
    expect(at(ENDS_ONLY, 1)).toEqual([100, 100, 100, 0]);
    expect(at(6, 1)).toEqual([100, 100, 100, 0]);
  });

  it("weighs by the area, one more for each doubling", () => {
    expect([0, 0.9, 1, 1.9, 2, 4, 1023, 1024, 2 ** 40, Infinity].map(weightOf)).toEqual([
      0, 0, 1, 1, 2, 3, 10, 11, 41, 254,
    ]);
  });

  it("passes over what a later version may add, and leaves out what does not fit", async () => {
    const cut = (await readCut(
      await writeCut(
        {
          ...HEADER,
          later: { any: "thing" },
          languages: 3,
          sources: [{ name: 1 }, null],
          kilometres: [3, 2],
          recognitions: "un",
          layers: {
            land: [
              { id: 5, kind: "area", arcs: [[0]], tint: -1, names: "x", between: [1, 2] },
              { kind: "volume", arcs: [[0]] },
              { kind: "area" },
              { kind: "area", arcs: 4 },
              { kind: "area", arcs: [[], 7] },
              null,
              { kind: "point", at: [1] },
              {
                kind: "area",
                arcs: [[0], []],
                placements: { un: "marked", eu: "of:nonsense", "c:X": 4 },
              },
            ],
            later: [{ kind: "line", arcs: [[2]], shine: true }],
            wrong: 7,
          },
        } as unknown as CutHeader,
        ARCS,
      ),
    ))!;
    expect(cut.layers.get("land")).toEqual([
      {
        kind: "area",
        rank: 0,
        parts: [{ arcs: [0], box: [0, 0, 100, 100] }],
        box: [0, 0, 100, 100],
      },
      {
        kind: "area",
        rank: 0,
        placements: { un: "marked" },
        parts: [{ arcs: [0], box: [0, 0, 100, 100] }],
        box: [0, 0, 100, 100],
      },
    ]);
    expect(cut.layers.get("later")).toHaveLength(1);
    expect(cut.layers.has("wrong")).toBe(false);
    expect(cut).toMatchObject({ languages: [], sources: [], recognitions: [] });
    expect(cut.kilometres).toBeUndefined();
    for (const kilometres of [[0, 1], [1, 1e300], [1e-300, 1], ["1", "2"], [1], 5]) {
      const wrong = { ...HEADER, kilometres } as unknown as CutHeader;
      expect((await readCut(await writeCut(wrong, ARCS)))!.kilometres).toBeUndefined();
    }
    expect(draws(cut)).toBeGreaterThan(0);
  });

  it("refuses a cut with arcs that are not there, of a later layout, or without a projection", async () => {
    const wrong = async (header: object): Promise<MapCut | null> =>
      readCut(await writeCut({ ...HEADER, ...header } as CutHeader, ARCS));
    for (const arcs of [[[3]], [[-4]], [[0.5]], [["0"]], [[-(2 ** 33)]], [[2 ** 33]]])
      expect(await wrong({ layers: { land: [{ kind: "area", arcs }] } })).toBeNull();
    expect(await wrong({ v: 2 })).toBeNull();
    expect(await wrong({ projection: undefined })).toBeNull();
    expect(await wrong({ projection: { ...HEADER.projection, width: 0 } })).toBeNull();
    expect(await wrong({ aspect: -1 })).toBeNull();
    expect(await wrong({ layers: [] })).toBeNull();
    // Arcs of one point, and more or fewer weights than points.
    const one = { points: [1, 1], weights: new Uint8Array([1]), start: [0, 1] };
    expect(await readCut(await writeCut({ ...HEADER, layers: {} }, one))).toBeNull();
    for (const weights of [new Uint8Array(8), new Uint8Array(10)])
      expect(await readCut(await writeCut(HEADER, { ...ARCS, weights }))).toBeNull();
  });

  it("stops on the way in a file made to fill the memory, but not in a small cut", async () => {
    // A cut without anything in it, and zeros after it, which pack as well as anything can.
    const text = new TextEncoder().encode(JSON.stringify({ ...HEADER, layers: {} }));
    const padded = (zeros: number): Promise<Uint8Array> => {
      const plain = new Uint8Array(4 + text.length + 1 + zeros);
      new DataView(plain.buffer).setUint32(0, text.length, true);
      plain.set(text, 4);
      return pack(plain);
    };
    expect(await readCut(await padded(0))).not.toBeNull();
    const bomb = await padded(100 * 2 ** 20);
    expect(bomb.length).toBeLessThan(150_000);
    let unpacked = 0;
    const read = ReadableStreamDefaultReader.prototype.read;
    const spy = vi
      .spyOn(ReadableStreamDefaultReader.prototype, "read")
      .mockImplementation(async function (this: ReadableStreamDefaultReader<Uint8Array>) {
        const got = await read.call(this);
        unpacked += (got.value as Uint8Array | undefined)?.length ?? 0;
        return got;
      });
    expect(await readCut(bomb)).toBeNull();
    spy.mockRestore();
    expect(unpacked).toBeGreaterThan(2 ** 20);
    expect(unpacked).toBeLessThan(20 * 2 ** 20);

    // Repeating itself a thousand times over is no crime in a small file.
    const names = Array.from({ length: 20 }, () => "A".repeat(2000));
    const small = await writeCut(
      { ...HEADER, layers: { places: [{ kind: "point", at: [1, 1], names }] } },
      ARCS,
    );
    expect(small.length).toBeLessThan(500);
    expect((await readCut(small))?.layers.get("places")![0]?.names).toEqual(names);
  }, 60_000);

  it("never throws, and gives only cuts that can be drawn: cut short, changed, made up", async () => {
    const whole = await makeCut(
      { view: TEST_VIEW, aspect: 0.5625, languages: LANGUAGES },
      TEST_SOURCE,
    );
    expect(await readCut(whole)).not.toBeNull();
    const next = random(1);
    const try_ = async (bytes: Uint8Array): Promise<boolean> => {
      const cut = await readCut(bytes);
      if (cut !== null) draws(cut);
      return cut !== null;
    };
    for (let i = 0; i < 60; i++) {
      // Without its end, the packed bytes do not even unpack.
      expect(await try_(whole.slice(0, Math.floor(next() * whole.length)))).toBe(false);
      await try_(
        Uint8Array.from({ length: Math.floor(next() * 400) }, () => next() * 256),
      );
    }
    const change = (bytes: Uint8Array, times: number, from: number): Uint8Array => {
      const out = bytes.slice();
      for (let i = 0; i < times; i++)
        out[from + Math.floor(next() * (out.length - from))] = next() * 256;
      return out;
    };
    let read = 0;
    const plain = await unpack(whole);
    const header = new DataView(plain.buffer).getUint32(0, true);
    for (let i = 0; i < 150; i++) {
      await try_(change(whole, 1 + (i % 4), 4));
      // Changed inside, where the reader must find it out by itself.
      if (await try_(await pack(change(plain, 1 + (i % 3), 0)))) read++;
      if (await try_(await pack(change(plain, 1, 4 + header)))) read++;
      await try_(await pack(plain.slice(0, Math.floor(next() * plain.length))));
      await try_(await pack(Uint8Array.from({ length: 300 }, () => next() * 256)));
    }
    // Some changes only move a point or a name: then the map is read and drawn.
    expect(read).toBeGreaterThan(10);
  }, 60_000);
});

describe("zoomOf", () => {
  it("is a web map's zoom: one more for each halving of the view", () => {
    // All round the world on 1 920 pixels is 7.5 tiles of 256.
    expect(zoomOf(2 * Math.PI)).toBeCloseTo(Math.log2(7.5), 9);
    expect(zoomOf(0.1) - zoomOf(0.2)).toBeCloseTo(1, 9);
  });
});

beforeAll(() => {
  // Node has what the reader needs of a browser.
  expect(typeof DecompressionStream).toBe("function");
});
