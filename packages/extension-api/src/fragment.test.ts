// SPDX-License-Identifier: GPL-3.0-or-later

// Fragments with frames, groups and routes (buildFragment, since 1.32): what
// an importer that makes slides (a PDF's pages) or groups (an SVG's shapes)
// builds, pasted into a document; and many elements created at once
// (insertElements, since 2.12).

import { FRAME_TYPE, GROUP_TYPE, Resolver } from "@galatsa/core";
import { initDocument, pasteFragment, toSnapshot, yLookup } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { CommandContext } from "./command.ts";
import { insertElements } from "./element-ops.ts";
import type { ElementTypeView } from "./element-type.ts";
import { buildFragment } from "./transfer-ops.ts";

const view = {
  name: "box",
  typeVersion: 1,
  read: (data: unknown) => data,
} as unknown as ElementTypeView<unknown>;

function box(x: number, y: number, key?: string) {
  return {
    type: "t/box",
    view,
    x,
    y,
    w: 10,
    h: 5,
    data: {},
    ...(key !== undefined ? { key } : {}),
  };
}

describe("buildFragment with containers and routes", () => {
  it("places children in their container's space, and routes through keyed elements", () => {
    const fragment = buildFragment(
      [
        {
          container: "frame",
          x: 100,
          y: 50,
          w: 200,
          h: 100,
          name: "1",
          key: "page-1",
          children: [box(10, 20)],
        },
        {
          container: "group",
          x: -40,
          y: -30,
          children: [box(5, 5, "inner"), box(25, 5)],
        },
      ],
      {},
      [
        {
          name: "Pages",
          stops: [
            { element: "page-1", notes: "Hello" },
            { element: "inner" },
            { element: "missing" },
          ],
        },
      ],
    );
    expect(fragment.roots).toHaveLength(2);
    expect(Object.keys(fragment.elements)).toHaveLength(5);
    expect(Object.keys(fragment.stops)).toHaveLength(2);

    const doc = new Y.Doc();
    initDocument(doc);
    const result = pasteFragment(doc, fragment, { dx: 1000, dy: 0 });
    const r = new Resolver(yLookup(doc));
    const snapshot = toSnapshot(doc);
    const [frame, group] = fragment.roots.map((id) => result.ids.get(id)!);
    expect(snapshot.elements[frame!]!.type).toBe(FRAME_TYPE);
    expect(snapshot.elements[group!]!.type).toBe(GROUP_TYPE);
    expect(snapshot.elements[group!]).not.toHaveProperty("size");

    const childOf = (parent: string) =>
      Object.entries(snapshot.elements)
        .filter(([, e]) => e.parent === parent && !r.isGone(e.parent))
        .map(([id]) => id)
        .sort((a, b) => r.positionIn(a, null).x - r.positionIn(b, null).x);
    const [inFrame] = childOf(frame!);
    expect(r.positionIn(inFrame!, null)).toEqual({ x: 1110, y: 70 });
    const [first, second] = childOf(group!);
    expect(r.positionIn(first!, null)).toEqual({ x: 965, y: -25 });
    expect(r.positionIn(second!, null)).toEqual({ x: 985, y: -25 });

    const routes = Object.values(snapshot.routes);
    expect(routes).toHaveLength(1);
    expect(routes[0]!.name).toBe("Pages");
    const entries = Object.values(routes[0]!.entries).sort((a, b) =>
      a.order < b.order ? -1 : 1,
    );
    const shown = entries.map((e) => snapshot.stops[e.stop]!.view);
    expect(shown).toEqual([
      { kind: "element", element: frame, padding: 0 },
      { kind: "element", element: first, padding: 0.1 },
    ]);
    expect(snapshot.stops[entries[0]!.stop]!.notes.delta).toEqual([{ insert: "Hello" }]);
  });
});

describe("insertElements", () => {
  const type = {
    view: {
      ...view,
      read(
        data: { size?: unknown },
        _version: number,
        report: (path: string, problem: string) => void,
      ) {
        if (typeof data.size !== "number") report("size", "must be a number");
        return data;
      },
    },
  };
  const make = () => {
    const doc = new Y.Doc();
    initDocument(doc);
    const extensions = {
      elementType: (id: string) => (id === "t/box" ? type : undefined),
    };
    let updates = 0;
    doc.on("update", () => updates++);
    const ctx = { doc, extensions } as unknown as CommandContext;
    return { doc, ctx, updates: () => updates };
  };
  const box = (name: string, size: unknown = 1) => ({
    type: "t/box",
    x: 1,
    y: 2,
    size: { w: 3, h: 4 },
    name,
    data: { size } as never,
    ext: { "t.slot": name },
  });
  const namesIn = (doc: Y.Doc): string[] => {
    const { elements } = toSnapshot(doc);
    return new Resolver(yLookup(doc)).children(null).map((id) => elements[id]!.name);
  };

  it("creates them back to front, in front of what is there or at a place among it", () => {
    const { doc, ctx, updates } = make();
    const [a, d] = insertElements(ctx, [box("a"), box("d")], { parent: null });
    const [b] = insertElements(ctx, [box("b"), box("c")], { parent: null, index: 1 });
    insertElements(ctx, [box("e")], { parent: null });
    insertElements(ctx, [box("0")], { parent: null, index: 0 });
    insertElements(ctx, [], { parent: null, index: 0 });
    expect(namesIn(doc)).toEqual(["0", "a", "b", "c", "d", "e"]);
    const { elements } = toSnapshot(doc);
    expect(elements[a!]).toMatchObject({
      type: "t/box",
      pos: { x: 1, y: 2 },
      size: { w: 3, h: 4 },
      ext: { "t.slot": "a" },
      data: { size: 1 },
    });
    expect([elements[d!]!.name, elements[b!]!.name]).toEqual(["d", "b"]);
    // However many there are, those that follow the document are told a few times.
    const before = updates();
    const many = Array.from({ length: 500 }, (_, i) => box(String(i)));
    insertElements(ctx, many, { parent: null });
    expect(updates() - before).toBeLessThan(5);
    expect(namesIn(doc).slice(6)).toEqual(many.map(({ name }) => name));
  });

  it("writes none of them where one cannot be", () => {
    const { doc, ctx } = make();
    for (const wrong of [
      box("b", "large"),
      { ...box("b"), type: "t/none" },
      { ...box("b"), x: NaN },
      { ...box("b"), name: "\ud800" },
    ])
      expect(() => insertElements(ctx, [box("a"), wrong], { parent: null })).toThrow();
    expect(namesIn(doc)).toEqual([]);
  });
});
