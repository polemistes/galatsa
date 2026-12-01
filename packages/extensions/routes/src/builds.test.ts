// SPDX-License-Identifier: GPL-3.0-or-later

// Elements a slide shows one at a time, in the real editor (in Node, drawing
// nothing): the command over the selection, which slide it is for, the
// slide's list in the path panel, moving and taking out, each as one undo
// step. See docs/adr/0024-one-at-a-time-overview-and-zoom.md.

import { buildsAt, hiddenAt, stopBuilds, type ElementId } from "@galatsa/core";
import { initDocument, renameElement } from "@galatsa/core/ydoc";
import { Editor, loadExtensions, menuEntries } from "@galatsa/editor";
import { BASICS } from "@galatsa/extension-basics";
import { fixturesExtension, visibleState } from "@galatsa/extension-basics/testing";
import { shapeExtension, SHAPE_INSERT } from "@galatsa/extension-examples";
import { SELECT_TOOL } from "@galatsa/extension-select";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import type { Canvas2D } from "@galatsa/renderer";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  ROUTES,
  buildsOf,
  currentChoice,
  listedBuilds,
  readRoutes,
  routesExtension,
  slidesOf,
  slideThumbnail,
  type AddedStop,
} from "./index.ts";

const INSERT_FRAME = "test.fixtures/insert-frame";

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

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
});

/**
 * Two frames with a slide each, in one path: the first holds the shapes a, b
 * and c, the second d.
 */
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
  const shape = (x: number, y: number, parent: ElementId | null = null): ElementId =>
    must<ElementId>(SHAPE_INSERT, { kind: "rect", x, y, w: 20, h: 20, parent });
  const select = (...ids: ElementId[]): void => editor.services.selection.set(ids);
  const first = must<ElementId>(INSERT_FRAME, { x: 0, y: 0, w: 400, h: 300 });
  const second = must<ElementId>(INSERT_FRAME, { x: 1000, y: 0, w: 400, h: 300 });
  const a = shape(20, 20, first);
  const b = shape(60, 20, first);
  const c = shape(100, 20, first);
  const d = shape(20, 20, second);
  select(first, second);
  const [one, two] = must<AddedStop[]>(ROUTES.addStopsFromElements) as [
    AddedStop,
    AddedStop,
  ];
  select();
  editor.undo.clear();
  return { editor, doc, i18n, must, shape, select, first, second, a, b, c, d, one, two };
}

/** Runs a command and checks it made exactly one undo step that takes everything back. */
function oneStep<R>(s: ReturnType<typeof setup>, id: string, args?: unknown): R {
  const before = JSON.stringify(visibleState(s.doc));
  const depth = s.editor.undo.undoStack.length;
  const value = s.must<R>(id, args);
  expect(s.editor.undo.undoStack.length, `${id} makes one step`).toBe(depth + 1);
  const after = JSON.stringify(visibleState(s.doc));
  expect(after, `${id} changes the document`).not.toBe(before);
  s.editor.undo.undo();
  expect(JSON.stringify(visibleState(s.doc)), `undo of ${id}`).toBe(before);
  s.editor.undo.redo();
  expect(JSON.stringify(visibleState(s.doc)), `redo of ${id}`).toBe(after);
  return value;
}

const builds = (s: ReturnType<typeof setup>, stop: string): ElementId[] =>
  stopBuilds(readRoutes(s.doc).stops[stop]!);

const active = (s: ReturnType<typeof setup>): boolean =>
  s.editor.host.commands.isActive(ROUTES.showOneAtATime, s.editor.environment());

describe("showing elements one at a time", () => {
  it("puts the selected elements in the list of the slide they are in, in the order they were selected, as one undo step", () => {
    const s = setup();
    s.select(s.c, s.a);
    expect(active(s)).toBe(false);
    // The slide of the frame they are in, though the other slide is the chosen one.
    expect(oneStep<string>(s, ROUTES.showOneAtATime)).toBe(s.one.stop);
    expect(builds(s, s.one.stop)).toEqual([s.c, s.a]);
    expect(builds(s, s.two.stop)).toEqual([]);
    expect(active(s)).toBe(true);
    // More come after those that are there; one that is there stays where it is.
    s.select(s.a, s.b);
    expect(active(s)).toBe(false);
    oneStep(s, ROUTES.showOneAtATime);
    expect(builds(s, s.one.stop)).toEqual([s.c, s.a, s.b]);
    // In the presentation: hidden until they are shown, one for each press.
    const sr = readRoutes(s.doc);
    expect(buildsAt(sr, s.one.route, 0)).toEqual([s.c, s.a, s.b]);
    expect([...hiddenAt(sr, s.one.route, 0, 1)].sort()).toEqual([s.a, s.b].sort());
    expect([...hiddenAt(sr, s.one.route, 0)]).toEqual([]);
  });

  it("shows them with the slide again when all the selected are shown one at a time already", () => {
    const s = setup();
    s.select(s.a, s.b, s.c);
    s.must(ROUTES.showOneAtATime);
    s.select(s.b);
    expect(active(s)).toBe(true);
    oneStep(s, ROUTES.showOneAtATime);
    expect(builds(s, s.one.stop)).toEqual([s.a, s.c]);
    expect(active(s)).toBe(false);
    // Asked for by name, it does only that: nothing where it is so already.
    const depth = s.editor.undo.undoStack.length;
    s.must(ROUTES.showOneAtATime, { ids: [s.a], on: true });
    s.must(ROUTES.showOneAtATime, { ids: [s.b], on: false });
    expect(s.editor.undo.undoStack.length).toBe(depth);
    expect(builds(s, s.one.stop)).toEqual([s.a, s.c]);
    oneStep(s, ROUTES.showOneAtATime, { ids: [s.a, s.c], on: false });
    expect(builds(s, s.one.stop)).toEqual([]);
  });

  it("shows in the context menu whether it is on, as the toolbar over the selection does", () => {
    const s = setup();
    const clipboard = { copy() {}, cut() {}, paste() {} };
    const entry = () =>
      menuEntries(s.editor, clipboard).find((e) => e.key === ROUTES.showOneAtATime);
    s.select(s.a, s.b);
    expect(entry()?.checked).toBe(false);
    entry()!.run();
    expect(builds(s, s.one.stop)).toEqual([s.a, s.b]);
    expect(entry()?.checked).toBe(true);
    // One of them, and one that is not in the list: not on.
    s.select(s.b, s.c);
    expect(entry()?.checked).toBe(false);
    // Entries of commands that switch nothing on and off have no check mark.
    expect(
      menuEntries(s.editor, clipboard).find((e) => e.key === ROUTES.addStopsFromElements),
    ).not.toHaveProperty("checked");
  });

  it("finds the slide: the one that shows the least around the elements, whichever is chosen", () => {
    const s = setup();
    // An overview shows everything, so it is the slide only where no other is.
    const all = s.must<AddedStop>(ROUTES.addOverview);
    expect(currentChoice(s.doc, readRoutes(s.doc)).entry).toBe(all.entry);
    s.select(s.d);
    expect(s.must(ROUTES.showOneAtATime, { on: true })).toBe(s.two.stop);
    // The slide the elements went to is the chosen one, so the panel shows it.
    expect(currentChoice(s.doc, readRoutes(s.doc)).entry).toBe(s.two.entry);
    s.select(s.a, s.d);
    expect(s.must(ROUTES.showOneAtATime, { on: true })).toBe(all.stop);
    expect(builds(s, all.stop)).toEqual([s.a, s.d]);
    expect(currentChoice(s.doc, readRoutes(s.doc)).entry).toBe(all.entry);
    s.select(s.c);
    expect(s.must(ROUTES.showOneAtATime, { on: true })).toBe(s.one.stop);
    // A frame is not shown by itself on the slide that follows it: on the
    // overview, where the frames come one at a time.
    s.select(s.first);
    expect(s.must(ROUTES.showOneAtATime, { on: true })).toBe(all.stop);
    s.select(s.second, s.first);
    s.must(ROUTES.showOneAtATime, { on: true });
    expect(builds(s, all.stop)).toEqual([s.a, s.d, s.first, s.second]);
    // A slide given by name is used whatever it shows.
    expect(s.must(ROUTES.showOneAtATime, { stop: s.two.stop, ids: [s.c] })).toBe(
      s.two.stop,
    );
    expect(builds(s, s.two.stop)).toEqual([s.d, s.c]);
    // Elements a slide shows one at a time already are that slide's: the
    // button is pressed for them, and takes them out there (the overview's
    // a, though the first frame's slide shows less around it).
    s.select(s.a);
    expect(active(s)).toBe(true);
    expect(s.must(ROUTES.showOneAtATime)).toBe(all.stop);
    expect(builds(s, all.stop)).toEqual([s.d, s.first, s.second]);
    expect(active(s)).toBe(false);
  });

  it("is refused without elements, and where no slide of the path shows them", () => {
    const s = setup();
    expect(s.editor.isEnabled(ROUTES.showOneAtATime)).toBe(false);
    const far = s.shape(5000, 5000);
    s.select(far);
    expect(s.editor.isEnabled(ROUTES.showOneAtATime)).toBe(false);
    expect(s.editor.isEnabled(ROUTES.showOneAtATime, { ids: [s.a] })).toBe(true);
    expect(s.editor.isEnabled(ROUTES.showOneAtATime, { ids: [s.a], on: 1 })).toBe(false);
    expect(s.editor.isEnabled(ROUTES.showOneAtATime, { ids: [s.a], stop: "none" })).toBe(
      false,
    );
    // In the toolbar over the selection and in its context menu.
    const command = s.editor.host.commands.get(ROUTES.showOneAtATime)!.definition;
    expect(command.selectionToolbar).toBeDefined();
    expect(command.selectionMenu).toEqual({ group: "routes" });
    expect(command.icon).toBe("one-at-a-time");
  });

  it("lets an element that is deleted fall out of the list, and brings it back with it", () => {
    const s = setup();
    s.select(s.a, s.b, s.c);
    s.must(ROUTES.showOneAtATime);
    s.must(BASICS.delete, { ids: [s.b] });
    const sr = readRoutes(s.doc);
    expect(listedBuilds(s.doc, sr, s.one.stop)).toEqual([s.a, s.c]);
    const t = (key: string) => s.i18n.t(key);
    expect(buildsOf(s.doc, sr, s.one.stop, t).map((item) => item.element)).toEqual([
      s.a,
      s.c,
    ]);
    s.editor.undo.undo();
    expect(listedBuilds(s.doc, readRoutes(s.doc), s.one.stop)).toEqual([s.a, s.b, s.c]);
  });
});

describe("the list of a slide in the path panel", () => {
  it("names each element by its name, else by what it is", () => {
    const s = setup();
    s.select(s.a, s.b);
    s.must(ROUTES.showOneAtATime);
    renameElement(s.doc, s.b, "Chart");
    const t = (key: string, values?: Record<string, string | number>) =>
      s.i18n.t(key, values);
    const sr = readRoutes(s.doc);
    const slides = slidesOf(s.doc, sr, s.one.route, t, (type) => `a ${type}`);
    expect(slides.map((slide) => slide.builds)).toEqual([
      [
        { element: s.a, label: "a examples.shape/shape" },
        { element: s.b, label: "Chart" },
      ],
      [],
    ]);
    expect(buildsOf(s.doc, sr, s.one.stop, t)[0]!.label).toBe("Unnamed element");
  });

  it("moves an element to another place in the order as one undo step, and none where it stays", () => {
    const s = setup();
    s.select(s.a, s.b, s.c);
    s.must(ROUTES.showOneAtATime);
    const stop = s.one.stop;
    oneStep(s, ROUTES.moveBuild, { stop, element: s.c, index: 0 });
    expect(builds(s, stop)).toEqual([s.c, s.a, s.b]);
    oneStep(s, ROUTES.moveBuild, { stop, element: s.c, index: 1 });
    expect(builds(s, stop)).toEqual([s.a, s.c, s.b]);
    // Past the end is the end.
    oneStep(s, ROUTES.moveBuild, { stop, element: s.a, index: 9 });
    expect(builds(s, stop)).toEqual([s.c, s.b, s.a]);
    const depth = s.editor.undo.undoStack.length;
    s.must(ROUTES.moveBuild, { stop, element: s.a, index: 2 });
    s.must(ROUTES.moveBuild, { stop, element: s.c, index: 0 });
    expect(s.editor.undo.undoStack.length).toBe(depth);
    expect(s.editor.isEnabled(ROUTES.moveBuild, { stop, element: s.d, index: 0 })).toBe(
      false,
    );
    expect(s.editor.isEnabled(ROUTES.moveBuild, { stop, element: s.a, index: -1 })).toBe(
      false,
    );
  });

  it("counts places among the elements the list shows, also past one that is deleted", () => {
    const s = setup();
    s.select(s.a, s.b, s.c);
    s.must(ROUTES.showOneAtATime);
    const stop = s.one.stop;
    s.must(BASICS.delete, { ids: [s.b] });
    // The list shows a and c: c to the first place.
    s.must(ROUTES.moveBuild, { stop, element: s.c, index: 0 });
    expect(listedBuilds(s.doc, readRoutes(s.doc), stop)).toEqual([s.c, s.a]);
    s.must(ROUTES.moveBuild, { stop, element: s.c, index: 1 });
    expect(listedBuilds(s.doc, readRoutes(s.doc), stop)).toEqual([s.a, s.c]);
  });

  it("takes an element out of the list as one undo step", () => {
    const s = setup();
    s.select(s.a, s.b);
    s.must(ROUTES.showOneAtATime);
    oneStep(s, ROUTES.removeBuild, { stop: s.one.stop, element: s.a });
    expect(builds(s, s.one.stop)).toEqual([s.b]);
    expect(
      s.editor.isEnabled(ROUTES.removeBuild, { stop: s.one.stop, element: s.a }),
    ).toBe(false);
  });

  it("shows a slide's thumbnail with all its elements, and without those a later slide shows", () => {
    const s = setup();
    s.select(s.a, s.b);
    s.must(ROUTES.showOneAtATime);
    s.select(s.d);
    s.must(ROUTES.showOneAtATime);
    const sr = readRoutes(s.doc);
    const size = { width: 160, height: 90 };
    const hidden = (index: number): ElementId[] => [
      ...slideThumbnail(s.doc, sr, s.one.route, index, size)!.hidden!,
    ];
    expect(hidden(0)).toEqual([s.d]);
    expect(hidden(1)).toEqual([]);
  });

  it("keeps the list when a slide gets a copy of its own for a path", () => {
    const s = setup();
    s.select(s.b, s.a);
    s.must(ROUTES.showOneAtATime);
    const copy = s.must<AddedStop>(ROUTES.copyStopForRoute, {
      route: s.one.route,
      entry: s.one.entry,
    });
    expect(copy.stop).not.toBe(s.one.stop);
    expect(builds(s, copy.stop)).toEqual([s.b, s.a]);
  });
});
