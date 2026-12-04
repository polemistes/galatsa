// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with tables (docs/adr/0048-tables.md):
// rows and columns as shared maps of {order, size}, cells as shared rich
// text in a shared map, the format and the stored line breaking as shared
// maps, the merged cells as a shared map of corners (docs/adr/0049), and
// the table's own keys. The format needs nothing new for them:
// nested shared types are part of it (docs/adr/0001, section 3.4).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, dataMap, edit, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("tables", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    addElement(doc, {
      id: "prices",
      type: "galatsa.table/table",
      x: 0,
      y: 2000,
      size: { w: 600, h: 120 },
      data: {
        rows: {
          $y: "map",
          entries: { ra: { order: "a0", size: 0 }, rb: { order: "a1", size: 40 } },
        },
        cols: {
          $y: "map",
          entries: { ca: { order: "a0", size: 1 }, cb: { order: "a0V", size: 2.5 } },
        },
        cells: {
          $y: "map",
          entries: {
            "ra:ca": { $y: "text", delta: [{ insert: "Blåbær\n" }] },
            "ra:cb": { $y: "text", delta: [{ insert: "kr 49\n" }] },
            "rb:ca": { $y: "text", delta: [{ insert: "\n" }] },
            "rb:cb": { $y: "text", delta: [{ insert: "\n" }] },
          },
        },
        format: {
          $y: "map",
          entries: {
            "ra:ca/fill": "#fef3c7",
            "c:cb/align": "right",
            "r:rb/valign": "middle",
          },
        },
        layout: { $y: "map", entries: { "ra:ca": { v: 1, lines: [0] } } },
        style: "body",
        scale: 2,
        headerRow: true,
        border: { color: "#1e293b", width: 1.5 },
        fill: null,
        merges: {
          $y: "map",
          entries: { m1: { r0: "ra", c0: "ca", r1: "rb", c1: "ca" } },
        },
      },
    });
    edit(doc, () => {
      const cells = dataMap(doc, "prices").get("cells") as Y.Map<Y.Text>;
      cells.get("ra:cb")!.format(0, 2, { bold: true });
    });

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    const data = read.snapshot.elements["prices"]!.data as Record<string, unknown>;
    expect(data["cells"]).toEqual({
      $y: "map",
      entries: {
        "ra:ca": { $y: "text", delta: [{ insert: "Blåbær\n" }] },
        "ra:cb": {
          $y: "text",
          delta: [{ insert: "kr", attributes: { bold: true } }, { insert: " 49\n" }],
        },
        "rb:ca": { $y: "text", delta: [{ insert: "\n" }] },
        "rb:cb": { $y: "text", delta: [{ insert: "\n" }] },
      },
    });
    expect(data["merges"]).toEqual({
      $y: "map",
      entries: { m1: { r0: "ra", c0: "ca", r1: "rb", c1: "ca" } },
    });
    expect(read.mergeIdentityKept).toBe(true);
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
