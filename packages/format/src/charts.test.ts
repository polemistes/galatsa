// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with charts (docs/adr/0050-charts.md):
// the categories as a shared map of {label, order}, each series a shared map
// with its values in a shared map of its own, and the chart's own keys. The
// format needs nothing new for them: nested shared types are part of it
// (docs/adr/0001, section 3.4).

import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, dataMap, edit, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("charts", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 4);
    const map = (entries: object) => ({ $y: "map", entries });
    addElement(doc, {
      id: "rain",
      type: "galatsa.chart/chart",
      x: 0,
      y: 2000,
      size: { w: 600, h: 360 },
      data: {
        kind: "line",
        categories: map({
          jan: { label: "Januar", order: "a0" },
          feb: { label: "Februar", order: "a1" },
        }),
        series: map({
          osl: map({
            name: "Oslo",
            order: "a0",
            color: null,
            values: map({ jan: 49.1, feb: -0.5 }),
          }),
          bgo: map({
            name: "Bergen",
            order: "a1",
            color: "#dc2626",
            values: map({ jan: 190 }),
          }),
        }),
        title: "Nedbør",
        legend: true,
        stacked: false,
        axisMin: null,
        axisMax: 250,
        gridlines: true,
        valueLabels: false,
        numberFormat: { decimal: ",", group: " ", decimals: 1 },
        style: "body",
        scale: 2,
      } as never,
    });
    edit(doc, () => {
      const series = dataMap(doc, "rain").get("series") as Y.Map<Y.Map<unknown>>;
      (series.get("bgo")!.get("values") as Y.Map<number>).set("feb", 152.25);
    });

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    const data = read.snapshot.elements["rain"]!.data as Record<string, unknown>;
    expect(data["series"]).toEqual(
      map({
        osl: map({
          name: "Oslo",
          order: "a0",
          color: null,
          values: map({ jan: 49.1, feb: -0.5 }),
        }),
        bgo: map({
          name: "Bergen",
          order: "a1",
          color: "#dc2626",
          values: map({ jan: 190, feb: 152.25 }),
        }),
      }),
    );
    expect(data["numberFormat"]).toEqual({ decimal: ",", group: " ", decimals: 1 });
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
