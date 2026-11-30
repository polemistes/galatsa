// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open give the same document with the values of colours and the
// canvas's background (docs/adr/0021): the background and the palette as
// document settings, a gradient as a shape's and a frame's fill, and an
// image marked as a background in its `ext`. The format needs nothing new
// for them: settings, data and `ext` are plain JSON (docs/adr/0001).

import { FRAME_TYPE } from "@galatsa/core";
import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, setExt, setSetting, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile as writeFile } from "./file.ts";
import { readZip } from "./zip.ts";

describe("colours and the canvas's background", () => {
  it("are read back as they were saved, and saved again the same", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 2);
    setSetting(doc, "core.background", {
      kind: "linear",
      from: "#0f172a",
      to: "#38bdf8",
      angle: 135,
    });
    setSetting(doc, "core.palette", [
      "#1e293b",
      "#ffffff",
      "#2563eb",
      "#16a34a",
      "#facc15",
      "#f97316",
      "#dc2626",
      "#123456",
    ]);
    addElement(doc, {
      id: "round",
      type: "galatsa.shape/shape",
      x: 10,
      y: 20,
      size: { w: 30, h: 40 },
      data: { kind: "ellipse", fill: { kind: "radial", from: "#ffffff", to: "#2563eb" } },
    });
    addElement(doc, {
      id: "framed",
      type: FRAME_TYPE,
      x: 100,
      y: 0,
      size: { w: 160, h: 90 },
      data: { fill: { kind: "linear", from: "#000000", to: "#ffffff", angle: 0 } },
    });
    addElement(doc, {
      id: "backdrop",
      type: "galatsa.image/image",
      parent: "framed",
      x: 0,
      y: 0,
      size: { w: 160, h: 90 },
      data: {},
    });
    setExt(doc, "backdrop", "core.background", true);

    const bytes = writeFile(doc, () => undefined).bytes;
    const read = await readGalatsaFile(bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.settings["core.background"]).toEqual({
      kind: "linear",
      from: "#0f172a",
      to: "#38bdf8",
      angle: 135,
    });
    expect((read.snapshot.settings["core.palette"] as string[])[7]).toBe("#123456");
    expect(read.snapshot.elements["round"]!.data["fill"]).toEqual({
      kind: "radial",
      from: "#ffffff",
      to: "#2563eb",
    });
    expect(read.snapshot.elements["backdrop"]!.ext["core.background"]).toBe(true);
    expect(read.mergeIdentityKept).toBe(true);
    // Saving what was read gives the same document.json and the same Yjs state.
    const again = readZip(writeFile(read.doc, () => undefined).bytes);
    const first = readZip(bytes);
    expect(again.get("document.json")).toEqual(first.get("document.json"));
    expect(again.get("ydoc.bin")).toEqual(first.get("ydoc.bin"));
  });
});
