// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with maps
// (docs/adr/0073-the-map-element.md): the view as one value, the layers, areas,
// disputed areas and names as shared maps, and the map's own piece of the map
// data as an asset. Once the view has another, the old one is no longer in the
// file that is saved.

import type { AssetId } from "@galatsa/core";
import { buildSampleDocument } from "@galatsa/core/testing";
import {
  addAsset,
  addElement,
  dataMap,
  deleteElements,
  edit,
  setExt,
  toSnapshot,
} from "@galatsa/core/ydoc";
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

  it("have places, and what lies on them has its place on Earth, and none of what was taken away", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const text = (name: string) => ({ $y: "text", delta: [{ insert: `${name}\n` }] });
    const PIN = "galatsa.map.pin";
    const place = (id: string, name: string, at: [number, number]) =>
      addElement(doc, {
        id,
        type: "galatsa.map/place",
        x: 10,
        y: 20,
        size: { w: 18, h: 18 },
        ext: { [PIN]: { at } },
        data: {
          symbol: "star",
          image: null,
          hold: 0.025,
          color: "#b91c1c",
          textColor: "#112233",
          outline: "#ffffff",
          side: "nw",
          move: [0.5, -1],
          text: text(name),
          style: "body",
          scale: 0.75,
        } as never,
      });
    place("hill", "Slaget ved elva", [44.123456789, 41.5]);
    place("camp", "Hemmelig leir", [12.3456789, 9.87654321]);
    const shape = (id: string, pin: object) =>
      addElement(doc, {
        id,
        type: "galatsa.shape/shape",
        x: 0,
        y: 0,
        size: { w: 10, h: 10 },
        ext: { [PIN]: pin as never },
        data: { kind: "rect" },
      });
    const runs = [
      [
        [1, 2],
        [3, 4, null, null, 5, 6],
      ],
    ];
    const ends = [
      [77.7, 7],
      [8, 9],
    ];
    shape("area", { runs });
    shape("line", { ends });
    shape("title", { off: true });
    const saved = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(saved);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["area"]!.ext).toEqual({ [PIN]: { runs } });
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    expect(again.get("ydoc.bin")).toEqual(readZip(saved).get("ydoc.bin"));

    deleteElements(doc, ["camp"]);
    setExt(doc, "line", PIN, { off: true });
    const shared = writeFile(doc, () => undefined, { forSharing: true }).bytes;
    const { elements } = (await readGalatsaFile(shared)).snapshot;
    expect(elements["hill"]!.ext).toEqual({ [PIN]: { at: [44.123456789, 41.5] } });
    expect(elements["line"]!.ext).toEqual({ [PIN]: { off: true } });
    // Neither its name nor where it was, nor where the line was before.
    for (const part of readZip(shared).values())
      for (const gone of ["Hemmelig", "12.3456789", "77.7"])
        expect(fromUtf8(part)).not.toContain(gone);
  });

  it("have areas with a name, whose many points are one list, and none of what was taken away", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const PIN = "galatsa.map.pin";
    const count = 100;
    const nodes = Array.from({ length: 2 * count }, (_, i) => ((i * 37) % 101) / 101);
    const ring = Array.from({ length: 2 * count }, (_, i) => ((i * 53) % 80) + 0.0036);
    addElement(doc, {
      id: "realm",
      type: "galatsa.shape/shape",
      name: "Norge og Danmark",
      x: -100,
      y: 20,
      size: { w: 1800, h: 900 },
      ext: {
        [PIN]: {
          runs: [
            ring,
            [
              [1.5, 2.5],
              [3.5, 4.5],
              [5.5, 7.5],
            ],
          ],
          closed: true,
        },
      },
      data: {
        kind: "path",
        nodes: [{ closed: true, points: nodes }],
        text: { $y: "text", delta: [{ insert: "Hemmelig rike\n" }] },
        textStyle: "body",
        textScale: 1.5,
        textColor: "#112233",
        textOutline: null,
        later: { of: "another version" },
      } as never,
    });
    const saved = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(saved);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    expect(again.get("ydoc.bin")).toEqual(readZip(saved).get("ydoc.bin"));

    edit(doc, () => {
      const text = dataMap(doc, "realm").get("text") as Y.Text;
      text.delete(0, "Hemmelig".length);
    });
    setExt(doc, "realm", PIN, { runs: [ring], closed: true });
    const shared = writeFile(doc, () => undefined, { forSharing: true }).bytes;
    const { elements } = (await readGalatsaFile(shared)).snapshot;
    expect(elements["realm"]!.ext).toEqual({ [PIN]: { runs: [ring], closed: true } });
    for (const part of readZip(shared).values())
      for (const gone of ["Hemmelig", "5.5,7.5"])
        expect(fromUtf8(part)).not.toContain(gone);
  });
});
