// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with maps
// (docs/adr/0073-the-map-element.md): the view as one value, the layers, areas,
// disputed areas and names as shared maps, and the map's own piece of the map
// data as an asset. Once the view has another, the old one is no longer in the
// file that is saved.

import type { AssetId } from "@galatsa/core";
import { buildSampleDocument } from "@galatsa/core/testing";
import { addAsset, addElement, dataMap, edit, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { assetIdOf } from "./hash.ts";
import { fromUtf8, utf8 } from "./json.ts";
import { readZip } from "./zip.ts";

const stored = async (text: string): Promise<{ id: AssetId; bytes: Uint8Array }> => {
  const bytes = utf8(text);
  return { id: await assetIdOf(bytes), bytes };
};

describe("maps", () => {
  it("are read back as they were saved, with the data of the view they show and no other", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const [first, second] = [await stored("GMC1 one"), await stored("GMC1 two")];
    const [relief, heights] = [await stored("PNG relief"), await stored("GMC1 bands")];
    const bytesOf = (id: AssetId) =>
      [first, second, relief, heights].find((asset) => asset.id === id)?.bytes;
    const map = (entries: object) => ({ $y: "map", entries });
    const view = {
      id: "v1",
      projection: "equal-area",
      auto: true,
      center: [44, 41.8],
      turn: 0,
      parallels: null,
      width: 0.157,
      offset: [0, 0.01],
    };
    for (const { id, bytes } of [first, second])
      addAsset(doc, id, {
        mediaType: "application/vnd.galatsa.map-cut",
        byteLength: bytes.length,
      });
    addAsset(doc, relief.id, {
      mediaType: "application/vnd.galatsa.map-relief+png",
      byteLength: relief.bytes.length,
      width: 1079,
      height: 607,
    });
    addAsset(doc, heights.id, {
      mediaType: "application/vnd.galatsa.map-cut",
      byteLength: heights.bytes.length,
    });
    addElement(doc, {
      id: "caucasus",
      type: "galatsa.map/map",
      x: 0,
      y: 0,
      size: { w: 1920, h: 1080 },
      data: {
        view,
        cut: { asset: first.id, for: "v1", aspect: 0.5625, language: "de" },
        relief: { asset: relief.id, for: "v1", aspect: 0.5625 },
        heights: { asset: heights.id, for: "v1", aspect: 0.5625 },
        layers: map({ "sea/fill": "#bcd9ea", "roads/on": false, "heights/on": true }),
        areas: map({ "c:GEO": { fill: "palette:3" } }),
        disputed: map({ "d:abkhazia": "marked" }),
        names: map({
          "p:1/move": [0.5, 0],
          "p:2/hide": true,
          "c:GEO/text": "Hemmelig navn",
        }),
        language: "de",
        recognition: "c:NOR",
      } as never,
    });
    const names = async (bytes: Uint8Array): Promise<string[]> =>
      [...readZip(bytes).keys()].filter((name) => name.startsWith("assets/"));

    const saved = writeFile(doc, bytesOf).bytes;
    const read = await readGalatsaFile(saved);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect((await names(saved)).sort()).toEqual(
      [first, relief, heights].map(({ id }) => `assets/${id}`).sort(),
    );
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, bytesOf).bytes);
    expect(again.get("document.json")).toEqual(readZip(saved).get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(readZip(saved).get("ydoc.bin"));

    edit(doc, () => {
      const data = dataMap(doc, "caucasus");
      data.set("view", { ...view, id: "v2", center: [10, 60] });
      data.set("cut", { asset: second.id, for: "v2" });
      (data.get("layers") as Y.Map<unknown>).delete("roads/on");
      (data.get("names") as Y.Map<unknown>).delete("c:GEO/text");
      // The relief and the height colours were turned off: they are gone from the file.
      (data.get("layers") as Y.Map<unknown>).set("relief/on", false);
      (data.get("layers") as Y.Map<unknown>).delete("heights/on");
      data.set("relief", null);
      data.set("heights", null);
    });
    for (const options of [{}, { forSharing: true }]) {
      const later = writeFile(doc, bytesOf, options).bytes;
      expect(await names(later)).toEqual([`assets/${second.id}`]);
      expect(
        (await readGalatsaFile(later)).snapshot.elements["caucasus"]!.data,
      ).toMatchObject({
        view: { id: "v2" },
        cut: { asset: second.id, for: "v2" },
        layers: map({ "sea/fill": "#bcd9ea", "relief/on": false }),
        names: map({ "p:1/move": [0.5, 0], "p:2/hide": true }),
        language: "de",
      });
      // A name that was taken back is in no part of the file, not in its history either.
      if ("forSharing" in options)
        for (const part of readZip(later).values())
          expect(fromUtf8(part)).not.toContain("Hemmelig");
    }
  });
});
