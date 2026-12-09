// SPDX-License-Identifier: GPL-3.0-or-later

// A file under 4 GiB is written byte for byte as before the writer gave a plan
// and knew zip64: the same document, written by the writer as it was
// (writer-before-zip64.fixture.ts, kept verbatim) and by the writer now, gives
// the same bytes. Section 9.1 of docs/adr/0001-document-model-and-file-format.md.

import type { AssetId } from "@galatsa/core";
import {
  buildSampleDocument,
  runScenario,
  scribbleJunk,
  seededBytes,
} from "@galatsa/core/testing";
import { addAsset, setExt, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { planGalatsaFile, writeGalatsaFile, type WriteOptions } from "./file.ts";
import { assetIdOf } from "./hash.ts";
import type { AssetPreview } from "./previews.ts";
import { crc32 } from "./zip.ts";
import { oldWriteGalatsaFile } from "./writer-before-zip64.fixture.ts";

const none = () => undefined;

function same(
  source: Y.Doc | ReturnType<typeof toSnapshot>,
  assets: (id: AssetId) => Uint8Array | undefined,
  options: WriteOptions = {},
  where = "",
): void {
  const before = oldWriteGalatsaFile(source, assets, options);
  const now = writeGalatsaFile(source, assets, options);
  expect(now.warnings, where).toEqual(before.warnings);
  expect(now.bytes.length, where).toBe(before.bytes.length);
  let differs = -1;
  for (let i = 0; i < now.bytes.length && differs < 0; i++)
    if (now.bytes[i] !== before.bytes[i]) differs = i;
  expect(differs, `${where}: the first byte that differs`).toBe(-1);
}

describe("the writer gives the same bytes as before for files under 4 GiB", () => {
  it("files written during random scenarios: whole, without ydoc.bin, for sharing", () => {
    for (let seed = 1; seed <= 6; seed++) {
      runScenario(seed, {
        checkpoint: (doc) => {
          same(doc, none, {}, `seed ${seed}`);
          same(doc, none, { includeYdoc: false }, `seed ${seed}, no ydoc`);
          same(doc, none, { forSharing: true }, `seed ${seed}, shared`);
        },
      });
    }
  }, 60_000);

  it("documents a peer scribbled in, and snapshots without a Y.Doc", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const doc = buildSampleDocument(new Y.Doc(), seed);
      scribbleJunk(doc, seed);
      same(doc, none, {}, `seed ${seed}`);
      same(toSnapshot(doc), none, {}, `seed ${seed}, snapshot`);
    }
  });

  it("a presentation with assets, reduced versions and a thumbnail", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 3);
    const fill = seededBytes(77);
    const random = (length: number) => {
      const out = new Uint8Array(length);
      fill(out);
      return out;
    };
    const image = random(30_000);
    const video = random(200_000);
    const font = random(5_000);
    const ids = {
      image: await assetIdOf(image),
      video: await assetIdOf(video),
      font: await assetIdOf(font),
    };
    const bytes = new Map([
      [ids.image, image],
      [ids.video, video],
      [ids.font, font],
    ]);
    addAsset(doc, ids.image, {
      mediaType: "image/png",
      byteLength: image.length,
      width: 4000,
      height: 3000,
    });
    addAsset(doc, ids.video, { mediaType: "video/webm", byteLength: video.length });
    addAsset(doc, ids.font, { mediaType: "font/woff2", byteLength: font.length });
    const element = Object.keys(toSnapshot(doc).elements)[0]!;
    setExt(doc, element, "test.image", ids.image);
    setExt(doc, element, "test.video", ids.video);
    setExt(doc, element, "test.font", ids.font);
    const previews: AssetPreview[] = [
      { width: 256, height: 192, mediaType: "image/webp", bytes: random(900) },
      { width: 1024, height: 768, mediaType: "image/webp", bytes: random(9_000) },
    ];
    const options: WriteOptions = {
      generator: "Galatsa test",
      thumbnail: random(2_000),
      previews: (id) => (id === ids.image ? previews : undefined),
    };
    const source = (id: AssetId) => bytes.get(id);
    same(doc, source, options, "whole");
    same(doc, source, { ...options, forSharing: true }, "shared");
    same(doc, source, { ...options, previewsKept: "none" }, "no previews");
    // An asset whose bytes are missing is left out, as before.
    same(doc, (id) => (id === ids.video ? undefined : bytes.get(id)), options, "missing");

    // The plan holds the assets by id, size and CRC-32, and the same bytes
    // around them.
    const { plan } = planGalatsaFile(
      doc,
      (id) => {
        const data = bytes.get(id);
        return data && { size: data.length, crc32: crc32(data) };
      },
      options,
    );
    const assets = plan.parts.filter((part) => part.kind === "asset");
    expect(assets.map((part) => part.id)).toEqual(Object.values(ids).sort());
    for (const part of assets) {
      expect(part.size).toBe(bytes.get(part.id)!.length);
      expect(part.crc32).toBe(crc32(bytes.get(part.id)!));
    }
  });
});
