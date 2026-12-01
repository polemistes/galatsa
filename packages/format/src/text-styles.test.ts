// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with the text styles (docs/adr/0023):
// the styles as document settings, one per style and key, and text boxes
// with a style, a scale, keys of their own over the style, and characters
// that are not bold in a bold style. The format needs nothing new for them:
// settings and data are plain JSON and shared text (docs/adr/0001).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, dataMap, edit, setSetting, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("text styles", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 2);
    setSetting(doc, "galatsa.text.style.title.fontSize", 80);
    setSetting(doc, "galatsa.text.style.title.color", "#b91c1c");
    setSetting(doc, "galatsa.text.style.subtitle.italic", true);
    setSetting(doc, "galatsa.text.style.body.fontFamily", "serif");
    addElement(doc, {
      id: "heading",
      type: "galatsa.text/text",
      x: 0,
      y: 0,
      size: { w: 600, h: 96 },
      data: {
        text: { $y: "text", delta: [{ insert: "A big word\n" }] },
        style: "title",
        scale: 0.5,
        color: "#00ff00",
        align: null,
      },
    });
    edit(doc, () => {
      const text = dataMap(doc, "heading").get("text") as Y.Text;
      text.format(6, 4, { bold: false });
    });

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.settings["galatsa.text.style.title.fontSize"]).toBe(80);
    expect(read.snapshot.settings["galatsa.text.style.subtitle.italic"]).toBe(true);
    const data = read.snapshot.elements["heading"]!.data;
    expect(data["style"]).toBe("title");
    expect(data["scale"]).toBe(0.5);
    expect(data["color"]).toBe("#00ff00");
    expect(data["align"]).toBeNull();
    expect(data["text"]).toEqual({
      $y: "text",
      delta: [
        { insert: "A big " },
        { insert: "word", attributes: { bold: false } },
        { insert: "\n" },
      ],
    });
    expect(read.mergeIdentityKept).toBe(true);
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
