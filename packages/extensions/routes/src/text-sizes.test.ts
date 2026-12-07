// SPDX-License-Identifier: GPL-3.0-or-later

// How large the texts of a path are on the screen (text-sizes.ts,
// docs/adr/0061): sizes checked against cases worked out by hand, also in
// nested frames far from the root; which texts are marked; "Make equal";
// and that reading writes nothing. In the real editor, in Node.

import { NO_SETTINGS } from "@galatsa/extension-api";
import { readData } from "@galatsa/extension-api/editing";
import { type ElementId } from "@galatsa/core";
import {
  addStop,
  initDocument,
  insertRouteEntry,
  setVisibility,
} from "@galatsa/core/ydoc";
import { Editor, loadExtensions } from "@galatsa/editor";
import { fixturesExtension } from "@galatsa/extension-basics/testing";
import { SELECT_TOOL } from "@galatsa/extension-select";
import { TEXT_COMMANDS, readText, textExtension } from "@galatsa/extension-text";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import type { Canvas2D } from "@galatsa/renderer";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  ROUTES,
  choose,
  currentChoice,
  readRoutes,
  routeTextSizes,
  routesExtension,
  screenSizeView,
  textSizesView,
  type AddedStop,
} from "./index.ts";
import { panelTextSizes } from "./text-sizes-panel.ts";
import {
  equalizing,
  sameSize,
  scaledTextData,
  textStyleSizes,
  usualSize,
} from "./text-sizes.ts";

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
  // "Text sizes" and "Make equal" are in advanced mode.
  editor.services.mode.set("advanced");
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = editor.run<R>(id, args);
    if (!outcome.ok)
      throw new Error(`${id} ${outcome.reason}: ${String(outcome.error ?? "")}`);
    return outcome.value;
  };
  const frame = (x: number, y: number, w: number, h: number, parent?: ElementId) =>
    must<ElementId>(INSERT_FRAME, { x, y, w, h, ...(parent ? { parent } : {}) });
  const text = (args: Record<string, unknown>): ElementId =>
    must<ElementId>(TEXT_COMMANDS.insert, { scale: 1, text: "Text", ...args });
  /** A slide that shows the element (a frame: the frame exactly). */
  const slide = (id: ElementId): AddedStop =>
    must<AddedStop[]>(ROUTES.addStopsFromElements, { ids: [id] })[0]!;
  const context = () => editor.host.commands.context(editor.environment());
  const route = () => currentChoice(doc, readRoutes(doc)).route!;
  const t = (key: string, values?: Record<string, string | number>) =>
    i18n.t(key, values);
  return { editor, doc, must, frame, text, slide, context, route, t };
}

type Setup = ReturnType<typeof setup>;

/** Each text's sizes by slide number (1 for the first), as `[slide, points]`. */
function sizesOf(s: Setup, id: ElementId): [number, number][] {
  const sizes = routeTextSizes(s.context());
  return (sizes.byText.get(id) ?? []).flatMap((o) =>
    o.appearances.map((a): [number, number] => [a.step + 1, a.points]),
  );
}

describe("the size on the screen", () => {
  it("is the font size over the height the slide shows, times 540", () => {
    const s = setup();
    const f = s.frame(0, 0, 1600, 900);
    // Title: 64 world units at scale 1 (the style's default).
    const title = s.text({ x: 100, y: 100, style: "title", parent: f });
    s.slide(f);
    const [[slide, points]] = sizesOf(s, title) as [[number, number]];
    expect(slide).toBe(1);
    // 64 / 900 × 540 = 38.4.
    expect(points).toBeCloseTo(38.4, 9);
  });

  it("holds in a frame inside a frame far from the root, and follows the screen format", () => {
    const s = setup();
    const far = 2 ** 40;
    const outer = s.frame(far, 0, 4000, 4000);
    const inner = s.frame(100, 100, 800, 450, outer);
    const deep = s.text({ x: 10, y: 10, fontSize: 16, parent: inner });
    s.slide(inner);
    // A fixed area in the outer frame's space, wider than 16:9: the screen
    // shows 3200 wide, so 1800 high.
    const wide = addStop(s.doc, {
      view: { kind: "rect", space: outer, x: 0, y: 0, w: 3200, h: 900 },
    });
    insertRouteEntry(s.doc, s.route(), wide);
    const sizes = sizesOf(s, deep);
    // 16 / 450 × 540 = 19.2; 16 / 1800 × 540 = 4.8.
    expect(sizes.map(([n]) => n)).toEqual([1, 2]);
    expect(sizes[0]![1]).toBeCloseTo(19.2, 9);
    expect(sizes[1]![1]).toBeCloseTo(4.8, 9);
    // On a 4:3 screen the inner frame is shown 800 wide and 600 high:
    // 16 / 600 × 540 = 14.4; the wide area 3200 wide and 2400 high: 3.6.
    s.must(ROUTES.setScreenFormat, { format: "4:3" });
    const square = sizesOf(s, deep);
    expect(square[0]![1]).toBeCloseTo(14.4, 9);
    expect(square[1]![1]).toBeCloseTo(3.6, 9);
  });

  it("lists a text once for each slide that shows it, and compares it where it is largest", () => {
    const s = setup();
    const a = s.frame(0, 0, 1600, 900);
    const b = s.frame(2000, 0, 1600, 900);
    const ta = s.text({ x: 100, y: 100, style: "title", parent: a });
    const tb = s.text({ x: 100, y: 100, style: "title", parent: b });
    s.slide(a);
    s.must(ROUTES.addOverview);
    s.slide(b);
    expect(sizesOf(s, ta).map(([n]) => n)).toEqual([1, 2]);
    expect(sizesOf(s, tb).map(([n]) => n)).toEqual([2, 3]);
    const sizes = routeTextSizes(s.context());
    const [title] = sizes.styles;
    expect(title!.style).toBe("title");
    expect(title!.usual).toBeCloseTo(38.4, 9);
    // The overview shows both smaller, and is not what they are compared by.
    expect(title!.occurrences.map((o) => [o.largest.step, o.differs])).toEqual([
      [0, false],
      [2, false],
    ]);
  });

  it("leaves out texts the slide does not show: outside it, or hidden there", () => {
    const s = setup();
    const f = s.frame(0, 0, 1600, 900);
    const inside = s.text({ x: 100, y: 100, parent: f });
    const outside = s.text({ x: 5000, y: 5000 });
    const hidden = s.text({ x: 100, y: 400, parent: f });
    const { stop } = s.slide(f);
    setVisibility(s.doc, stop, hidden, "hide");
    expect(sizesOf(s, inside)).toHaveLength(1);
    expect(sizesOf(s, outside)).toEqual([]);
    expect(sizesOf(s, hidden)).toEqual([]);
  });

  it("gives the style of each paragraph its own size, and leaves out empty paragraphs", () => {
    const text = (delta: unknown[], own: Record<string, unknown> = {}) =>
      textStyleSizes(
        readText(
          { text: { $y: "text", delta }, style: "title", scale: 2, ...own } as never,
          () => {},
          NO_SETTINGS,
        ),
        NO_SETTINGS,
      );
    // Title 64 and subtitle 40, at scale 2.
    expect(
      text([
        { insert: "Head\n" },
        { insert: "Under" },
        { insert: "\n", attributes: { style: "subtitle" } },
        { insert: "\n", attributes: { style: "body" } },
      ]),
    ).toEqual(
      new Map([
        ["title", 128],
        ["subtitle", 80],
      ]),
    );
    // A size the text sets itself is every paragraph's.
    expect(
      text(
        [{ insert: "Head\nUnder" }, { insert: "\n", attributes: { style: "subtitle" } }],
        { fontSize: 10 },
      ),
    ).toEqual(
      new Map([
        ["title", 10],
        ["subtitle", 10],
      ]),
    );
    // Text after the last line break is the box's; an empty text has no sizes.
    expect(text([{ insert: "No break" }])).toEqual(new Map([["title", 128]]));
    expect(text([{ insert: "\n" }])).toEqual(new Map());
  });
});

describe("the usual size and the texts that differ", () => {
  it("takes the size the most texts are within 5 % of, the first on a tie", () => {
    expect(sameSize(20, 21)).toBe(true);
    expect(sameSize(20, 21.1)).toBe(false);
    expect(usualSize([10, 20, 20.5, 30])).toBe(20);
    expect(usualSize([10, 20])).toBe(10);
    expect(usualSize([])).toBe(0);
  });

  it("marks a path with titles in two sizes, and Make equal mends it in one step", () => {
    const s = setup();
    const a = s.frame(0, 0, 1600, 900);
    const b = s.frame(2000, 0, 3200, 1800);
    const c = s.frame(6000, 0, 1600, 900);
    s.text({ x: 100, y: 100, style: "title", parent: a });
    const small = s.text({ x: 100, y: 100, style: "title", parent: b });
    s.text({ x: 100, y: 100, style: "title", parent: c });
    s.slide(a);
    s.slide(b);
    s.slide(c);
    const before = routeTextSizes(s.context());
    expect(before.styles[0]!.usual).toBeCloseTo(38.4, 9);
    expect(before.byText.get(small)![0]!.differs).toBe(true);
    expect(before.byText.get(small)![0]!.largest.points).toBeCloseTo(19.2, 9);
    expect(equalizing(before).changes).toEqual([{ id: small, factor: 2 }]);

    const view = textSizesView(s.context(), s.t, (style) => style);
    expect(view.groups.map((g) => [g.name, g.usual, g.differing])).toEqual([
      ["title", 38.4, 1],
    ]);
    expect(view.groups[0]!.rows.map((r) => [r.number, r.points, r.differs])).toEqual([
      [1, 38.4, false],
      [2, 19.2, true],
      [3, 38.4, false],
    ]);
    expect(view.changes).toBe(1);

    const depth = s.editor.undo.undoStack.length;
    expect(s.must<number>(ROUTES.equalizeTextSizes)).toBe(1);
    expect(s.editor.undo.undoStack.length).toBe(depth + 1);
    // The scale doubled, so the text goes on following its style.
    const after = routeTextSizes(s.context());
    expect(after.byText.get(small)![0]!.largest.points).toBeCloseTo(38.4, 9);
    expect(after.styles[0]!.occurrences.some((o) => o.differs)).toBe(false);
    expect(s.editor.run(ROUTES.equalizeTextSizes).ok).toBe(false);
    s.editor.undo.undo();
    expect(routeTextSizes(s.context()).byText.get(small)![0]!.differs).toBe(true);
  });

  it("changes the size a text sets itself, and leaves a text whose styles need different changes", () => {
    const s = setup();
    const a = s.frame(0, 0, 1600, 900);
    const b = s.frame(2000, 0, 1600, 900);
    const c = s.frame(4000, 0, 1600, 900);
    s.text({ x: 100, y: 100, fontSize: 30, parent: a });
    s.text({ x: 100, y: 100, fontSize: 30, parent: b });
    const own = s.text({ x: 100, y: 100, fontSize: 60, parent: c });
    s.slide(a);
    s.slide(b);
    s.slide(c);
    s.must(ROUTES.equalizeTextSizes);
    const data = readData(s.context(), own);
    expect(data["fontSize"]).toBeCloseTo(30, 9);
    expect(data["scale"]).toBe(1);

    const model = readText({ text: { $y: "text", delta: [] }, scale: 4 }, () => {});
    expect(scaledTextData(model, 0.5)).toEqual({ scale: 2 });
    expect(scaledTextData(model, 0)).toBeNull();
    expect(
      equalizing({
        styles: [
          { style: "title", usual: 40, occurrences: [] },
          { style: "body", usual: 20, occurrences: [] },
        ],
        byText: new Map([
          [
            "t",
            [
              {
                id: "t",
                style: "title",
                appearances: [],
                largest: { step: 0, entry: "e", stop: "s", points: 20 },
                differs: true,
              },
              {
                id: "t",
                style: "body",
                appearances: [],
                largest: { step: 0, entry: "e", stop: "s", points: 20 },
                differs: false,
              },
            ],
          ],
        ]),
      }),
    ).toEqual({ changes: [], left: ["t"] });
  });
});

describe("reading", () => {
  it("writes nothing to the document, and follows the path shown", () => {
    const s = setup();
    const f = s.frame(0, 0, 1600, 900);
    const g = s.frame(2000, 0, 3200, 1800);
    const t1 = s.text({ x: 100, y: 100, style: "title", parent: f });
    s.slide(f);
    const other = s.must<string>(ROUTES.addRoute);
    s.slide(g);
    const state = Y.encodeStateAsUpdate(s.doc);
    choose(s.doc, { route: other, entry: null });
    expect(textSizesView(s.context(), s.t, (x) => x).groups).toEqual([]);
    expect(screenSizeView(s.context(), t1, s.t, (x) => x).rows).toEqual([]);
    const first = readRoutes(s.doc);
    choose(s.doc, {
      route: Object.keys(first.routes).find((r) => r !== other)!,
      entry: null,
    });
    const screen = screenSizeView(s.context(), t1, s.t, (x) => x);
    expect(screen.rows.map((r) => [r.number, r.sizes.map((x) => x.points)])).toEqual([
      [1, [38.4]],
    ]);
    expect(Y.encodeStateAsUpdate(s.doc)).toEqual(state);
  });

  it("is read again for the panels only when the document, the path or the format changed", () => {
    const s = setup();
    const f = s.frame(0, 0, 1600, 900);
    s.text({ x: 100, y: 100, style: "title", parent: f });
    s.slide(f);
    const first = panelTextSizes(s.context());
    s.editor.services.selection.set([f]);
    expect(panelTextSizes(s.context())).toBe(first);
    s.must(ROUTES.setScreenFormat, { format: "4:3" });
    const square = panelTextSizes(s.context());
    expect(square).not.toBe(first);
    // Shown 1600 wide and 1200 high: 64 / 1200 × 540 = 28.8.
    expect(square.styles[0]!.usual).toBeCloseTo(28.8, 9);
    s.text({ x: 100, y: 400, parent: f });
    expect(panelTextSizes(s.context())).not.toBe(square);
  });
});
