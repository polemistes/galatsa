// SPDX-License-Identifier: GPL-3.0-or-later

import {
  CancelledError,
  type ExportContext,
  type ExportInput,
  type PixelBand,
  type RegionRequest,
} from "@galatsa/extension-api/editing";
import { describe, expect, it } from "vitest";
import { DEFAULT_WIDTH, exportPngExtension, chosenWidth, screenAspect } from "./index.ts";
import { PngWriter, crc32 } from "./png.ts";

/** A PNG read back: its chunks checked, its rows unfiltered. */
async function readPng(bytes: Uint8Array) {
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const types: string[] = [];
  const idat: Uint8Array[] = [];
  let header: Uint8Array | null = null;
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + length);
    expect(view.getUint32(at + 8 + length)).toBe(
      crc32(bytes.subarray(at + 4, at + 8 + length)),
    );
    types.push(type);
    if (type === "IHDR") header = data;
    if (type === "IDAT") idat.push(data);
    at += 12 + length;
  }
  const h = new DataView(header!.buffer, header!.byteOffset, 13);
  const width = h.getUint32(0);
  const height = h.getUint32(4);
  const channels = header![9] === 6 ? 4 : 3;
  const stream = new Blob(idat as Uint8Array<ArrayBuffer>[])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const stride = width * channels;
  expect(raw.length).toBe(height * (stride + 1));
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    expect([0, 1, 2]).toContain(filter);
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i]!;
      const left = i >= channels ? pixels[y * stride + i - channels]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + i]! : 0;
      pixels[y * stride + i] =
        (filter === 0 ? value : filter === 1 ? value + left : value + up) & 0xff;
    }
  }
  return { types, width, height, channels, pixels };
}

/** A picture of `w` × `h` pixels, RGBA, with something different in every pixel. */
function picture(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = (x * 37) & 0xff;
      data[i + 1] = (y * 59) & 0xff;
      data[i + 2] = x === y ? 255 : 10;
      data[i + 3] = (x + y) % 3 === 0 ? 128 : 255;
    }
  return data;
}

function bandsOf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  rows: number,
): PixelBand[] {
  const out: PixelBand[] = [];
  for (let y = 0; y < h; y += rows) {
    const height = Math.min(rows, h - y);
    out.push({ y, width: w, height, data: data.slice(y * w * 4, (y + height) * w * 4) });
  }
  return out;
}

function collect() {
  const chunks: Uint8Array[] = [];
  return {
    output: { write: async (chunk: Uint8Array) => void chunks.push(chunk) },
    bytes(): Uint8Array {
      const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      return all;
    },
  };
}

describe("the PNG writer", () => {
  it("writes a picture given in bands, with alpha", async () => {
    const w = 23;
    const h = 11;
    const data = picture(w, h);
    const out = collect();
    const png = new PngWriter(w, h, out.output, { alpha: true });
    for (const band of bandsOf(data, w, h, 4)) await png.add(band);
    await png.finish();
    const read = await readPng(out.bytes());
    expect(read.types[0]).toBe("IHDR");
    expect(read.types.at(-1)).toBe("IEND");
    expect(read).toMatchObject({ width: w, height: h, channels: 4 });
    expect([...read.pixels]).toEqual([...data]);
  });

  it("drops the alpha channel without alpha", async () => {
    const w = 5;
    const h = 3;
    const data = picture(w, h);
    const out = collect();
    const png = new PngWriter(w, h, out.output, { alpha: false });
    for (const band of bandsOf(data, w, h, 1)) await png.add(band);
    await png.finish();
    const read = await readPng(out.bytes());
    expect(read.channels).toBe(3);
    const rgb = [...data].filter((_, i) => i % 4 !== 3);
    expect([...read.pixels]).toEqual(rgb);
  });

  it("refuses bands out of order and a picture that lacks rows", async () => {
    const out = collect();
    const png = new PngWriter(4, 4, out.output, { alpha: true });
    const [first, second] = bandsOf(picture(4, 4), 4, 4, 2);
    await expect(png.add(second!)).rejects.toThrow(RangeError);
    await png.add(first!);
    await expect(png.finish()).rejects.toThrow(RangeError);
    png.abort(new Error("done"));
  });

  it("stops when the output refuses, without waiting for ever", async () => {
    let written = 0;
    const png = new PngWriter(
      2000,
      200,
      {
        write: async () => {
          if (++written > 2) throw new CancelledError();
        },
      },
      { alpha: true },
    );
    const data = picture(2000, 200);
    let failure: unknown = null;
    try {
      for (const band of bandsOf(data, 2000, 200, 10)) await png.add(band);
      await png.finish();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(CancelledError);
  });
});

describe("the slide exporter", () => {
  const exporter = exportPngExtension.contributes.exporters![0]!;
  const snapshot = {
    schemaVersion: 1,
    minReaderVersion: 1,
    id: "d",
    title: "T",
    settings: { "galatsa.routes.screenFormat": "4:3" },
    elements: {
      f: {
        type: "core/frame",
        typeVersion: 1,
        parent: null,
        order: "a0",
        pos: { x: 0, y: 0, space: null },
        rebase: null,
        size: { w: 400, h: 300 },
        rot: 0,
        name: "",
        locked: false,
        rev: {},
        deleted: {},
        dissolved: false,
        purged: false,
        refs: [],
        ext: {},
        data: {},
      },
    },
    stops: {
      s: {
        name: "",
        view: { kind: "element", element: "f", padding: 0 },
        notes: [],
        visibility: {},
        builds: {},
        transition: null,
        rev: {},
        deleted: {},
        ext: {},
      },
    },
    routes: {
      r: {
        name: "",
        order: "a0",
        entries: { e: { stop: "s", order: "a0" } },
        rev: {},
        deleted: {},
        ext: {},
      },
    },
    assets: {},
  } as unknown as ExportInput["snapshot"];

  function input(options: Record<string, unknown>): ExportInput {
    return {
      snapshot,
      scope: { kind: "stop", route: "r", position: 0, entry: "e", stop: "s" },
      options: options as ExportInput["options"],
      assets: { get: async () => undefined },
    };
  }

  function context(maxPixels: number) {
    const calls: {
      kind: string;
      request: RegionRequest;
      width: number;
      height: number;
    }[] = [];
    const ctx: ExportContext = {
      cancellation: { cancelled: false, onCancel: () => () => {} },
      progress: () => {},
      limits: { maxSide: 65535, maxPixels },
      render: async (request, image) => {
        calls.push({ kind: "one", request, width: image.width, height: image.height });
        return Uint8Array.of(1, 2, 3);
      },
      renderBands: async (request, image, band) => {
        calls.push({ kind: "bands", request, width: image.width, height: image.height });
        const data = picture(image.width, image.height);
        for (const b of bandsOf(data, image.width, image.height, 7)) await band(b);
      },
    };
    return { ctx, calls };
  }

  it("reads the presentation's screen format, 16:9 by default", () => {
    expect(screenAspect(snapshot)).toBeCloseTo(4 / 3);
    expect(screenAspect({ settings: {} })).toBeCloseTo(16 / 9);
    expect(chosenWidth({}, 65535)).toBe(DEFAULT_WIDTH);
    expect(chosenWidth({ width: 9e9 }, 4000)).toBe(4000);
    expect(chosenWidth({ width: "x" }, 4000)).toBe(DEFAULT_WIDTH);
  });

  it("draws a slide that fits in one piece with the browser's encoder", async () => {
    const out = collect();
    const { ctx, calls } = context(1e9);
    await exporter.write(input({ width: 800, transparent: false }), out.output, ctx);
    expect(calls).toEqual([
      {
        kind: "one",
        request: { space: null, rect: { x: 0, y: 0, w: 400, h: 300 }, hidden: new Set() },
        width: 800,
        height: 600,
      },
    ]);
    expect([...out.bytes()]).toEqual([1, 2, 3]);
  });

  it("draws a larger slide in bands and encodes them", async () => {
    const out = collect();
    const { ctx, calls } = context(1000);
    await exporter.write(input({ width: 40, transparent: true }), out.output, ctx);
    expect(calls.map((c) => [c.kind, c.width, c.height])).toEqual([["bands", 40, 30]]);
    const read = await readPng(out.bytes());
    expect(read).toMatchObject({ width: 40, height: 30, channels: 4 });
    expect([...read.pixels]).toEqual([...picture(40, 30)]);
  });
});
