// SPDX-License-Identifier: GPL-3.0-or-later

// What element types read from the bytes of an asset (`DrawContext.decoded`):
// read once and kept, missing where the bytes are gone or damaged, waited for
// by pictures without ever holding them for good; and the visible rectangle
// (`DrawContext.view`).

import {
  defineElementView,
  defineViewExtension,
  EXTENSION_API_VERSION,
  ViewHost,
  type AssetDecoder,
  type DecodedAsset,
  type Label,
} from "@galatsa/extension-api";
import type { Rect } from "@galatsa/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecodedCache, DECODE_TIMEOUT_MS, type AssetBytesSource } from "./decoded.ts";
import { RETRY_FIRST_MS } from "./images.ts";
import { CanvasRenderer, type RendererOptions } from "./renderer.ts";
import { sceneFromSnapshot } from "./scene.ts";
import { box, RecordingContext, record } from "./test-support.ts";

const A = "sha256-a";
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Reads bytes as their sum; refuses an empty file, throws on one that starts with 255. */
function sums(size = 10): AssetDecoder<number> & { reads: number } {
  return {
    reads: 0,
    decode(bytes) {
      this.reads++;
      if (bytes[0] === 255) throw new Error("damaged");
      return bytes.length === 0 ? null : bytes.reduce((a, b) => a + b, 0);
    },
    bytes: () => size,
  };
}

/** One frame of a cache that asks for the given assets. */
function frame<T>(cache: DecodedCache, decoder: AssetDecoder<T>, ...assets: string[]) {
  cache.beginFrame();
  const out = assets.map((asset) => cache.get(asset, decoder));
  cache.endFrame();
  return out;
}

describe("the cache of decoded assets", () => {
  it("reads an asset once, says so when it is there, and keeps it", async () => {
    const decoder = sums();
    let changed = 0;
    let reads = 0;
    const cache = new DecodedCache(
      () => {
        reads++;
        return Promise.resolve(new Uint8Array([1, 2]));
      },
      { onChange: () => changed++ },
    );
    expect(frame(cache, decoder, A)).toEqual([{ state: "loading" }]);
    expect(frame(cache, decoder, A)).toEqual([{ state: "loading" }]);
    await cache.settle();
    expect(changed).toBe(1);
    expect(frame(cache, decoder, A)).toEqual([{ state: "ready", value: 3 }]);
    expect([reads, decoder.reads, cache.bytes]).toEqual([1, 1, 10]);
  });

  it("is missing where the bytes are gone, damaged, or cannot be read, and is tried again after a growing wait", async () => {
    for (const source of [
      () => undefined,
      () => Promise.resolve(undefined),
      () => Promise.reject(new Error("the store failed")),
      () => {
        throw new Error("the store failed");
      },
      () => new Uint8Array(),
      () => new Uint8Array([255, 1]),
    ] satisfies AssetBytesSource[]) {
      let now = 0;
      let asked = 0;
      const cache = new DecodedCache(
        (asset) => {
          asked++;
          return (source as AssetBytesSource)(asset);
        },
        { now: () => now },
      );
      const decoder = sums();
      const ask = async () => {
        const [first] = frame(cache, decoder, A);
        await cache.settle();
        return [first!.state, frame(cache, decoder, A)[0]!.state];
      };
      expect(await ask()).toEqual(["loading", "missing"]);
      expect(await ask()).toEqual(["missing", "missing"]);
      expect(asked).toBe(1);
      now = RETRY_FIRST_MS;
      await ask();
      expect(asked).toBe(2);
      now = RETRY_FIRST_MS * 2;
      await ask();
      expect(asked).toBe(2);
      cache.forget(A);
      await ask();
      expect(asked).toBe(3);
    }
  });

  it("does not wait for ever for a store that never answers", async () => {
    vi.useFakeTimers();
    try {
      const cache = new DecodedCache(() => new Promise(() => {}));
      frame(cache, sums(), A);
      const settled = cache.settle();
      await vi.advanceTimersByTimeAsync(DECODE_TIMEOUT_MS);
      await settled;
      expect(cache.busy).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops what comes after the bytes were changed", async () => {
    const waiting: ((bytes: Uint8Array) => void)[] = [];
    const cache = new DecodedCache(() => new Promise((resolve) => waiting.push(resolve)));
    const decoder = sums();
    frame(cache, decoder, A);
    cache.forget(A);
    frame(cache, decoder, A);
    waiting[0]!(new Uint8Array([1]));
    await flush();
    expect(frame(cache, decoder, A)).toEqual([{ state: "loading" }]);
    waiting[1]!(new Uint8Array([2]));
    await cache.settle();
    expect(frame(cache, decoder, A)).toEqual([{ state: "ready", value: 2 }]);
  });

  it("lets go of what was drawn longest ago when the budget is spent, but of nothing on screen", async () => {
    const cache = new DecodedCache(() => new Uint8Array([1]), { budgetBytes: 25 });
    const decoder = sums();
    for (const asset of ["a", "b", "c"]) {
      frame(cache, decoder, asset);
      await cache.settle();
      frame(cache, decoder, asset);
    }
    expect(cache.bytes).toBe(20);
    expect(frame(cache, decoder, "b", "c").map((d) => d.state)).toEqual([
      "ready",
      "ready",
    ]);
    frame(cache, decoder, "a", "b", "c");
    await cache.settle();
    expect(frame(cache, decoder, "a", "b", "c").map((d) => d.state)).toEqual([
      "ready",
      "ready",
      "ready",
    ]);
    expect(cache.bytes).toBe(30);
  });

  it("keeps what two decoders make of one asset apart", async () => {
    const cache = new DecodedCache(() => new Uint8Array([4]));
    const length: AssetDecoder<string> = { decode: (b) => `${b.length}`, bytes: () => 1 };
    frame(cache, length, A);
    frame(cache, sums(), A);
    await cache.settle();
    expect(frame(cache, length, A)).toEqual([{ state: "ready", value: "1" }]);
  });
});

const saved = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
beforeEach(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
    getContext() {
      return new RecordingContext();
    }
    convertToBlob() {
      return Promise.resolve(new Blob(["png"]));
    }
  };
});
afterEach(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = saved;
});

/** A renderer with one element that reads an asset, and what it was given each time it was drawn. */
function reader(options: Partial<RendererOptions>, decoder = sums(), rot = 0) {
  const drawn: DecodedAsset<number>[] = [];
  const views: Rect[] = [];
  const host = new ViewHost();
  host.load([
    defineViewExtension({
      id: "reads",
      version: "0.0.0",
      api: EXTENSION_API_VERSION,
      elementTypes: [
        defineElementView<object>({
          name: "sum",
          label: "common:sum" as Label,
          typeVersion: 1,
          read: () => ({}),
          draw(_model, ctx) {
            views.push(ctx.view);
            ctx.withOffset(10, 20, () => views.push(ctx.view));
            drawn.push(ctx.decoded(A as `sha256-${string}`, decoder));
          },
        }),
      ],
    }),
  ]);
  const renderer = new CanvasRenderer({ host, ...options });
  renderer.setScene(
    sceneFromSnapshot({
      elements: record([["m", box("reads/sum", 0, 0, 100, 100, { rot })]]),
    }),
  );
  return { renderer, drawn, views };
}

const REGION = { space: null, rect: { x: 0, y: 0, w: 100, h: 100 } };
const IMAGE = { width: 50, height: 50, mediaType: "image/png" } as const;

describe("DrawContext.decoded", () => {
  it("draws the frame again when an asset has been read", async () => {
    let invalidated = 0;
    const { renderer, drawn } = reader({
      assetBytes: () => Promise.resolve(new Uint8Array([7])),
      onInvalidate: () => invalidated++,
    });
    renderer.attach(new RecordingContext(), {
      width: 100,
      height: 100,
      devicePixelRatio: 1,
    });
    renderer.render();
    expect(drawn).toEqual([{ state: "loading" }]);
    expect(renderer.stats.imagesIncomplete).toBe(true);
    await flush();
    expect(invalidated).toBe(1);
    renderer.render();
    expect(drawn[1]).toEqual({ state: "ready", value: 7 });
    expect(renderer.stats.imagesIncomplete).toBe(false);
  });

  it("asks again when the host says that the asset's bytes arrived", async () => {
    const stored = new Map<string, Uint8Array>();
    const { renderer, drawn } = reader({ assetBytes: (asset) => stored.get(asset) });
    renderer.attach(new RecordingContext(), {
      width: 100,
      height: 100,
      devicePixelRatio: 1,
    });
    renderer.render();
    await flush();
    renderer.render();
    expect(drawn[1]).toEqual({ state: "missing" });
    stored.set(A, new Uint8Array([9]));
    renderer.imagesChanged([A]);
    renderer.render();
    await flush();
    renderer.render();
    expect(drawn[3]).toEqual({ state: "ready", value: 9 });
  });

  it("is missing in a renderer that is given no way to the bytes", () => {
    const { renderer, drawn } = reader({});
    renderer.attach(new RecordingContext(), {
      width: 100,
      height: 100,
      devicePixelRatio: 1,
    });
    renderer.render();
    expect(drawn).toEqual([{ state: "missing" }]);
  });

  it("is waited for by a picture, and by one drawn as SVG", async () => {
    const { renderer, drawn } = reader({
      assetBytes: async () => {
        await flush();
        return new Uint8Array([7]);
      },
    });
    await renderer.renderRegion(REGION, IMAGE);
    expect(drawn.at(-1)).toEqual({ state: "ready", value: 7 });
    expect(renderer.lastRegionComplete).toBe(true);
    renderer.imagesChanged([A]);
    await renderer.renderRegionSvg(REGION, IMAGE);
    expect(drawn.at(-1)).toEqual({ state: "ready", value: 7 });
  });

  it("never holds a picture for good, and says that something lacks in it", async () => {
    for (const assetBytes of [
      () => new Promise<undefined>(() => {}),
      () => new Uint8Array([255]),
      () => undefined,
    ]) {
      const { renderer, drawn } = reader({
        assetBytes,
        decodedOptions: { timeoutMs: 5 },
      });
      await renderer.renderRegion(REGION, IMAGE);
      expect(drawn.at(-1)).toEqual({ state: "missing" });
      expect(renderer.lastRegionComplete).toBe(false);
    }
  });
});

describe("DrawContext.view", () => {
  it("is what can be seen in the element's own coordinates, not cut to its box", () => {
    const { renderer, views } = reader({});
    renderer.attach(new RecordingContext(), {
      width: 400,
      height: 200,
      devicePixelRatio: 2,
    });
    renderer.setCamera({ space: null, cx: 50, cy: 50, zoom: 2 });
    renderer.render();
    expect(views).toEqual([
      { x: -50, y: 0, w: 200, h: 100 },
      { x: -60, y: -20, w: 200, h: 100 },
    ]);
  });

  it("is the whole picture's where that is drawn in tiles", async () => {
    const { renderer, views } = reader({});
    const picture = { width: 400, height: 400 };
    for (const tile of [
      { x: 0, y: 0, width: 400, height: 100 },
      { x: 100, y: 300, width: 50, height: 100 },
    ])
      await renderer
        .renderTile(REGION, picture, tile)
        // The recording canvas has no pixels to give.
        .catch(() => {});
    expect(views.filter((_, i) => i % 2 === 0)).toEqual([
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 0, y: 0, w: 100, h: 100 },
    ]);
  });

  it("is the rectangle round it for a turned element", () => {
    const { renderer, views } = reader({}, sums(), Math.PI / 2);
    renderer.attach(new RecordingContext(), {
      width: 400,
      height: 200,
      devicePixelRatio: 1,
    });
    renderer.setCamera({ space: null, cx: 50, cy: 50, zoom: 1 });
    renderer.render();
    const { x, y, w, h } = views[0]!;
    expect([x, y, w, h].map(Math.round)).toEqual([-50, -150, 200, 400]);
  });
});
