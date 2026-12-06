// SPDX-License-Identifier: GPL-3.0-or-later

// An image's colour adjustments and mask (docs/adr/0051-image-adjustments-and-masks.md):
// the reader is total; the matrices; setting each key and resetting the
// adjustments, one undo step each, without touching the asset; two users at
// once; a copy to share; drawing through the mask with the matrix; hitting
// inside the mask only.

import type { AssetId, AssetInfo, ElementData, ElementId } from "@galatsa/core";
import {
  createUndoManager,
  forkDoc,
  independentCopy,
  initDocument,
  syncDocs,
  toSnapshot,
} from "@galatsa/core/ydoc";
import {
  IDENTITY_MATRIX,
  applyColorMatrix,
  composeColorMatrix,
  isIdentityMatrix,
  type ColorMatrix,
} from "@galatsa/extension-api";
import { EditorHost, type CommandEnvironment } from "@galatsa/extension-api/editing";
import {
  createRecordingDrawContext,
  createTestServices,
} from "@galatsa/extension-api/testing";
import { maskKinds, shapeKinds } from "@galatsa/extension-shape/view";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import en from "./messages/en.ts";
import nb from "./messages/nb.ts";
import {
  IMAGE_INSERT,
  IMAGE_RESET_ADJUSTMENTS,
  IMAGE_SET_STYLE,
  SEPIA_MATRIX,
  adjustmentMatrix,
  imageEditing,
  imageExtension,
  imageView,
  readImage,
  type ImageModel,
} from "./index.ts";

const ASSET = `sha256-${"ab".repeat(32)}` as AssetId;
const INFO: AssetInfo = {
  mediaType: "image/png",
  byteLength: 10,
  width: 400,
  height: 300,
  name: "photo.png",
};

function setup(doc = new Y.Doc(), init = true, mode: "quick" | "advanced" = "advanced") {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  expect(host.load([imageExtension])).toEqual([]);
  const services = createTestServices(doc, { mode });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = (id: string, args?: unknown) => host.commands.execute(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = host.commands.execute<R>(id, env(), args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const data = (id: ElementId) => toSnapshot(doc).elements[id]!.data as ElementData;
  const model = (id: ElementId): ImageModel => readImage(data(id), () => {});
  const set = (ids: ElementId[], key: string, value: unknown) =>
    run(IMAGE_SET_STYLE, { ids, key, value });
  return { doc, undo, host, services, run, must, data, model, set };
}

function withImage() {
  const t = setup();
  const id = t.must<ElementId>(IMAGE_INSERT, {
    asset: ASSET,
    info: INFO,
    w: 400,
    h: 300,
  });
  return { ...t, id };
}

/** A small seeded random source (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function junk(next: () => number, depth = 0): unknown {
  switch (Math.floor(next() * (depth > 2 ? 4 : 7))) {
    case 0:
      return null;
    case 1:
      return next() < 0.5;
    case 2:
      return [0, -1, 1, 2, -7.5, 1e308, -0, Number.NaN, 0.1][Math.floor(next() * 9)];
    case 3:
      return [
        "",
        "none",
        "grayscale",
        "sepia",
        "duotone",
        "#ffffff",
        "#12345678",
        "red",
        "ellipse",
        "rect",
        "line",
        "future-star",
        "Bad Kind",
        "__proto__",
      ][Math.floor(next() * 14)];
    case 4:
      return [junk(next, depth + 1), junk(next, depth + 1)];
    case 5:
      return { x: junk(next, depth + 1), y: 0, w: junk(next, depth + 1), h: 5 };
    default:
      return { $y: "map", entries: { a: junk(next, depth + 1) } };
  }
}

describe("the reader is total", () => {
  it("never throws on random data, and gives values in their ranges", () => {
    const next = random(51);
    const keys = [
      "asset",
      "crop",
      "opacity",
      "brightness",
      "contrast",
      "saturation",
      "filter",
      "tint",
      "mask",
      "maskRadius",
      "other",
    ];
    for (let i = 0; i < 3000; i++) {
      const data: Record<string, unknown> = {};
      for (const key of keys) if (next() < 0.6) data[key] = junk(next);
      const m = readImage(data as ElementData, () => {});
      for (const v of [m.brightness, m.contrast, m.saturation]) {
        expect(v).toBeGreaterThanOrEqual(-1);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(m.maskRadius).toBeGreaterThanOrEqual(0);
      expect(m.maskRadius).toBeLessThanOrEqual(0.5);
      expect(["none", "grayscale", "sepia"]).toContain(m.filter);
      const matrix = adjustmentMatrix(m);
      if (matrix !== null) expect(matrix.every(Number.isFinite)).toBe(true);
      // Drawing and hitting never throw either.
      imageView.draw(m, createRecordingDrawContext(), { id: "e", w: 40, h: 30 });
      imageView.hitTest!(m, { x: 1, y: 1 }, { id: "e", w: 40, h: 30 }, 0.5);
    }
  });

  it("reads a later version's filter as none and keeps its mask name, unreported", () => {
    const reports: string[] = [];
    const m = readImage({ filter: "duotone", mask: "star-five" }, (p) => reports.push(p));
    expect(m.filter).toBe("none");
    expect(m.mask).toBe("star-five");
    expect(reports).toEqual([]);
    readImage(
      { brightness: "x", filter: 3, tint: "red", mask: "Not A Kind", maskRadius: {} },
      (p) => reports.push(p),
    );
    expect(reports.sort()).toEqual([
      "brightness",
      "filter",
      "mask",
      "maskRadius",
      "tint",
    ]);
  });
});

/** One pixel through a matrix. */
function through(m: ColorMatrix, rgba: number[]): number[] {
  const px = new Uint8ClampedArray(rgba);
  applyColorMatrix(px, m);
  return [...px];
}

const NONE = readImage({}, () => {});

describe("the matrices", () => {
  it("change nothing at their defaults", () => {
    expect(adjustmentMatrix(NONE)).toBeNull();
    expect(through(IDENTITY_MATRIX, [12, 200, 99, 128])).toEqual([12, 200, 99, 128]);
  });

  it("make white and black at the ends of brightness, grey at the low end of contrast", () => {
    const px = [40, 120, 220, 255];
    expect(through(adjustmentMatrix({ ...NONE, brightness: 1 })!, px)).toEqual([
      255, 255, 255, 255,
    ]);
    expect(through(adjustmentMatrix({ ...NONE, brightness: -1 })!, px)).toEqual([
      0, 0, 0, 255,
    ]);
    expect(through(adjustmentMatrix({ ...NONE, contrast: -1 })!, px)).toEqual([
      128, 128, 128, 255,
    ]);
    // Full contrast: a step at the middle.
    expect(
      through(adjustmentMatrix({ ...NONE, contrast: 1 })!, [100, 160, 255, 255]),
    ).toEqual([0, 255, 255, 255]);
  });

  it("make greys of black and white and of saturation -1, with Rec. 709 weights", () => {
    const grey = through(
      adjustmentMatrix({ ...NONE, filter: "grayscale" })!,
      [255, 0, 0, 200],
    );
    expect(grey).toEqual([54, 54, 54, 200]); // 0.2126 * 255
    expect(
      through(adjustmentMatrix({ ...NONE, saturation: -1 })!, [255, 0, 0, 200]),
    ).toEqual(grey);
  });

  it("is CSS sepia(1) for sepia", () => {
    const m = adjustmentMatrix({ ...NONE, filter: "sepia" })!;
    expect(m).toEqual([...SEPIA_MATRIX]);
    expect(through(m, [255, 255, 255, 255])).toEqual([255, 255, 239, 255]);
  });

  it("colours the grey in the tint, by the tint's alpha", () => {
    const full = adjustmentMatrix({ ...NONE, tint: "#ff8000" })!;
    expect(through(full, [255, 255, 255, 255])).toEqual([255, 128, 0, 255]);
    expect(through(full, [0, 0, 0, 255])).toEqual([0, 0, 0, 255]);
    // Alpha 0: no change at all.
    expect(adjustmentMatrix({ ...NONE, tint: "#ff800000" })).toBeNull();
  });

  it("composes in order: brightness before contrast", () => {
    const both = adjustmentMatrix({ ...NONE, brightness: 0.25, contrast: -1 })!;
    expect(through(both, [0, 0, 0, 255])).toEqual([128, 128, 128, 255]);
    const a = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    expect(isIdentityMatrix(composeColorMatrix(IDENTITY_MATRIX, IDENTITY_MATRIX))).toBe(
      true,
    );
    expect(composeColorMatrix(a, IDENTITY_MATRIX)).toEqual(a);
  });
});

describe("setting the keys", () => {
  it("sets each key as one undo step, and never changes the asset", () => {
    const t = withImage();
    const writes: [string, unknown][] = [
      ["brightness", 0.3],
      ["contrast", -0.2],
      ["saturation", 0.5],
      ["filter", "grayscale"],
      ["tint", "#FF0000"],
      ["mask", "ellipse"],
      ["maskRadius", 0.25],
    ];
    for (const [key, value] of writes) {
      expect(t.set([t.id], key, value).ok).toBe(true);
      expect(t.undo.undoStack).toHaveLength(2 + writes.findIndex(([k]) => k === key));
    }
    expect(t.data(t.id)).toMatchObject({
      asset: ASSET,
      brightness: 0.3,
      contrast: -0.2,
      saturation: 0.5,
      filter: "grayscale",
      tint: "#FF0000",
      mask: "ellipse",
      maskRadius: 0.25,
    });
    // The same colour in another case is no change.
    expect(t.set([t.id], "tint", "#ff0000").ok).toBe(false);
    t.undo.undo();
    expect(t.model(t.id).maskRadius).toBe(0.1);
  });

  it("refuses values out of range, unknown keys, open shape kinds and unknown kinds", () => {
    const t = withImage();
    for (const [key, value] of [
      ["brightness", 1.5],
      ["contrast", "x"],
      ["filter", "duotone"],
      ["tint", "red"],
      ["mask", "line"],
      ["mask", "future-star"],
      ["maskRadius", 0.8],
      ["asset", ASSET],
      ["crop", null],
    ] as const)
      expect(t.set([t.id], key, value).ok, `${key} ${String(value)}`).toBe(false);
    expect(t.set([t.id], "brightness", 0).ok).toBe(false); // no change
  });

  it("resets the adjustments as one step, keeping mask, crop and opacity", () => {
    const t = withImage();
    t.set([t.id], "brightness", 0.5);
    t.set([t.id], "filter", "sepia");
    t.set([t.id], "tint", "#00ff00");
    t.set([t.id], "mask", "rect");
    t.set([t.id], "opacity", 0.5);
    const before = t.undo.undoStack.length;
    t.must(IMAGE_RESET_ADJUSTMENTS, { ids: [t.id] });
    expect(t.undo.undoStack).toHaveLength(before + 1);
    expect(t.model(t.id)).toMatchObject({
      brightness: 0,
      filter: "none",
      tint: null,
      mask: "rect",
      opacity: 0.5,
      asset: ASSET,
    });
    expect(adjustmentMatrix(t.model(t.id))).toBeNull();
    // Nothing left to reset.
    expect(t.run(IMAGE_RESET_ADJUSTMENTS, { ids: [t.id] }).ok).toBe(false);
  });

  it("offers round and rounded masks and black and white in quick mode, the rest in advanced", () => {
    const quick = imageEditing
      .properties!.filter((f) => f.quick === true)
      .map((f) => f.key);
    expect(quick).toEqual(["filter", "mask"]);
    const options = (key: string) => {
      const control = imageEditing.properties!.find((f) => f.key === key)!.control;
      if (control.kind !== "select") throw new Error("not a select");
      return control.options.filter((o) => o.advanced !== true).map((o) => o.value);
    };
    expect(options("filter")).toEqual(["none", "grayscale"]);
    expect(options("mask")).toEqual([null, "rect", "ellipse"]);
  });

  it("has a label of its own for every closed shape kind", () => {
    for (const language of [en, nb])
      for (const kind of maskKinds(shapeKinds))
        expect(Object.keys(language)).toContain(`mask.${kind.kind}`);
  });
});

describe("two users at once", () => {
  it("keeps the adjustments each one set", () => {
    const a = withImage();
    const b = setup(forkDoc(a.doc, 2), false);
    a.set([a.id], "brightness", 0.4);
    a.set([a.id], "mask", "ellipse");
    b.set([a.id], "contrast", 0.3);
    b.set([a.id], "tint", "#123456");
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    expect(a.model(a.id)).toMatchObject({
      brightness: 0.4,
      contrast: 0.3,
      tint: "#123456",
      mask: "ellipse",
      asset: ASSET,
    });
  });
});

describe("a copy to share", () => {
  it("holds no tint that was reset", () => {
    const t = withImage();
    t.set([t.id], "tint", "#abcdef");
    t.must(IMAGE_RESET_ADJUSTMENTS, { ids: [t.id] });
    expect(JSON.stringify(toSnapshot(t.doc))).not.toContain("abcdef");
    const copy = independentCopy(t.doc, { purge: true });
    expect(String.fromCharCode(...Y.encodeStateAsUpdate(copy))).not.toContain("abcdef");
  });
});

describe("drawing and hitting", () => {
  const box = { id: "e" as ElementId, w: 200, h: 100 };

  it("draws with the matrix, clipped to the mask", () => {
    const m = { ...NONE, asset: ASSET, filter: "grayscale" as const, mask: "ellipse" };
    const ctx = createRecordingDrawContext();
    imageView.draw(m, ctx, box);
    const ops = ctx.calls.map((c) => c.op);
    expect(ops.indexOf("begin-clip")).toBeLessThan(ops.indexOf("image"));
    const image = ctx.calls.find((c) => c.op === "image")!;
    expect(image).toMatchObject({ colorMatrix: adjustmentMatrix(m) });
    // Without adjustments or mask: no matrix and no clip.
    const plain = createRecordingDrawContext();
    imageView.draw({ ...NONE, asset: ASSET }, plain, box);
    expect(plain.calls.some((c) => c.op === "begin-clip")).toBe(false);
    expect(plain.calls.find((c) => c.op === "image")).not.toHaveProperty("colorMatrix");
  });

  it("is hit inside its mask only; a later version's mask as a rectangle", () => {
    const hit = (mask: string | null, x: number, y: number) =>
      imageView.hitTest!({ ...NONE, asset: ASSET, mask }, { x, y }, box, 0.5);
    expect(hit(null, 2, 2)).toBe(true);
    expect(hit("ellipse", 2, 2)).toBe(false);
    expect(hit("ellipse", 100, 50)).toBe(true);
    expect(hit("star-five", 2, 2)).toBe(true);
    expect(hit(null, 250, 50)).toBe(false);
    // Rounded rectangle: a corner is outside the rounding (0.1 of 100 = 10).
    expect(hit("rect", 1, 1)).toBe(false);
    expect(hit("rect", 12, 1)).toBe(true);
  });
});
