// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with colours that follow the
// palette, pattern fills and dashed outlines (docs/adr/0059): a colour of
// the palette is a string ("palette:<n>") wherever a colour is, a pattern is
// a fill's JSON value and a kind of line a word in the data. The format
// needs nothing new for them: data and settings are plain JSON
// (docs/adr/0001).

import { FRAME_TYPE } from "@galatsa/core";
import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, setSetting, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("colours of the palette, patterns and dashed lines", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 2);
    setSetting(doc, "core.palette.2", "#0e7490");
    setSetting(doc, "core.background", "palette:1");
    const hatch = {
      kind: "pattern",
      pattern: "hatch",
      color: "palette:2",
      background: null,
      scale: 6,
      angle: 45,
    };
    addElement(doc, {
      id: "striped",
      type: "galatsa.shape/shape",
      x: 10,
      y: 20,
      size: { w: 30, h: 40 },
      data: {
        kind: "rect",
        fill: {
          kind: "pattern",
          pattern: "stripes",
          color: "#ff0000",
          background: "palette:0/80",
          scale: 12,
          angle: 0,
        },
        stroke: "palette:6",
        strokeWidth: 3,
        strokeDash: "dot",
      },
    });
    addElement(doc, {
      id: "framed",
      type: FRAME_TYPE,
      x: 100,
      y: 0,
      size: { w: 160, h: 90 },
      data: { style: "rect", fill: hatch, stroke: "palette:3", strokeDash: "dash" },
    });

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.settings["core.background"]).toBe("palette:1");
    expect(read.snapshot.elements["striped"]!.data).toMatchObject({
      stroke: "palette:6",
      strokeDash: "dot",
      fill: { kind: "pattern", background: "palette:0/80" },
    });
    expect(read.snapshot.elements["framed"]!.data["fill"]).toEqual(hatch);
    expect(read.snapshot.elements["framed"]!.data["strokeDash"]).toBe("dash");
    expect(read.mergeIdentityKept).toBe(true);
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
