// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with frame styles (docs/adr/0022):
// each style, a fill (a colour and a gradient), an outline and its width,
// and clipping, in a frame's data. The format needs nothing new for them:
// data is plain JSON (docs/adr/0001).

import { FRAME_STYLES, FRAME_TYPE } from "@galatsa/core";
import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("frame styles", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 3);
    FRAME_STYLES.forEach((style, i) =>
      addElement(doc, {
        id: `styled-${style}`,
        type: FRAME_TYPE,
        x: 2000 + 200 * i,
        y: 0,
        size: { w: 160, h: 90 },
        data: {
          style,
          clip: i % 2 === 0,
          fill: i === 2 ? { kind: "radial", from: "#fef9c3", to: "#38bdf8" } : "#fef3c7",
          stroke: i === 3 ? null : "#1e3a8a",
          strokeWidth: 0.125 * (i + 1),
        },
      }),
    );

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["styled-ellipse"]!.data).toEqual({
      style: "ellipse",
      clip: true,
      fill: { kind: "radial", from: "#fef9c3", to: "#38bdf8" },
      stroke: "#1e3a8a",
      strokeWidth: 0.375,
    });
    expect(read.mergeIdentityKept).toBe(true);
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
