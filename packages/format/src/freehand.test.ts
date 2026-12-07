// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with strokes drawn by hand
// (docs/adr/0062): a stroke is an element of its own, its points one JSON
// value (a flat list of x, y and pressure) under the data key `points`. The
// format needs nothing new for them: plain JSON data values are part of it
// (docs/adr/0001, section 3.4).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";

const POINTS = [0.01, 0.5, 0.25, 0.333333, 0.123456, 0.5, 0.75, 0.9, 0.875, 0.99, 0.2, 1];

describe("strokes drawn by hand", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    for (const [id, kind, color] of [
      ["pen", "pen", "#1e293b"],
      ["mark", "highlight", "palette:3"],
    ] as const)
      addElement(doc, {
        id,
        type: "galatsa.freehand/stroke",
        x: 10,
        y: 3000,
        size: { w: 240, h: 180 },
        rot: 0.25,
        data: { points: POINTS, color, width: 3.5, kind, smoothing: 0.5 },
      });
    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["pen"]!.data["points"]).toEqual(POINTS);
    expect(read.snapshot.elements["mark"]!.data["color"]).toBe("palette:3");
    const again = new Y.Doc();
    Y.applyUpdate(again, Y.encodeStateAsUpdate(doc));
    const second = await readGalatsaFile(writeFile(again, () => undefined).bytes);
    expect(second.snapshot).toEqual(read.snapshot);
  });
});
