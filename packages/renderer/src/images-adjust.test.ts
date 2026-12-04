// SPDX-License-Identifier: GPL-3.0-or-later

// Versions with a colour matrix (docs/adr/0051-image-adjustments-and-masks.md):
// one made at once from the smallest decoded version while the version drawn
// waits until the matrix has stood still, then is made once; a matrix that
// changes at every frame (a slider being dragged) never starts the large one;
// adjusted versions count against the budget and go with `forget`.

import { IDENTITY_MATRIX, type ColorMatrix } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import {
  ADJUST_SETTLE_MS,
  ImageCache,
  type Decoded,
  type ImageSource,
} from "./images.ts";

const LEVELS = [
  { width: 256, height: 192 },
  { width: 512, height: 384 },
  { width: 1024, height: 768 },
  { width: 4000, height: 3000 },
];

function matrix(brightness: number): ColorMatrix {
  const m = [...IDENTITY_MATRIX];
  m[4] = m[9] = m[14] = brightness;
  return m;
}

/** A cache with a clock of its own, and adjusters that record what they get. */
function fake(options: { budgetBytes?: number } = {}) {
  let time = 0;
  const source: ImageSource = {
    levels: (asset) => (asset === "sha256-a" ? LEVELS : undefined),
    blob: (asset, level) => new Blob([`${asset}:${level}`]),
  };
  const made = (
    width: number,
    height: number,
    tag: string,
  ): Decoded & { tag: string } => {
    const d = {
      image: {} as CanvasImageSource,
      width,
      height,
      tag,
      closed: false,
      close: () => {
        d.closed = true;
      },
    };
    return d;
  };
  const adjusted: Array<{ width: number; brightness: number }> = [];
  const now: Array<{ width: number; brightness: number }> = [];
  let changes = 0;
  const cache = new ImageCache(source, {
    decode: async (_blob, width, height) => made(width, height, "plain"),
    now: () => time,
    onChange: () => changes++,
    ...(options.budgetBytes !== undefined ? { budgetBytes: options.budgetBytes } : {}),
    adjust: async (d, m) => {
      adjusted.push({ width: d.width, brightness: m[4]! });
      return made(d.width, d.height, `adjusted ${m[4]}`);
    },
    adjustNow: (d, m, maxPixels = Infinity) => {
      now.push({ width: d.width, brightness: m[4]! });
      const f = Math.min(1, Math.sqrt(maxPixels / (d.width * d.height)));
      return made(Math.round(d.width * f), Math.round(d.height * f), `now ${m[4]}`);
    },
  });
  const frame = (pixels: number, m?: ColorMatrix) => {
    cache.beginFrame();
    const pick = cache.pick("sha256-a", pixels, m);
    cache.endFrame();
    return pick;
  };
  const tag = (pick: ReturnType<typeof frame>) =>
    pick.state === "drawn"
      ? (pick.decoded as unknown as { tag: string }).tag
      : pick.state;
  return {
    cache,
    adjusted,
    now,
    frame,
    tag,
    advance: (ms: number) => (time += ms),
    get changes() {
      return changes;
    },
  };
}

describe("versions with a colour matrix", () => {
  it("draws one made at once from the smallest version, then the one drawn once it stood still", async () => {
    const t = fake();
    await t.cache.preload(["sha256-a"]);
    t.frame(1000);
    await t.cache.settle(); // the 1024 version decoded
    const m = matrix(0.2);
    let pick = t.frame(1000, m);
    expect(t.tag(pick)).toBe("now 0.2");
    expect(pick.state === "drawn" && pick.exact).toBe(false);
    expect(t.now).toEqual([{ width: 256, brightness: 0.2 }]);
    expect(t.adjusted).toEqual([]);
    // Not yet: the matrix has not stood still long enough.
    t.advance(ADJUST_SETTLE_MS - 1);
    t.frame(1000, m);
    expect(t.adjusted).toEqual([]);
    t.advance(1);
    t.frame(1000, m);
    await t.cache.settle();
    expect(t.adjusted).toEqual([{ width: 1024, brightness: 0.2 }]);
    pick = t.frame(1000, m);
    expect(t.tag(pick)).toBe("adjusted 0.2");
    expect(pick.state === "drawn" && pick.exact).toBe(true);
    // Made once: drawn again from what was kept.
    t.frame(1000, m);
    expect(t.adjusted).toHaveLength(1);
    expect(t.now).toHaveLength(1);
    // The identity matrix is no matrix.
    expect(t.tag(t.frame(1000, IDENTITY_MATRIX))).toBe("plain");
  });

  it("scales a large version down for the one made at once, where no small one is decoded", async () => {
    const t = fake();
    t.frame(1000);
    await t.cache.settle(); // only the 1024 version
    const pick = t.frame(1000, matrix(0.3));
    expect(t.tag(pick)).toBe("now 0.3");
    expect(t.now).toEqual([{ width: 1024, brightness: 0.3 }]);
    expect(
      pick.state === "drawn" && pick.decoded.width * pick.decoded.height,
    ).toBeLessThanOrEqual(512 * 512);
    expect(pick.state === "drawn" && pick.exact).toBe(false);
    // Drawn again from what was kept, until the large one comes.
    t.frame(1000, matrix(0.3));
    expect(t.now).toHaveLength(1);
    t.advance(ADJUST_SETTLE_MS);
    t.frame(1000, matrix(0.3));
    await t.cache.settle();
    expect(t.tag(t.frame(1000, matrix(0.3)))).toBe("adjusted 0.3");
  });

  it("never starts the large one while the matrix changes at every frame", async () => {
    const t = fake();
    await t.cache.preload(["sha256-a"]);
    t.frame(1000);
    await t.cache.settle();
    const plain = t.cache.stats.decodedBytes;
    for (let i = 1; i <= 60; i++) {
      t.advance(16);
      expect(t.tag(t.frame(1000, matrix(i / 100)))).toBe(`now ${i / 100}`);
    }
    expect(t.adjusted).toEqual([]);
    expect(t.now).toHaveLength(60);
    // The earlier values' versions are gone: at most the last two are kept.
    expect(t.cache.stats.decodedBytes - plain).toBeLessThanOrEqual(2 * 256 * 192 * 4);
    // Let go: the last one is made once it has stood still.
    t.advance(ADJUST_SETTLE_MS);
    t.frame(1000, matrix(0.6));
    await t.cache.settle();
    expect(t.adjusted).toEqual([{ width: 1024, brightness: 0.6 }]);
  });

  it("is waited for by settle, as an export waits", async () => {
    const t = fake();
    await t.cache.preload(["sha256-a"]);
    t.frame(256, matrix(0.5));
    const done = t.cache.settle();
    // settle polls every 10 ms on the real clock; move the fake one along.
    const timer = setInterval(() => t.advance(20), 5);
    await done;
    clearInterval(timer);
    // The smallest version's own matrix was made at once and is exact.
    expect(t.tag(t.frame(256, matrix(0.5)))).toBe("now 0.5");
    expect(t.cache.busy).toBe(false);
  });

  it("counts against the budget and goes with forget", async () => {
    const t = fake({ budgetBytes: 1024 * 768 * 4 });
    await t.cache.preload(["sha256-a"]);
    t.frame(1000);
    await t.cache.settle();
    for (const b of [0.1, 0.2, 0.3]) {
      t.frame(1000, matrix(b));
      t.advance(ADJUST_SETTLE_MS);
      t.frame(1000, matrix(b));
      await t.cache.settle();
    }
    expect(t.cache.stats.adjusts).toBe(3);
    expect(t.cache.stats.evictions).toBeGreaterThan(0);
    const before = t.cache.stats.decodedBytes;
    t.cache.forget("sha256-a");
    expect(t.cache.stats.decodedBytes).toBeLessThan(before);
    expect(t.cache.stats.decodedBytes).toBe(0);
  });
});

describe("a version that could not be made", () => {
  it("is tried again after a while, the stand-in drawn meanwhile", async () => {
    let time = 0;
    let fail = true;
    const tries: number[] = [];
    const cache = new ImageCache(
      {
        levels: (asset) => (asset === "sha256-a" ? LEVELS : undefined),
        blob: (asset, level) => new Blob([`${asset}:${level}`]),
      },
      {
        decode: async (_b, width, height) => ({
          image: {} as CanvasImageSource,
          width,
          height,
          close: () => {},
        }),
        now: () => time,
        adjust: async (d) => {
          tries.push(time);
          if (fail) throw new Error("no");
          return {
            image: {} as CanvasImageSource,
            width: d.width,
            height: d.height,
            close: () => {},
          };
        },
        adjustNow: () => null,
      },
    );
    const frame = () => {
      cache.beginFrame();
      const pick = cache.pick("sha256-a", 1000, matrix(0.4));
      cache.endFrame();
      return pick;
    };
    cache.beginFrame();
    cache.pick("sha256-a", 1000);
    cache.endFrame();
    await cache.settle();
    frame();
    time += ADJUST_SETTLE_MS;
    frame();
    await cache.settle();
    expect(tries).toHaveLength(1);
    expect(frame().state === "drawn" && frame().state).toBe("drawn");
    expect(cache.stats.failures).toBe(1);
    fail = false;
    time += 2000;
    frame();
    time += ADJUST_SETTLE_MS;
    frame();
    await cache.settle();
    expect(tries).toHaveLength(2);
    const pick = frame();
    expect(pick.state === "drawn" && pick.exact).toBe(true);
  });
});

describe("the worker's matrix code", () => {
  it("is the main thread's function, whole in its own text", async () => {
    const { applyColorMatrix } = await import("@galatsa/extension-api");
    // The worker is made from this text alone, so it may use nothing from outside.
    const copy = new Function(
      `return (${applyColorMatrix.toString()});`,
    )() as typeof applyColorMatrix;
    const m = [...IDENTITY_MATRIX];
    m[0] = 0.5;
    m[9] = 0.25;
    const a = new Uint8ClampedArray([200, 100, 50, 255, 1, 2, 3, 4]);
    const b = new Uint8ClampedArray(a);
    applyColorMatrix(a, m);
    copy(b, m);
    expect([...b]).toEqual([...a]);
    expect([...a]).toEqual([100, 164, 50, 255, 1, 66, 3, 4]);
  });
});
