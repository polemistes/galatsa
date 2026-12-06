// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with free shapes (docs/adr/0053):
// a shape's points are one JSON value under the data key `nodes`, runs of
// points with optional handles, as fractions of the box. The format needs
// nothing new for them: plain JSON data values are part of it
// (docs/adr/0001, section 3.4).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";

const NODES = [
  {
    closed: true,
    points: [
      { x: 0, y: 1, out: { x: 0, y: 0.25 } },
      { x: 0.5, y: 0, in: { x: 0.125, y: 0 }, out: { x: 0.875, y: 0 } },
      { x: 1, y: 1, in: { x: 1, y: 0.25 } },
    ],
  },
  {
    closed: false,
    points: [
      { x: 0.1, y: 0.9 },
      { x: 0.9, y: 0.9 },
    ],
  },
  {
    closed: true,
    role: "mark",
    points: [
      { x: 0, y: 0 },
      { x: 0.05, y: 0 },
      { x: 0, y: 0.05 },
    ],
  },
];

describe("free shapes", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    addElement(doc, {
      id: "drop",
      type: "galatsa.shape/shape",
      x: 10,
      y: 3000,
      size: { w: 240, h: 180 },
      rot: 0.25,
      data: {
        kind: "path",
        fill: "#93c5fd",
        stroke: "#1e3a8a",
        strokeWidth: 3,
        cornerRadius: 0,
        opacity: 1,
        nodes: NODES,
        join: "miter",
        cap: "butt",
      },
    });
    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["drop"]!.data["nodes"]).toEqual(NODES);
    // Opened and saved again, the same file content.
    const again = new Y.Doc();
    Y.applyUpdate(again, Y.encodeStateAsUpdate(doc));
    const second = await readGalatsaFile(writeFile(again, () => undefined).bytes);
    expect(second.snapshot).toEqual(read.snapshot);
  });
});
