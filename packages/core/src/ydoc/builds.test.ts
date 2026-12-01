// SPDX-License-Identifier: GPL-3.0-or-later

// The builds of a stop: the elements it shows one at a time, kept on the stop
// as a map with order keys so that concurrent changes merge (section 6.4 of
// docs/adr/0001-document-model-and-file-format.md).

import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { copyFragment } from "../model/fragment.ts";
import { purgeSnapshot } from "../model/purge.ts";
import { buildsAt, hiddenAt, stopBuilds } from "../model/route.ts";
import { pasteFragment, tidyUp } from "./document-ops.ts";
import * as ops from "./ops.ts";
import { fromSnapshot, stopsAndRoutesOf, toSnapshot } from "./snapshot.ts";
import { forkDoc, syncDocs } from "./sync.ts";
import { createUndoManager, trackWork } from "./track.ts";

const SHAPE = "galatsa.shapes/shape";
const VIEW = { kind: "rect", space: null, x: 0, y: 0, w: 100, h: 100 } as const;

function base(): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = 7;
  ops.initDocument(doc, { id: "d" });
  for (const id of ["A", "B", "C", "D"])
    ops.addElement(doc, { id, type: SHAPE, x: 0, y: 0, size: { w: 5, h: 5 } });
  return doc;
}

const builds = (doc: Y.Doc, stop: string): string[] =>
  stopBuilds(stopsAndRoutesOf(doc).stops[stop]!);

describe("the builds of a stop", () => {
  it("are kept in the order they were added, moved and taken out", () => {
    const doc = base();
    const stop = ops.addStop(doc, { view: VIEW });
    expect(builds(doc, stop)).toEqual([]);
    ops.setBuild(doc, stop, "B");
    ops.setBuild(doc, stop, "A");
    ops.setBuild(doc, stop, "C");
    expect(builds(doc, stop)).toEqual(["B", "A", "C"]);
    // At a place among the others; one that is there already is moved.
    ops.setBuild(doc, stop, "D", { index: 1 });
    expect(builds(doc, stop)).toEqual(["B", "D", "A", "C"]);
    ops.setBuild(doc, stop, "C", { index: 0 });
    expect(builds(doc, stop)).toEqual(["C", "B", "D", "A"]);
    ops.setBuild(doc, stop, "C");
    expect(builds(doc, stop)).toEqual(["B", "D", "A", "C"]);
    ops.removeBuild(doc, stop, "D");
    ops.removeBuild(doc, stop, "D");
    expect(builds(doc, stop)).toEqual(["B", "A", "C"]);
    expect(() => ops.setBuild(doc, stop, "not an id!")).toThrow();
    expect(() => ops.setBuild(doc, "missing", "A")).toThrow();
  });

  it("keep a build's hints when it is moved", () => {
    const doc = base();
    const stop = ops.addStop(doc, { view: VIEW });
    ops.setBuild(doc, stop, "A", { ext: { "x.effect": "rise" } });
    ops.setBuild(doc, stop, "B");
    ops.setBuild(doc, stop, "A");
    expect(builds(doc, stop)).toEqual(["B", "A"]);
    expect(toSnapshot(doc).stops[stop]!.builds["A"]!.ext).toEqual({ "x.effect": "rise" });
  });

  it("merge when two users change them at once", () => {
    const a = base();
    trackWork(a);
    const stop = ops.addStop(a, { view: VIEW });
    ops.setBuild(a, stop, "A");
    ops.setBuild(a, stop, "B");
    const b = forkDoc(a, 99);
    trackWork(b);
    // Each adds one, and both move the same one: both additions are kept, and
    // the one that was moved is there once.
    ops.setBuild(a, stop, "C");
    ops.setBuild(b, stop, "D");
    ops.setBuild(a, stop, "A");
    ops.setBuild(b, stop, "A", { index: 1 });
    syncDocs(a, b);
    expect(builds(a, stop)).toEqual(builds(b, stop));
    expect([...builds(a, stop)].sort()).toEqual(["A", "B", "C", "D"]);
    // One takes a build out while the other moves it: it stays.
    ops.removeBuild(a, stop, "B");
    ops.setBuild(b, stop, "B");
    syncDocs(a, b);
    expect(builds(a, stop)).toEqual(builds(b, stop));
    expect(builds(a, stop)).toContain("B");
  });

  it("are undone and redone as one step each", () => {
    const doc = base();
    trackWork(doc);
    const stop = ops.addStop(doc, { view: VIEW });
    const undo = createUndoManager(doc, { captureTimeout: 0 });
    ops.setBuild(doc, stop, "A");
    ops.setBuild(doc, stop, "B");
    ops.setBuild(doc, stop, "B", { index: 0 });
    expect(builds(doc, stop)).toEqual(["B", "A"]);
    undo.undo();
    expect(builds(doc, stop)).toEqual(["A", "B"]);
    undo.undo();
    expect(builds(doc, stop)).toEqual(["A"]);
    undo.redo();
    undo.redo();
    expect(builds(doc, stop)).toEqual(["B", "A"]);
    ops.removeBuild(doc, stop, "A");
    undo.undo();
    expect(builds(doc, stop)).toEqual(["B", "A"]);
  });

  it("are the same after the document is written and read again", () => {
    const doc = base();
    const stop = ops.addStop(doc, { view: VIEW });
    const plain = ops.addStop(doc, { view: VIEW });
    ops.setBuild(doc, stop, "B", { ext: { "x.effect": "rise" } });
    ops.setBuild(doc, stop, "A");
    const snapshot = toSnapshot(doc);
    expect(snapshot.stops[plain]!.builds).toEqual({});
    const again = toSnapshot(fromSnapshot(snapshot));
    expect(again.stops).toEqual(snapshot.stops);
    expect(stopBuilds(again.stops[stop]!)).toEqual(["B", "A"]);
  });

  it("read as none where the key is missing, and say what is wrong with one that is not a build", () => {
    const doc = base();
    const stop = ops.addStop(doc, { view: VIEW });
    doc.transact(() => {
      const record = doc.getMap("stops").get(stop) as Y.Map<unknown>;
      record.delete("builds");
    });
    expect(toSnapshot(doc).stops[stop]!.builds).toEqual({});
    // Adding one makes the map again.
    ops.setBuild(doc, stop, "A");
    expect(builds(doc, stop)).toEqual(["A"]);
    doc.transact(() => {
      const record = doc.getMap("stops").get(stop) as Y.Map<unknown>;
      (record.get("builds") as Y.Map<unknown>).set("B", { order: 5 });
      (record.get("builds") as Y.Map<unknown>).set("not an id!", { order: "a0" });
    });
    expect(Object.keys(toSnapshot(doc).stops[stop]!.builds).sort()).toEqual(["A", "B"]);
  });

  it("follow their elements into a copy, and lose those that are not copied", () => {
    const doc = base();
    const stop = ops.addStop(doc, { id: "T", view: VIEW });
    ops.setBuild(doc, stop, "B");
    ops.setBuild(doc, stop, "A");
    ops.setBuild(doc, stop, "C");
    const fragment = copyFragment(toSnapshot(doc), ["A", "B"], [stop]);
    const target = base();
    const { ids } = pasteFragment(target, fragment, { parent: null, dx: 0, dy: 0 });
    const pasted = toSnapshot(target).stops[ids.get("T")!]!;
    expect(stopBuilds(pasted)).toEqual([ids.get("B"), ids.get("A")]);
  });

  it("lose elements that tidy up deletes for good", () => {
    const doc = base();
    trackWork(doc);
    const stop = ops.addStop(doc, { view: VIEW });
    ops.setBuild(doc, stop, "A");
    ops.setBuild(doc, stop, "B");
    ops.deleteElements(doc, ["A"]);
    // Removed, the element is still a build of the stop: restoring it brings
    // it back where it was.
    expect(builds(doc, stop)).toEqual(["A", "B"]);
    expect(stopBuilds(purgeSnapshot(toSnapshot(doc)).stops[stop]!)).toEqual(["B"]);
    tidyUp(doc);
    expect(builds(doc, stop)).toEqual(["B"]);
  });
});

describe("builds along a route", () => {
  it("hide their elements until they are shown, one press at a time", () => {
    const doc = base();
    const s1 = ops.addStop(doc, { view: VIEW });
    const s2 = ops.addStop(doc, { view: VIEW });
    const s3 = ops.addStop(doc, { view: VIEW });
    const route = ops.addRoute(doc);
    for (const stop of [s1, s2, s3, s2]) ops.insertRouteEntry(doc, route, stop);
    ops.setBuild(doc, s2, "A");
    ops.setBuild(doc, s2, "B");
    ops.setBuild(doc, s3, "B");
    ops.setBuild(doc, s3, "C");
    const sr = stopsAndRoutesOf(doc);
    const at = (i: number, built?: number) => [...hiddenAt(sr, route, i, built)].sort();
    expect(at(-1)).toEqual(["A", "B", "C"]);
    expect(at(0)).toEqual(["A", "B", "C"]);
    expect(buildsAt(sr, route, 0)).toEqual([]);
    expect(buildsAt(sr, route, 1)).toEqual(["A", "B"]);
    expect(at(1, 0)).toEqual(["A", "B", "C"]);
    expect(at(1, 1)).toEqual(["B", "C"]);
    expect(at(1, 2)).toEqual(["C"]);
    // All of them by default: what the route leaves the stop with.
    expect(at(1)).toEqual(["C"]);
    // An element is played where the route first shows it.
    expect(buildsAt(sr, route, 2)).toEqual(["C"]);
    expect(at(2, 0)).toEqual(["C"]);
    expect(at(2)).toEqual([]);
    // Not again at a later visit of the same stop.
    expect(buildsAt(sr, route, 3)).toEqual([]);
    expect(at(3, 0)).toEqual([]);
    expect(buildsAt(sr, route, 4)).toEqual([]);
    expect(buildsAt(sr, route, -1)).toEqual([]);
  });

  it("add up with what stops show and hide on arrival", () => {
    const doc = base();
    const s1 = ops.addStop(doc, { view: VIEW });
    const s2 = ops.addStop(doc, { view: VIEW });
    const s3 = ops.addStop(doc, { view: VIEW });
    const route = ops.addRoute(doc);
    for (const stop of [s1, s2, s3]) ops.insertRouteEntry(doc, route, stop);
    // A is hidden on arrival at the first stop and built at the second; B is
    // shown on arrival at the second, so there is nothing left to build; C is
    // built at the second and hidden again at the third.
    ops.setVisibility(doc, s1, "A", "hide");
    ops.setVisibility(doc, s2, "B", "show");
    ops.setVisibility(doc, s3, "C", "hide");
    for (const element of ["A", "B", "C"]) ops.setBuild(doc, s2, element);
    const sr = stopsAndRoutesOf(doc);
    const at = (i: number, built?: number) => [...hiddenAt(sr, route, i, built)].sort();
    expect(at(-1)).toEqual(["B", "C"]);
    expect(at(0)).toEqual(["A", "B", "C"]);
    expect(buildsAt(sr, route, 1)).toEqual(["A", "C"]);
    expect(at(1, 0)).toEqual(["A", "C"]);
    expect(at(1, 1)).toEqual(["C"]);
    expect(at(1)).toEqual([]);
    expect(at(2)).toEqual(["C"]);
  });
});
