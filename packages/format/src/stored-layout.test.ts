// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with the line breaking stored with a
// text (docs/adr/0032-same-text-everywhere.md): a text box's `layout` is
// plain JSON in its data (a key, a height, and lines of numbers), read back
// as it was written, also in a file for sharing; the format needs nothing new
// for it (docs/adr/0001).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, dataMap, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

/** A stored layout as the renderer writes it (stored-layout.ts). */
const LAYOUT = {
  for: "0f1e2d3c4b5a6978695a4b3c2d1e",
  h: 3600,
  lines: [
    [0, 0, 988, 0, 4521.35, 4800, 1200.5],
    [24, 1200, 2188, 0, 3000],
    [41, 2400, 3388, 1500, 1000, 1920, 2210.04],
  ],
};

describe("line breaking stored with a text", () => {
  it("is read back as it was saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 2);
    addElement(doc, {
      id: "words",
      type: "galatsa.text/text",
      x: 0,
      y: 0,
      size: { w: 240, h: 86.4 },
      data: {
        text: {
          $y: "text",
          delta: [
            { insert: "Første linje og " },
            { insert: "fet", attributes: { bold: true } },
            { insert: "\nAndre\n" },
          ],
        },
        style: "body",
        scale: 1,
        layout: LAYOUT,
      },
    });
    // Plain JSON in the shared document, not shared types.
    expect(dataMap(doc, "words").get("layout")).toEqual(LAYOUT);

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["words"]!.data["layout"]).toEqual(LAYOUT);
    expect(read.mergeIdentityKept).toBe(true);
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));

    // A file for sharing keeps it: it is part of what the text looks like.
    const shared = await readGalatsaFile(
      writeFile(doc, () => undefined, { forSharing: true }).bytes,
    );
    expect(shared.snapshot.elements["words"]!.data["layout"]).toEqual(LAYOUT);
  });

  it("is a text box without it where there is none, as in files from before", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 1);
    addElement(doc, {
      id: "plain",
      type: "galatsa.text/text",
      x: 0,
      y: 0,
      size: { w: 240, h: 28.8 },
      data: { text: { $y: "text", delta: [{ insert: "Hei\n" }] } },
    });
    const read = await readGalatsaFile(writeFile(doc, () => undefined).bytes);
    expect(read.snapshot.elements["plain"]!.data["layout"]).toBeUndefined();
  });
});
