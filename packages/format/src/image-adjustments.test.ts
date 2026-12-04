// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with an image's adjustments and mask
// (docs/adr/0051-image-adjustments-and-masks.md): plain keys in the image's
// data next to its asset, crop and opacity. The asset is not touched.

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("image adjustments and masks", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const data = {
      asset: `sha256-${"cd".repeat(32)}`,
      crop: { x: 10, y: 20, w: 300, h: 200 },
      opacity: 0.75,
      brightness: 0.25,
      contrast: -0.5,
      saturation: 1,
      filter: "sepia",
      tint: "#3366ccb0",
      mask: "ellipse",
      maskRadius: 0.2,
    };
    addElement(doc, {
      id: "photo",
      type: "galatsa.image/image",
      x: 0,
      y: 2000,
      size: { w: 600, h: 400 },
      data: data as never,
    });
    // A mask of a later version's kind and a filter it has, kept as they are.
    addElement(doc, {
      id: "later",
      type: "galatsa.image/image",
      x: 700,
      y: 2000,
      size: { w: 300, h: 300 },
      data: { asset: data.asset, mask: "star-five", filter: "duotone" } as never,
    });

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["photo"]!.data).toEqual(data);
    expect(read.snapshot.elements["later"]!.data).toMatchObject({
      mask: "star-five",
      filter: "duotone",
    });
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
