// SPDX-License-Identifier: GPL-3.0-or-later

// Slides that follow an element (docs/adr/0001, section 6.2): one that
// follows a group deleted with its members keeps showing its last area, and
// becomes a free area in an export for sharing and in an imported copy, as a
// slide on any other deleted element does; an element of no size is shown as
// a square, not at the largest zoom.

import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { purgeSnapshot } from "../model/purge.ts";
import { Resolver } from "../model/resolve.ts";
import { POINT_REGION, stopRegion } from "../model/route.ts";
import { GROUP_TYPE } from "../model/types.ts";
import { importCopy } from "./document-ops.ts";
import * as ops from "./ops.ts";
import { toSnapshot, yLookup } from "./snapshot.ts";

function base(): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = 7;
  ops.initDocument(doc, { id: "d" });
  return doc;
}

const SHAPE = "test.shapes/box";

/** A group of two boxes, (0, 0) 50 x 50 and (200, 100) 50 x 50, and a slide that follows it. */
function groupSlide() {
  const doc = base();
  const group = ops.addElement(doc, { type: GROUP_TYPE, x: 0, y: 0 });
  for (const [x, y] of [
    [0, 0],
    [200, 100],
  ] as const)
    ops.addElement(doc, { type: SHAPE, parent: group, x, y, size: { w: 50, h: 50 } });
  const stop = ops.addStop(doc, {
    view: { kind: "element", element: group, padding: 0 },
    name: "Group",
    notes: [{ insert: "kept" }],
  });
  const route = ops.addRoute(doc);
  ops.insertRouteEntry(doc, route, stop);
  return { doc, group, stop, route };
}

const AREA = { x: 0, y: 0, w: 250, h: 150 };

describe("a slide that follows a group deleted with its members", () => {
  it("keeps showing the group's last area", () => {
    const { doc, group, stop } = groupSlide();
    const region = () => stopRegion(toSnapshot(doc), new Resolver(yLookup(doc)), stop);
    expect(region()).toEqual({ space: null, rect: AREA });
    ops.deleteElements(doc, [group]);
    expect(region()).toEqual({ space: null, rect: AREA });
  });

  it("becomes a free area of that place in an export for sharing, keeping its name and notes", () => {
    const { doc, group, stop, route } = groupSlide();
    ops.deleteElements(doc, [group]);
    const shared = purgeSnapshot(toSnapshot(doc));
    expect(shared.stops[stop]).toMatchObject({
      name: "Group",
      view: { kind: "rect", space: null, ...AREA },
    });
    expect(shared.stops[stop]!.notes.delta).toEqual([{ insert: "kept" }]);
    expect(Object.values(shared.routes[route]!.entries).map((e) => e.stop)).toEqual([
      stop,
    ]);
  });

  it("becomes a free area in an imported copy, pointing at nothing of the old document", () => {
    const { doc, group } = groupSlide();
    ops.deleteElements(doc, [group]);
    const target = base();
    importCopy(target, toSnapshot(doc));
    const stops = Object.values(toSnapshot(target).stops);
    expect(stops).toHaveLength(1);
    expect(stops[0]!.view).toEqual({ kind: "rect", space: null, ...AREA });
  });
});

describe("an element of no size", () => {
  it("is shown as a square about it, not at the largest zoom", () => {
    const doc = base();
    const dot = ops.addElement(doc, {
      type: SHAPE,
      x: 400,
      y: 300,
      size: { w: 0, h: 0 },
    });
    const line = ops.addElement(doc, { type: SHAPE, x: 0, y: 0, size: { w: 300, h: 0 } });
    const a = ops.addStop(doc, { view: { kind: "element", element: dot, padding: 0.1 } });
    const b = ops.addStop(doc, { view: { kind: "element", element: line, padding: 0 } });
    const r = new Resolver(yLookup(doc));
    const snapshot = toSnapshot(doc);
    expect(stopRegion(snapshot, r, a)!.rect).toEqual({
      x: 400 - POINT_REGION / 2,
      y: 300 - POINT_REGION / 2,
      w: POINT_REGION,
      h: POINT_REGION,
    });
    // A line has a length: it is shown as it is.
    expect(stopRegion(snapshot, r, b)!.rect).toEqual({ x: 0, y: 0, w: 300, h: 0 });
  });
});
