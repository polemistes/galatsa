// SPDX-License-Identifier: GPL-3.0-or-later

// The user's own guides as data (docs/adr/0060): the reader is total, two
// copies that add, move and remove guides at once end alike without losing
// the other's, and a removed guide leaves nothing in a copy for sharing.
// (Saving and opening: packages/format/src/ruler-guides.test.ts.)

import { FRAME_TYPE, type ElementId } from "@galatsa/core";
import { addElement, initDocument, toSnapshot } from "@galatsa/core/ydoc";
import { readGalatsaFile, writeGalatsaFile } from "@galatsa/format";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  GUIDE_PREFIX,
  guidesOf,
  readGuide,
  readGuides,
  removeGuide,
  storedAt,
  writeGuide,
} from "./ruler-guides.ts";

/** A small random generator, the same for every run. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Any JSON value at all, or something that is not JSON. */
function anyValue(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * 14);
  switch (pick) {
    case 0:
      return null;
    case 1:
      return next() < 0.5;
    case 2:
      return (next() - 0.5) * 1e6;
    case 3:
      return [NaN, Infinity, -Infinity, -0, 1.5, -1][Math.floor(next() * 6)];
    case 4:
      return ["x", "y", "z", "", "X"][Math.floor(next() * 5)];
    case 5:
      return depth > 2 ? [] : [anyValue(next, depth + 1), anyValue(next, depth + 1)];
    case 6:
      return undefined;
    case 7:
      return { axis: anyValue(next, depth + 1), at: anyValue(next, depth + 1) };
    case 8:
      return { axis: next() < 0.5 ? "x" : "y", at: next() * 3 - 1 };
    case 9:
      return { axis: "x", at: "0.5" };
    case 10:
      return Object.create(null) as object;
    case 11:
      return { $y: "map", entries: { axis: "x", at: 0.5 } };
    case 12:
      return depth > 2
        ? {}
        : { axis: "y", at: 0.25, more: anyValue(next, depth + 1), __proto__: null };
    default:
      return { axis: "y", at: next() };
  }
}

function frame(doc: Y.Doc, id: ElementId, w = 800, h = 400): ElementId {
  return addElement(doc, {
    id,
    type: FRAME_TYPE,
    parent: null,
    x: 100,
    y: 100,
    size: { w, h },
    data: {},
  });
}

describe("guides as data", () => {
  it("are read by a total reader: anything stored gives guides or nothing, never an error", () => {
    const next = random(13);
    for (let i = 0; i < 5000; i++) {
      const value = anyValue(next);
      for (const inFrame of [true, false]) {
        const guide = readGuide(value, inFrame);
        if (guide === null) continue;
        expect(["x", "y"]).toContain(guide.axis);
        expect(Number.isFinite(guide.at)).toBe(true);
        if (inFrame) expect(guide.at >= 0 && guide.at <= 1).toBe(true);
      }
      const keys = ["core.guides.a1", "core.guides.", "core.guides.__proto__", "x", ""];
      const entries = keys.map((k) => [k, anyValue(next)] as const);
      const guides = readGuides(entries, next() < 0.5);
      for (const g of guides) expect(g.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    }
  });

  it("keep a frame's guides as shares of it, within it, and the canvas's in its units", () => {
    const doc = new Y.Doc();
    initDocument(doc);
    const f = frame(doc, "f1");
    expect(storedAt(doc, f, "x", 200)).toBe(0.25);
    expect(storedAt(doc, f, "y", 100)).toBe(0.25);
    expect(storedAt(doc, f, "y", 900)).toBe(1);
    expect(storedAt(doc, f, "x", -5)).toBe(0);
    expect(storedAt(doc, null, "x", -12345.5)).toBe(-12345.5);
    expect(storedAt(doc, null, "x", NaN)).toBeNull();
  });

  it("from two copies changed at once are merged without losing either's", () => {
    const next = random(7);
    for (let round = 0; round < 40; round++) {
      const a = new Y.Doc();
      initDocument(a);
      frame(a, "f1");
      const b = new Y.Doc();
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
      // What both start from: three guides in the frame, two on the canvas.
      for (const space of ["f1", null] as const)
        for (const id of space === null ? ["r1", "r2"] : ["g1", "g2", "g3"])
          writeGuide(a, space, id, { axis: next() < 0.5 ? "x" : "y", at: next() });
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
      // Each copy adds its own, moves some, removes some, at once.
      const expected = new Map<string, number | null>();
      const change = (doc: Y.Doc, who: string): void => {
        for (const space of ["f1", null] as const) {
          const own = `${who}${space ?? "root"}`;
          const at = next();
          writeGuide(doc, space, own, { axis: "x", at });
          expected.set(`${space}:${own}`, at);
        }
      };
      change(a, "a");
      change(b, "b");
      // a moves g1 and removes r1; b moves g2 and removes g3: different guides.
      writeGuide(a, "f1", "g1", { axis: "y", at: 0.5 });
      removeGuide(a, null, "r1");
      writeGuide(b, "f1", "g2", { axis: "x", at: 0.75 });
      removeGuide(b, "f1", "g3");
      Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
      for (const space of ["f1", null] as const)
        expect(guidesOf(a, space)).toEqual(guidesOf(b, space));
      const inFrame = new Map(guidesOf(a, "f1").map((g) => [g.id, g]));
      const onCanvas = new Map(guidesOf(a, null).map((g) => [g.id, g]));
      expect(inFrame.get("af1")?.at).toBe(expected.get("f1:af1"));
      expect(inFrame.get("bf1")?.at).toBe(expected.get("f1:bf1"));
      expect(onCanvas.get("aroot")?.at).toBe(expected.get("null:aroot"));
      expect(onCanvas.get("broot")?.at).toBe(expected.get("null:broot"));
      expect(inFrame.get("g1")).toEqual({ id: "g1", axis: "y", at: 0.5 });
      expect(inFrame.get("g2")).toEqual({ id: "g2", axis: "x", at: 0.75 });
      expect(inFrame.has("g3")).toBe(false);
      expect(onCanvas.has("r1")).toBe(false);
      expect(onCanvas.has("r2")).toBe(true);
    }
  });

  it("removed leave nothing in a copy for sharing", async () => {
    const doc = new Y.Doc();
    initDocument(doc);
    frame(doc, "f1");
    writeGuide(doc, "f1", "keep", { axis: "x", at: 0.5 });
    writeGuide(doc, "f1", "gone", { axis: "y", at: 0.25 });
    writeGuide(doc, null, "rootgone", { axis: "y", at: 42 });
    removeGuide(doc, "f1", "gone");
    removeGuide(doc, null, "rootgone");
    const shared = await readGalatsaFile(
      writeGalatsaFile(doc, () => undefined, { forSharing: true }).bytes,
    );
    const text = JSON.stringify(shared.snapshot);
    expect(text).not.toContain("gone");
    expect(shared.snapshot.elements["f1"]!.ext[`${GUIDE_PREFIX}keep`]).toEqual({
      axis: "x",
      at: 0.5,
    });
    expect(
      Object.keys(toSnapshot(doc).settings).filter((k) => k.startsWith(GUIDE_PREFIX)),
    ).toEqual([]);
  });
});
