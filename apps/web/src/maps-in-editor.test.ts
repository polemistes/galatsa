// SPDX-License-Identifier: GPL-3.0-or-later

// Maps in the editor with the program's extensions
// (docs/adr/0074-inserting-a-map.md), with a maker of maps that runs here and
// not in a worker: a map always fills its frame and has the data for what it
// shows, whatever is done; what lies on it stays at its place on the globe; an
// undo has the map as it was at once; two users who change it at the same time
// end with one whole map; the tool that chooses what it shows; and how it looks:
// its colours, its layers, and the countries picked in it
// (docs/adr/0078-layers-colours-and-disputed-areas.md), and the names on it
// (docs/adr/0080-names-on-a-map.md).

import { FRAME_TYPE, type ElementId } from "@galatsa/core";
import {
  dataMap,
  edit,
  forkDoc,
  initDocument,
  syncDocs,
  toSnapshot,
  trackWork,
} from "@galatsa/core/ydoc";
import { Editor, loadExtensions } from "@galatsa/editor";
import { BACKGROUND_SLOT, type AssetStore } from "@galatsa/extension-api/editing";
import {
  AREAS_TOOL,
  MAP_COMMANDS,
  MAP_TYPE,
  NEW_MAP_TOOL,
  VIEW_TOOL,
  cutDecoder,
  lineUnit,
  namesOn,
  readMap,
  type MapModel,
  type MapView,
} from "@galatsa/extension-map";
import {
  MapPanelActions,
  PlaceSearch,
  chooserOf,
  showsTerrain,
  equipForTests,
  layerValue,
  namesPanelState,
  pageKit,
  panelState,
  placeOnMap,
  type FoundPlace,
  type TestMaker,
} from "@galatsa/extension-map/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { DATA_SET } from "@galatsa/map-data";
import type { Canvas2D } from "@galatsa/renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { PROGRAM_EXTENSIONS } from "./extensions.ts";

vi.setConfig({ testTimeout: 60_000 });

/** A 2D context that accepts every call and draws nothing. */
function nullContext(): Canvas2D {
  const state: Record<string | symbol, unknown> = {};
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "measureText") return (text: string) => ({ width: text.length * 8 });
      return () => {};
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as Canvas2D;
}

/** Keeps the assets in memory; an asset's id is made of its bytes. */
function memoryAssets(): AssetStore {
  const kept = new Map<string, Blob>();
  return {
    async put(content, info) {
      const digest = await crypto.subtle.digest("SHA-256", await content.arrayBuffer());
      const id = `sha256-${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
      kept.set(id, content);
      return { id: id as never, info: { ...info, byteLength: content.size } };
    },
    get: async (id) => kept.get(id),
  };
}

const editors: Editor[] = [];
let maker: TestMaker;
beforeEach(() => {
  maker = equipForTests();
});
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
});

function open(doc?: Y.Doc, assetStore = memoryAssets()): Editor {
  if (doc === undefined) initDocument((doc = new Y.Doc()));
  trackWork(doc);
  const i18n = createI18n({ locale: "en", dev: false, storage: memoryLocaleStorage() });
  const { host, problems } = loadExtensions(i18n, PROGRAM_EXTENSIONS);
  expect(problems).toEqual([]);
  const editor = new Editor({
    doc,
    host,
    i18n,
    platform: { mac: false },
    mode: "advanced",
    schedule: () => () => {},
    defaultTool: "galatsa.select/select",
    assetStore,
  });
  editor.attach(nullContext(), { width: 1000, height: 800, devicePixelRatio: 1 });
  editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 1 });
  editors.push(editor);
  return editor;
}

let views = 0;
/** A view of the small world of the tests. */
const viewOf = (center: readonly [number, number], width = 0.15): MapView => ({
  id: `view-${views++}`,
  projection: "equal-area",
  auto: true,
  center,
  turn: 0,
  parallels: null,
  width,
  offset: [0, 0],
});

interface MadeMap {
  readonly frame: ElementId;
  readonly map: ElementId;
}

function insert(
  editor: Editor,
  view = viewOf([44, 42]),
  rect = { x: 100, y: 100, w: 640, h: 360 },
): MadeMap {
  const outcome = editor.run<MadeMap>(MAP_COMMANDS.new, { view, rect });
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.value;
}

const stored = (editor: Editor, id: ElementId): MapModel =>
  readMap(editor.scene.stored(id)!.data, () => {});
const shown = (editor: Editor, id: ElementId): MapModel =>
  readMap(editor.scene.element(id)!.data, () => {});
const run = (editor: Editor, command: string, args?: unknown): void =>
  expect(editor.run(command, args).ok, `${command} ${JSON.stringify(args)}`).toBe(true);
const microtasks = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** The maps that are seen, by what they are in. */
function mapsOf(editor: Editor): { id: ElementId; frame: ElementId | null }[] {
  const { live } = editor;
  const out: { id: ElementId; frame: ElementId | null }[] = [];
  for (const id of live.ids()) {
    if (live.isGone(id) || live.get(id)?.type !== MAP_TYPE) continue;
    const parent = live.parentOf(id);
    const isFrame =
      parent !== null && live.get(parent)?.type === FRAME_TYPE && !live.isGone(parent);
    out.push({ id, frame: isFrame ? parent : null });
  }
  return out;
}

/**
 * What always holds of every map: `look` gives the map as it is stored, or
 * shown. After a merge (`merged`), a layer one user turned off can have what the
 * other user's change made for it, until the next change of the map.
 */
function check(
  editor: Editor,
  look: typeof stored,
  why: string,
  merged: "merged" | null = null,
): void {
  const snapshot = toSnapshot(editor.doc);
  for (const { id, frame } of mapsOf(editor)) {
    const { size } = editor.live.get(id)!;
    const model = look(editor, id);
    const isBackground = snapshot.elements[id]!.ext?.[BACKGROUND_SLOT] === true;
    expect(isBackground, `${why}: a background in a frame, and only there`).toBe(
      frame !== null,
    );
    if (frame !== null) {
      const { x, y } = editor.live.localPosition(id);
      const box = editor.live.get(frame)!.size!;
      const slack = 1e-6 * box.w;
      expect(Math.hypot(x, y), `${why}: at the frame's corner`).toBeLessThan(slack);
      expect(Math.abs(size!.w - box.w), `${why}: as wide`).toBeLessThan(slack);
      expect(Math.abs(size!.h - box.h), `${why}: as high`).toBeLessThan(slack);
    }
    expect(model.cut?.for, `${why}: data for what it shows`).toBe(model.view.id);
    expect(model.cut!.aspect).toBeCloseTo(size!.h / size!.w, 5);
    expect(Object.hasOwn(snapshot.assets, model.cut!.asset) || look === shown).toBe(true);
    for (const layer of ["relief", "heights"] as const) {
      const made = model[layer];
      if (!showsTerrain(model, layer)) {
        if (merged === null)
          expect(made, `${why}: no ${layer} where it is off`).toBeNull();
      } else {
        expect(made?.for, `${why}: ${layer} for what it shows`).toBe(model.view.id);
        expect(made!.aspect).toBeCloseTo(size!.h / size!.w, 5);
      }
    }
  }
}

/** Numbers from 0 to 1, the same every time. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("a map in the document", () => {
  it("is a frame with the map as what it shows, one undo step, with its data written after", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    expect(editor.selection).toEqual([frame]);
    expect(editor.undo.undoStack).toHaveLength(1);
    expect(stored(editor, map).cut).toBeNull();
    await editor.settled();
    check(editor, stored, "inserted");
    expect(editor.undo.undoStack).toHaveLength(1);
    const { elements } = toSnapshot(editor.doc);
    expect(elements[frame]).toMatchObject({
      type: FRAME_TYPE,
      name: "Map",
      data: { clip: true, style: "none" },
    });
    expect(elements[map]).toMatchObject({
      parent: frame,
      ext: { [BACKGROUND_SLOT]: true },
    });
    // A click passes over it, to the frame.
    editor.undo.undo();
    expect(mapsOf(editor)).toEqual([]);
    editor.undo.redo();
    await microtasks();
    check(editor, stored, "back");
    expect(maker.asked).toBe(2); // The coarse one, and its own.
  });

  it("keeps what lies on it at its place on the globe when a side is moved", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    const at = placeOnMap(stored(editor, map).view, { w: 640, h: 360 }, [45, 43]);
    const town = editor.run<ElementId>("galatsa.shape/insert", {
      kind: "ellipse",
      x: at[0] - 5,
      y: at[1] - 5,
      w: 10,
      h: 10,
      parent: frame,
    });
    if (!town.ok) throw new Error(town.reason);
    /** How far the town is from its place, in units of the canvas. */
    const off = (): number => {
      const { x, y } = editor.live.localPosition(town.value);
      const { w, h } = editor.live.get(frame)!.size!;
      const [px, py] = placeOnMap(stored(editor, map).view, { w, h }, [45, 43]);
      const [tw, th] = [
        editor.live.get(town.value)!.size!.w,
        editor.live.get(town.value)!.size!.h,
      ];
      return Math.hypot(x + tw / 2 - px, y + th / 2 - py);
    };
    expect(off()).toBeLessThan(1e-9);
    const world = editor.live.worldOrigin(town.value);
    // The right side, the left side with the top, a number in the panel, and all of it larger.
    run(editor, "galatsa.basics/resize", { id: frame, w: 900, h: 360 });
    expect(off()).toBeLessThan(1e-6);
    run(editor, "galatsa.basics/resize", { id: frame, w: 700, h: 500, x: 300, y: -40 });
    expect(off()).toBeLessThan(1e-6);
    expect(editor.live.worldOrigin(town.value).x).toBeCloseTo(world.x, 8);
    expect(editor.live.worldOrigin(town.value).y).toBeCloseTo(world.y, 8);
    const { view } = stored(editor, map);
    run(editor, "galatsa.basics/scale", {
      ids: [frame],
      anchor: { x: 0, y: 0 },
      factor: 2.5,
    });
    expect(off()).toBeLessThan(1e-6);
    // A corner makes the same map larger: nothing new is made.
    expect(stored(editor, map).view).toEqual(view);
    await editor.settled();
    check(editor, stored, "resized");
  });

  it("is an element like others when its frame is removed, and fills it again with an undo", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    await editor.settled();
    run(editor, "galatsa.basics/remove-frame", { ids: [frame] });
    expect(mapsOf(editor)).toEqual([{ id: map, frame: null }]);
    await editor.settled();
    check(editor, stored, "without its frame");
    editor.services.selection.set([map]);
    expect(editor.selection).toEqual([map]);
    editor.undo.undo();
    await microtasks();
    expect(mapsOf(editor)).toEqual([{ id: map, frame }]);
    check(editor, stored, "with its frame again");
  });

  it("holds after any commands, undone and done again", async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const next = random(seed);
      const editor = open();
      insert(editor);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
      /** The maps as they were stored after each step, by the depth of the undo stack. */
      const pictures: string[] = [];
      const picture = (): string =>
        JSON.stringify(
          mapsOf(editor).map(({ id }) => {
            const { view, cut, relief, heights, layers } = shown(editor, id);
            return [
              id,
              view,
              cut,
              relief,
              heights,
              layers,
              editor.live.get(id)!.size,
              editor.live.worldOrigin(id),
            ];
          }),
        );
      await editor.settled();
      pictures[editor.undo.undoStack.length] = picture();
      for (let step = 0; step < 40; step++) {
        const maps = mapsOf(editor);
        const chosen = maps.length > 0 ? pick(maps) : null;
        const target = chosen === null ? null : (chosen.frame ?? chosen.id);
        const kind = next();
        const depth = editor.undo.undoStack.length;
        let why = `seed ${seed}, step ${step}: `;
        if (kind < 0.2 && depth > 1) {
          why += "undo";
          editor.undo.undo();
          await microtasks();
          // The picture from before, before the next is drawn.
          const before = pictures[editor.undo.undoStack.length];
          if (before !== undefined) expect(picture(), why).toBe(before);
        } else if (kind < 0.3 && editor.undo.redoStack.length > 0) {
          why += "redo";
          editor.undo.redo();
          await microtasks();
        } else if (chosen === null || target === null || kind < 0.38) {
          why += "insert";
          insert(editor, viewOf([44 + next(), 42 + next()], 0.1 + next() / 10), {
            x: next() * 900,
            y: next() * 700,
            w: 100 + next() * 400,
            h: 100 + next() * 300,
          });
        } else {
          const size = editor.live.get(target)!.size!;
          const at = editor.live.localPosition(target);
          const [command, args] = pick<[string, unknown]>([
            [
              "galatsa.basics/resize",
              { id: target, w: size.w * (0.5 + next()), h: size.h * (0.5 + next()) },
            ],
            [
              "galatsa.basics/resize",
              {
                id: target,
                w: size.w * (0.5 + next()),
                h: size.h,
                x: at.x + next() * 50,
                y: at.y + next() * 50,
              },
            ],
            [
              "galatsa.basics/scale",
              { ids: [target], anchor: { x: 0, y: 0 }, factor: 0.6 + next() },
            ],
            ["galatsa.basics/move", { ids: [target], dx: 10 * next(), dy: 5 }],
            [
              MAP_COMMANDS.setView,
              { id: chosen.id, view: viewOf([43 + 2 * next(), 41 + 2 * next()]) },
            ],
            [
              MAP_COMMANDS.setLayer,
              {
                ids: [chosen.id],
                layer: pick(["relief", "heights", "forest"]),
                values: { on: next() < 0.5 },
              },
            ],
            [
              MAP_COMMANDS.setLayer,
              { ids: [chosen.id], layer: "relief", values: { strength: next() } },
            ],
            [
              MAP_COMMANDS.setTheme,
              { ids: [chosen.id], theme: pick(["atlas", "political", "plain", "dark"]) },
            ],
            ["galatsa.basics/duplicate", { ids: [target] }],
            ["galatsa.basics/delete", { ids: [target] }],
            ["galatsa.basics/remove-frame", { ids: [target] }],
            [
              "galatsa.basics/group",
              { ids: maps.slice(0, 2).map((m) => m.frame ?? m.id) },
            ],
          ]);
          why += command;
          editor.run(command, args);
        }
        // Now and then two commands with no wait between them.
        if (next() < 0.7) {
          await editor.settled();
          check(editor, stored, why);
          pictures.length = Math.max(pictures.length, editor.undo.undoStack.length);
          pictures[editor.undo.undoStack.length] = picture();
        } else pictures.length = Math.min(pictures.length, editor.undo.undoStack.length);
      }
      await editor.settled();
      check(editor, stored, `seed ${seed}, the end`);
      // Nothing was written into the undo steps, nor broke them.
      while (editor.undo.undo() !== null);
      await editor.settled();
      expect(mapsOf(editor)).toEqual([]);
      while (editor.undo.redo() !== null);
      await editor.settled();
      check(editor, stored, `seed ${seed}, all of it again`);
    }
  });
});

describe("two users", () => {
  it("who change the view, the size and the frame at once end with one whole map, and merging writes nothing", async () => {
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18]) {
      const next = random(seed);
      const a = open();
      const { frame, map } = insert(a);
      await a.settled();
      const b = open(forkDoc(a.doc));
      for (let round = 0; round < 3; round++) {
        for (const editor of [a, b])
          for (let i = 0; i < 2; i++) {
            const size = editor.live.get(frame)!.size!;
            const kind = next();
            if (kind < 0.15)
              editor.run(MAP_COMMANDS.setLayer, {
                ids: [map],
                layer: next() < 0.5 ? "relief" : "heights",
                values: { on: next() < 0.5 },
              });
            else if (kind < 0.4)
              run(editor, MAP_COMMANDS.setView, {
                id: map,
                view: viewOf([43 + 2 * next(), 41 + 2 * next()], 0.1 + next() / 10),
              });
            else if (kind < 0.8)
              run(editor, "galatsa.basics/resize", {
                id: frame,
                w: size.w * (0.6 + next()),
                h: size.h * (0.6 + next()),
              });
            else
              run(editor, "galatsa.basics/scale", {
                ids: [frame],
                anchor: { x: 0, y: 0 },
                factor: 0.7 + next(),
              });
            // One of them is sometimes merged before the data is there.
            if (next() < 0.6) await editor.settled();
          }
        syncDocs(a.doc, b.doc);
        const why = `seed ${seed}, round ${round}`;
        // What each still had to make for its own change may be written yet.
        await a.settled();
        await b.settled();
        syncDocs(a.doc, b.doc);
        await a.settled();
        await b.settled();
        expect(toSnapshot(a.doc)).toEqual(toSnapshot(b.doc));
        const before = [a, b].map((editor) => Y.encodeStateAsUpdate(editor.doc));
        check(a, shown, `${why}, first`, "merged");
        check(b, shown, `${why}, second`, "merged");
        // The same map for both, and nothing is written by looking at it.
        expect(shown(a, map).view).toEqual(shown(b, map).view);
        await microtasks();
        expect([a, b].map((editor) => Y.encodeStateAsUpdate(editor.doc))).toEqual(before);
      }
      // The next change of one of them takes along what was shown from memory.
      run(a, "galatsa.basics/rename", { id: frame, name: "Ours" });
      await a.settled();
      check(a, stored, `seed ${seed}, after the next change`, "merged");
      run(a, MAP_COMMANDS.setLayer, {
        ids: [map],
        layer: "coast",
        values: { width: 1 + next() },
      });
      await a.settled();
      check(a, stored, `seed ${seed}, after the next change of the map`);
      syncDocs(a.doc, b.doc);
      await b.settled();
      check(b, stored, `seed ${seed}, at the other's`);
    }
  });
});

describe("how a map looks", () => {
  /** A map with its data, read as the canvas reads it. */
  async function ready(editor = open(), map?: MadeMap) {
    const made = map ?? insert(editor);
    await editor.settled();
    const { cut } = stored(editor, made.map);
    editor.services.decoded.get(cut!.asset, cutDecoder);
    await editor.services.decoded.settled();
    return { editor, ...made };
  }
  /** Where a place is on the screen: the map is at 100, 100 and as large as it is. */
  const placeOf = (
    editor: Editor,
    map: ElementId,
    place: [number, number],
  ): [number, number] => {
    const { w, h } = editor.live.get(map)!.size!;
    const [x, y] = placeOnMap(stored(editor, map).view, { w, h }, place);
    return [100 + x, 100 + y];
  };
  const click = (editor: Editor, [x, y]: [number, number], shiftKey = false): void => {
    // Far enough apart in time not to be a double click.
    vi.advanceTimersByTime(1000);
    editor.pointerDown({ ...press(x, y), shiftKey });
    editor.pointerUp({ ...press(x, y), shiftKey });
  };
  const parts = (editor: Editor) => editor.services.parts.get()?.parts;
  const ALAND: [number, number] = [42, 41];
  const BLAND: [number, number] = [46, 44];
  const CLAND: [number, number] = [44, 44.2];
  const SEA: [number, number] = [49.3, 42.5];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("changes by one undo step each time, and no new data is made for it", async () => {
    const { editor, map } = await ready();
    const { asked } = maker;
    const { cut } = stored(editor, map);
    const id = map;
    const ids = [map];
    const changes: [string, unknown, Partial<Record<keyof MapModel, unknown>>][] = [
      [MAP_COMMANDS.setTheme, { ids, theme: "dark" }, { theme: "dark" }],
      [
        MAP_COMMANDS.setLayer,
        { ids, layer: "roads", values: { on: false, width: 2 } },
        { layers: { roads: { on: false, width: 2 } } },
      ],
      [
        MAP_COMMANDS.setLayer,
        { ids, layer: "roads", values: { width: null } },
        { layers: { roads: { on: false } } },
      ],
      [
        MAP_COMMANDS.colourAreas,
        { id, parts: ["c:AAA", "d:ccc"], fill: "palette:3" },
        {
          areas: new Map([
            ["c:AAA", { fill: "palette:3" }],
            ["d:ccc", { fill: "palette:3" }],
          ]),
        },
      ],
      [
        MAP_COMMANDS.clearAreas,
        { id, parts: ["d:ccc", "c:BBB"] },
        { areas: new Map([["c:AAA", { fill: "palette:3" }]]) },
      ],
      [
        MAP_COMMANDS.placeAreas,
        { id, parts: ["d:ccc"], placing: "marked" },
        { disputed: new Map([["d:ccc", "marked"]]) },
      ],
      [
        MAP_COMMANDS.placeAreas,
        { id, parts: ["d:ccc"], placing: null },
        { disputed: new Map() },
      ],
      [MAP_COMMANDS.setRecognition, { ids, recognition: "eu" }, { recognition: "eu" }],
    ];
    const before: MapModel[] = [];
    for (const [command, args, wanted] of changes) {
      const steps = editor.undo.undoStack.length;
      before.push(stored(editor, map));
      run(editor, command, args);
      expect(editor.undo.undoStack.length, command).toBe(steps + 1);
      expect(stored(editor, map), command).toMatchObject(wanted);
    }
    await editor.settled();
    expect(maker.asked).toBe(asked);
    expect(stored(editor, map).cut).toEqual(cut);
    for (const model of before.reverse()) {
      editor.undo.undo();
      expect(stored(editor, map)).toEqual(model);
    }
    expect(maker.asked).toBe(asked);
  });

  it("gets another colour set without the colours given to layers, but with those given to countries", async () => {
    const { editor, map } = await ready();
    const layer = (name: string, values: object) =>
      run(editor, MAP_COMMANDS.setLayer, { ids: [map], layer: name, values });
    layer("sea", { fill: "#123456" });
    layer("land", { by: "country" });
    layer("borders", { color: "palette:1", width: 3 });
    layer("roads", { on: false });
    run(editor, MAP_COMMANDS.colourAreas, { id: map, parts: ["c:AAA"], fill: "#ff0000" });
    const steps = editor.undo.undoStack.length;
    run(editor, MAP_COMMANDS.setTheme, { ids: [map], theme: "plain" });
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    const { theme, layers, areas } = stored(editor, map);
    expect(theme).toBe("plain");
    // What is turned off, and how wide, is not a colour.
    expect(layers).toEqual({ borders: { width: 3 }, roads: { on: false } });
    expect([...areas.keys()]).toEqual(["c:AAA"]);
  });

  it("refuses what cannot be stored, and a locked map", async () => {
    const { editor, frame, map } = await ready();
    const ids = [map];
    const parts = ["c:AAA"];
    const good: [string, object][] = [
      [MAP_COMMANDS.setTheme, { ids, theme: "dark" }],
      [MAP_COMMANDS.setLayer, { ids, layer: "sea", values: { fill: "#123456" } }],
      [MAP_COMMANDS.colourAreas, { id: map, parts, fill: "#123456" }],
      [MAP_COMMANDS.placeAreas, { id: map, parts, placing: "own" }],
      [MAP_COMMANDS.setRecognition, { ids, recognition: "marked" }],
    ];
    const bad: [string, object][] = [
      [MAP_COMMANDS.setTheme, { ids, theme: "neon" }],
      [MAP_COMMANDS.setTheme, { ids: [], theme: "dark" }],
      [MAP_COMMANDS.setTheme, { ids: [frame], theme: "dark" }],
      [MAP_COMMANDS.setLayer, { ids, layer: "toString", values: { on: true } }],
      [MAP_COMMANDS.setLayer, { ids, layer: "sea", values: { on: true } }],
      [MAP_COMMANDS.setLayer, { ids, layer: "sea", values: { fill: "red" } }],
      [MAP_COMMANDS.setLayer, { ids, layer: "sea", values: {} }],
      [MAP_COMMANDS.colourAreas, { id: map, parts: ["Norge"], fill: "#123456" }],
      [MAP_COMMANDS.colourAreas, { id: map, parts: [], fill: "#123456" }],
      [MAP_COMMANDS.colourAreas, { id: map, parts, fill: "red" }],
      [MAP_COMMANDS.clearAreas, { id: map, parts }],
      [MAP_COMMANDS.placeAreas, { id: map, parts, placing: "of:Norge" }],
      [MAP_COMMANDS.setRecognition, { ids, recognition: "of:c:NOR" }],
    ];
    for (const [command, args] of bad)
      expect(editor.run(command, args).ok, `${command} ${JSON.stringify(args)}`).toBe(
        false,
      );
    for (const [command, args] of good) run(editor, command, args);
    run(editor, "galatsa.basics/lock", { ids: [frame] });
    for (const [command, args] of good) expect(editor.run(command, args).ok).toBe(false);
  });

  it("is what a new map takes over: the colour set and the borders of the one before", async () => {
    const { editor, map } = await ready();
    expect(stored(editor, map)).toMatchObject({ theme: "atlas", recognition: "un" });
    run(editor, MAP_COMMANDS.setTheme, { ids: [map], theme: "political" });
    run(editor, MAP_COMMANDS.setRecognition, { ids: [map], recognition: "eu" });
    run(editor, MAP_COMMANDS.setLayer, {
      ids: [map],
      layer: "roads",
      values: { on: true },
    });
    const next = insert(editor);
    expect(stored(editor, next.map)).toMatchObject({
      theme: "political",
      recognition: "eu",
      layers: {},
    });
    // The one worked with last, not the one made last; and none that is gone.
    run(editor, MAP_COMMANDS.setTheme, { ids: [next.map], theme: "dark" });
    run(editor, MAP_COMMANDS.setTheme, { ids: [map], theme: "plain" });
    expect(stored(editor, insert(editor).map).theme).toBe("plain");
    for (const { frame } of mapsOf(editor))
      run(editor, "galatsa.basics/delete", { ids: [frame] });
    expect(stored(editor, insert(editor).map).theme).toBe("atlas");
  });

  it("is given to a country picked with a click on the map that is selected", async () => {
    const { editor, frame, map } = await ready();
    editor.services.selection.set([]);
    // The first click selects the map, as any frame.
    click(editor, placeOf(editor, map, ALAND));
    expect(editor.selection).toEqual([frame]);
    expect(parts(editor)).toBeUndefined();
    click(editor, placeOf(editor, map, ALAND));
    expect(parts(editor)).toEqual(["c:AAA"]);
    expect(editor.services.parts.get()).toMatchObject({ id: map, frame });
    expect(editor.selection).toEqual([frame]);
    click(editor, placeOf(editor, map, BLAND));
    expect(parts(editor)).toEqual(["c:BBB"]);
    // With Shift one more, and one less.
    click(editor, placeOf(editor, map, CLAND), true);
    expect(parts(editor)).toEqual(["c:BBB", "d:ccc"]);
    click(editor, placeOf(editor, map, BLAND), true);
    expect(parts(editor)).toEqual(["d:ccc"]);
    click(editor, placeOf(editor, map, SEA), true);
    expect(parts(editor)).toEqual(["d:ccc"]);
    click(editor, placeOf(editor, map, SEA));
    expect(parts(editor)).toBeUndefined();
    expect(editor.selection).toEqual([frame]);
    // Nothing of this changes the presentation.
    expect(editor.undo.undoStack).toHaveLength(1);
  });

  it("is given with a double click too, where a text would be made in an empty frame", async () => {
    const { editor, frame, map } = await ready();
    editor.services.selection.set([]);
    const at = placeOf(editor, map, ALAND);
    editor.pointerDown(press(...at));
    editor.pointerUp(press(...at));
    editor.pointerDown(press(...at));
    editor.pointerUp(press(...at));
    expect(editor.selection).toEqual([frame]);
    expect(parts(editor)).toEqual(["c:AAA"]);
    expect(editor.undo.undoStack).toHaveLength(1);
  });

  it("keeps the map where Delete and Escape are for what is picked in it", async () => {
    const { editor, frame, map } = await ready();
    editor.services.selection.set([frame]);
    click(editor, placeOf(editor, map, ALAND));
    run(editor, MAP_COMMANDS.colourAreas, {
      id: map,
      parts: ["c:AAA", "c:BBB"],
      fill: "#ff0000",
    });
    editor.keyDown(key("Delete"));
    expect([...stored(editor, map).areas.keys()]).toEqual(["c:BBB"]);
    // Nothing left to take away: the map is still there.
    editor.keyDown(key("Delete"));
    expect(editor.live.isGone(frame)).toBe(false);
    expect(parts(editor)).toEqual(["c:AAA"]);
    editor.keyDown(key("Escape"));
    expect(parts(editor)).toBeUndefined();
    expect(editor.selection).toEqual([frame]);
    editor.keyDown(key("Escape"));
    expect(editor.selection).toEqual([]);
  });

  it("moves with a drag as before, and what is picked is let go of with the map", async () => {
    const { editor, frame, map } = await ready();
    editor.services.selection.set([frame]);
    const [x, y] = placeOf(editor, map, ALAND);
    click(editor, [x, y]);
    vi.advanceTimersByTime(1000);
    editor.pointerDown(press(x, y));
    editor.pointerMove(press(x + 40, y));
    editor.pointerUp(press(x + 40, y));
    expect(editor.live.localPosition(frame).x).toBeCloseTo(140, 6);
    expect(parts(editor)).toEqual(["c:AAA"]);
    editor.services.selection.set([]);
    expect(parts(editor)).toBeUndefined();
  });

  it("has a tool where every click picks, also through what lies on the map", async () => {
    const { editor, frame, map } = await ready();
    const at = placeOf(editor, map, ALAND);
    run(editor, "galatsa.shape/insert", {
      kind: "rect",
      x: at[0] - 105,
      y: at[1] - 105,
      w: 10,
      h: 10,
      parent: frame,
    });
    editor.services.selection.set([frame]);
    run(editor, MAP_COMMANDS.pickAreas, { ids: [frame] });
    expect(editor.tools.current).toBe(AREAS_TOOL);
    click(editor, at);
    expect(parts(editor)).toEqual(["c:AAA"]);
    // A drag picks all it passes.
    vi.advanceTimersByTime(1000);
    const from = placeOf(editor, map, ALAND);
    const to = placeOf(editor, map, BLAND);
    editor.pointerDown(press(...from));
    for (let t = 0; t <= 1; t += 0.05)
      editor.pointerMove(
        press(from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1])),
      );
    editor.pointerUp(press(...to));
    expect(parts(editor)).toEqual(["c:AAA", "c:BBB"]);
    expect(editor.live.localPosition(frame)).toEqual({ x: 100, y: 100 });
    editor.keyDown(key("Escape"));
    expect(parts(editor)).toBeUndefined();
    editor.keyDown(key("Escape"));
    await microtasks();
    expect(editor.tools.current).toBe("galatsa.select/select");
    // What was picked before stays picked in the tool.
    click(editor, placeOf(editor, map, BLAND));
    run(editor, MAP_COMMANDS.pickAreas, { ids: [frame] });
    expect(parts(editor)).toEqual(["c:BBB"]);
    click(editor, [20, 20]);
    await microtasks();
    expect(editor.tools.current).toBe("galatsa.select/select");
  });

  it("keeps what two users change apart from each other", async () => {
    const { editor: a, map } = await ready();
    const { editor: b } = await ready(open(forkDoc(a.doc)), {
      map,
      frame: mapsOf(a)[0]!.frame!,
    });
    const id = map;
    const ids = [map];
    const merge = (): MapModel => {
      syncDocs(a.doc, b.doc);
      expect(stored(a, map)).toEqual(stored(b, map));
      return stored(a, map);
    };
    run(a, MAP_COMMANDS.setLayer, { ids, layer: "roads", values: { on: false } });
    run(b, MAP_COMMANDS.setLayer, { ids, layer: "roads", values: { color: "#111111" } });
    run(a, MAP_COMMANDS.colourAreas, { id, parts: ["c:AAA"], fill: "#aaaaaa" });
    run(b, MAP_COMMANDS.colourAreas, { id, parts: ["c:BBB"], fill: "#bbbbbb" });
    run(a, MAP_COMMANDS.placeAreas, { id, parts: ["d:ccc"], placing: "own" });
    run(b, MAP_COMMANDS.setRecognition, { ids, recognition: "eu" });
    const both = merge();
    expect(both.layers).toEqual({ roads: { on: false, color: "#111111" } });
    expect([...both.areas.keys()].sort()).toEqual(["c:AAA", "c:BBB"]);
    expect([...both.disputed]).toEqual([["d:ccc", "own"]]);
    expect(both.recognition).toBe("eu");
    // The same thing changed by both: one of the two, whole, for both of them.
    run(a, MAP_COMMANDS.placeAreas, { id, parts: ["d:ccc"], placing: "marked" });
    run(b, MAP_COMMANDS.placeAreas, { id, parts: ["d:ccc"], placing: "of:c:BBB" });
    run(a, MAP_COMMANDS.setRecognition, { ids, recognition: "marked" });
    run(b, MAP_COMMANDS.setRecognition, { ids, recognition: "c:BBB" });
    // A colour set takes away the colours there were, not one given meanwhile.
    run(a, MAP_COMMANDS.setTheme, { ids, theme: "dark" });
    run(b, MAP_COMMANDS.setLayer, { ids, layer: "sea", values: { fill: "#222222" } });
    const after = merge();
    expect(["marked", "of:c:BBB"]).toContain(after.disputed.get("d:ccc"));
    expect(["marked", "c:BBB"]).toContain(after.recognition);
    expect(after.theme).toBe("dark");
    expect(after.layers).toEqual({ roads: { on: false }, sea: { fill: "#222222" } });
    // An undo by one of them leaves what the other did.
    a.undo.undo();
    const undone = merge();
    expect(undone.theme).toBe("atlas");
    expect(undone.layers).toEqual({
      roads: { on: false, color: "#111111" },
      sea: { fill: "#222222" },
    });
  });

  it("is said by the panel in the words of the map's own data, and nowhere a view that is right", async () => {
    const { editor, frame, map } = await ready();
    editor.services.selection.set([frame]);
    const context = () => editor.host.commands.context(editor.environment());
    const actions = new MapPanelActions(context);
    const state = () => panelState(context())!;
    expect(state().sets.offered.flat()).toEqual(["un", "eu", "c:BBB"]);
    expect(state().disputed.map(({ id }) => id)).toEqual(["d:ccc"]);
    expect(state().picked).toBeNull();
    actions.pick(state(), "d:ccc");
    expect(state().picked).toMatchObject({
      names: ["Cland"],
      hasOwn: false,
      whole: { id: "c:AAA", name: "Aland" },
      dispute: {
        controlledBy: ["Bland"],
        claimedBy: ["Aland", "Dland"],
        isWithoutSource: false,
      },
      placing: "of:c:AAA",
    });
    expect(state().picked!.placings).toEqual([
      { placing: "of:c:AAA", country: "Aland", sets: ["UN"] },
      { placing: "of:c:BBB", country: "Bland", sets: ["Bland"] },
      { placing: "of:c:DDD", country: "Dland", sets: [] },
      { placing: "own", country: null, sets: [] },
      { placing: "marked", country: null, sets: ["EU"] },
    ]);
    actions.place(state(), ["d:ccc"], "marked");
    expect(state().ownPlacings).toEqual(["d:ccc"]);
    expect(state().picked!.placing).toBe("marked");
    // Back to what the set has: no choice of its own any more.
    actions.place(state(), ["d:ccc"], "of:c:AAA");
    expect(stored(editor, map).disputed.size).toBe(0);
    actions.place(state(), ["d:ccc"], "own");
    actions.dropPlacings(state());
    expect(stored(editor, map).disputed.size).toBe(0);
    // All marked, and back to the set there was.
    actions.follow([map], "eu");
    actions.markAll(state(), true);
    expect(stored(editor, map).recognition).toBe("marked");
    actions.markAll(state(), false);
    expect(stored(editor, map).recognition).toBe("eu");
    // A colour being dragged is shown, not written.
    const steps = editor.undo.undoStack.length;
    actions.previewLayer(state(), "sea", "fill", "#ff00ff");
    expect(shown(editor, map).layers.sea).toEqual({ fill: "#ff00ff" });
    actions.previewAreas(state(), ["c:AAA"], "#00ff00");
    expect(shown(editor, map).areas.get("c:AAA")).toEqual({ fill: "#00ff00" });
    actions.clearPreview();
    expect(shown(editor, map)).toEqual(stored(editor, map));
    expect(editor.undo.undoStack).toHaveLength(steps);
  });

  it("can be changed also where the map's data is missing, and the panel does not wait for it", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    await editor.settled();
    editor.services.selection.set([frame]);
    const context = () => editor.host.commands.context(editor.environment());
    expect(panelState(context())).toMatchObject({ cut: null, isReading: true });
    await editor.services.decoded.settled();
    expect(panelState(context())).toMatchObject({ isReading: false });
    expect(panelState(context())!.cut).not.toBeNull();
    const { cut } = stored(editor, map);
    const doc = forkDoc(editor.doc);
    edit(doc, () =>
      dataMap(doc, map).set("cut", { ...cut!, asset: `sha256-${"0".repeat(64)}` }),
    );
    const other = open(doc);
    other.services.selection.set([frame]);
    const state = () => panelState(other.host.commands.context(other.environment()))!;
    expect(state().isReading).toBe(true);
    await other.services.decoded.settled();
    expect(state()).toMatchObject({ cut: null, isReading: false, names: null });
    run(other, MAP_COMMANDS.setTheme, { ids: [map], theme: "dark" });
    expect(state().model.theme).toBe("dark");
  });

  it("is changed for all the maps that are selected", async () => {
    const { editor, frame, map } = await ready();
    const other = insert(editor);
    await editor.settled();
    editor.services.selection.set([frame, other.frame]);
    const context = () => editor.host.commands.context(editor.environment());
    const actions = new MapPanelActions(context);
    const state = panelState(context())!;
    expect(state.ids).toEqual([map, other.map]);
    actions.setLayer([map], "sea", { fill: "#123456" });
    expect(layerValue(panelState(context())!, "sea", "fill").isMixed).toBe(true);
    actions.setTheme(state.ids, "dark");
    for (const id of state.ids)
      expect(stored(editor, id)).toMatchObject({ theme: "dark", layers: {} });
    editor.services.selection.set([]);
    expect(panelState(context())).toBeNull();
  });
});

describe("the names on a map", () => {
  const ALAND: [number, number] = [42, 41];
  const NAME = "name/c:AAA";
  /** A map as large as the canvas, whose data has been read. */
  async function ready(editor = open(), map?: MadeMap) {
    const made =
      map ?? insert(editor, viewOf([44, 42]), { x: 20, y: 130, w: 960, h: 540 });
    await read(editor, made.map);
    editor.services.selection.set([made.frame]);
    return { editor, ...made };
  }
  async function read(editor: Editor, map: ElementId): Promise<void> {
    await editor.settled();
    editor.services.decoded.get(shown(editor, map).cut!.asset, cutDecoder);
    await editor.services.decoded.settled();
  }
  /** What is written on the map as it is seen now. */
  const written = (editor: Editor, map: ElementId) => {
    const { w, h } = editor.live.get(map)!.size!;
    const model = shown(editor, map);
    const cut = editor.services.decoded.get(model.cut!.asset, cutDecoder);
    if (cut.state !== "ready") throw new Error(cut.state);
    return namesOn(model, cut.value, { w, h }).names;
  };
  /** Where a name is on the screen. */
  const placeOf = (editor: Editor, map: ElementId, id: string): [number, number] => {
    const { box } = written(editor, map).find((name) => name.id === id)!;
    const unit = lineUnit(editor.live.get(map)!.size!);
    return [20 + ((box[0] + box[2]) / 2) * unit, 130 + ((box[1] + box[3]) / 2) * unit];
  };
  const parts = (editor: Editor) => editor.services.parts.get()?.parts;
  const click = (editor: Editor, [x, y]: readonly [number, number]): void => {
    vi.advanceTimersByTime(1000);
    editor.pointerDown(press(x, y));
    editor.pointerUp(press(x, y));
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("change by one undo step each, and no new data is made for it", async () => {
    const { editor, map } = await ready();
    const { asked } = maker;
    const id = map;
    const ids = [map];
    const first = stored(editor, map);
    const names = (entries: readonly (readonly [string, object])[]) => ({
      names: new Map(entries),
    });
    const before: MapModel[] = [];
    for (const [command, args, wanted] of [
      [MAP_COMMANDS.setLanguage, { ids, language: "nn" }, { language: "nn" }],
      [MAP_COMMANDS.setLanguage, { ids, language: "nb" }, { language: "nb" }],
      [
        MAP_COMMANDS.setLayers,
        { ids, entries: { "countryNames/size": 2, "places/size": 2 } },
        { layers: { countryNames: { size: 2 }, places: { size: 2 } } },
      ],
      [
        MAP_COMMANDS.rename,
        { id, part: NAME, text: " Vårt land " },
        names([["c:AAA", { text: "Vårt land" }]]),
      ],
      [
        MAP_COMMANDS.hideNames,
        { id, parts: [NAME, "name/p:2"] },
        names([
          ["c:AAA", { text: "Vårt land", hide: true }],
          ["p:2", { hide: true }],
        ]),
      ],
      [
        MAP_COMMANDS.resetNames,
        { ids, onlyHidden: true },
        names([["c:AAA", { text: "Vårt land" }]]),
      ],
      [MAP_COMMANDS.resetNames, { ids, parts: [NAME] }, names([])],
      [MAP_COMMANDS.rename, { id, part: "name/p:1", text: "X" }, {}],
      [MAP_COMMANDS.resetNames, { ids }, names([])],
    ] as const) {
      before.push(stored(editor, map));
      const steps = editor.undo.undoStack.length;
      run(editor, command, args);
      expect(editor.undo.undoStack.length, command).toBe(steps + 1);
      expect(stored(editor, map), command).toMatchObject(wanted);
    }
    await editor.settled();
    for (const model of before.reverse()) {
      editor.undo.undo();
      expect(stored(editor, map)).toEqual(model);
    }
    expect(maker.asked).toBe(asked);
    expect(stored(editor, map)).toEqual(first);
    for (const [command, args] of [
      [MAP_COMMANDS.setLanguage, { ids, language: "<b>" }],
      [MAP_COMMANDS.rename, { id, part: "c:AAA", text: "x" }],
      [MAP_COMMANDS.rename, { id, part: NAME, text: 3 }],
      [MAP_COMMANDS.hideNames, { id, parts: [] }],
      [MAP_COMMANDS.hideNames, { id, parts: ["name/x"] }],
      [MAP_COMMANDS.moveNames, { id, parts: ["name/c:ZZZ"], by: [1, 1] }],
      [MAP_COMMANDS.moveNames, { id, parts: [NAME], by: [NaN, 1] }],
      [MAP_COMMANDS.setLayers, { ids, entries: { "sea/size": 2 } }],
      [MAP_COMMANDS.setLayers, { ids, entries: {} }],
    ] as const)
      expect(editor.run(command, args).ok, `${command} ${JSON.stringify(args)}`).toBe(
        false,
      );
  });

  it("are picked with a click before the land under them, moved with a drag, and hidden with Delete", async () => {
    const { editor, frame, map } = await ready();
    const [x, y] = placeOf(editor, map, "c:AAA");
    click(editor, [x, y]);
    expect(parts(editor)).toEqual([NAME]);
    // The land beside it is the land.
    const { w, h } = editor.live.get(map)!.size!;
    const [u, v] = placeOnMap(stored(editor, map).view, { w, h }, ALAND);
    click(editor, [20 + u, 130 + v]);
    expect(parts(editor)).toEqual(["c:AAA"]);
    // A drag of a name that is not picked moves the map; picked, it is the name's.
    click(editor, [x, y]);
    editor.pointerDown(press(x, y));
    editor.pointerMove(press(x + 5, y + 20));
    editor.pointerMove(press(x + 30, y + 50));
    // Shown, and not written before it is let go.
    expect(placeOf(editor, map, "c:AAA")[0]).toBeCloseTo(x + 30, 1);
    expect(stored(editor, map).names.size).toBe(0);
    const steps = editor.undo.undoStack.length;
    editor.pointerUp(press(x + 30, y + 50));
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect(editor.live.localPosition(frame)).toEqual({ x: 20, y: 130 });
    const moved = placeOf(editor, map, "c:AAA");
    expect(moved[0]).toBeCloseTo(x + 30, 1);
    expect(moved[1]).toBeCloseTo(y + 50, 1);
    // The arrow keys move it too, and Escape in a drag puts it back.
    editor.keyDown(key("ArrowLeft"));
    expect(placeOf(editor, map, "c:AAA")[0]).toBeCloseTo(moved[0] - 1, 1);
    const now = placeOf(editor, map, "c:AAA");
    vi.advanceTimersByTime(1000);
    editor.pointerDown(press(...now));
    editor.pointerMove(press(now[0] + 100, now[1]));
    editor.keyDown(key("Escape"));
    editor.pointerUp(press(now[0] + 100, now[1]));
    expect(placeOf(editor, map, "c:AAA")).toEqual(now);
    // Delete hides it and lets go of it; the map stays.
    editor.keyDown(key("Delete"));
    expect(stored(editor, map).names.get("c:AAA")).toMatchObject({ hide: true });
    expect(written(editor, map).some(({ id }) => id === "c:AAA")).toBe(false);
    expect(parts(editor)).toBeUndefined();
    expect(editor.live.isGone(frame)).toBe(false);
  });

  it("are not in the way of the tool that colours countries", async () => {
    const { editor, frame, map } = await ready();
    run(editor, MAP_COMMANDS.pickAreas, { ids: [frame] });
    click(editor, placeOf(editor, map, "c:AAA"));
    expect(parts(editor)).toEqual(["c:AAA"]);
  });

  it("are fetched for a language the map has none in, while the map stays as it is", async () => {
    const { editor, map } = await ready();
    const { asked } = maker;
    const before = stored(editor, map);
    run(editor, MAP_COMMANDS.setLanguage, { ids: [map], language: "de" });
    // At once with the names there are, in English; nothing else is changed.
    expect(shown(editor, map).cut).toEqual(before.cut);
    expect(written(editor, map).map(({ text }) => text)).toContain("Aland");
    await read(editor, map);
    expect(maker.asked).toBe(asked + 1);
    const after = stored(editor, map);
    expect(after.view).toEqual(before.view);
    expect(after.cut).toMatchObject({ for: before.view.id, language: "de" });
    // One step back and forth; Norwegian and English are in that data too.
    editor.undo.undo();
    expect(stored(editor, map).language).toBe("en");
    editor.undo.redo();
    run(editor, MAP_COMMANDS.setLanguage, { ids: [map], language: "nb" });
    await editor.settled();
    expect(maker.asked).toBe(asked + 1);
    check(editor, stored, "after other languages");
  });

  it("are not fetched at the cost of coarser lines, but for a map that is coarse", async () => {
    for (const [missing, message] of [
      ["offline", "galatsa.map:language.offline"],
      ["absent", "galatsa.map:language.absent"],
    ] as const) {
      const { editor, map } = await ready();
      const { cut } = stored(editor, map);
      maker.missing = missing;
      run(editor, MAP_COMMANDS.setLanguage, { ids: [map], language: "de" });
      await editor.settled();
      expect(stored(editor, map).cut).toEqual(cut);
      expect(editor.notice).toMatchObject({ message });
      maker.missing = false;
    }
    maker.missing = "absent";
    const { editor, map } = await ready();
    expect(stored(editor, map).cut).toMatchObject({ coarse: true });
    run(editor, MAP_COMMANDS.setLanguage, { ids: [map], language: "de" });
    await editor.settled();
    expect(stored(editor, map).cut).toMatchObject({ coarse: true, language: "de" });
    // The finer data has the names in the same language, and the map keeps it.
    maker.missing = false;
    run(editor, MAP_COMMANDS.updateData, { ids: [map] });
    await vi.waitFor(() => expect(editor.services.imports.running()).toBe(false));
    await editor.settled();
    const finer = stored(editor, map);
    expect(finer.cut).toMatchObject({ language: "de" });
    expect(finer.cut?.coarse).toBeUndefined();
  });

  it("keep all work where the names never come: saving, the map and what is on it", async () => {
    const assets = memoryAssets();
    const { editor, map } = await ready(open(undefined, assets));
    const { cut } = stored(editor, map);
    maker.isHung = true;
    run(editor, MAP_COMMANDS.setLanguage, { ids: [map], language: "de" });
    run(editor, MAP_COMMANDS.rename, { id: map, part: NAME, text: "Unser Land" });
    await microtasks();
    expect(editor.derived.running).toBe(1);
    const saved = readMap(toSnapshot(editor.doc).elements[map]!.data, () => {});
    expect(saved).toMatchObject({ language: "de", cut });
    expect(saved.names.get("c:AAA")).toEqual({ text: "Unser Land" });
    // Opened by another, where they can be had: seen in that language, nothing written.
    maker = equipForTests();
    const other = open(forkDoc(editor.doc), assets);
    await read(other, map);
    expect(stored(other, map).cut).toEqual(cut);
    expect(shown(other, map).cut).toMatchObject({ language: "de" });
  });

  it("are both users' where they change them at the same time", async () => {
    const assets = memoryAssets();
    const { editor: a, map, frame } = await ready(open(undefined, assets));
    const { editor: b } = await ready(open(forkDoc(a.doc), assets), { map, frame });
    run(a, MAP_COMMANDS.setLanguage, { ids: [map], language: "de" });
    run(a, MAP_COMMANDS.hideNames, { id: map, parts: ["name/p:2"] });
    run(b, MAP_COMMANDS.rename, { id: map, part: NAME, text: "Vårt" });
    run(b, MAP_COMMANDS.moveNames, { id: map, parts: [NAME, "name/p:1"], by: [5, 5] });
    await a.settled();
    syncDocs(a.doc, b.doc);
    await b.settled();
    expect(stored(a, map)).toEqual(stored(b, map));
    const { names, language, cut } = stored(a, map);
    expect(language).toBe("de");
    expect(cut).toMatchObject({ language: "de" });
    expect(names.get("p:2")).toEqual({ hide: true });
    expect(names.get("c:AAA")).toMatchObject({ text: "Vårt", move: expect.any(Array) });
    expect(names.get("p:1")).toMatchObject({ move: expect.any(Array) });
  });

  it("are said by the panel: what is picked, what there is, and what is hidden", async () => {
    const { editor, map } = await ready();
    const context = () => editor.host.commands.context(editor.environment());
    const actions = new MapPanelActions(context);
    const state = () => namesPanelState(panelState(context())!, context());
    expect(state()).toMatchObject({ picked: [], hidden: 0, language: "en" });
    expect(state().listed.find(({ layer }) => layer === "countryNames")!.names).toEqual([
      { part: NAME, text: "Aland" },
      { part: "name/c:BBB", text: "Bland" },
    ]);
    actions.pick(panelState(context())!, NAME);
    expect(state().picked).toEqual([
      { part: NAME, text: "Aland", known: "Aland", choice: undefined },
    ]);
    actions.rename(map, NAME, "Our land");
    expect(state().picked).toMatchObject([{ text: "Our land", known: "Aland" }]);
    actions.hideNames(map, [NAME]);
    expect(state()).toMatchObject({ picked: [], hidden: 1 });
    actions.showNames([map]);
    expect(state().hidden).toBe(0);
    expect(stored(editor, map).names.get("c:AAA")).toEqual({ text: "Our land" });
    // All names larger in one step, and back.
    actions.sizeNames([map], 1.5);
    expect(actions.nameSize(panelState(context())!)).toEqual({
      value: 1.5,
      isMixed: false,
    });
    actions.resetLayers(panelState(context())!, ["placeNames"]);
    expect(actions.nameSize(panelState(context())!).isMixed).toBe(true);
  });
});

describe("a map opened with the data of another view", () => {
  it("is shown right from memory, the document untouched until the user's next change", async () => {
    const first = open();
    const { frame, map } = insert(first);
    await first.settled();
    // The program stopped before the data for the new view was made.
    maker.isHung = true;
    run(first, MAP_COMMANDS.setView, { id: map, view: viewOf([45, 41]) });
    const doc = forkDoc(first.doc);
    maker.isHung = false;
    const before = Y.encodeStateAsUpdate(doc);
    const editor = open(doc);
    expect(stored(editor, map).cut!.for).not.toBe(stored(editor, map).view.id);
    await editor.settled();
    check(editor, shown, "opened");
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    run(editor, "galatsa.basics/move", { ids: [frame], dx: 1, dy: 0 });
    await microtasks();
    check(editor, stored, "after a change");
    editor.undo.undo();
    await microtasks();
    check(editor, stored, "after the undo of it");
  });
});

describe("a map made of other data than there is now", () => {
  /** What is asked of the map data, and what the panel offers. */
  const outdated = (editor: Editor, { frame }: MadeMap): string | null => {
    editor.services.selection.set([frame]);
    return panelState(editor.host.commands.context(editor.environment()))!.outdated;
  };
  const isOffered = (editor: Editor): boolean =>
    editor.host.commands.isVisible(MAP_COMMANDS.updateData, editor.environment());
  const dataOf = async (editor: Editor, id: ElementId): Promise<string> => {
    const { cut } = stored(editor, id);
    editor.services.decoded.get(cut!.asset, cutDecoder);
    await editor.services.decoded.settled();
    const read = editor.services.decoded.get(cut!.asset, cutDecoder);
    if (read.state !== "ready") throw new Error(read.state);
    return read.value.data;
  };
  /** Runs what the user asks for, until the map has what it wants. */
  const update = async (editor: Editor, { frame }: MadeMap): Promise<void> => {
    run(editor, MAP_COMMANDS.updateData, { ids: [frame] });
    await vi.waitFor(() => expect(editor.services.imports.running()).toBe(false));
    await editor.settled();
  };

  it("gets the data there is now as one undo step, and keeps all the user has chosen", async () => {
    maker.data = "ne5.1.2-1";
    const editor = open();
    const one = insert(editor);
    const other = insert(editor, viewOf([10, 50]), { x: 900, y: 100, w: 640, h: 360 });
    await editor.settled();
    run(editor, MAP_COMMANDS.colourAreas, {
      id: one.map,
      parts: ["c:GEO"],
      fill: "#ff0000",
    });
    run(editor, MAP_COMMANDS.setLayer, {
      ids: [one.map],
      layer: "roads",
      values: { on: false },
    });
    await editor.settled();
    maker.data = DATA_SET;
    const before = [stored(editor, one.map), stored(editor, other.map)] as const;
    expect(await dataOf(editor, one.map)).toBe("ne5.1.2-1");
    expect(outdated(editor, one)).toBe("older");
    expect(isOffered(editor)).toBe(true);
    // In quick mode nobody is asked to think of it.
    editor.services.mode.set("quick");
    expect(isOffered(editor)).toBe(false);
    editor.services.mode.set("advanced");

    const steps = editor.undo.undoStack.length;
    await update(editor, one);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    check(editor, stored, "updated");
    const now = stored(editor, one.map);
    expect(await dataOf(editor, one.map)).toBe(DATA_SET);
    expect(outdated(editor, one)).toBeNull();
    // The same view, and all else as it was.
    const { cut: _c, relief: _r, heights: _h, view, ...rest } = now;
    const { cut: _c2, relief: _r2, heights: _h2, view: was, ...restBefore } = before[0];
    expect({ ...view, id: "" }).toEqual({ ...was, id: "" });
    expect(rest).toEqual(restBefore);
    expect(rest.areas.get("c:GEO")).toEqual({ fill: "#ff0000" });
    // The other map is not touched, and has old data still.
    expect(stored(editor, other.map)).toEqual(before[1]);
    expect(await dataOf(editor, other.map)).toBe("ne5.1.2-1");
    expect(outdated(editor, other)).toBe("older");

    // The very data it had is back, and not the same made of the new.
    editor.undo.undo();
    await microtasks();
    expect(stored(editor, one.map)).toEqual(before[0]);
    editor.undo.redo();
    await microtasks();
    expect(stored(editor, one.map)).toEqual(now);
  });

  it("is not offered what is no newer: the same data, or a later version's", async () => {
    for (const data of [DATA_SET, "ne6.0.0-1", undefined]) {
      maker.data = data;
      const editor = open();
      const map = insert(editor);
      await editor.settled();
      await dataOf(editor, map.map);
      expect(outdated(editor, map)).toBeNull();
      expect(isOffered(editor)).toBe(false);
      expect(editor.run(MAP_COMMANDS.updateData, { ids: [map.frame] }).ok).toBe(false);
    }
  });

  it("is told of coarse data, in quick mode too, and gets the fine once it is to be had", async () => {
    maker.missing = "offline";
    const editor = open();
    const map = insert(editor);
    await editor.settled();
    // Said once, for the lines and the mountains together.
    expect(editor.notice).toMatchObject({ message: "galatsa.map:coarser" });
    expect(stored(editor, map.map).cut).toMatchObject({ coarse: true });
    expect(stored(editor, map.map).relief).toMatchObject({ coarse: true });
    editor.services.mode.set("quick");
    expect(outdated(editor, map)).toBe("coarse");
    expect(isOffered(editor)).toBe(true);

    // Still without: the map is left as it is, with no undo step, and that is said.
    const before = stored(editor, map.map);
    const steps = editor.undo.undoStack.length;
    await update(editor, map);
    expect(stored(editor, map.map)).toEqual(before);
    expect(editor.undo.undoStack).toHaveLength(steps);
    expect(editor.notice).toMatchObject({ message: "galatsa.map:update.coarser" });

    maker.missing = false;
    await update(editor, map);
    check(editor, stored, "finer");
    const now = stored(editor, map.map);
    expect([now.cut, now.relief].map((made) => made?.coarse)).toEqual([
      undefined,
      undefined,
    ]);
    expect(outdated(editor, map)).toBeNull();
    // In the document there is nothing to say so but where it is coarse.
    const { cut } = editor.scene.stored(map.map)!.data as { cut: object };
    expect(Object.keys(cut).sort()).toEqual(["aspect", "asset", "for"]);
  });

  it("is told before the view is taken that the map will be coarse", async () => {
    const editor = open();
    const map = insert(editor);
    await editor.settled();
    maker.missing = "absent";
    editor.services.selection.set([map.frame]);
    editor.services.tools.pick(VIEW_TOOL);
    const chooser = chooserOf(editor.doc)!;
    // The names tell, before anything is made for a view.
    await vi.waitFor(() => expect(chooser.coarser).toBe("absent"));
    await pageKit();
    // The whole world is made of the coarse data anyway.
    await chooser.chooseQuick("world", "");
    expect(chooser.coarser).toBe(false);
    await chooser.chooseQuick("nordic", "Nordic");
    expect(chooser.coarser).toBe("absent");
    // What was kept of the fine data is enough here.
    maker.missing = false;
    chooser.zoom(2);
    await vi.waitFor(() => expect(chooser.coarser).toBe(false));
    chooser.cancel();
    // Of a map to come, already before a place is chosen.
    maker.missing = "offline";
    editor.services.tools.pick(NEW_MAP_TOOL);
    await vi.waitFor(() => expect(chooserOf(editor.doc)!.coarser).toBe("offline"));
  });
});

describe("the terrain of a map", () => {
  const set = (editor: Editor, id: ElementId, key: string, value: unknown): void => {
    const [layer, property] = key.split("/") as [string, string];
    run(editor, MAP_COMMANDS.setLayer, {
      ids: [id],
      layer,
      values: { [property]: value },
    });
  };

  it("is made when it is turned on, and out of the document in the step that turns it off", async () => {
    const editor = open();
    const { map } = insert(editor);
    await editor.settled();
    check(editor, stored, "inserted");
    const { relief, view } = stored(editor, map);
    expect(relief).not.toBeNull();
    expect(stored(editor, map).heights).toBeNull();
    const steps = editor.undo.undoStack.length;

    set(editor, map, "relief/on", false);
    expect(stored(editor, map).relief).toBeNull();
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    editor.undo.undo();
    expect(stored(editor, map).relief).toEqual(relief);
    editor.undo.redo();
    expect(stored(editor, map).relief).toBeNull();
    await editor.settled();
    check(editor, stored, "off");

    set(editor, map, "heights/on", true);
    await editor.settled();
    check(editor, stored, "height colours");
    // On again: remembered, not made again; and the same map all along.
    set(editor, map, "relief/on", true);
    await microtasks();
    expect(stored(editor, map).relief).toEqual(relief);
    expect(maker.reliefs).toBe(1);
    expect(stored(editor, map).view).toEqual(view);

    // A colour set without relief takes it out as well, and an undo has it back.
    set(editor, map, "relief/on", null);
    run(editor, MAP_COMMANDS.setTheme, { ids: [map], theme: "plain" });
    expect(stored(editor, map).relief).toBeNull();
    editor.undo.undo();
    expect(stored(editor, map).relief).toEqual(relief);
  });

  it("gets no new picture for another strength, which is one undo step", async () => {
    const editor = open();
    const { map } = insert(editor);
    await editor.settled();
    const steps = editor.undo.undoStack.length;
    const { relief, cut } = stored(editor, map);
    set(editor, map, "relief/strength", 0.2);
    await editor.settled();
    expect(stored(editor, map)).toMatchObject({
      relief,
      cut,
      layers: { relief: { strength: 0.2 } },
    });
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect([maker.reliefs, maker.asked]).toEqual([1, 2]);
  });

  it("is not written when it comes after the layer was turned off, nor waited for by a save", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const editor = open();
      maker.isHung = true;
      const { map } = insert(editor);
      const saved = editor.settleForSave();
      await vi.advanceTimersByTimeAsync(5000);
      await saved;
      expect(stored(editor, map).relief).toBeNull();
      set(editor, map, "relief/on", false);
      maker.isHung = false;
      run(editor, MAP_COMMANDS.setView, { id: map, view: viewOf([45, 42]) });
      vi.useRealTimers();
      await editor.settled();
      check(editor, stored, "with its lines and no relief");
      expect(maker.reliefs).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

const press = (x: number, y: number) =>
  ({
    x,
    y,
    pointerType: "mouse",
    button: 0,
    pressure: 0.5,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
  }) as const;
const key = (name: string) => ({
  key: name,
  code: name,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  altGraph: false,
});
const KAUKASUS: FoundPlace = {
  id: "g:1",
  name: "Kaukasus",
  kind: "region",
  box: [38, 40, 50, 45],
};

describe("the tool", () => {
  beforeEach(async () => {
    await pageKit();
  });

  /** A map with the tool that chooses its view, and where it is on screen. */
  async function choosing() {
    const editor = open();
    const made = insert(editor);
    await editor.settled();
    run(editor, MAP_COMMANDS.changeView, { ids: [made.frame] });
    expect(editor.tools.current).toBe(VIEW_TOOL);
    return { editor, ...made };
  }

  it("holds a drag, the wheel and the keys back until Enter, as one undo step", async () => {
    const { editor, map } = await choosing();
    const { view } = stored(editor, map);
    const steps = editor.undo.undoStack.length;
    editor.pointerDown(press(420, 280));
    editor.pointerMove(press(320, 300));
    editor.pointerUp(press(320, 300));
    editor.zoomAt({ x: 300, y: 200 }, 1.5);
    editor.keyDown(key("ArrowLeft"));
    editor.keyDown(key("+"));
    const held = shown(editor, map).view;
    expect(held).not.toEqual(view);
    expect(stored(editor, map).view).toEqual(view);
    // The camera stayed where it was.
    expect(editor.camera).toMatchObject({ cx: 500, cy: 400, zoom: 1 });
    editor.keyDown(key("Enter"));
    await microtasks();
    expect(editor.tools.current).toBe("galatsa.select/select");
    expect(stored(editor, map).view).toEqual(held);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    await editor.settled();
    check(editor, stored, "chosen");
    editor.undo.undo();
    await microtasks();
    expect(stored(editor, map).view).toEqual(view);
    check(editor, stored, "undone");
  });

  it("keeps the place the pointer took hold of under it", async () => {
    const { editor, map } = await choosing();
    const place = chooserOf(editor.doc)!.placeAt([0.5, 0.3])!;
    editor.pointerDown(press(420, 292));
    editor.pointerMove(press(200, 180));
    // The map is at 100, 100 on screen and 640 wide.
    const { view } = shown(editor, map);
    const [x, y] = placeOnMap(view, { w: 640, h: 360 }, place);
    expect(x + 100).toBeCloseTo(200, 3);
    expect(y + 100).toBeCloseTo(180, 3);
    editor.pointerUp(press(200, 180));
  });

  it("gives everything back at Escape, and takes it at a click outside or another tool", async () => {
    const { editor, map } = await choosing();
    const { view } = stored(editor, map);
    const steps = editor.undo.undoStack.length;
    editor.keyDown(key("ArrowUp"));
    editor.keyDown(key("Escape"));
    await microtasks();
    expect(shown(editor, map).view).toEqual(view);
    expect(editor.undo.undoStack).toHaveLength(steps);
    expect(editor.tools.current).toBe("galatsa.select/select");

    for (const leave of [
      () => {
        editor.pointerDown(press(20, 20));
        editor.pointerUp(press(20, 20));
      },
      () => editor.tools.select("galatsa.select/frame"),
      // The presentation is saved, shown, exported or closed.
      () => void editor.settleForSave(),
      () => editor.setInputEnabled(false),
    ]) {
      editor.services.selection.set([mapsOf(editor)[0]!.frame!]);
      const before = stored(editor, map).view;
      run(editor, MAP_COMMANDS.changeView, { ids: [...editor.selection] });
      editor.keyDown(key("ArrowRight"));
      const held = shown(editor, map).view;
      leave();
      expect(stored(editor, map).view).toEqual(held);
      expect(held).not.toEqual(before);
      editor.tools.selectDefault();
      await microtasks();
    }
  });

  it("writes what it holds also when something else has ended its gesture", async () => {
    const { editor, map } = await choosing();
    editor.keyDown(key("ArrowRight"));
    const held = shown(editor, map).view;
    // A colour dragged in the properties panel, and let go of.
    editor.host.commands.beginGesture(editor.environment()).cancel();
    editor.tools.select("galatsa.select/frame");
    expect(stored(editor, map).view).toEqual(held);
  });

  it("is put away when the map goes, and refused for a locked one", async () => {
    const { editor, frame, map } = await choosing();
    editor.undo.undo();
    editor.renderNow();
    await microtasks();
    expect(mapsOf(editor)).toEqual([]);
    expect(editor.tools.current).toBe("galatsa.select/select");
    editor.undo.redo();
    editor.services.selection.set([frame]);
    run(editor, "galatsa.basics/lock", { ids: [frame] });
    expect(editor.isEnabled(MAP_COMMANDS.changeView, { ids: [frame] })).toBe(false);
    expect(editor.run(MAP_COMMANDS.setView, { id: map, view: viewOf([1, 1]) }).ok).toBe(
      false,
    );
  });

  it("makes a new map with a drag, with a click, and with a place that is looked up", async () => {
    const editor = open();
    editor.tools.select(NEW_MAP_TOOL);
    editor.pointerDown(press(200, 200));
    editor.pointerMove(press(600, 500));
    editor.pointerUp(press(600, 500));
    expect(editor.tools.current).toBe(VIEW_TOOL);
    const [drawn] = mapsOf(editor);
    expect(editor.live.get(drawn!.frame!)!.size).toEqual({ w: 400, h: 300 });
    expect(stored(editor, drawn!.id).view.projection).toBe("world");
    editor.keyDown(key("Escape"));
    await microtasks();
    // The map stays; only what was chosen in the tool is given back.
    expect(mapsOf(editor)).toHaveLength(1);

    editor.tools.select(NEW_MAP_TOOL);
    editor.pointerDown(press(500, 400));
    editor.pointerUp(press(500, 400));
    const clicked = mapsOf(editor)[1]!;
    const { w, h } = editor.live.get(clicked.frame!)!.size!;
    expect([w, h]).toEqual([600, 337.5]);
    editor.keyDown(key("Enter"));
    await microtasks();
  });

  it("takes Enter for the place that is written, though the answer comes later", async () => {
    const editor = open();
    editor.tools.select(NEW_MAP_TOOL);
    maker.places = [KAUKASUS];
    maker.searchTakes = 5;
    const search = new PlaceSearch(
      editor.doc,
      (label) => editor.i18n.t(label),
      () => {},
    );
    const steps = editor.undo.undoStack.length;
    search.write("Kauk");
    const early = search.enter();
    search.write("Kaukasus");
    // More was written after the first Enter: it was not for that.
    expect(await early).toBe(false);
    expect(mapsOf(editor)).toEqual([]);
    expect(await search.enter()).toBe(true);
    await microtasks();
    const [made] = mapsOf(editor);
    expect(toSnapshot(editor.doc).elements[made!.frame!]!.name).toBe("Kaukasus");
    expect(stored(editor, made!.id).view.center[0]).toBeCloseTo(44, 0);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect(editor.tools.current).toBe("galatsa.select/select");
    await editor.settled();
    check(editor, stored, "from a search");

    // Nothing by that name: the tool stays, and says so.
    editor.tools.select(NEW_MAP_TOOL);
    maker.places = [];
    search.write("Qqq");
    expect(await search.enter()).toBe(false);
    expect(search.state.isMissing).toBe(true);
    expect(mapsOf(editor)).toHaveLength(1);
    // The Nordic countries are no place in the map data, but one of the quick choices.
    search.write("norden");
    expect(await search.enter()).toBe(true);
    expect(mapsOf(editor)).toHaveLength(2);
  });

  it("puts a new map in the frame that is in the middle, but not in or right on another map", async () => {
    const editor = open();
    maker.places = [KAUKASUS];
    const search = new PlaceSearch(
      editor.doc,
      (label) => editor.i18n.t(label),
      () => {},
    );
    const make = async (): Promise<ElementId> => {
      const before = mapsOf(editor).length;
      editor.tools.select(NEW_MAP_TOOL);
      search.write("Kaukasus");
      expect(await search.enter()).toBe(true);
      await microtasks();
      expect(mapsOf(editor)).toHaveLength(before + 1);
      return editor.selection[0]!;
    };
    const slide = editor.run<ElementId>("galatsa.basics/frame", {
      rect: { x: 100, y: 100, w: 800, h: 600 },
    });
    if (!slide.ok) throw new Error(slide.reason);
    const first = await make();
    expect(editor.live.parentOf(first)).toBe(slide.value);
    const second = await make();
    expect(editor.live.parentOf(second)).toBe(slide.value);
    const third = await make();
    const at = [first, second, third].map((id) => editor.live.localPosition(id).x);
    expect(at[1]! - at[0]!).toBeCloseTo(30, 5);
    expect(at[2]! - at[1]!).toBeCloseTo(30, 5);
  });

  it("names the frame after the place looked up, but not one the user has named", async () => {
    const { editor, frame } = await choosing();
    const name = (): string => toSnapshot(editor.doc).elements[frame]!.name;
    await chooserOf(editor.doc)!.choose(KAUKASUS);
    editor.keyDown(key("Enter"));
    expect(name()).toBe("Kaukasus");
    // A wrong one is put right by the next.
    editor.services.selection.set([frame]);
    await microtasks();
    run(editor, MAP_COMMANDS.changeView, { ids: [frame] });
    await chooserOf(editor.doc)!.choose({
      ...KAUKASUS,
      name: "Georgia",
      box: [40, 41, 47, 43],
    });
    editor.keyDown(key("Enter"));
    await microtasks();
    expect(name()).toBe("Georgia");
    run(editor, "galatsa.basics/rename", { id: frame, name: "My map" });
    run(editor, MAP_COMMANDS.changeView, { ids: [frame] });
    await chooserOf(editor.doc)!.choose(KAUKASUS);
    editor.keyDown(key("Enter"));
    expect(name()).toBe("My map");
  });
});
