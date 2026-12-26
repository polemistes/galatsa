// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with curved arrows and front lines
// (docs/adr/0076): one open run of points under the data key `nodes`, and
// plain numbers and names besides. The format needs nothing new for them:
// plain JSON data values are part of it (docs/adr/0001, section 3.4).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";

const NODES = [
  {
    closed: false,
    points: [
      { x: 0, y: 1, out: { x: 0.28, y: -1 / 3 } },
      { x: 0.5, y: 0.1 },
      { x: 1, y: 1, in: { x: 0.72, y: -1 / 3 } },
    ],
  },
];

describe("curved arrows and front lines", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const place = { type: "galatsa.shape/shape", x: 10, y: 3000 };
    const style = { stroke: "palette:2", strokeWidth: 20, opacity: 0.5, nodes: NODES };
    addElement(doc, {
      id: "march",
      ...place,
      size: { w: 240, h: 180 },
      refs: ["line"],
      data: {
        kind: "sweep",
        ...style,
        tipLength: 1.6,
        tipWidth: 2.2,
        taper: 0.7,
        fromEl: null,
        fromAt: null,
        toEl: "line",
        toAt: [0, 0.5],
      },
    });
    addElement(doc, {
      id: "line",
      ...place,
      // A straight front, level: its box is 0 high.
      size: { w: 240, h: 0 },
      data: {
        kind: "front",
        ...style,
        tooth: "round",
        toothSize: 5,
        toothGap: 0.25,
        toothSide: -1,
      },
    });
    const read = await readGalatsaFile(writeFile(doc, () => undefined).bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["march"]!.data["nodes"]).toEqual(NODES);
    expect(read.snapshot.elements["line"]!.data["toothSide"]).toBe(-1);
    // Opened and saved again, the same file content.
    const again = new Y.Doc();
    Y.applyUpdate(again, Y.encodeStateAsUpdate(doc));
    const second = await readGalatsaFile(writeFile(again, () => undefined).bytes);
    expect(second.snapshot).toEqual(read.snapshot);
  });
});
