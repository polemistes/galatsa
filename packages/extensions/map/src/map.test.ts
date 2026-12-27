// SPDX-License-Identifier: GPL-3.0-or-later

// The map extension against the real document model
// (docs/adr/0073-the-map-element.md): putting a map in, two users changing it
// at once, a copy to share, and its data in the file: the piece made for a view
// that was changed is not in the file that is saved or shared.

import type { AssetId, ElementData, ElementId } from "@galatsa/core";
import {
  addAsset,
  createUndoManager,
  dataMap,
  edit,
  forkDoc,
  independentCopy,
  initDocument,
  syncDocs,
  toSnapshot,
} from "@galatsa/core/ydoc";
import { EditorHost, type CommandEnvironment } from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { shapeExtension } from "@galatsa/extension-shape";
import { textExtension } from "@galatsa/extension-text";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  CUT_MEDIA_TYPE,
  MAP_COMMANDS,
  MAP_TYPE,
  RELIEF_MEDIA_TYPE,
  mapEditing,
  mapExtension,
  mapView,
  readMap,
  type InsertMapArgs,
  type MapModel,
} from "./index.ts";
import { TEST_VIEW } from "./test-world.ts";

const asset = (letter: string): AssetId => `sha256-${letter.repeat(64)}`;
const CUT = asset("a");
const NEXT = asset("b");
const info = { mediaType: CUT_MEDIA_TYPE, byteLength: 1000 };
const ARGS: InsertMapArgs = {
  view: TEST_VIEW,
  cut: { asset: CUT, info },
  w: 1920,
  h: 1080,
};

function setup(doc = new Y.Doc(), init = true) {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  const problems = host.load([textExtension, shapeExtension, mapExtension]);
  const services = createTestServices(doc, { locale: "nb" });
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = (args: unknown) =>
    host.commands.execute<ElementId>(MAP_COMMANDS.insert, env(), args);
  const insert = (args: InsertMapArgs = ARGS): ElementId => {
    const outcome = run(args);
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.value;
  };
  const model = (id: ElementId): MapModel =>
    readMap(toSnapshot(doc).elements[id]!.data, (key, problem) => {
      throw new Error(`${key}: ${problem}`);
    });
  return { doc, undo, host, problems, run, insert, model };
}

/** Changes a map as a command will: plain keys, and entries of its shared maps. */
function change(
  doc: Y.Doc,
  id: ElementId,
  changes: { [key: string]: unknown },
  entries: { [map: string]: { [key: string]: unknown } } = {},
): void {
  edit(doc, () => {
    const data = dataMap(doc, id);
    for (const [key, value] of Object.entries(changes)) data.set(key, value);
    for (const [name, values] of Object.entries(entries))
      for (const [key, value] of Object.entries(values)) {
        const map = data.get(name) as Y.Map<unknown>;
        if (value === null) map.delete(key);
        else map.set(key, value);
      }
  });
}

describe("putting a map in", () => {
  it("loads without problems", () => {
    expect(setup().problems).toEqual([]);
  });

  it("writes the map, its view and its data as one undo step, in the program's language", () => {
    const t = setup();
    const id = t.insert({ ...ARGS, name: "Kaukasus", recognition: "c:NOR" });
    const { elements, assets } = toSnapshot(t.doc);
    expect(elements[id]).toMatchObject({
      type: MAP_TYPE,
      typeVersion: 1,
      name: "Kaukasus",
      size: { w: 1920, h: 1080 },
    });
    expect(assets).toEqual({ [CUT]: info });
    expect(t.model(id)).toMatchObject({
      view: TEST_VIEW,
      cut: { asset: CUT, for: TEST_VIEW.id },
      recognition: "c:NOR",
      language: "nb",
    });
    expect(t.undo.undoStack).toHaveLength(1);
    // The shared maps are there from the start (see "two users" below).
    const data = elements[id]!.data as Record<string, unknown>;
    for (const key of ["layers", "areas", "disputed", "names"])
      expect(data[key]).toEqual({ $y: "map", entries: {} });
  });

  it("refuses what is not a view, a cut or a size", () => {
    const t = setup();
    for (const args of [
      undefined,
      4,
      {},
      { ...ARGS, view: { ...TEST_VIEW, width: 0 } },
      { ...ARGS, cut: { asset: "x", info } },
      { ...ARGS, cut: { asset: CUT, info: { ...info, mediaType: "image/png" } } },
      { ...ARGS, w: 0 },
      { ...ARGS, x: "1" },
      { ...ARGS, recognition: "of:c:NOR" },
    ])
      expect(t.run(args).ok, JSON.stringify(args)).toBe(false);
    expect(Object.keys(toSnapshot(t.doc).elements)).toEqual([]);
  });

  it("calls its data the map's in the list of the presentation's files", () => {
    const model = readMap(
      {
        cut: { asset: CUT, for: "a" },
        heights: { asset: NEXT, for: "a" },
        relief: { asset: asset("c"), for: "a" },
      } as unknown as ElementData,
      () => {},
    );
    expect(mapView.assets!(model)).toEqual([CUT, asset("c"), NEXT]);
    const label = (id: AssetId) => mapEditing.assetLabel!(model, id);
    expect([CUT, NEXT, asset("c"), asset("d")].map(label)).toEqual([
      "galatsa.map:data",
      "galatsa.map:data.heights",
      "galatsa.map:data.relief",
      undefined,
    ]);
  });
});

describe("two users at once", () => {
  /** A map, and the same document at another user's. */
  function pair() {
    const a = setup();
    const id = a.insert();
    const b = setup(forkDoc(a.doc), false);
    const merge = (): MapModel => {
      syncDocs(a.doc, b.doc);
      expect(toSnapshot(a.doc)).toEqual(toSnapshot(b.doc));
      return a.model(id);
    };
    return { a, b, id, merge };
  }

  it("keep each other's layers, colours, disputed areas and names", () => {
    const { a, b, id, merge } = pair();
    change(
      a.doc,
      id,
      {},
      {
        layers: { "sea/fill": "#112233", "roads/on": false },
        areas: { "c:NOR": { fill: "#ff0000" } },
        disputed: { "d:a": "marked" },
        names: { "p:1/hide": true, "p:2/text": "Oslo", "c:NOR/move": [1, 2] },
      },
    );
    change(
      b.doc,
      id,
      { theme: "atlas", language: "nn" },
      {
        layers: { "roads/width": 2 },
        areas: { "c:SWE": { fill: "#0000ff" } },
        disputed: { "d:b": "own" },
        names: { "p:1/text": "Bergen", "c:NOR/text": "Noreg" },
      },
    );
    const model = merge();
    expect(model.layers).toEqual({
      sea: { fill: "#112233" },
      roads: { on: false, width: 2 },
    });
    expect([...model.areas.keys()].sort()).toEqual(["c:NOR", "c:SWE"]);
    expect([...model.disputed.keys()].sort()).toEqual(["d:a", "d:b"]);
    expect(model.names).toEqual(
      new Map([
        ["p:1", { hide: true, text: "Bergen" }],
        ["p:2", { text: "Oslo" }],
        ["c:NOR", { move: [1, 2], text: "Noreg" }],
      ]),
    );
    expect(model.language).toBe("nn");
    // One takes a choice back while the other changes another.
    change(a.doc, id, {}, { areas: { "c:NOR": null } });
    change(b.doc, id, {}, { areas: { "c:SWE": { fill: "#00ff00" } } });
    expect([...merge().areas]).toEqual([["c:SWE", { fill: "#00ff00" }]]);
  });

  it("keep each other's terrain: one the relief's strength, one that it is off, and the pictures made", () => {
    const { a, b, id, merge } = pair();
    const [relief, heights] = [asset("c"), asset("d")];
    addAsset(a.doc, relief, { mediaType: RELIEF_MEDIA_TYPE, byteLength: 9 });
    addAsset(b.doc, heights, info);
    const made = (of: AssetId) => ({ asset: of, for: TEST_VIEW.id, aspect: 0.5625 });
    change(a.doc, id, { relief: made(relief) }, { layers: { "relief/strength": 0.3 } });
    change(b.doc, id, { heights: made(heights) }, { layers: { "heights/on": true } });
    const model = merge();
    expect(model.layers).toEqual({ relief: { strength: 0.3 }, heights: { on: true } });
    expect(model.relief).toEqual(made(relief));
    expect(model.heights).toEqual(made(heights));
  });

  it("leave one whole view, never half of each, with the cut it names or another", () => {
    const { a, b, id, merge } = pair();
    const one = { ...TEST_VIEW, id: "one", center: [10, 60], width: 0.5 };
    const two = { ...TEST_VIEW, id: "two", center: [20, 50], width: 0.7 };
    addAsset(a.doc, NEXT, info);
    change(a.doc, id, { view: one, cut: { asset: NEXT, for: "one", aspect: 0.5 } });
    change(b.doc, id, { view: two });
    change(b.doc, id, {}, { layers: { "coast/on": false } });
    const model = merge();
    expect([one, two]).toContainEqual(model.view);
    // The cut says itself which view it is for, so the drawing knows.
    expect(model.cut).toEqual({ asset: NEXT, for: "one", aspect: 0.5 });
    expect(model.layers).toEqual({ coast: { on: false } });
  });

  it("keeps a map one of them changed while the other deleted something else", () => {
    const { a, b, id, merge } = pair();
    const other = a.insert({ ...ARGS, name: "To" });
    merge();
    a.undo.undo();
    change(b.doc, id, { language: "en" });
    const model = merge();
    expect(model.language).toBe("en");
    expect(toSnapshot(a.doc).elements[other]!.dissolved).toBe(false);
  });
});

describe("a copy to share", () => {
  it("holds nothing of the view before, nor of what was taken away in the map", () => {
    const t = setup();
    const id = t.insert();
    addAsset(t.doc, NEXT, info);
    change(
      t.doc,
      id,
      {
        view: { ...TEST_VIEW, id: "v2", center: [99, 9] },
        cut: { asset: NEXT, for: "v2" },
      },
      { names: { "p:1/text": "Hemmelig" }, areas: { "c:NOR": { fill: "#123123" } } },
    );
    change(t.doc, id, {}, { names: { "p:1/text": null }, areas: { "c:NOR": null } });
    const shared = JSON.stringify(toSnapshot(independentCopy(t.doc, { purge: true })));
    expect(shared).toContain(NEXT);
    for (const gone of [CUT, "Hemmelig", "#123123"]) expect(shared).not.toContain(gone);
  });
});
