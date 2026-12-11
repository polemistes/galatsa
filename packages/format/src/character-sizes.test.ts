// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with characters of a size of their
// own (docs/adr/0070-character-sizes.md): the attribute `size` of shared
// text, a factor of the paragraph's size, kept as it is; the format needs
// nothing new for it (docs/adr/0001). A file for sharing has no sized
// characters that were deleted.

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, dataMap, edit, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { fromUtf8 } from "./json.ts";
import { readZip } from "./zip.ts";

function sample(): Y.Doc {
  const doc = buildSampleDocument(new Y.Doc(), 2);
  addElement(doc, {
    id: "words",
    type: "galatsa.text/text",
    x: 0,
    y: 0,
    size: { w: 600, h: 120 },
    data: {
      text: { $y: "text", delta: [{ insert: "A heading\nSmall and gone words\n" }] },
      style: "body",
      scale: 1,
    },
  });
  edit(doc, () => {
    const text = dataMap(doc, "words").get("text") as Y.Text;
    text.format(9, 1, { style: "title" });
    text.format(2, 7, { size: 1.5 });
    text.format(10, 5, { size: 0.5 });
    text.format(20, 4, { size: 3 });
  });
  return doc;
}

describe("characters with a size of their own", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = sample();
    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.mergeIdentityKept).toBe(true);
    expect(read.snapshot.elements["words"]!.data["text"]).toEqual({
      $y: "text",
      delta: [
        { insert: "A " },
        { insert: "heading", attributes: { size: 1.5 } },
        { insert: "\n", attributes: { style: "title" } },
        { insert: "Small", attributes: { size: 0.5 } },
        { insert: " and " },
        { insert: "gone", attributes: { size: 3 } },
        { insert: " words\n" },
      ],
    });
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });

  it("deleted, are not in a file for sharing", async () => {
    const doc = sample();
    edit(doc, () => (dataMap(doc, "words").get("text") as Y.Text).delete(19, 5));
    const bytes = writeFile(doc, () => undefined, { forSharing: true }).bytes;
    const shared = await readGalatsaFile(bytes);
    const text = shared.snapshot.elements["words"]!.data["text"];
    expect(text).toEqual({
      $y: "text",
      delta: [
        { insert: "A " },
        { insert: "heading", attributes: { size: 1.5 } },
        { insert: "\n", attributes: { style: "title" } },
        { insert: "Small", attributes: { size: 0.5 } },
        { insert: " and words\n" },
      ],
    });
    // Nothing of what was deleted is in the file at all.
    const files = readZip(bytes);
    for (const [, content] of files) expect(fromUtf8(content)).not.toContain("gone");
    expect(JSON.stringify(text)).not.toContain('"size":3');
  });
});
