// SPDX-License-Identifier: GPL-3.0-or-later

// Maps in the editor with the program's extensions
// (docs/adr/0074-inserting-a-map.md), with a maker of maps that runs here and
// not in a worker: a map always fills its frame and has the data for what it
// shows, whatever is done; what lies on it stays at its place on the globe; an
// undo has the map as it was at once; two users who change it at the same time
// end with one whole map; and the tool that chooses what it shows.

import { FRAME_TYPE, type ElementId } from "@galatsa/core";
import {
  forkDoc,
  initDocument,
  syncDocs,
  toSnapshot,
  trackWork,
} from "@galatsa/core/ydoc";
import { Editor, loadExtensions } from "@galatsa/editor";
import { BACKGROUND_SLOT, type AssetStore } from "@galatsa/extension-api/editing";
import {
  MAP_COMMANDS,
  MAP_TYPE,
  NEW_MAP_TOOL,
  SET_TERRAIN,
  VIEW_TOOL,
  readMap,
  type MapModel,
  type MapView,
} from "@galatsa/extension-map";
import {
  PlaceSearch,
  chooserOf,
  showsTerrain,
  equipForTests,
  pageKit,
  placeOnMap,
  type FoundPlace,
  type TestMaker,
} from "@galatsa/extension-map/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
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

function open(doc?: Y.Doc): Editor {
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
    assetStore: memoryAssets(),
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
              SET_TERRAIN,
              {
                ids: [chosen.id],
                key: pick(["relief/on", "heights/on", "forest/on"]),
                value: next() < 0.5,
              },
            ],
            [SET_TERRAIN, { ids: [chosen.id], key: "relief/strength", value: next() }],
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
              editor.run(SET_TERRAIN, {
                ids: [map],
                key: next() < 0.5 ? "relief/on" : "heights/on",
                value: next() < 0.5,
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
      run(a, SET_TERRAIN, { ids: [map], key: "forest/on", value: false });
      await a.settled();
      check(a, stored, `seed ${seed}, after the next change of the map`);
      syncDocs(a.doc, b.doc);
      await b.settled();
      check(b, stored, `seed ${seed}, at the other's`);
    }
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

describe("the terrain of a map", () => {
  const set = (editor: Editor, id: ElementId, key: string, value: unknown): void =>
    run(editor, SET_TERRAIN, { ids: [id], key, value });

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
