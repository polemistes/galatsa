// SPDX-License-Identifier: GPL-3.0-or-later

// Save and open keep the user's own guides (docs/adr/0060): a frame's guides
// are keys "core.guides.<id>" in its `ext`, the canvas's are document
// settings under the same keys. The format needs nothing new for them.

import { FRAME_TYPE } from "@galatsa/core";
import { buildSampleDocument } from "@galatsa/core/testing";
import { addElement, setExt, setSetting, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, writeGalatsaFile } from "./file.ts";

describe("the user's own guides", () => {
  it("are read back as they were saved, in frames and on the canvas", async () => {
    const doc = buildSampleDocument(new Y.Doc(), 2);
    const frame = addElement(doc, {
      id: "guided",
      type: FRAME_TYPE,
      x: -3e12,
      y: 2 ** 40,
      size: { w: 1920, h: 1080 },
      data: {},
    });
    setExt(doc, frame, "core.guides.g1", { axis: "x", at: 0.5 });
    setExt(doc, frame, "core.guides.g2", { axis: "y", at: 1 / 3 });
    setSetting(doc, "core.guides.r1", { axis: "y", at: -1234.5678 });
    const read = await readGalatsaFile(writeGalatsaFile(doc, () => undefined).bytes);
    expect(read.snapshot).toEqual(toSnapshot(doc));
    expect(read.snapshot.elements["guided"]!.ext["core.guides.g2"]).toEqual({
      axis: "y",
      at: 1 / 3,
    });
    expect(read.snapshot.settings["core.guides.r1"]).toEqual({
      axis: "y",
      at: -1234.5678,
    });
  });
});
