// SPDX-License-Identifier: GPL-3.0-or-later

// Editing the path on the canvas (docs/adr/0020) in the real editor, in
// Node, drawing nothing: each action of the path tool is one undo step that
// undo takes back whole; slides that follow any element, and follow it when
// it moves, turns and changes size; the overview; what the tool draws is
// what the player shows; new frames as slides; and the selection's context
// menu. The test editor shows root space one to one: a screen pixel is a
// world unit.

import { fitToAspect, type ElementId, type Rect } from "@galatsa/core";
import { BACKGROUND_SLOT } from "@galatsa/core";
import { addStop, insertRouteEntry, setExt, setStopView } from "@galatsa/core/ydoc";
import { Editor, loadExtensions, menuEntries, openContextMenu } from "@galatsa/editor";
import { BASICS } from "@galatsa/extension-basics";
import { fixturesExtension, visibleState } from "@galatsa/extension-basics/testing";
import { shapeExtension, SHAPE_INSERT } from "@galatsa/extension-examples";
import { FRAME_TOOL, SELECT_TOOL } from "@galatsa/extension-select";
import { TEXT_COMMANDS, TEXT_TYPE, textExtension } from "@galatsa/extension-text";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { viewOfRegion } from "@galatsa/player";
import type { DrawContext, Path } from "@galatsa/extension-api";
import type { Canvas2D } from "@galatsa/renderer";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { initDocument } from "@galatsa/core/ydoc";
import {
  KNOB_OFFSET,
  NEW_FRAMES_AS_SLIDES_SETTING,
  PATH_TOOL,
  REMOVE_DISTANCE,
  ROUTES,
  ROUTES_PANEL,
  currentChoice,
  pathPicture,
  readRoutes,
  regionOf,
  routesExtension,
  type AddedStop,
} from "./index.ts";
import { entryOrder, routeSteps, liveRoutes } from "./model.ts";
import { markPoint, plusPoint, targetAt } from "./path-tool.ts";

const INSERT_FRAME = "test.fixtures/insert-frame";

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

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
});

function setup() {
  const i18n = createI18n({ locale: "en", dev: false, storage: memoryLocaleStorage() });
  const loaded = loadExtensions(i18n, [
    textExtension,
    shapeExtension,
    fixturesExtension,
    routesExtension,
  ]);
  if (loaded.problems.length > 0)
    throw new Error(loaded.problems.map((p) => `${p.extension}: ${p.detail}`).join("; "));
  const doc = new Y.Doc();
  initDocument(doc);
  const editor = new Editor({
    doc,
    host: loaded.host,
    i18n,
    platform: { mac: false },
    schedule: () => () => {},
    defaultTool: SELECT_TOOL,
    textSessions: (id) => ({
      id,
      element: {} as HTMLElement,
      composing: false,
      setContent() {},
      setTarget() {},
      selection: () => ({ index: 0, length: 0 }),
      select() {},
      contentHeight: () => 0,
      end() {},
    }),
  });
  editors.push(editor);
  editor.attach(nullContext(), { width: 1000, height: 800, devicePixelRatio: 1 });
  editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 1 });
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = editor.run<R>(id, args);
    if (!outcome.ok)
      throw new Error(`${id} ${outcome.reason}: ${String(outcome.error ?? "")}`);
    return outcome.value;
  };
  const frame = (x: number, y: number, w = 200, h = 100): ElementId =>
    must<ElementId>(INSERT_FRAME, { x, y, w, h });
  const shape = (x: number, y: number, w = 40, h = 40): ElementId =>
    must<ElementId>(SHAPE_INSERT, { kind: "rect", x, y, w, h });
  const route = () => currentChoice(doc, readRoutes(doc)).route;
  /** The stops of the path shown, in order. */
  const steps = () => {
    const r = route();
    return r === null ? [] : routeSteps(readRoutes(doc), r).map((s) => s.stop);
  };
  /** What each slide of the path shown follows (an element id, or the kind of its view). */
  const follows = () =>
    steps().map((stop) => {
      const view = readRoutes(doc).stops[stop]!.view;
      return view.kind === "element" ? view.element : view.kind;
    });
  const edit = () => {
    must(ROUTES.editPath);
    expect(editor.tools.current).toBe(PATH_TOOL);
  };
  return { editor, doc, must, frame, shape, route, steps, follows, edit };
}

type Setup = ReturnType<typeof setup>;

function input(x: number, y: number, button = 0) {
  return {
    x,
    y,
    pointerType: "mouse" as const,
    button,
    pressure: 0.5,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
  };
}

function click(t: Setup, x: number, y: number): void {
  t.editor.pointerDown(input(x, y));
  t.editor.pointerUp(input(x, y));
}

function drag(t: Setup, from: { x: number; y: number }, to: { x: number; y: number }) {
  t.editor.pointerMove(input(from.x, from.y));
  t.editor.pointerDown(input(from.x, from.y));
  for (let i = 1; i <= 4; i++) {
    const k = i / 4;
    t.editor.pointerMove(
      input(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k),
    );
  }
  t.editor.pointerUp(input(to.x, to.y));
}

function key(t: Setup, k: string) {
  return t.editor.keyDown({
    key: k,
    code: k,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    altGraph: false,
  });
}

/** A drawing context that records paths, fills and strokes. */
function recorder() {
  const calls: string[] = [];
  const path = (): Path =>
    new Proxy({} as Path, {
      get:
        (_t, name) =>
        (...args: number[]) =>
          calls.push(`${String(name)} ${args.join(" ")}`),
    });
  const ctx: DrawContext = {
    scale: 1,
    detail: "full",
    view: { x: 0, y: 0, w: 800, h: 600 },
    createPath: path,
    keptPath: path,
    fill: (_p, color) => calls.push(`fill ${color}`),
    stroke: (_p, style) => calls.push(`stroke ${style.color}`),
    withOpacity: (_a, draw) => draw(),
    withClip: (_p, draw) => draw(),
    withOffset: (_x, _y, draw) => draw(),
    drawImage: () => "drawn",
    decoded: () => ({ state: "missing" }),
    layoutText: () => ({ width: 10, height: 10, lineCount: 1 }),
    drawText: (_l, x, y) => calls.push(`text ${x} ${y}`),
    t: (label) => label,
  };
  return { ctx, calls };
}

/** Runs `act` and checks that it made exactly one undo step, which undo takes back whole. */
function oneStep(t: Setup, what: string, act: () => void): void {
  const before = JSON.stringify(visibleState(t.doc));
  const depth = t.editor.undo.undoStack.length;
  act();
  expect(t.editor.undo.undoStack.length, `${what} makes one step`).toBe(depth + 1);
  const after = JSON.stringify(visibleState(t.doc));
  expect(after, `${what} changes the document`).not.toBe(before);
  t.editor.undo.undo();
  expect(JSON.stringify(visibleState(t.doc)), `undo of ${what}`).toBe(before);
  t.editor.undo.redo();
  expect(JSON.stringify(visibleState(t.doc)), `redo of ${what}`).toBe(after);
}

/** Runs `act` and checks that it changed nothing in the document and made no step. */
function noStep(t: Setup, act: () => void): void {
  const before = JSON.stringify(visibleState(t.doc));
  const depth = t.editor.undo.undoStack.length;
  act();
  expect(t.editor.undo.undoStack.length).toBe(depth);
  expect(JSON.stringify(visibleState(t.doc))).toBe(before);
}

/** The centre of slide `i` of the path shown, on screen (the same as root space here). */
function centre(t: Setup, i: number) {
  return pathPicture(t.doc).slides[i]!.centre;
}

describe("the path tool", () => {
  it("is started from the panel's command and ended with Escape, with the panel open", async () => {
    const t = setup();
    t.edit();
    expect(t.editor.services.panels.isOpen(ROUTES_PANEL)).toBe(true);
    expect(key(t, "Escape")).toEqual({ kind: "tool-key" });
    // The tool is done once the key has been handled.
    await Promise.resolve();
    expect(t.editor.tools.current).toBe(SELECT_TOOL);
    // P picks it too, like any tool's key.
    key(t, "p");
    expect(t.editor.tools.current).toBe(PATH_TOOL);
  });

  it("puts a clicked frame or element last in the path, one step each; the last one again does nothing", () => {
    const t = setup();
    const f = t.frame(100, 100, 200, 100);
    const s = t.shape(600, 500);
    t.edit();
    // A frame's background, then an element: a new path for the first.
    oneStep(t, "a click on a frame", () => click(t, 150, 150));
    expect(liveRoutes(readRoutes(t.doc))).toHaveLength(1);
    oneStep(t, "a click on an element", () => click(t, 620, 520));
    expect(t.follows()).toEqual([f, s]);
    const sr = readRoutes(t.doc);
    expect(t.steps().map((stop) => sr.stops[stop]!.view)).toEqual([
      { kind: "element", element: f, padding: 0 },
      { kind: "element", element: s, padding: 0.1 },
    ]);
    // The last slide follows it already: nothing.
    noStep(t, () => click(t, 620, 520));
    // Empty canvas: nothing.
    noStep(t, () => click(t, 900, 50));
    // A drag on an element moves the canvas instead.
    const camera = t.editor.services.camera.get();
    noStep(t, () => drag(t, { x: 150, y: 150 }, { x: 250, y: 150 }));
    expect(t.editor.services.camera.get().cx).toBeCloseTo(camera.cx - 100, 9);
  });

  it("puts a slide right after a mark dragged from its plus, and between two slides from a line's plus", () => {
    const t = setup();
    const a = t.frame(0, 0, 160, 90);
    const b = t.frame(600, 0, 160, 90);
    const c = t.shape(300, 500);
    const d = t.shape(700, 500);
    t.edit();
    click(t, 20, 20);
    click(t, 620, 20);
    expect(t.follows()).toEqual([a, b]);
    // From the last mark's plus: a new slide last.
    const last = centre(t, 1);
    oneStep(t, "a drag from the last mark's plus", () =>
      drag(t, { x: last.x + KNOB_OFFSET, y: last.y }, { x: 320, y: 520 }),
    );
    expect(t.follows()).toEqual([a, b, c]);
    // From the plus on the line between the first two: in between.
    const p = {
      x: (centre(t, 0).x + centre(t, 1).x) / 2,
      y: (centre(t, 0).y + centre(t, 1).y) / 2,
    };
    oneStep(t, "a drag from a line's plus", () => drag(t, p, { x: 720, y: 520 }));
    expect(t.follows()).toEqual([a, d, b, c]);
    // Let go on empty canvas: nothing.
    const q = {
      x: (centre(t, 0).x + centre(t, 1).x) / 2,
      y: (centre(t, 0).y + centre(t, 1).y) / 2,
    };
    noStep(t, () => drag(t, q, { x: 950, y: 750 }));
    // A mark's plus shows when the pointer is on the mark: from the first, right after it.
    const first = centre(t, 0);
    t.editor.pointerMove(input(first.x, first.y));
    oneStep(t, "a drag from the first mark's plus", () =>
      drag(t, { x: first.x + KNOB_OFFSET, y: first.y }, { x: 620, y: 20 }),
    );
    expect(t.follows()).toEqual([a, b, d, b, c]);
  });

  it("points a slide at what its mark is dragged to, keeping its name and notes", () => {
    const t = setup();
    const a = t.frame(0, 0, 160, 90);
    const b = t.frame(600, 0, 160, 90);
    const s = t.shape(300, 500);
    t.edit();
    click(t, 20, 20);
    click(t, 620, 20);
    const stop = t.steps()[1]!;
    t.must(ROUTES.renameStop, { stop, name: "Kept" });
    t.must(ROUTES.setStopNotes, { stop, text: "Kept too" });
    const mark = centre(t, 1);
    oneStep(t, "a drag of a mark to an element", () => drag(t, mark, { x: 320, y: 520 }));
    expect(t.follows()).toEqual([a, s]);
    expect(t.steps()[1]).toBe(stop);
    const record = readRoutes(t.doc).stops[stop]!;
    expect(record.name).toBe("Kept");
    expect(record.notes.delta).toEqual([{ insert: "Kept too" }]);
    expect(record.view).toEqual({ kind: "element", element: s, padding: 0.1 });
    void b;
  });

  it("takes a slide out of the path when its mark is dragged far enough out onto empty canvas", () => {
    const t = setup();
    const a = t.frame(0, 0, 160, 90);
    const b = t.frame(600, 0, 160, 90);
    t.edit();
    click(t, 20, 20);
    click(t, 620, 20);
    const stop = t.steps()[1]!;
    const mark = centre(t, 1);
    // Not far enough: nothing.
    noStep(t, () => drag(t, mark, { x: mark.x, y: mark.y + REMOVE_DISTANCE - 10 }));
    oneStep(t, "a drag of a mark out onto empty canvas", () =>
      drag(t, mark, { x: mark.x, y: mark.y + 300 }),
    );
    expect(t.follows()).toEqual([a]);
    // The slide is not deleted: it is still there, outside the path.
    expect(Object.keys(readRoutes(t.doc).stops)).toContain(stop);
    void b;
  });

  it("moves a free area by its edge and resizes it by a corner in the screen's shape, one step each", () => {
    const t = setup();
    t.edit();
    // The visible area, 1000 x 800, is wider than 16:9 is high: shown as 1000 x 562.5? No: as 1422 x 800.
    const added = t.must<AddedStop>(ROUTES.addStopFromView);
    const slide = pathPicture(t.doc).slides[0]!;
    expect(slide.shown).toEqual(fitToAspect({ x: 0, y: 0, w: 1000, h: 800 }, 16 / 9));
    // Zoomed out so that all of it is on screen.
    t.editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 0.5 });
    const toScreen = (x: number, y: number) => ({
      x: (x - 500) * 0.5 + 500,
      y: (y - 400) * 0.5 + 400,
    });
    const shown = slide.shown;
    // The top edge, halfway along: moved by 100 screen pixels down = 200 units.
    oneStep(t, "a move of a free area", () =>
      drag(
        t,
        toScreen(shown.x + shown.w / 2, shown.y),
        toScreen(shown.x + shown.w / 2 + 100, shown.y + 200),
      ),
    );
    expect(readRoutes(t.doc).stops[added.stop]!.view).toEqual({
      kind: "rect",
      space: null,
      x: 100,
      y: 200,
      w: 1000,
      h: 800,
    });
    const moved = pathPicture(t.doc).slides[0]!.shown;
    // The bottom-right corner, dragged in: the top-left corner stays, the shape is 16:9.
    oneStep(t, "a resize of a free area", () =>
      drag(
        t,
        toScreen(moved.x + moved.w, moved.y + moved.h),
        toScreen(moved.x + 800, moved.y + 300),
      ),
    );
    const view = readRoutes(t.doc).stops[added.stop]!.view as Rect & { kind: string };
    expect(view.x).toBeCloseTo(moved.x, 6);
    expect(view.y).toBeCloseTo(moved.y, 6);
    expect(view.w).toBeCloseTo(800, 6);
    expect(view.w / view.h).toBeCloseTo(16 / 9, 9);
  });

  it("puts a free area that is not in the path back with a click, and deletes it with Delete when no path uses it", () => {
    const t = setup();
    t.edit();
    const added = t.must<AddedStop>(ROUTES.addStopFromView);
    const other = t.must<string>(ROUTES.addRoute);
    expect(t.route()).toBe(other);
    const area = pathPicture(t.doc).outside[0]!;
    expect(area.stop).toBe(added.stop);
    // Its left edge, on screen at zoom 1.
    const edge = { x: area.shown.x, y: 400 };
    // Delete with the pointer on it: it is used in a path, so it is not deleted.
    t.editor.pointerMove(input(edge.x, edge.y));
    noStep(t, () => key(t, "Delete"));
    expect(t.editor.notice?.message).toBe("galatsa.routes:stop.in-use");
    oneStep(t, "a click on a free area outside the path", () => click(t, edge.x, edge.y));
    expect(t.steps()).toEqual([added.stop]);
    // One that no path uses is deleted.
    t.must(ROUTES.removeVisit, {
      route: added.route,
      entry: routeSteps(readRoutes(t.doc), added.route)[0]!.entry,
    });
    t.must(ROUTES.removeVisit, {
      route: other,
      entry: routeSteps(readRoutes(t.doc), other)[0]!.entry,
    });
    t.editor.pointerMove(input(edge.x + 50, edge.y));
    t.editor.pointerMove(input(edge.x, edge.y));
    oneStep(t, "Delete on a free area no path uses", () => key(t, "Delete"));
    expect(pathPicture(t.doc).outside).toEqual([]);
  });

  it("chooses a slide with a click on its mark, without a step", () => {
    const t = setup();
    t.frame(0, 0, 160, 90);
    t.frame(600, 0, 160, 90);
    t.edit();
    click(t, 20, 20);
    click(t, 620, 20);
    const first = t.steps()[0];
    noStep(t, () => click(t, centre(t, 0).x, centre(t, 0).y));
    const choice = currentChoice(t.doc, readRoutes(t.doc));
    expect(readRoutes(t.doc).routes[choice.route!]!.entries[choice.entry!]!.stop).toBe(
      first,
    );
  });

  it("makes no text with a double click on empty canvas, and edits no text with one on a text", () => {
    const t = setup();
    const text = t.must<ElementId>(TEXT_COMMANDS.insert, { x: 600, y: 600, text: "Hi" });
    t.edit();
    const texts = () =>
      [...t.editor.live.ids()].filter(
        (id) => !t.editor.live.isGone(id) && t.editor.live.get(id)?.type === TEXT_TYPE,
      );
    click(t, 100, 700);
    click(t, 100, 700);
    expect(texts()).toEqual([text]);
    expect(t.editor.textEdit.current()).toBeNull();
    const box = t.editor.services.scene.bounds(text)!;
    click(t, box.x + 2, box.y + 2);
    click(t, box.x + 2, box.y + 2);
    expect(t.editor.textEdit.current()).toBeNull();
  });
});

describe("the path tool, after the review", () => {
  const clipboard = { copy() {}, cut() {}, paste() {} };

  it("leaves nothing selected for Delete, Ctrl+A or the editing keys, also after a right click", () => {
    const t = setup();
    const s = t.shape(400, 300, 100, 100);
    t.editor.services.selection.set([s]);
    t.edit();
    expect(t.editor.selection).toEqual([]);
    // A right click selects the element for its menu; the menu closes.
    openContextMenu(t.editor, { x: 450, y: 350 }, clipboard);
    expect(t.editor.selection).toEqual([s]);
    t.editor.contextMenu.close();
    noStep(t, () => {
      expect(key(t, "Delete")).toEqual({ kind: "tool-key" });
      expect(key(t, "Backspace")).toEqual({ kind: "tool-key" });
    });
    expect(t.editor.live.isGone(s)).toBe(false);
    expect(t.editor.selection).toEqual([]);
    // Select all selects nothing here.
    noStep(t, () => {
      expect(
        t.editor.keyDown({
          key: "a",
          code: "KeyA",
          ctrlKey: true,
          altKey: false,
          shiftKey: false,
          metaKey: false,
          altGraph: false,
        }),
      ).toEqual({ kind: "tool-key" });
    });
    expect(t.editor.selection).toEqual([]);
    // Duplicate after a right click finds nothing selected either.
    openContextMenu(t.editor, { x: 450, y: 350 }, clipboard);
    t.editor.contextMenu.close();
    noStep(t, () =>
      t.editor.keyDown({
        key: "d",
        code: "KeyD",
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
        metaKey: false,
        altGraph: false,
      }),
    );
  });

  it("spreads marks that would fall together, so that each mark and each plus can be reached", () => {
    const t = setup();
    const a = t.shape(100, 100, 100, 100);
    const b = t.shape(600, 100, 100, 100);
    // Overview, a, overview, b: the two overviews have the same centre.
    t.must(ROUTES.addOverview);
    t.must(ROUTES.addStopsFromElements, { ids: [a] });
    t.must(ROUTES.addOverview);
    t.must(ROUTES.addStopsFromElements, { ids: [b] });
    // And a twice.
    t.must(ROUTES.addStopsFromElements, { ids: [a] });
    const picture = pathPicture(t.doc);
    expect(picture.slides.map((s) => s.stack)).toEqual([0, 0, 1, 0, 1]);
    const zoom = 1;
    const knobs = new Set<number>();
    const none = () => null;
    const marks = picture.slides.map((slide) => markPoint(slide, zoom));
    // Every mark is where it is drawn, and is found there.
    marks.forEach((at, i) =>
      expect(targetAt(picture, at, zoom, knobs, none)).toEqual({
        kind: "mark",
        slide: i,
      }),
    );
    expect(new Set(marks.map((m) => `${m.x} ${m.y}`)).size).toBe(5);
    // Every plus is found where it is drawn.
    for (let i = 0; i < picture.slides.length - 1; i++)
      expect(targetAt(picture, plusPoint(picture, i, zoom)!, zoom, knobs, none)).toEqual({
        kind: "plus",
        slide: i,
      });
    // The second overview's mark is dragged to b from where it is drawn: it follows b.
    t.edit();
    const second = marks[2]!;
    oneStep(t, "a drag of a mark spread below another", () =>
      drag(t, second, { x: 690, y: 190 }),
    );
    expect(t.follows()[2]).toBe(b);
  });

  it("puts a clicked element after the path's last entry, also one that shows nothing", () => {
    const t = setup();
    const a = t.shape(100, 100);
    const b = t.shape(600, 100);
    t.edit();
    click(t, 120, 120);
    // A slide that shows nothing (its element is missing entirely), last in the path.
    const empty = addStop(t.doc, {
      view: { kind: "element", element: "missing", padding: 0 },
    });
    insertRouteEntry(t.doc, t.route()!, empty);
    click(t, 620, 120);
    const entries = entryOrder(readRoutes(t.doc), t.route()!);
    const stops = readRoutes(t.doc).routes[t.route()!]!.entries;
    expect(entries.map((e) => stops[e]!.stop)).toEqual(t.steps());
    // After the slide that shows nothing, not before it.
    expect(t.follows()).toEqual([a, "missing", b]);
  });

  it("measures 48 pixels from the mark in the drawing and on letting go, and marks no target on what the slide follows", () => {
    const t = setup();
    const a = t.shape(100, 100, 100, 100);
    t.must(ROUTES.addStopsFromElements, { ids: [a] });
    t.must(ROUTES.addStopsFromElements, { ids: [t.shape(600, 100, 100, 100)] });
    t.edit();
    const mark = markPoint(pathPicture(t.doc).slides[1]!, 1);
    // Pressed 8 pixels right of the mark's centre, let go 50 below the centre
    // (under 48 from the press, over it from the mark): out of the path.
    oneStep(t, "a mark dragged 50 pixels from where it stands", () =>
      drag(t, { x: mark.x + 8, y: mark.y }, { x: mark.x, y: mark.y + 300 }),
    );
    // Over the element the slide follows: no target, and letting go does nothing.
    const first = markPoint(pathPicture(t.doc).slides[0]!, 1);
    const { ctx, calls } = recorder();
    t.editor.pointerMove(input(first.x, first.y));
    t.editor.pointerDown(input(first.x, first.y));
    t.editor.pointerMove(input(first.x + 30, first.y + 30));
    t.editor.tools.drawOverlay(ctx);
    expect(calls).not.toContain("stroke #059669");
    noStep(t, () => t.editor.pointerUp(input(first.x + 30, first.y + 30)));
  });

  it("works out what Delete acts on where the pointer is with the camera as it is now", () => {
    const t = setup();
    t.edit();
    const added = t.must<AddedStop>(ROUTES.addStopFromView);
    t.must(ROUTES.addRoute);
    t.must(ROUTES.removeVisit, {
      route: added.route,
      entry: routeSteps(readRoutes(t.doc), added.route)[0]!.entry,
    });
    const area = pathPicture(t.doc).outside[0]!;
    const edge = { x: area.shown.x, y: 400 };
    t.editor.pointerMove(input(edge.x, edge.y));
    // The wheel zooms: the edge is no longer under the pointer.
    t.editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 3 });
    noStep(t, () => key(t, "Delete"));
    expect(pathPicture(t.doc).outside).toHaveLength(1);
  });
});

describe("backgrounds", () => {
  it("are empty canvas for the path tool, and the overview leaves them out", () => {
    const t = setup();
    const back = t.shape(-1000, -1000, 4000, 3000);
    setExt(t.doc, back, BACKGROUND_SLOT, true);
    const s = t.shape(400, 300, 100, 100);
    t.edit();
    // A click on the background, away from the shape: no slide.
    noStep(t, () => click(t, 100, 100));
    expect(t.steps()).toEqual([]);
    oneStep(t, "a click on the shape on the background", () => click(t, 420, 320));
    expect(t.follows()).toEqual([s]);
    const overview = t.must<AddedStop>(ROUTES.addOverview);
    // The shape alone, with 5 % around it.
    expect(regionOf(t.doc, readRoutes(t.doc), overview.stop)!.rect).toEqual({
      x: 395,
      y: 295,
      w: 110,
      h: 110,
    });
  });
});

describe("slides that follow any element", () => {
  it("follow an element that is not a frame when it moves, turns and changes size", () => {
    const t = setup();
    const s = t.shape(100, 100, 100, 50);
    t.editor.services.selection.set([s]);
    const [added] = t.must<AddedStop[]>(ROUTES.addStopsFromElements);
    const region = () => regionOf(t.doc, readRoutes(t.doc), added!.stop)!.rect;
    // 10 % of the larger side around it.
    expect(region()).toEqual({ x: 90, y: 90, w: 120, h: 70 });
    t.must(BASICS.move, { ids: [s], dx: 100, dy: 0 });
    expect(region()).toEqual({ x: 190, y: 90, w: 120, h: 70 });
    t.must(BASICS.rotate, { ids: [s], rot: Math.PI / 2 });
    // Upright around the turned box: 50 wide, 100 high, about the same centre.
    const turned = region();
    expect(turned.x).toBeCloseTo(225 - 10, 6);
    expect(turned.w).toBeCloseTo(70, 6);
    expect(turned.h).toBeCloseTo(120, 6);
    t.must(BASICS.rotate, { ids: [s], rot: 0 });
    t.must(BASICS.resize, { id: s, w: 200, h: 50 });
    expect(region()).toEqual({ x: 180, y: 80, w: 240, h: 90 });
  });

  it("takes a group's members, and the overview shows what is added afterwards", () => {
    const t = setup();
    const a = t.shape(0, 0, 50, 50);
    const b = t.shape(200, 100, 50, 50);
    const group = t.must<ElementId>(BASICS.group, { ids: [a, b] });
    t.editor.services.selection.set([group]);
    const [added] = t.must<AddedStop[]>(ROUTES.addStopsFromElements);
    expect(regionOf(t.doc, readRoutes(t.doc), added!.stop)!.rect).toEqual({
      x: -25,
      y: -25,
      w: 300,
      h: 200,
    });
    let overview: AddedStop | undefined;
    oneStep(t, "add overview", () => {
      overview = t.must<AddedStop>(ROUTES.addOverview);
    });
    expect(readRoutes(t.doc).stops[overview!.stop]!.view).toEqual({
      kind: "overview",
      padding: 0.05,
    });
    expect(regionOf(t.doc, readRoutes(t.doc), overview!.stop)!.rect).toEqual({
      x: -12.5,
      y: -12.5,
      w: 275,
      h: 175,
    });
    t.shape(1000, 1000, 50, 50);
    expect(regionOf(t.doc, readRoutes(t.doc), overview!.stop)!.rect).toEqual({
      x: -52.5,
      y: -52.5,
      w: 1155,
      h: 1155,
    });
  });

  it("draws for each slide the area the player shows of it on a screen of the format", () => {
    const t = setup();
    const f = t.frame(100, 100, 200, 100);
    const s = t.shape(700, 300, 30, 90);
    t.must(BASICS.rotate, { ids: [s], rot: 0.3 });
    t.editor.services.selection.set([f, s]);
    t.must(ROUTES.addStopsFromElements);
    t.must(ROUTES.addOverview);
    t.editor.services.camera.set({ space: null, cx: 0, cy: 0, zoom: 0.7 });
    t.must(ROUTES.addStopFromView);
    // Slides in other spaces: an element deep in two frames, and the visible
    // area while the camera is anchored in the inner frame.
    const outer = t.frame(5000, 3000, 2000, 1500);
    const inner = t.must<ElementId>(INSERT_FRAME, {
      x: 400,
      y: 300,
      w: 1000,
      h: 800,
      parent: outer,
    });
    const deep = t.must<ElementId>(SHAPE_INSERT, {
      kind: "rect",
      x: 100,
      y: 200,
      w: 60,
      h: 30,
      parent: inner,
    });
    t.must(ROUTES.addStopsFromElements, { ids: [deep] });
    t.editor.services.camera.set({ space: null, cx: 5900, cy: 3700, zoom: 4 });
    expect(t.editor.camera.space).toBe(inner);
    t.must(ROUTES.addStopFromView);
    const spaces = pathPicture(t.doc).slides.map((slide) => slide.region.space);
    expect(spaces.slice(-2)).toEqual([inner, inner]);
    for (const [format, screen] of [
      ["16:9", { width: 1600, height: 900 }],
      ["4:3", { width: 1024, height: 768 }],
    ] as const) {
      t.must(ROUTES.setScreenFormat, { format });
      const picture = pathPicture(t.doc);
      expect(picture.slides).toHaveLength(6);
      for (const slide of picture.slides) {
        const camera = viewOfRegion(slide.region, screen);
        // The camera's space in root space, as the editor works it out.
        const o = t.editor.services.scene.offset(camera.space, null);
        const origin = o.x;
        const originY = o.y;
        const w = screen.width / camera.zoom;
        const h = screen.height / camera.zoom;
        const shown = {
          x: camera.cx - w / 2 + origin,
          y: camera.cy - h / 2 + originY,
          w,
          h,
        };
        expect(slide.shown.x).toBeCloseTo(shown.x, 6);
        expect(slide.shown.y).toBeCloseTo(shown.y, 6);
        expect(slide.shown.w).toBeCloseTo(shown.w, 6);
        expect(slide.shown.h).toBeCloseTo(shown.h, 6);
      }
    }
  });

  it("puts a free area moved into a frame in the frame's space, and back in the root's when moved out", () => {
    const t = setup();
    const outer = t.frame(100, 100, 800, 500);
    const inner = t.must<ElementId>(INSERT_FRAME, {
      x: 100,
      y: 100,
      w: 300,
      h: 200,
      parent: outer,
    });
    t.editor.services.camera.set({ space: null, cx: 1500, cy: 1500, zoom: 1 });
    const added = t.must<AddedStop>(ROUTES.addStopFromView);
    const view = () => readRoutes(t.doc).stops[added.stop]!.view;
    expect(view()).toMatchObject({ kind: "rect", space: null });
    // Into the outer frame (root (600, 400), 160 x 90, beside the inner one): its space.
    oneStep(t, "a free area moved into a frame", () =>
      t.must(ROUTES.setStopArea, { stop: added.stop, x: 600, y: 400, w: 160, h: 90 }),
    );
    expect(view()).toEqual({ kind: "rect", space: outer, x: 500, y: 300, w: 160, h: 90 });
    // Within the inner one (root (220, 220)): the innermost frame's space.
    t.must(ROUTES.setStopArea, { stop: added.stop, x: 120, y: 120, w: 160, h: 90 });
    expect(view()).toEqual({ kind: "rect", space: inner, x: 20, y: 20, w: 160, h: 90 });
    // Partly out of both: the root's.
    t.must(ROUTES.setStopArea, { stop: added.stop, x: 700, y: 20, w: 160, h: 90 });
    expect(view()).toEqual({ kind: "rect", space: null, x: 900, y: 220, w: 160, h: 90 });
  });

  it("points a slide at another element with a command, one step, not at the one it follows", () => {
    const t = setup();
    const a = t.shape(0, 0);
    const b = t.shape(300, 0);
    t.editor.services.selection.set([a]);
    const [added] = t.must<AddedStop[]>(ROUTES.addStopsFromElements);
    expect(
      t.editor.isEnabled(ROUTES.pointStopAt, { stop: added!.stop, element: a }),
    ).toBe(false);
    oneStep(t, "point-stop-at", () =>
      t.must(ROUTES.pointStopAt, { stop: added!.stop, element: b }),
    );
    // A free area is moved with a command too; a slide that follows an element is not.
    expect(
      t.editor.isEnabled(ROUTES.setStopArea, {
        stop: added!.stop,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
      }),
    ).toBe(false);
    setStopView(t.doc, added!.stop, {
      kind: "rect",
      space: null,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    oneStep(t, "set-stop-area", () =>
      t.must(ROUTES.setStopArea, { stop: added!.stop, x: 5, y: 5, w: 16, h: 9 }),
    );
  });
});

describe("new frames as slides", () => {
  it("is off unless the user turns it on; then a new frame is put last in the path in the frame's step", async () => {
    const t = setup();
    const first = t.frame(0, 0);
    t.editor.services.selection.set([first]);
    t.must(ROUTES.addStopsFromElements);
    // Off: a frame made with the frame tool is no slide.
    t.editor.tools.select(FRAME_TOOL);
    drag(t, { x: 300, y: 300 }, { x: 500, y: 450 });
    // The frame tool is done once the press has been handled.
    await Promise.resolve();
    expect(t.editor.tools.current).toBe(SELECT_TOOL);
    expect(t.steps()).toHaveLength(1);
    // On: a setting of the user's, not an undo step.
    noStep(t, () => t.must(ROUTES.setNewFramesAsSlides, { on: true }));
    expect(
      t.editor.settings.get({
        key: NEW_FRAMES_AS_SLIDES_SETTING,
        fallback: false,
        read: (v) => v as boolean,
      }),
    ).toBe(true);
    t.editor.tools.select(FRAME_TOOL);
    oneStep(t, "a frame drawn with the frame tool", () =>
      drag(t, { x: 600, y: 300 }, { x: 800, y: 450 }),
    );
    expect(t.steps()).toHaveLength(2);
    const frame = t.follows()[1] as ElementId;
    expect(t.editor.live.get(frame)?.type).toBe("core/frame");
    expect(t.editor.notice?.message).toBe("galatsa.routes:new-frame-as-slide.done");
    // Undo takes the frame and its slide back together.
    t.editor.undo.undo();
    expect(t.steps()).toHaveLength(1);
    expect(t.editor.live.isGone(frame)).toBe(true);
    // A frame around the selection too.
    const s = t.shape(100, 600);
    oneStep(t, "a frame around the selection", () => t.must(BASICS.frame, { ids: [s] }));
    expect(t.steps()).toHaveLength(2);
    // With no path, one is made.
    const t2 = setup();
    t2.must(ROUTES.setNewFramesAsSlides, { on: true });
    oneStep(t2, "a frame in a document without paths", () =>
      t2.must(BASICS.frame, { rect: { x: 0, y: 0, w: 100, h: 50 }, parent: null }),
    );
    expect(liveRoutes(readRoutes(t2.doc))).toHaveLength(1);
    expect(t2.steps()).toHaveLength(1);
  });
});

describe("the context menu of an element", () => {
  const clipboard = { copy() {}, cut() {}, paste() {} };

  it("offers Add to the path and Zoom here for any element", () => {
    const t = setup();
    const s = t.shape(400, 300, 100, 100);
    openContextMenu(t.editor, { x: 450, y: 350 }, clipboard);
    expect(t.editor.selection).toEqual([s]);
    const entries = menuEntries(t.editor, clipboard);
    const add = entries.find((e) => e.key === ROUTES.addStopsFromElements)!;
    const zoom = entries.find((e) => e.key === ROUTES.zoomTo)!;
    expect(add.label).toBe("galatsa.routes:selection.add-stops");
    expect(add.enabled).toBe(true);
    expect(zoom.label).toBe("galatsa.routes:zoom-to");
    expect(zoom.enabled).toBe(true);
    // They stand together, after lock and before select all.
    const keys = entries.map((e) => e.key);
    expect(keys.indexOf(ROUTES.zoomTo)).toBe(
      keys.indexOf(ROUTES.addStopsFromElements) + 1,
    );
    expect(keys.indexOf(BASICS.selectAll)).toBeGreaterThan(keys.indexOf(ROUTES.zoomTo));
    oneStep(t, "Add to the path from the menu", () => add.run());
    expect(t.follows()).toEqual([s]);
    // Zoom here moves the camera, not the document.
    noStep(t, () => zoom.run());
  });

  it("zooms to one element as a slide that follows it would show it", () => {
    const t = setup();
    const s = t.shape(400, 300, 100, 100);
    t.editor.services.selection.set([s]);
    t.must(ROUTES.zoomTo, { ids: [s] });
    // A jump without frames to draw ends at once: the shape and 10 % fill the 1000 x 800 view.
    const camera = t.editor.camera;
    const o = t.editor.scene.offset(camera.space, null);
    expect(camera.cx + o.x).toBeCloseTo(450, 6);
    expect(camera.cy + o.y).toBeCloseTo(350, 6);
    expect(camera.zoom).toBeCloseTo(800 / 120, 6);
  });
});
