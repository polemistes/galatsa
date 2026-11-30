// SPDX-License-Identifier: GPL-3.0-or-later

// What the path panel and the chosen slide's panel show (panel-model.ts), the
// screen format, the ways to present and where the panels stand, in the real
// editor (in Node, drawing nothing). See docs/adr/0018.

import { type ElementId } from "@galatsa/core";
import { initDocument } from "@galatsa/core/ydoc";
import { Editor, loadExtensions } from "@galatsa/editor";
import type { ThumbnailRequest } from "@galatsa/extension-api/editing";
import { fixturesExtension, visibleState } from "@galatsa/extension-basics/testing";
import { shapeExtension } from "@galatsa/extension-examples";
import { SELECT_TOOL } from "@galatsa/extension-select";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import type { Canvas2D } from "@galatsa/renderer";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  PRESENT_GROUP,
  ROUTES,
  ROUTES_PANEL,
  STOP_PANEL,
  aspectOf,
  choose,
  currentChoice,
  dropPlace,
  dropTarget,
  gapAt,
  readRoutes,
  routesExtension,
  screenFormatOf,
  slidesOf,
  slidesOutside,
  slideThumbnail,
  thumbnailSize,
  type AddedStop,
} from "./index.ts";
import { routeSteps } from "./model.ts";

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
  const t = (key: string, values?: Record<string, string | number>) =>
    i18n.t(key, values);
  return { editor, doc, must, frame, t };
}

/** Runs a command and checks it made exactly one undo step that takes everything back. */
function oneStep(s: ReturnType<typeof setup>, id: string, args?: unknown): void {
  const before = JSON.stringify(visibleState(s.doc));
  const depth = s.editor.undo.undoStack.length;
  s.must(id, args);
  expect(s.editor.undo.undoStack.length, `${id} makes one step`).toBe(depth + 1);
  const after = JSON.stringify(visibleState(s.doc));
  expect(after).not.toBe(before);
  s.editor.undo.undo();
  expect(JSON.stringify(visibleState(s.doc)), `undo of ${id}`).toBe(before);
  s.editor.undo.redo();
  expect(JSON.stringify(visibleState(s.doc)), `redo of ${id}`).toBe(after);
}

describe("the list of slides", () => {
  it("numbers and names the slides: their own name, their frame's, or Slide N", () => {
    const s = setup();
    const f = s.frame(0, 0);
    s.must("galatsa.basics/rename", { id: f, name: "Intro" });
    s.editor.services.selection.set([f]);
    s.must(ROUTES.addStopsFromElements);
    const view = s.must<AddedStop>(ROUTES.addStopFromView);
    s.must(ROUTES.addStopFromView);
    s.must(ROUTES.renameStop, { stop: view.stop, name: "Own name" });
    const sr = readRoutes(s.doc);
    const route = currentChoice(s.doc, sr).route;
    expect(slidesOf(s.doc, sr, route, s.t).map((x) => [x.number, x.label])).toEqual([
      [1, "Intro"],
      [2, "Own name"],
      [3, "Slide 3"],
    ]);
    expect(slidesOf(s.doc, sr, null, s.t)).toEqual([]);
  });

  it("lists the slides that are not in the path, which adding shares", () => {
    const s = setup();
    const a = s.must<AddedStop>(ROUTES.addStopFromView);
    const first = currentChoice(s.doc, readRoutes(s.doc)).route!;
    s.must(ROUTES.addRoute);
    let sr = readRoutes(s.doc);
    const second = currentChoice(s.doc, sr).route!;
    expect(slidesOutside(s.doc, sr, second, s.t)).toEqual([
      { id: a.stop, label: "Slide 1" },
    ]);
    expect(slidesOutside(s.doc, sr, first, s.t)).toEqual([]);
    s.must(ROUTES.addVisit, { stop: a.stop, route: second });
    sr = readRoutes(s.doc);
    expect(slidesOutside(s.doc, sr, second, s.t)).toEqual([]);
  });

  it("drops a dragged slide where the line shows", () => {
    // Four slides; gaps 0 to 4. The gaps on either side of a slide leave it.
    expect(dropPlace(1, 0)).toBe(0);
    expect(dropPlace(1, 1)).toBe(1);
    expect(dropPlace(1, 2)).toBe(1);
    expect(dropPlace(1, 3)).toBe(2);
    expect(dropPlace(1, 4)).toBe(3);
    const items = [
      { top: 0, bottom: 100 },
      { top: 100, bottom: 200 },
      { top: 200, bottom: 300 },
    ];
    expect(gapAt(-5, items)).toBe(0);
    expect(gapAt(40, items)).toBe(0);
    expect(gapAt(60, items)).toBe(1);
    expect(gapAt(260, items)).toBe(3);
  });

  it("drops a slide by the list as it is when let go, also after another user changed it", () => {
    const s = setup();
    const stops = [0, 1, 2, 3].map(() => s.must<AddedStop>(ROUTES.addStopFromView).stop);
    const route = currentChoice(s.doc, readRoutes(s.doc)).route!;
    const entries = () => routeSteps(readRoutes(s.doc), route).map((x) => x.entry);
    const dragged = entries()[2]!; // the third slide, pressed at place 2
    // Meanwhile another user puts a slide first: the dragged one is now at
    // place 3, and the gap before it (gap 3) leaves it where it is.
    const other = s.must<AddedStop>(ROUTES.addStopFromView);
    s.must(ROUTES.moveVisit, { route, entry: other.entry, index: 0 });
    expect(entries().indexOf(dragged)).toBe(3);
    expect(dropTarget(entries(), dragged, 3)).toBeNull();
    expect(dropTarget(entries(), dragged, 4)).toBeNull();
    // Taken from the place at the press (2), gap 3 would have moved it.
    expect(dropPlace(2, 3)).toBe(2);
    // Dropped before the first: first, as one step.
    const to = dropTarget(entries(), dragged, 0);
    expect(to).toBe(0);
    oneStep(s, ROUTES.moveVisit, { route, entry: dragged, index: to });
    expect(routeSteps(readRoutes(s.doc), route)[0]!.stop).toBe(stops[2]);
    // A slide another user took out of the path meanwhile is not moved.
    expect(
      dropTarget(
        entries().filter((e) => e !== dragged),
        dragged,
        1,
      ),
    ).toBeNull();
  });

  it("moves a slide dragged to another place as one undo step", () => {
    const s = setup();
    const stops = [0, 1, 2].map(() => s.must<AddedStop>(ROUTES.addStopFromView).stop);
    const route = currentChoice(s.doc, readRoutes(s.doc)).route!;
    const entry = routeSteps(readRoutes(s.doc), route)[0]!.entry;
    // Dragged from the top to the gap after the last slide.
    oneStep(s, ROUTES.moveVisit, { route, entry, index: dropPlace(0, 3) });
    expect(routeSteps(readRoutes(s.doc), route).map((x) => x.stop)).toEqual([
      stops[1],
      stops[2],
      stops[0],
    ]);
    s.editor.undo.undo();
    expect(routeSteps(readRoutes(s.doc), route).map((x) => x.stop)).toEqual(stops);
  });
});

describe("thumbnails", () => {
  it("sizes a thumbnail in steps, in the screen format, within a limit", () => {
    expect(thumbnailSize(250, 16 / 9, 1)).toEqual({ width: 280, height: 158 });
    expect(thumbnailSize(250, 16 / 9, 2)).toEqual({ width: 560, height: 315 });
    expect(thumbnailSize(260, 4 / 3, 1)).toEqual({ width: 280, height: 210 });
    expect(thumbnailSize(500, 16 / 9, 2)?.width).toBe(640);
    expect(thumbnailSize(0, 16 / 9, 1)).toBeNull();
  });

  it("asks for what the slide shows, with what is hidden at its step", () => {
    const s = setup();
    const f = s.frame(100, 100, 300, 200);
    const shape = s.frame(800, 100, 50, 50);
    s.editor.services.selection.set([f]);
    s.must(ROUTES.addStopsFromElements);
    const second = s.must<AddedStop>(ROUTES.addStopFromView);
    s.editor.services.selection.set([shape]);
    // Shown on arrival at the second slide: hidden at the first.
    s.must(ROUTES.setVisibility, { stop: second.stop, action: "show" });
    const sr = readRoutes(s.doc);
    const route = currentChoice(s.doc, sr).route!;
    const size = { width: 320, height: 180 };
    const first: ThumbnailRequest | null = slideThumbnail(s.doc, sr, route, 0, size);
    expect(first?.region).toEqual({
      space: null,
      rect: { x: 100, y: 100, w: 300, h: 200 },
    });
    expect([...(first?.hidden ?? [])]).toEqual([shape]);
    expect([...(slideThumbnail(s.doc, sr, route, 1, size)?.hidden ?? [])]).toEqual([]);
    expect(slideThumbnail(s.doc, sr, route, 2, size)).toBeNull();
  });
});

describe("the screen format", () => {
  it("is 16:9 until changed, as one undo step, and none for the same format", () => {
    const s = setup();
    expect(screenFormatOf(s.doc)).toBe("16:9");
    expect(aspectOf("16:9")).toBeCloseTo(16 / 9);
    oneStep(s, ROUTES.setScreenFormat, { format: "4:3" });
    expect(screenFormatOf(s.doc)).toBe("4:3");
    const depth = s.editor.undo.undoStack.length;
    s.must(ROUTES.setScreenFormat, { format: "4:3" });
    expect(s.editor.undo.undoStack.length).toBe(depth);
    expect(s.editor.run(ROUTES.setScreenFormat, { format: "5:4" }).ok).toBe(false);
  });
});

describe("presenting", () => {
  it("offers three ways in the toolbar's present group, the first from the start", () => {
    const s = setup();
    const group = s.editor.host.commands
      .toolbar("quick")
      .find((g) => g.group === PRESENT_GROUP);
    expect(group?.commands.map((c) => c.id)).toEqual([
      ROUTES.present,
      ROUTES.presentFromHere,
      ROUTES.presentWithNotes,
    ]);
  });

  it("asks for the notes window with the presentation", () => {
    const s = setup();
    const requests: unknown[] = [];
    s.editor.setPresenter((request) => {
      requests.push(request);
      return { exit() {} };
    });
    s.must(ROUTES.addStopFromView);
    s.must(ROUTES.addStopFromView);
    const sr = readRoutes(s.doc);
    const route = currentChoice(s.doc, sr).route!;
    choose(s.doc, { route, entry: routeSteps(sr, route)[1]!.entry });
    s.must(ROUTES.presentWithNotes);
    expect(requests).toEqual([{ route, step: 0, notes: true }]);
  });
});

describe("the panels", () => {
  it("stand in the start column (the path panel) and the properties column (the slide)", () => {
    const s = setup();
    const panels = s.editor.host.panels("quick");
    const path = panels.find((p) => p.id === ROUTES_PANEL)!;
    const slide = panels.find((p) => p.id === STOP_PANEL)!;
    expect(path.definition.side).toBe("start");
    expect(slide.definition.side).toBe("end");
  });

  it("folds and unfolds the path panel with Shift+R", () => {
    const s = setup();
    s.editor.services.panels.open(ROUTES_PANEL);
    s.must(ROUTES.togglePanel);
    expect(s.editor.services.panels.isOpen(ROUTES_PANEL)).toBe(false);
    s.must(ROUTES.togglePanel);
    expect(s.editor.services.panels.isOpen(ROUTES_PANEL)).toBe(true);
  });
});
