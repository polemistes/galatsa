// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with videos and sounds
// (docs/adr/0064): each refers to its file by the asset id under `asset`,
// with the trim as one plain value, and the file itself is carried as an
// asset of the presentation (docs/adr/0001, section 8). The format needs
// nothing new for them.

import { buildSampleDocument } from "@galatsa/core/testing";
import { addAsset, addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { assetIdOf } from "./hash.ts";

describe("videos and sounds", () => {
  it("are read back as they were saved, with their files, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const video = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
    const sound = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0]);
    const videoId = await assetIdOf(video);
    const soundId = await assetIdOf(sound);
    const idOf = (b: Uint8Array) => (b === video ? videoId : soundId);
    const files = new Map([
      [idOf(video), video],
      [idOf(sound), sound],
    ]);
    addAsset(doc, idOf(video), {
      mediaType: "video/webm",
      byteLength: video.length,
      width: 1920,
      height: 1080,
      name: "film.webm",
    });
    addAsset(doc, idOf(sound), { mediaType: "audio/mpeg", byteLength: sound.length });
    addElement(doc, {
      id: "film",
      type: "galatsa.media/video",
      x: 10,
      y: 3000,
      size: { w: 480, h: 270 },
      data: {
        asset: idOf(video),
        trim: { start: 1.25, end: 9.5 },
        play: "click",
        loop: true,
        volume: 0.75,
        poster: 2.5,
      },
    });
    addElement(doc, {
      id: "tone",
      type: "galatsa.media/audio",
      x: 600,
      y: 3000,
      size: { w: 64, h: 64 },
      data: { asset: idOf(sound), trim: { start: 0, end: null } },
    });
    const bytes = writeFile(doc, (id) => files.get(id)).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["film"]!.data["trim"]).toEqual({
      start: 1.25,
      end: 9.5,
    });
    expect(read.snapshot.elements["tone"]!.data["trim"]).toEqual({ start: 0, end: null });
    expect(read.assets.get(idOf(video))).toEqual(video);
    expect(read.assets.get(idOf(sound))).toEqual(sound);
    const again = new Y.Doc();
    Y.applyUpdate(again, Y.encodeStateAsUpdate(doc));
    const second = await readGalatsaFile(writeFile(again, (id) => files.get(id)).bytes);
    expect(second.snapshot).toEqual(read.snapshot);
  });
});
