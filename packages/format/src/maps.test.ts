// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with maps
// (docs/adr/0073-the-map-element.md): the view as one value, the layers, areas,
// disputed areas and names as shared maps, and the map's own piece of the map
// data as an asset. Once the view has another, the old one is no longer in the
// file that is saved.

import type { AssetId } from "@galatsa/core";
import { buildSampleDocument } from "@galatsa/core/testing";
import { addAsset, addElement, dataMap, edit, toSnapshot } from "@galatsa/core/ydoc";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

const stored = (text: string): { id: AssetId; bytes: Uint8Array<ArrayBuffer> } => {
  const bytes = new TextEncoder().encode(text);
  return {
    id: `sha256-${createHash("sha256").update(bytes).digest("hex")}`,
    bytes,
  };
};

describe("maps", () => {
  it("are read back as they were saved, with the data of the view they show and no other", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const [first, second] = [stored("GMC1 one"), stored("GMC1 two")];
    const bytesOf = (id: AssetId) =>
      [first, second].find((asset) => asset.id === id)?.bytes;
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
    addElement(doc, {
      id: "caucasus",
      type: "galatsa.map/map",
      x: 0,
      y: 0,
      size: { w: 1920, h: 1080 },
      data: {
        view,
        cut: { asset: first.id, for: "v1" },
        layers: map({ "sea/fill": "#bcd9ea", "roads/on": false }),
        areas: map({ "c:GEO": { fill: "palette:3" } }),
        disputed: map({ "d:abkhazia": "marked" }),
        names: map({ "p:1/move": [0.5, 0] }),
        language: "nb",
        recognition: "c:NOR",
      } as never,
    });
    const names = async (bytes: Uint8Array): Promise<string[]> =>
      [...readZip(bytes).keys()].filter((name) => name.startsWith("assets/"));

    const saved = writeFile(doc, bytesOf).bytes;
    const read = await readGalatsaFile(saved);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(await names(saved)).toEqual([`assets/${first.id}`]);
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, bytesOf).bytes);
    expect(again.get("document.json")).toEqual(readZip(saved).get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(readZip(saved).get("ydoc.bin"));

    edit(doc, () => {
      const data = dataMap(doc, "caucasus");
      data.set("view", { ...view, id: "v2", center: [10, 60] });
      data.set("cut", { asset: second.id, for: "v2" });
      (data.get("layers") as Y.Map<unknown>).delete("roads/on");
    });
    for (const options of [{}, { forSharing: true }]) {
      const later = writeFile(doc, bytesOf, options).bytes;
      expect(await names(later)).toEqual([`assets/${second.id}`]);
      expect(
        (await readGalatsaFile(later)).snapshot.elements["caucasus"]!.data,
      ).toMatchObject({
        view: { id: "v2" },
        cut: { asset: second.id, for: "v2" },
        layers: map({ "sea/fill": "#bcd9ea" }),
      });
    }
  });
});
