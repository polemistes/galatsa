// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with a text box's least height
// (docs/adr/0052-text-toolbar-and-drawn-boxes.md): a plain key in the text's
// data, next to its shared text.

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("a text box's least height", () => {
  it("is read back as it was saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    addElement(doc, {
      id: "drawn",
      type: "galatsa.text/text",
      x: 0,
      y: 2000,
      size: { w: 400, h: 300 },
      data: {
        text: { $y: "text", delta: [{ insert: "Drawn\n" }] },
        style: "body",
        scale: 1,
        minHeight: 300,
      },
    });
    // One that follows its text again: the key taken off is saved as it is.
    addElement(doc, {
      id: "free",
      type: "galatsa.text/text",
      x: 500,
      y: 2000,
      size: { w: 400, h: 28.8 },
      data: {
        text: { $y: "text", delta: [{ insert: "Free\n" }] },
        minHeight: null,
      },
    });

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["drawn"]!.data["minHeight"]).toBe(300);
    expect(read.snapshot.elements["free"]!.data["minHeight"]).toBeNull();
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
