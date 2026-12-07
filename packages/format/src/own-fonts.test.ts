// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open keep the presentation's own fonts (docs/adr/0058): a font is
// document settings, its name and the asset id of each face's file, and its
// files are assets, so they travel in the file as images do. A removed font's
// settings are null; its files are then referenced by nothing, and no file
// carries them. The format needs nothing new for them.

import { buildSampleDocument } from "@galatsa/core/testing";
import { addAsset, addElement, setSetting, toSnapshot } from "@galatsa/core/ydoc";
import type { AssetId } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { assetIdOf } from "./hash.ts";

// Not a real font: the format does not read the files' bytes.
const REGULAR = new Uint8Array([0, 1, 0, 0, 0, 1, 2, 3]);
const BOLD = new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 4, 5, 6, 7]);

async function withFont(): Promise<{
  doc: Y.Doc;
  assets: Map<AssetId, Uint8Array>;
  regular: AssetId;
  bold: AssetId;
}> {
  const doc = buildSampleDocument(new Y.Doc(), 2);
  const regular = await assetIdOf(REGULAR);
  const bold = await assetIdOf(BOLD);
  addAsset(doc, regular, { mediaType: "font/ttf", byteLength: REGULAR.length });
  addAsset(doc, bold, { mediaType: "font/otf", byteLength: BOLD.length });
  setSetting(doc, "galatsa.text.font.fab12cd34ef.name", "Galatsa Boxes");
  setSetting(doc, "galatsa.text.font.fab12cd34ef.face.400", regular);
  setSetting(doc, "galatsa.text.font.fab12cd34ef.face.700", bold);
  setSetting(doc, "galatsa.text.style.body.fontFamily", "font:fab12cd34ef");
  addElement(doc, {
    id: "words",
    type: "galatsa.text/text",
    x: 0,
    y: 0,
    size: { w: 300, h: 40 },
    data: {
      text: { $y: "text", delta: [{ insert: "In a font of its own\n" }] },
      fontFamily: "font:fab12cd34ef",
    },
  });
  const assets = new Map<AssetId, Uint8Array>([
    [regular, REGULAR],
    [bold, BOLD],
  ]);
  return { doc, assets, regular, bold };
}

describe("the presentation's own fonts", () => {
  it("are read back with their files, as they were saved", async () => {
    const { doc, assets, regular, bold } = await withFont();
    const read = await readGalatsaFile(writeFile(doc, (id) => assets.get(id)).bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.settings["galatsa.text.font.fab12cd34ef.name"]).toBe(
      "Galatsa Boxes",
    );
    expect(read.snapshot.settings["galatsa.text.font.fab12cd34ef.face.700"]).toBe(bold);
    expect(read.snapshot.elements["words"]!.data["fontFamily"]).toBe("font:fab12cd34ef");
    expect(read.assets.get(regular)).toEqual(REGULAR);
    expect(read.assets.get(bold)).toEqual(BOLD);
    expect(read.snapshot.assets[regular]!.mediaType).toBe("font/ttf");
  });

  it("removed, leave their files out, and the text still names the font", async () => {
    const { doc, assets, regular, bold } = await withFont();
    for (const key of ["name", "face.400", "face.700"])
      setSetting(doc, `galatsa.text.font.fab12cd34ef.${key}`, null);
    // Nothing refers to the files now (unlike a deleted image's, whose
    // element is kept for undo), so no file carries them; undo in the open
    // presentation has them from its store of files.
    const kept = await readGalatsaFile(writeFile(doc, (id) => assets.get(id)).bytes);
    expect(kept.assets.has(regular)).toBe(false);
    const shared = await readGalatsaFile(
      writeFile(doc, (id) => assets.get(id), { forSharing: true }).bytes,
    );
    expect(shared.assets.has(regular)).toBe(false);
    expect(shared.assets.has(bold)).toBe(false);
    expect(shared.snapshot.assets[regular]).toBeUndefined();
    expect(shared.snapshot.elements["words"]!.data["fontFamily"]).toBe(
      "font:fab12cd34ef",
    );
  });
});
