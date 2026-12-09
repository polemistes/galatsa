// SPDX-License-Identifier: GPL-3.0-or-later

// The copy to share: smaller copies of images under new ids, every reference
// changed, the natural size kept; the originals at full quality; a file that
// reads back with the copy's assets.

import type { AssetId, DocumentSnapshot } from "@galatsa/core";
import { addAsset, addElement, initDocument, toSnapshot } from "@galatsa/core/ydoc";
import type { ExportAssets } from "@galatsa/extension-api/editing";
import { readGalatsaFile, writeGalatsaFile } from "@galatsa/format";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { assetIdOf, chosenQuality, hasMedia, shareCopy } from "./index.ts";

const PHOTO = new Uint8Array(4000).fill(7);
const ICON = new Uint8Array([9, 9, 9]);

async function presentation(): Promise<{
  snapshot: DocumentSnapshot;
  photo: AssetId;
  icon: AssetId;
}> {
  const doc = new Y.Doc();
  initDocument(doc, { title: "Talk" });
  const photo = await assetIdOf(PHOTO);
  const icon = await assetIdOf(ICON);
  addAsset(doc, photo, {
    mediaType: "image/jpeg",
    byteLength: PHOTO.length,
    width: 3000,
    height: 2000,
    name: "holiday.jpg",
  });
  addAsset(doc, icon, {
    mediaType: "image/svg+xml",
    byteLength: ICON.length,
    width: 16,
    height: 16,
  });
  addElement(doc, {
    type: "galatsa.image/image",
    x: 0,
    y: 0,
    size: { w: 300, h: 200 },
    data: { asset: photo, crop: { x: 100, y: 100, w: 2000, h: 1500 }, opacity: 1 },
  });
  addElement(doc, {
    type: "galatsa.image/image",
    x: 400,
    y: 0,
    size: { w: 16, h: 16 },
    data: { asset: icon, crop: null, opacity: 1 },
  });
  return { snapshot: toSnapshot(doc), photo, icon };
}

const SMALLER = new Uint8Array(500).fill(3);

function assets(): ExportAssets {
  return {
    get: async (id) =>
      new Blob([id.endsWith((await assetIdOf(PHOTO)).slice(-8)) ? PHOTO : ICON]),
    reduced: async (_id, info, level) =>
      info.mediaType === "image/svg+xml"
        ? undefined
        : {
            bytes: SMALLER,
            mediaType: "image/webp",
            width: level === "small" ? 1280 : 2560,
            height: level === "small" ? 853 : 1707,
          },
  };
}

describe("a copy to share", () => {
  it("replaces images by smaller copies under new ids, keeping the natural size", async () => {
    const { snapshot, photo, icon } = await presentation();
    const copy = await shareCopy(snapshot, assets(), "optimized");
    const smaller = await assetIdOf(SMALLER);
    expect(copy.reduced).toBe(1);
    expect(Object.keys(copy.snapshot.assets).sort()).toEqual([icon, smaller].sort());
    expect(copy.snapshot.assets[smaller]).toEqual({
      mediaType: "image/webp",
      byteLength: SMALLER.length,
      width: 3000,
      height: 2000,
      name: "holiday.webp",
    });
    const json = JSON.stringify(copy.snapshot);
    expect(json).not.toContain(photo);
    const image = Object.values(copy.snapshot.elements).find(
      (e) => (e.data as { asset: string }).asset === smaller,
    );
    // The crop, in the original's pixels, is as it was.
    expect((image!.data as { crop: unknown }).crop).toEqual({
      x: 100,
      y: 100,
      w: 2000,
      h: 1500,
    });
    expect(copy.assets.get(smaller)).toBe(SMALLER);
    expect(copy.assets.get(icon)).toEqual(ICON);
    // The document given is not changed.
    expect(Object.keys(snapshot.assets)).toContain(photo);
  });

  it("keeps the originals at full quality, and where the host makes no copies", async () => {
    const { snapshot, photo } = await presentation();
    const full = await shareCopy(snapshot, assets(), "full");
    expect(full.reduced).toBe(0);
    expect(full.assets.get(photo)).toEqual(PHOTO);
    const { reduced: _none, ...plain } = assets();
    const none = await shareCopy(snapshot, plain, "small");
    expect(none.assets.get(photo)).toEqual(PHOTO);
  });

  it("writes a file that reads back with the copy's assets", async () => {
    const { snapshot } = await presentation();
    const copy = await shareCopy(snapshot, assets(), "small");
    const file = writeGalatsaFile(copy.snapshot, (id) => copy.assets.get(id), {
      forSharing: true,
    });
    const read = await readGalatsaFile(file.bytes);
    expect(read.snapshot.title).toBe("Talk");
    const ids = Object.keys(read.snapshot.assets);
    expect(ids).toContain(await assetIdOf(SMALLER));
    expect(read.assets.get((await assetIdOf(SMALLER)) as AssetId)).toEqual(SMALLER);
  });

  it("reads the chosen quality, optimised by default", () => {
    expect(chosenQuality({ images: "small" })).toBe("small");
    expect(chosenQuality({ images: "full" })).toBe("full");
    expect(chosenQuality({})).toBe("optimized");
  });
});

describe("video and sound in a copy to share", () => {
  it("are told to go at full size: only images are made smaller", () => {
    const image = { mediaType: "image/png" };
    expect(hasMedia({ assets: { a: image } })).toBe(false);
    expect(hasMedia({ assets: { a: image, b: { mediaType: "video/mp4" } } })).toBe(true);
    expect(hasMedia({ assets: { b: { mediaType: "audio/ogg" } } })).toBe(true);
  });
});
