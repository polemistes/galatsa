// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with lines fastened to elements
// (docs/adr/0063): the keys `fromEl`, `toEl` (ids, listed in `refs`),
// `fromAt` and `toAt` ([u, v] or null) in a shape's data, and a right-angle
// line's `start`, `route` and `mid`. Plain JSON data values and `refs` are
// part of the format already (docs/adr/0001, sections 3.4 and 3.5).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";

describe("lines fastened to elements", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    for (const id of ["a", "b"])
      addElement(doc, {
        id,
        type: "galatsa.shape/shape",
        x: id === "a" ? 0 : 400,
        y: 0,
        size: { w: 100, h: 60 },
        data: { kind: "rect" },
      });
    addElement(doc, {
      id: "l",
      type: "galatsa.shape/shape",
      x: 100,
      y: 30,
      size: { w: 300, h: 0 },
      refs: ["a", "b"],
      data: { kind: "arrow", fromEl: "a", fromAt: null, toEl: "b", toAt: [0, 0.5] },
    });
    addElement(doc, {
      id: "e",
      type: "galatsa.shape/shape",
      x: 50,
      y: 60,
      size: { w: 400, h: 200 },
      refs: ["a"],
      data: {
        kind: "elbow",
        start: [1, 0],
        route: "vh",
        mid: 0.25,
        fromEl: "a",
        fromAt: [0.5, 1],
        toEl: null,
        toAt: null,
      },
    });
    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["l"]!.refs).toEqual(["a", "b"]);
    expect(read.snapshot.elements["l"]!.data["toAt"]).toEqual([0, 0.5]);
    expect(read.snapshot.elements["e"]!.data["start"]).toEqual([1, 0]);
    const again = new Y.Doc();
    Y.applyUpdate(again, Y.encodeStateAsUpdate(doc));
    const second = await readGalatsaFile(writeFile(again, () => undefined).bytes);
    expect(second.snapshot).toEqual(read.snapshot);
  });
});
