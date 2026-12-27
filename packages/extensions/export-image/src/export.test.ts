// SPDX-License-Identifier: GPL-3.0-or-later

// The picture exports (index.ts): the PNG and JPEG encoders that write a
// picture as it comes in bands (the PNG read back and unfiltered, the JPEG's
// structure checked; its pixels are compared with a browser's decoding in
// tests/e2e/export.spec.ts), and what the exporters plan and draw for each
// scope.

import {
  CancelledError,
  type ExportContext,
  type ExporterDefinition,
  type ExportInput,
  type ExportOutput,
  type ExportScope,
  type PixelBand,
} from "@galatsa/extension-api/editing";
import { describe, expect, it } from "vitest";
import {
  exportImageExtension,
  pictureSize,
  planPictures,
  type PicturePlan,
} from "./index.ts";
import { JpegWriter, scaledTable } from "./jpeg.ts";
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

describe("the JPEG writer", () => {
  /** The markers of a JPEG file up to the scan, and the size its frame gives. */
  function markers(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect([bytes.at(-2), bytes.at(-1)]).toEqual([0xff, 0xd9]);
    const found: number[] = [];
    let size: { width: number; height: number } | null = null;
    let at = 2;
    for (;;) {
      expect(bytes[at]).toBe(0xff);
      const marker = bytes[at + 1]!;
      const length = view.getUint16(at + 2);
      found.push(marker);
      if (marker === 0xc0)
        size = { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
      at += 2 + length;
      if (marker === 0xda) break;
    }
    // In the entropy-coded data every 0xFF is followed by a 0 (no marker).
    for (let i = at; i < bytes.length - 2; i++)
      if (bytes[i] === 0xff) expect(bytes[i + 1]).toBe(0);
    return { found, size };
  }

  it("writes a baseline JPEG of the picture given in bands of any height", async () => {
    const w = 37;
    const h = 21;
    const data = picture(w, h);
    const whole = collect();
    const one = new JpegWriter(w, h, whole.output, { quality: 92 });
    await one.add({ y: 0, width: w, height: h, data });
    await one.finish();
    const banded = collect();
    const many = new JpegWriter(w, h, banded.output, { quality: 92 });
    for (const band of bandsOf(data, w, h, 5)) await many.add(band);
    await many.finish();
    // The bands make no difference: the rows of blocks are the same.
    expect([...banded.bytes()]).toEqual([...whole.bytes()]);
    const { found, size } = markers(whole.bytes());
    // After SOI: APP0 (JFIF), DQT, SOF0, DHT, SOS.
    expect(found).toEqual([0xe0, 0xdb, 0xc0, 0xc4, 0xda]);
    expect(size).toEqual({ width: w, height: h });
  });

  it("scales the quantization tables as the IJG library does", () => {
    const base = [16, 11, 255, 1];
    expect([...scaledTable(base, 50)]).toEqual([16, 11, 255, 1]);
    expect([...scaledTable(base, 100)]).toEqual([1, 1, 1, 1]);
    // Quality 92: 16 % of the table, rounded.
    expect([...scaledTable(base, 92)]).toEqual([3, 2, 41, 1]);
  });

  it("refuses bands out of order, a picture that lacks rows, and a size a JPEG cannot record", async () => {
    const out = collect();
    expect(() => new JpegWriter(65536, 1, out.output, { quality: 92 })).toThrow(
      RangeError,
    );
    const jpeg = new JpegWriter(4, 4, out.output, { quality: 92 });
    const [first, second] = bandsOf(picture(4, 4), 4, 4, 2);
    await expect(jpeg.add(second!)).rejects.toThrow(RangeError);
    await jpeg.add(first!);
    await expect(jpeg.finish()).rejects.toThrow(RangeError);
  });
});

describe("the picture exporters", () => {
  const [pngExporter, jpgExporter] = exportImageExtension.contributes.exporters! as [
    ExporterDefinition,
    ExporterDefinition,
  ];
  const element = (x: number, y: number, w: number, h: number, type = "core/frame") => ({
    type,
    typeVersion: 1,
    parent: null,
    order: "a0",
    pos: { x, y, space: null },
    rebase: null,
    size: { w, h },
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
  });
  const stop = (element: string, builds: Record<string, { order: string }> = {}) => ({
    name: "",
    view: { kind: "element", element, padding: 0 },
    notes: [],
    visibility: {},
    builds,
    transition: null,
    rev: {},
    deleted: {},
    ext: {},
  });
  // Two frames, a slide of each in a path; the second shows "a" and "b"
  // one at a time. A third slide follows an element that is not there.
  const snapshot = {
    schemaVersion: 1,
    minReaderVersion: 1,
    id: "d",
    title: "T",
    settings: { "galatsa.routes.screenFormat": "4:3" },
    elements: {
      f: element(0, 0, 400, 300),
      g: element(1000, 0, 400, 300),
      a: element(1100, 100, 50, 50, "galatsa.shape/shape"),
      b: element(1200, 100, 50, 50, "galatsa.shape/shape"),
    },
    stops: {
      s: stop("f"),
      t: stop("g", { a: { order: "a0" }, b: { order: "a1" } }),
      u: stop("gone"),
    },
    routes: {
      r: {
        name: "",
        order: "a0",
        entries: {
          e: { stop: "s", order: "a0" },
          e2: { stop: "t", order: "a1" },
          e3: { stop: "u", order: "a2" },
        },
        rev: {},
        deleted: {},
        ext: {},
      },
    },
    assets: {},
  } as unknown as ExportInput["snapshot"];

  const first: ExportScope = {
    kind: "stop",
    route: "r",
    position: 0,
    entry: "e",
    stop: "s",
  };
  const second: ExportScope = {
    kind: "stop",
    route: "r",
    position: 1,
    entry: "e2",
    stop: "t",
  };

  function input(
    scope: ExportScope,
    options: Record<string, unknown> = {},
    settings = {},
  ): ExportInput {
    return {
      snapshot: { ...snapshot, settings: { ...snapshot.settings, ...settings } },
      scope,
      options: {
        width: 800,
        steps: "all",
        transparent: false,
        ...options,
      } as ExportInput["options"],
      assets: { get: async () => undefined },
      name: "Talk",
    };
  }

  const names = (plan: PicturePlan) => plan.pictures.map((p) => p.file);

  it("plans one picture of a slide, in the presentation's screen format", () => {
    const plan = planPictures(input(first), "Talk", "png", 65535);
    expect(plan.pictures).toEqual([
      {
        file: "Talk.png",
        request: {
          space: null,
          rect: { x: 0, y: 0, w: 400, h: 300 },
          hidden: new Set(["a", "b"]),
        },
        width: 800,
        height: 600,
      },
    ]);
  });

  it("plans one picture per step where that is chosen, and the state the path leaves otherwise", () => {
    const all = planPictures(input(second), "Talk", "png", 65535);
    expect(names(all)).toEqual(["Talk.png"]);
    expect(all.pictures[0]!.request.hidden).toEqual(new Set());
    const each = planPictures(input(second, { steps: "each" }), "Talk", "png", 65535);
    expect(names(each)).toEqual(["Talk 1.png", "Talk 2.png", "Talk 3.png"]);
    expect(each.pictures.map((p) => [...(p.request.hidden ?? [])].sort())).toEqual([
      ["a", "b"],
      ["b"],
      [],
    ]);
  });

  it("plans numbered pictures of every slide of a path, leaving out one that shows nothing", () => {
    const route: ExportScope = { kind: "route", route: "r" };
    const plan = planPictures(input(route, { steps: "each" }), "Talk", "jpg", 65535);
    expect(names(plan)).toEqual([
      "Talk 01.jpg",
      "Talk 02-1.jpg",
      "Talk 02-2.jpg",
      "Talk 02-3.jpg",
    ]);
    expect(plan.skipped).toBe(1);
  });

  it("plans the selection with a slide's air, and the canvas as an overview shows it", () => {
    const frame = planPictures(
      input({ kind: "selection", elements: ["g"] }),
      "Talk",
      "png",
      65535,
    );
    expect(frame.pictures[0]).toMatchObject({
      request: { space: null, rect: { x: 1000, y: 0, w: 400, h: 300 } },
      width: 800,
      height: 600,
    });
    // A frame alone is what a slide of it shows; other elements are picked out of one.
    expect(frame.pictures[0]!.request.pickedOut).toBeUndefined();
    const shapes = planPictures(
      input({ kind: "selection", elements: ["a", "b"] }),
      "Talk",
      "png",
      65535,
    );
    // 150 × 50, grown by a tenth of 150 on every side.
    expect(shapes.pictures[0]!.request).toEqual({
      space: null,
      rect: { x: 1085, y: 85, w: 180, h: 80 },
      pickedOut: true,
    });
    expect(shapes.pictures[0]).toMatchObject({ width: 800, height: 356 });
    const canvas = planPictures(input({ kind: "canvas" }), "Talk", "png", 65535);
    expect(canvas.pictures[0]!.request.rect).toEqual({ x: -70, y: -70, w: 1540, h: 440 });
  });

  it("keeps a picture within the largest side, the height first", () => {
    expect(pictureSize(20000, 16 / 9, 65535)).toEqual({ width: 20000, height: 11250 });
    expect(pictureSize(1000, 0.01, 65535)).toEqual({ width: 655, height: 65535 });
  });

  function context(maxPixels: number) {
    const calls: Record<string, unknown>[] = [];
    const ctx: ExportContext = {
      cancellation: { cancelled: false, onCancel: () => () => {} },
      progress: () => {},
      limits: { maxSide: 65535, maxPixels },
      render: async (_request, image) => {
        calls.push({ kind: "one", ...image });
        return Uint8Array.of(1, 2, 3);
      },
      renderBands: async (_request, image, band) => {
        calls.push({ kind: "bands", ...image });
        const data = picture(image.width, image.height);
        for (const b of bandsOf(data, image.width, image.height, 7)) await band(b);
      },
    };
    return { ctx, calls };
  }

  function files() {
    const made = new Map<string, ReturnType<typeof collect>>();
    const output: ExportOutput = {
      write: async () => {
        throw new Error("Each file through file()");
      },
      file(name) {
        const one = collect();
        made.set(name, one);
        return one.output;
      },
    };
    return { output, made };
  }

  it("draws a picture that fits in one piece with the browser's encoder", async () => {
    const { output, made } = files();
    const { ctx, calls } = context(1e9);
    await pngExporter.write(input(first, { transparent: true }), output, ctx);
    await jpgExporter.write(input(first), output, ctx);
    expect(calls).toEqual([
      { kind: "one", width: 800, height: 600, transparent: true, mediaType: "image/png" },
      { kind: "one", width: 800, height: 600, mediaType: "image/jpeg", quality: 0.92 },
    ]);
    expect([...made.keys()]).toEqual(["Talk.png", "Talk.jpg"]);
    expect([...made.get("Talk.png")!.bytes()]).toEqual([1, 2, 3]);
  });

  it("draws a larger PNG in bands, with alpha where it is transparent or the background is not opaque", async () => {
    const channels = async (options: Record<string, unknown>, settings = {}) => {
      const { output, made } = files();
      const { ctx, calls } = context(1000);
      await pngExporter.write(
        input(first, { width: 40, ...options }, settings),
        output,
        ctx,
      );
      expect(calls.map((c) => [c["kind"], c["width"], c["height"]])).toEqual([
        ["bands", 40, 30],
      ]);
      const read = await readPng(made.get("Talk.png")!.bytes());
      expect(read).toMatchObject({ width: 40, height: 30 });
      return read.channels;
    };
    expect(await channels({ transparent: true })).toBe(4);
    expect(await channels({})).toBe(3);
    expect(await channels({}, { "core.background": "#ff000080" })).toBe(4);
    expect(
      await channels(
        {},
        { "core.background": { kind: "radial", from: "#ffffff", to: "#00000000" } },
      ),
    ).toBe(4);
  });

  it("encodes a larger JPG in bands itself", async () => {
    const { output, made } = files();
    const { ctx, calls } = context(1000);
    await jpgExporter.write(input(first, { width: 40 }), output, ctx);
    expect(calls).toEqual([{ kind: "bands", width: 40, height: 30, transparent: false }]);
    const bytes = made.get("Talk.jpg")!.bytes();
    expect([bytes[0], bytes[1], bytes.at(-2), bytes.at(-1)]).toEqual([
      0xff, 0xd8, 0xff, 0xd9,
    ]);
  });

  it("says so when there is nothing to export", async () => {
    const { output, made } = files();
    const { ctx } = context(1e9);
    const gone: ExportScope = {
      kind: "stop",
      route: "r",
      position: 2,
      entry: "e3",
      stop: "u",
    };
    const result = await pngExporter.write(input(gone), output, ctx);
    expect(result.notices).toEqual([{ message: "galatsa.export-image:notice.nothing" }]);
    expect(made.size).toBe(0);
  });
});
