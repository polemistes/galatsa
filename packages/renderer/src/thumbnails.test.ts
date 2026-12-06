// SPDX-License-Identifier: GPL-3.0-or-later

import { FRAME_TYPE, type Element, type ElementId } from "@galatsa/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sceneFromSnapshot, type SceneSource } from "./scene.ts";
import type { ImageSource } from "./images.ts";
import { box, IMAGE, RECT, RecordingContext, record, testHost } from "./test-support.ts";
import {
  THUMBNAIL_MAX_WAIT,
  Thumbnails,
  type ThumbnailRequest,
  type ThumbnailScheduler,
} from "./thumbnails.ts";

/** A scheduler the test drives: waits and idle periods run when it says. */
class TestScheduler implements ThumbnailScheduler {
  waits: Array<{ ms: number; work: () => void }> = [];
  idles: Array<(left: () => number) => void> = [];
  later(ms: number, work: () => void) {
    const entry = { ms, work };
    this.waits.push(entry);
    return () => {
      this.waits = this.waits.filter((w) => w !== entry);
    };
  }
  idle(work: (left: () => number) => void) {
    this.idles.push(work);
    return () => {
      this.idles = this.idles.filter((w) => w !== work);
    };
  }
  /** Runs what is due until nothing is left, with `left` ms of idle time each time. */
  async settle(left = 50): Promise<void> {
    for (let round = 0; round < 100; round++) {
      const wait = this.waits.shift();
      if (wait !== undefined) {
        wait.work();
        continue;
      }
      const idle = this.idles.shift();
      if (idle === undefined) return;
      idle(() => left);
      // The picture's encoding resolves on later ticks.
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    throw new Error("The scheduler never settled");
  }
}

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

function setup(
  elements: { [id: ElementId]: Element },
  images?: ImageSource,
  busy?: () => boolean,
) {
  const { host, drawn } = testHost();
  let scene: SceneSource = sceneFromSnapshot({ elements });
  // The thumbnails read the scene through a source whose answers the test can replace.
  const source: SceneSource = {
    children: (p) => scene.children(p),
    parentOf: (id) => scene.parentOf(id),
    isGone: (id) => scene.isGone(id),
    isContainer: (id) => scene.isContainer(id),
    localPosition: (id) => scene.localPosition(id),
    offset: (a, b) => scene.offset(a, b),
    element: (id) => scene.element(id),
  };
  const schedule = new TestScheduler();
  let made = 0;
  const revoked: string[] = [];
  const times: number[] = [];
  const thumbnails = new Thumbnails({
    host,
    scene: source,
    schedule,
    ...(images ? { images } : {}),
    urls: {
      make: () => `picture:${++made}`,
      revoke: (url) => revoked.push(url),
    },
    onDrawn: (ms) => times.push(ms),
    ...(busy ? { busy } : {}),
  });
  return {
    thumbnails,
    drawn,
    schedule,
    revoked,
    times,
    replace(next: { [id: ElementId]: Element }) {
      scene = sceneFromSnapshot({ elements: next });
    },
  };
}

const ELEMENTS = record([
  ["a", box(RECT, 0, 0, 10, 10)],
  ["b", box(RECT, 1000, 0, 10, 10)],
  ["f", box(FRAME_TYPE, 2000, 0, 100, 100)],
  ["inside", box(RECT, 10, 10, 10, 10, { parent: "f" })],
]);

function request(
  x: number,
  hidden: readonly ElementId[] = [],
  width = 160,
): ThumbnailRequest {
  return {
    region: { space: null, rect: { x, y: -10, w: 160, h: 90 } },
    hidden: new Set(hidden),
    width,
    height: Math.round((width * 9) / 16),
  };
}

describe("thumbnails", () => {
  it("draws what the region shows when the page is idle, and hands over a URL", async () => {
    const t = setup(ELEMENTS);
    const urls: (string | null)[] = [];
    t.thumbnails.watch(
      () => request(950),
      (url) => urls.push(url),
    );
    expect(urls).toEqual([]);
    await t.schedule.settle();
    expect(urls).toEqual(["picture:1"]);
    expect(t.drawn).toEqual(["b"]);
    expect(t.times).toHaveLength(1);
  });

  it("leaves out what is hidden, with everything inside a hidden frame", async () => {
    const t = setup(ELEMENTS);
    t.thumbnails.watch(
      () => request(1950, ["f"]),
      () => {},
    );
    await t.schedule.settle();
    expect(t.drawn).toEqual([]);
    t.drawn.length = 0;
    t.thumbnails.watch(
      () => request(1950),
      () => {},
    );
    await t.schedule.settle();
    expect(t.drawn).toEqual(["inside"]);
  });

  it("draws only pictures that are shown", async () => {
    const t = setup(ELEMENTS);
    const urls: (string | null)[] = [];
    const watch = t.thumbnails.watch(
      () => request(-50),
      (url) => urls.push(url),
    );
    watch.shown(false);
    await t.schedule.settle();
    expect(urls).toEqual([]);
    watch.shown(true);
    await t.schedule.settle();
    expect(urls).toEqual(["picture:1"]);
  });

  it("draws again after the elements change, not when nothing it shows changed", async () => {
    const t = setup(ELEMENTS);
    const urls: (string | null)[] = [];
    const watch = t.thumbnails.watch(
      () => request(950),
      (url) => urls.push(url),
    );
    await t.schedule.settle();
    // The same request again: nothing to draw.
    watch.refresh();
    await t.schedule.settle();
    expect(urls).toEqual(["picture:1"]);
    // An element moves into the region.
    t.replace(
      record([
        ["a", box(RECT, 1050, 0, 10, 10)],
        ["b", box(RECT, 1000, 0, 10, 10)],
      ]),
    );
    t.drawn.length = 0;
    t.thumbnails.changed(["a"]);
    // Not at once: a little while after the change.
    expect(t.schedule.waits.map((w) => w.ms)).toEqual([150]);
    await t.schedule.settle();
    expect(urls).toEqual(["picture:1", "picture:2"]);
    expect(t.drawn.sort()).toEqual(["a", "b"]);
    // The picture it replaced is let go.
    expect(t.revoked).toEqual(["picture:1"]);
  });

  it("draws again with the canvas's background when it changes, not for the same", async () => {
    const t = setup(ELEMENTS);
    const urls: (string | null)[] = [];
    t.thumbnails.watch(
      () => request(950),
      (url) => urls.push(url),
    );
    await t.schedule.settle();
    const background = { kind: "radial", from: "#ffffff", to: "#0f172a" } as const;
    t.thumbnails.setBackground(background);
    expect(t.schedule.waits.map((w) => w.ms)).toEqual([150]);
    await t.schedule.settle();
    expect(urls).toEqual(["picture:1", "picture:2"]);
    expect(t.thumbnails.renderer.background).toEqual(background);
    t.thumbnails.setBackground({ ...background });
    await t.schedule.settle();
    expect(urls).toEqual(["picture:1", "picture:2"]);
  });

  it("waits for idle time long enough to draw a picture", async () => {
    const t = setup(ELEMENTS);
    const urls: (string | null)[] = [];
    t.thumbnails.watch(
      () => request(950),
      (url) => urls.push(url),
    );
    const idle = async (left: number) => {
      t.schedule.waits.shift()?.work();
      t.schedule.idles.shift()?.(() => left);
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await idle(0.5);
    expect(urls).toEqual([]);
    await idle(40);
    expect(urls).toEqual(["picture:1"]);
  });

  it("draws a picture anyway once it has waited too long for idle time (Safari's short slices)", async () => {
    const t = setup(ELEMENTS);
    const urls: (string | null)[] = [];
    t.thumbnails.watch(
      () => request(950),
      (url) => urls.push(url),
    );
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const idle = async (left: number) => {
        t.schedule.waits.shift()?.work();
        t.schedule.idles.shift()?.(() => left);
        for (let i = 0; i < 5; i++) await Promise.resolve();
      };
      // Slices shorter than the estimate: it waits...
      await idle(0.5);
      now += THUMBNAIL_MAX_WAIT - 1;
      await idle(0.5);
      expect(urls).toEqual([]);
      // ...until it has waited THUMBNAIL_MAX_WAIT, and then draws.
      now += 2;
      await idle(0.5);
    } finally {
      clock.mockRestore();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(urls).toEqual(["picture:1"]);
  });

  it("draws nothing while it is busy, also after waiting too long, and draws when it is not", async () => {
    let busy = true;
    const t = setup(ELEMENTS, undefined, () => busy);
    const urls: (string | null)[] = [];
    t.thumbnails.watch(
      () => request(950),
      (url) => urls.push(url),
    );
    // Idle periods that waited too long (Infinity left) while the camera flies.
    for (let round = 0; round < 5; round++) {
      t.schedule.waits.shift()?.work();
      t.schedule.idles.shift()?.(() => Infinity);
      for (let i = 0; i < 5; i++) await Promise.resolve();
    }
    expect(urls).toEqual([]);
    expect(t.times).toEqual([]);
    // It looks again a little later, as long as it is busy.
    expect(t.schedule.waits.map((w) => w.ms)).toEqual([100]);
    busy = false;
    await t.schedule.settle();
    expect(urls).toEqual(["picture:1"]);
  });

  it("tells a watch with nothing to show once, and lets go of its URL when disposed", async () => {
    const t = setup(ELEMENTS);
    const urls: (string | null)[] = [];
    let ask: ThumbnailRequest | null = null;
    const watch = t.thumbnails.watch(
      () => ask,
      (url) => urls.push(url),
    );
    await t.schedule.settle();
    watch.refresh();
    await t.schedule.settle();
    expect(urls).toEqual([null]);
    ask = request(950);
    watch.refresh();
    await t.schedule.settle();
    expect(urls).toEqual([null, "picture:1"]);
    watch.dispose();
    expect(t.revoked).toEqual(["picture:1"]);
  });

  it("draws one picture per idle period", async () => {
    const t = setup(ELEMENTS);
    const urls: string[] = [];
    for (const x of [-50, 950, 1950])
      t.thumbnails.watch(
        () => request(x),
        (url) => {
          if (url !== null) urls.push(url);
        },
      );
    t.schedule.waits.shift()?.work();
    t.schedule.idles.shift()?.(() => 50);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(urls).toHaveLength(1);
    await t.schedule.settle();
    expect(urls).toHaveLength(3);
  });

  it("draws again, when an image arrives, only the pictures that lacked an image", async () => {
    // An image whose bytes are not there yet: drawn as a stand-in.
    const source: ImageSource = { levels: () => undefined, blob: () => new Blob([]) };
    const t = setup(
      record([
        ["a", box(RECT, 0, 0, 10, 10)],
        ["i", box(IMAGE, 1000, 0, 100, 100, { data: { asset: "sha256-a" } })],
      ]),
      source,
    );
    const shape: (string | null)[] = [];
    const picture: (string | null)[] = [];
    t.thumbnails.watch(
      () => request(-50),
      (url) => shape.push(url),
    );
    t.thumbnails.watch(
      () => request(950),
      (url) => picture.push(url),
    );
    await t.schedule.settle();
    expect([shape.length, picture.length]).toEqual([1, 1]);
    // The image arrives: the renderer is told, and only the picture with it
    // is drawn again.
    t.thumbnails.renderer.imagesChanged(["sha256-a"]);
    await t.schedule.settle();
    expect([shape.length, picture.length]).toEqual([1, 2]);
  });

  it("draws a picture again when its image arrived while the picture was being finished", async () => {
    const source: ImageSource = { levels: () => undefined, blob: () => new Blob([]) };
    const t = setup(
      record([["i", box(IMAGE, 1000, 0, 100, 100, { data: { asset: "sha256-a" } })]]),
      source,
    );
    // The image arrives while the picture is encoded, after it was drawn
    // without it and before it is known to lack it.
    const canvas = (globalThis as { OffscreenCanvas?: { prototype: object } })
      .OffscreenCanvas!.prototype as { convertToBlob: () => Promise<Blob> };
    const plain = canvas.convertToBlob;
    let first = true;
    canvas.convertToBlob = function () {
      if (first) {
        first = false;
        t.thumbnails.imagesChanged(["sha256-a"]);
      }
      return plain.call(this);
    };
    const picture: (string | null)[] = [];
    t.thumbnails.watch(
      () => request(950),
      (url) => picture.push(url),
    );
    await t.schedule.settle();
    expect(picture).toEqual(["picture:1", "picture:2"]);
  });
});
