// SPDX-License-Identifier: GPL-3.0-or-later

// What lies on a map in the editor with the program's extensions
// (docs/adr/0082-places-and-pins.md): it stands where its pin says after any
// command, after an undo and a redo; the pin says where the user put it; and what
// users do at the same time is not lost.

import { FRAME_TYPE, GROUP_TYPE, type ElementId, type Point } from "@galatsa/core";
import { dataMap, edit, forkDoc, setExt, syncDocs } from "@galatsa/core/ydoc";
import type { Editor } from "@galatsa/editor";
import {
  GRID,
  MAP_COMMANDS,
  PIN_SLOT,
  PLACE_TOOL,
  cutDecoder,
  namesOn,
  readPlace,
  type MapCut,
  type MapView,
} from "@galatsa/extension-map";
import {
  PlaceFinder,
  chooserOf,
  elementsNow,
  equipForTests,
  liesOn,
  mapFrameOf,
  mapIn,
  onMap,
  pageKit,
  pinOn,
  planeOf,
  type OnMap,
  type TestMaker,
} from "@galatsa/extension-map/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  closeEditors,
  insert,
  microtasks,
  open,
  press,
  random,
  run,
  stored,
  viewOf,
  type MadeMap,
} from "./test-editor.ts";

vi.setConfig({ testTimeout: 120_000 });
let maker: TestMaker;
beforeEach(() => {
  maker = equipForTests();
});
afterEach(closeEditors);

type Geo = readonly [number, number];

const envOf = (editor: Editor) => ({ doc: editor.doc, extensions: editor.host });

/** Every element on a map, with where it is, and how far each of its points is from its pin, in widths of the map. */
interface Standing {
  readonly id: ElementId;
  readonly item: OnMap;
  readonly off: number;
}

/** A line's ends that are fastened to something there: they stand on that, not where their pins say. */
function isHeld(editor: Editor, item: OnMap, end: 0 | 1): boolean {
  const id = item.points?.fastenedTo?.[end] ?? null;
  return id !== null && editor.live.get(id) !== undefined && !editor.live.isGone(id);
}

function standings(editor: Editor): Standing[] {
  const now = elementsNow(editor);
  const out: Standing[] = [];
  for (const frame of now.resolver.ids()) {
    const map = mapIn(now, frame);
    if (map === null) continue;
    const plane = planeOf(map)!;
    const { box } = map;
    for (const id of liesOn(now, frame)) {
      const item = onMap(envOf(editor), now, id, frame)!;
      const pin = pinOn(now, id);
      expect(pin, `${id} has a pin`).not.toBeNull();
      if (pin === null || pin.form === "off" || pin.form === "away") continue;
      const far = (p: Point, geo: Geo): number => {
        const at = plane.toMap(geo);
        if (at === null) return 0; // Behind the globe: looked at by the tests of that.
        return Math.hypot(p.x - at.x, p.y - at.y) / box.w;
      };
      const { x, y, w, h } = item.place;
      const off =
        pin.form === "whole"
          ? far({ x: x + w / 2, y: pin.edge === "top" ? y : y + h / 2 }, pin.at)
          : Math.max(
              ...pin.runs.flatMap((points, k) => {
                const run = item.points!.runs[k]!;
                expect(run.length).toBe(points.length);
                return points.flatMap(({ at, in: into, out: outOf }, i) => {
                  const last = pin.runs.length - 1;
                  if (k === 0 && i === 0 && isHeld(editor, item, 0)) return [0];
                  if (k === last && i === points.length - 1 && isHeld(editor, item, 1))
                    return [0];
                  const point = run[i]!;
                  return [
                    far(point, at),
                    into === undefined ? 0 : far(point.in!, into),
                    outOf === undefined ? 0 : far(point.out!, outOf),
                  ];
                });
              }),
            );
      out.push({ id, item, off });
    }
  }
  return out;
}

/** Everything stands where its pin says, within a millionth of the map's width; and nothing off a map has a pin. */
function check(editor: Editor, why: string): Standing[] {
  const found = standings(editor);
  for (const { id, off } of found)
    expect(off, `${why}: ${editor.live.get(id)!.type} ${id}`).toBeLessThan(1e-6);
  const now = elementsNow(editor);
  for (const id of now.resolver.ids())
    if (!now.resolver.isGone(id) && now.ext(id, PIN_SLOT) !== null)
      expect(mapFrameOf(now, id), `${why}: ${id} has a pin and no map`).not.toBeNull();
  return found;
}

/** Where an element is on Earth, by its place on the map. */
function geoOf(editor: Editor, id: ElementId): Geo {
  const now = elementsNow(editor);
  const map = mapIn(now, mapFrameOf(now, id)!)!;
  const { place, isTop } = onMap(envOf(editor), now, id, map.frame)!;
  const middle = { x: place.x + place.w / 2, y: place.y + (isTop ? 0 : place.h / 2) };
  return planeOf(map)!.toGeo(middle)!;
}

/** Puts a shape on a map, its middle at a place on Earth; a rectangle where nothing is said. */
function put(
  editor: Editor,
  { frame, map }: MadeMap,
  geo: Geo,
  shape: { kind?: string; w?: number; h?: number; [key: string]: unknown } = {},
): ElementId {
  const { w = 20, h = 10, kind = "rect", ...more } = shape;
  const { size } = editor.live.get(map)!;
  const box = { x: 0, y: 0, ...size! };
  const at = planeOf({ view: stored(editor, map).view, box })!.toMap(geo)!;
  const made = editor.run<ElementId>("galatsa.shape/insert", {
    kind,
    parent: frame,
    x: at.x - w / 2,
    y: at.y - h / 2,
    w,
    h,
    ...more,
  });
  if (!made.ok) throw new Error(`${made.reason} ${String(made.error)}`);
  return made.value;
}

/** A free shape of three points, one of them with handles. */
const FREE = {
  kind: "path",
  w: 60,
  h: 40,
  params: {
    nodes: [
      {
        closed: true,
        points: [
          { x: 0, y: 0.2, out: { x: 0.3, y: -0.1 } },
          { x: 1, y: 0.4, in: { x: 0.8, y: 0.1 } },
          { x: 0.5, y: 1 },
        ],
      },
    ],
  },
};
const ARROW = { kind: "arrow", w: 80, h: 0, rot: 0.4 };
const SWEEP = { kind: "sweep", w: 90, h: 30 };

/** A text box and a line drawn by hand, near the middle of a map. */
function putOther(editor: Editor, { frame }: MadeMap, next: () => number): void {
  const at = { parent: frame, x: 200 * next(), y: 150 * next() };
  if (next() < 0.5)
    run(editor, "galatsa.text/insert", { ...at, text: "Slag\nved elva", w: 90 });
  else
    run(editor, "galatsa.freehand/insert", {
      ...at,
      w: 70,
      h: 40,
      points: [0.1, 0.2, 0.5, 0.6, 0.9, 0.4, 0.9, 0.1, 0.7],
      color: "#123456",
      width: 3,
      kind: "pen",
      smoothing: 0.5,
    });
}

/** All pins there are, as they are stored. */
function pinsOf(editor: Editor): Map<ElementId, string> {
  const now = elementsNow(editor);
  return new Map(
    [...now.resolver.ids()]
      .map((id) => [id, JSON.stringify(now.ext(id, PIN_SLOT))] as const)
      .filter(([, pin]) => pin !== "null"),
  );
}

/** A place of the user's own. */
function putPlace(editor: Editor, { frame }: MadeMap, x: number, y: number): ElementId {
  const args = { parent: frame, x, y, name: "Slaget ved elva" };
  const made = editor.run<ElementId>(MAP_COMMANDS.insertPlace, args);
  if (!made.ok) throw new Error(made.reason);
  return made.value;
}

const setView = (editor: Editor, id: ElementId, view: MapView): void =>
  run(editor, MAP_COMMANDS.setView, { id, view });

const close = (a: Geo, b: Geo, digits = 7): void => {
  expect(a[0]).toBeCloseTo(b[0], digits);
  expect(a[1]).toBeCloseTo(b[1], digits);
};

describe("what lies on a map", () => {
  it("stands where its pin says after any command, an undo and a redo", async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const next = random(seed);
      const editor = open();
      insert(editor);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
      /** Where all is, by the depth of the undo stack. */
      const pictures: string[] = [];
      const picture = (): string =>
        JSON.stringify(
          [...elementsNow(editor).resolver.ids()]
            .filter((id) => !editor.live.isGone(id))
            .map((id) => [
              id,
              editor.live.get(id)!.size,
              editor.live.get(id)!.rot,
              editor.live.worldOrigin(id),
              elementsNow(editor).ext(id, PIN_SLOT),
            ]),
        );
      const maps = (): MadeMap[] =>
        [...elementsNow(editor).resolver.ids()].flatMap((frame) => {
          const map = mapIn(elementsNow(editor), frame);
          return map === null ? [] : [{ frame, map: map.id }];
        });
      const geo = (): Geo => [43 + 2 * next(), 41 + 2 * next()];
      pictures[1] = picture();
      for (let step = 0; step < 80; step++) {
        const all = maps();
        const found = standings(editor).map(({ id }) => id);
        const depth = editor.undo.undoStack.length;
        const kind = next();
        let why = `seed ${seed}, step ${step}: `;
        if (kind < 0.12 && depth > 1) {
          why += "undo";
          editor.undo.undo();
          const before = pictures[editor.undo.undoStack.length];
          if (before !== undefined) expect(picture(), why).toBe(before);
        } else if (kind < 0.2 && editor.undo.redoStack.length > 0) {
          why += "redo";
          editor.undo.redo();
          const after = pictures[editor.undo.undoStack.length];
          if (after !== undefined) expect(picture(), why).toBe(after);
        } else if (all.length === 0) {
          why += "a map";
          insert(editor);
        } else if (kind < 0.25) {
          why += "a text, a stroke or a place";
          if (next() < 0.6) putOther(editor, pick(all), next);
          else putPlace(editor, pick(all), 300 * next(), 200 * next());
        } else if (kind < 0.42 || found.length < 3) {
          why += "something new";
          const shape = pick<Record<string, unknown>>([
            {},
            FREE,
            ARROW,
            SWEEP,
            { kind: "ellipse", rot: 1 },
          ]);
          put(editor, pick(all), geo(), shape);
        } else {
          const { frame, map } = pick(all);
          const id = pick(found);
          const other = pick(found);
          const size = editor.live.get(frame)!.size!;
          const at = editor.live.localPosition(frame);
          const own = editor.live.get(id)!.size!;
          const group =
            [...editor.live.ids()].find(
              (g) => editor.live.get(g)!.type === GROUP_TYPE && !editor.live.isGone(g),
            ) ?? id;
          const inner =
            found.find((f) => editor.live.get(f)!.type === FRAME_TYPE && next() < 0.6) ??
            id;
          const [command, args] = pick<[string, unknown]>([
            [MAP_COMMANDS.setView, { id: map, view: viewOf(geo(), 0.08 + next() / 8) }],
            [MAP_COMMANDS.setView, { id: map, view: viewOf(geo(), 0.08 + next() / 8) }],
            [
              MAP_COMMANDS.setView,
              {
                id: map,
                view: {
                  ...viewOf(geo(), 0.1 + next()),
                  projection: pick(["world", "mercator", "conformal", "globe"]),
                  parallels: [40, 45],
                  turn: 30 * next(),
                },
              },
            ],
            [
              "galatsa.basics/resize",
              { id: frame, w: size.w * (0.5 + next()), h: size.h * (0.5 + next()) },
            ],
            [
              "galatsa.basics/resize",
              {
                id: frame,
                w: size.w * (0.5 + next()),
                h: size.h * (0.5 + next()),
                x: at.x + 50 * next(),
                y: at.y - 50 * next(),
              },
            ],
            [
              "galatsa.basics/scale",
              { ids: [frame], anchor: { x: 3, y: 4 }, factor: 0.6 + next() },
            ],
            ["galatsa.basics/move", { ids: [frame], dx: 10 * next(), dy: 5 }],
            ["galatsa.basics/move", { ids: [id], dx: 30 * next(), dy: -20 * next() }],
            ["galatsa.basics/move", { ids: [id, other], dx: -9, dy: 20 * next() }],
            ["galatsa.basics/move", { ids: [id], dx: 0, dy: 0, target: frame }],
            ["galatsa.basics/move", { ids: [id], dx: 5, dy: 5, target: null }],
            [
              "galatsa.basics/resize",
              { id, w: own.w * (0.5 + next()), h: own.h * (0.5 + next()) },
            ],
            [
              "galatsa.basics/scale",
              { ids: [id, other], anchor: { x: 200, y: 200 }, factor: 0.7 + next() },
            ],
            [
              "galatsa.basics/rotate",
              { ids: [id, other], by: next(), about: { x: 9, y: 9 } },
            ],
            ["galatsa.basics/group", { ids: [id, other] }],
            ["galatsa.basics/ungroup", { ids: [group] }],
            ["galatsa.basics/move", { ids: [group], dx: 15 * next(), dy: 4 }],
            ["galatsa.basics/frame", { ids: [id, other] }],
            ["galatsa.basics/set-frame", { ids: [inner], key: "style", value: "rect" }],
            ["galatsa.basics/set-frame", { ids: [inner], key: "style", value: "none" }],
            ["galatsa.basics/remove-frame", { ids: [inner] }],
            ["galatsa.basics/remove-frame", { ids: [next() < 0.2 ? frame : inner] }],
            ["galatsa.basics/duplicate", { ids: [id, other] }],
            ["galatsa.basics/duplicate", { ids: [next() < 0.5 ? frame : id] }],
            ["galatsa.basics/delete", { ids: [id] }],
            ["galatsa.basics/delete", { ids: [next() < 0.2 ? frame : id] }],
            ["galatsa.basics/bring-to-front", { ids: [id] }],
            ["galatsa.shape/to-path", { ids: [id] }],
            ["galatsa.shape/set-style", { ids: [id], key: "fill", value: "#123456" }],
            [
              "galatsa.shape/move-end",
              { id, end: next() < 0.5 ? 0 : 1, x: 0, y: 0, to: other, at: null },
            ],
            [
              "galatsa.shape/move-end",
              { id, end: 1, x: 300 * next(), y: 200 * next(), to: null, at: null },
            ],
          ]);
          why += `${command} ${JSON.stringify(args)}`;
          const pins = pinsOf(editor);
          editor.run(command, args);
          // What is done to a map and its frame moves nothing on the Earth.
          const { ids, id: one } = args as { ids?: ElementId[]; id?: ElementId };
          const isOfMap =
            one === map || one === frame || (ids?.length === 1 && ids[0] === frame);
          if (isOfMap && !/remove-frame|duplicate|delete/.test(command))
            expect(pinsOf(editor), why).toEqual(pins);
        }
        // The work after the command was done: it is left out when it fails.
        expect(editor.notice, why).toBeNull();
        check(editor, why);
        pictures.length = Math.max(pictures.length, editor.undo.undoStack.length);
        pictures[editor.undo.undoStack.length] = picture();
      }
      // All of it back, and all of it again.
      while (editor.undo.undo() !== null) check(editor, `seed ${seed}, all undone`);
      while (editor.undo.redo() !== null) check(editor, `seed ${seed}, all again`);
      await editor.settled();
      check(editor, `seed ${seed}, the end`);
    }
  });
});

describe("a map that shows something else", () => {
  const views: [string, MapView][] = [
    ["nearer", viewOf([45, 42], 0.05)],
    ["farther", viewOf([40, 45], 1)],
    ["the world", { ...viewOf([0, 0], 5.6), projection: "world" }],
    ["Mercator", { ...viewOf([30, 30], 2), projection: "mercator" }],
    ["turned", { ...viewOf([44, 42]), turn: 40 }],
    ["conformal", { ...viewOf([44, 42]), projection: "conformal", parallels: [40, 44] }],
  ];
  it.each(views)("moves all on it to where it belongs: %s", (_, view) => {
    const editor = open();
    const made = insert(editor);
    const town = put(editor, made, [44.5, 42.5], { kind: "ellipse", w: 12, h: 12 });
    const turned = put(editor, made, [43.5, 41.5], { rot: 0.7 });
    const arrow = put(editor, made, [44, 42], ARROW);
    const area = put(editor, made, [44, 41], FREE);
    const curved = put(editor, made, [45, 42], SWEEP);
    const before = { pins: pinsOf(editor), size: editor.live.get(turned)!.size };
    const steps = editor.undo.undoStack.length;
    const world = editor.live.worldOrigin(area);
    setView(editor, made.map, view);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    close(geoOf(editor, town), [44.5, 42.5]);
    close(geoOf(editor, turned), [43.5, 41.5]);
    for (const id of [arrow, area, curved, town]) expect(before.pins.has(id)).toBe(true);
    expect(standings(editor)).toHaveLength(5);
    check(editor, "there");
    // The pins are the truth, and are not written anew.
    expect(pinsOf(editor)).toEqual(before.pins);
    // As one thing, it is as large as before, and turned as much.
    expect(editor.live.get(turned)!.size).toEqual(before.size);
    expect(editor.live.get(turned)!.rot).toBeCloseTo(0.7, 12);
    editor.undo.undo();
    expect(editor.live.worldOrigin(area)).toEqual(world);
    editor.undo.redo();
    check(editor, "again");
  });

  it("puts what is behind the globe outside itself, and has it back when it comes round again", () => {
    const editor = open();
    const made = insert(editor, viewOf([20, 50], 1.5));
    const near = put(editor, made, [0, 55]);
    const far = put(editor, made, [40, 40], { kind: "ellipse", w: 10, h: 10 });
    const group = [put(editor, made, [42, 42]), put(editor, made, [43, 41], FREE)];
    const across = put(editor, made, [28, 47], { kind: "arrow", w: 300, h: 0, rot: 0.5 });
    const was = new Map(standings(editor).map(({ id, item }) => [id, item]));
    const pins = pinsOf(editor);
    const view: MapView = { ...viewOf([-90, 10], 4), projection: "globe" };
    setView(editor, made.map, view);
    const { size } = editor.live.get(made.map)!;
    const isSeen = (id: ElementId): boolean => {
      const { x, y } = editor.live.localPosition(id);
      const { w, h } = editor.live.get(id)!.size!;
      return x < size!.w && y < size!.h && x + w > 0 && y + h > 0;
    };
    expect(isSeen(near)).toBe(true);
    for (const id of [far, ...group]) expect(isSeen(id), id).toBe(false);
    // The arrow goes from what is seen to the edge of the globe.
    expect(isSeen(across)).toBe(true);
    expect(pinsOf(editor)).toEqual(pins);
    // What is made with a pin, and stands where that puts it, keeps it, also the part
    // that cannot be seen.
    run(editor, "galatsa.basics/duplicate", { ids: [across], dx: 0, dy: 0 });
    const [copy] = editor.selection;
    expect(pinsOf(editor).get(copy!)).toBe(pins.get(across));
    run(editor, "galatsa.basics/delete", { ids: [copy!] });
    // Other work there, all of it moved a little too, does not lose where they belong.
    run(editor, "galatsa.basics/move", { ids: [far, ...group], dx: -3, dy: 2 });
    put(editor, made, [-90, 11]);
    expect([...pinsOf(editor)].filter(([id]) => pins.has(id))).toEqual([...pins]);
    setView(editor, made.map, viewOf([20, 50], 1.5));
    for (const [id, { place, points }] of was) {
      const now = standings(editor).find((one) => one.id === id)!.item;
      // The box of a free shape is fitted to its curves.
      const spots = (of: OnMap["points"]): number[] =>
        of!.runs.flatMap((run) => run.flatMap(({ x, y }) => [x, y]));
      const [from, to] =
        points === null
          ? [Object.values(place), Object.values(now.place)]
          : [spots(points), spots(now.points)];
      to.forEach((n, i) => expect(n).toBeCloseTo(from[i] as number, 6));
    }
  });

  it("has a line follow what it is fastened to, and its other end the world", () => {
    const editor = open();
    const made = insert(editor);
    const town = put(editor, made, [44, 42], { kind: "ellipse", w: 20, h: 20 });
    const other = put(editor, made, [45, 43], { kind: "ellipse", w: 20, h: 20 });
    const from = { params: { fromEl: town, fromAt: [1, 0.5] } };
    const line = put(editor, made, [44.5, 42.5], { kind: "line", w: 80, h: 0, ...from });
    const both = put(editor, made, [44.5, 42.5], {
      kind: "sweep",
      w: 80,
      h: 20,
      params: { fromEl: town, toEl: other },
    });
    const ends = (id: ElementId): readonly Point[] =>
      standings(editor).find((one) => one.id === id)!.item.points!.runs[0]!;
    const free = pinOn(elementsNow(editor), line)!;
    const side = (id: ElementId): Point => {
      const { x, y } = editor.live.localPosition(id);
      return { x: x + 20, y: y + 10 };
    };
    for (const view of [
      viewOf([44.2, 42.1], 0.06),
      viewOf([40, 45], 0.8),
      viewOf([44, 42]),
    ]) {
      setView(editor, made.map, view);
      const [start, end] = ends(line);
      expect(Math.hypot(start!.x - side(town).x, start!.y - side(town).y)).toBeLessThan(
        1e-6,
      );
      const { box } = mapIn(elementsNow(editor), made.frame)!;
      const at = planeOf({ view, box })!.toMap(
        (free as unknown as { runs: { at: Geo }[][] }).runs[0]![1]!.at,
      );
      expect(Math.hypot(end!.x - at!.x, end!.y - at!.y)).toBeLessThan(1e-4);
      for (const [i, id] of [town, other].entries()) {
        const { x, y } = editor.live.localPosition(id);
        const point = ends(both).at(i === 0 ? 0 : -1)!;
        // On the side of it that faces the other.
        expect(Math.hypot(point.x - x - 10, point.y - y - 10)).toBeCloseTo(10, 5);
      }
      check(editor, "a line");
      const data = elementsNow(editor).data(line) as { fromEl?: unknown };
      expect(data.fromEl).toBe(town);
    }
    // The place is deleted: the end stays where it was, and there on the Earth.
    const [start] = ends(line);
    const plane = planeOf(mapIn(elementsNow(editor), made.frame)!)!;
    const geo = plane.toGeo(start!)!;
    run(editor, "galatsa.basics/delete", { ids: [town] });
    expect(ends(line)[0]).toEqual(start);
    setView(editor, made.map, viewOf([43, 41], 0.2));
    const now = planeOf(mapIn(elementsNow(editor), made.frame)!)!;
    close(now.toGeo(ends(line)[0]!)!, geo, 5);
    // An undo has it fastened again.
    while (editor.live.isGone(town)) editor.undo.undo();
    setView(editor, made.map, viewOf([44, 43], 0.1));
    expect(Math.hypot(ends(line)[0]!.x - side(town).x)).toBeLessThan(1e-6);
  });

  it("gives what never had a pin one before it moves it: maps from before there were pins", () => {
    const editor = open();
    const made = insert(editor);
    const ids = [put(editor, made, [44, 42]), put(editor, made, [45, 41], FREE)];
    const text = editor.run<ElementId>("galatsa.text/insert", {
      parent: made.frame,
      x: 50,
      y: 60,
      text: "Kaukasus",
    });
    if (!text.ok) throw new Error(text.reason);
    ids.push(text.value);
    const pins = pinsOf(editor);
    const at = geoOf(editor, text.value);
    // As the file was: no pins, opened by an editor that has not looked at it yet.
    for (const id of ids) setExt(editor.doc, id, PIN_SLOT, null);
    const again = open(forkDoc(editor.doc));
    setView(again, made.map, viewOf([46, 44], 0.07));
    close(geoOf(again, ids[0]!), [44, 42]);
    close(geoOf(again, text.value), at);
    expect(pinsOf(again)).toEqual(pins);
    // Another command does the same, before the view is changed.
    const other = open(forkDoc(editor.doc));
    run(other, "galatsa.basics/move", { ids: [made.frame], dx: 5, dy: 5 });
    expect(pinsOf(other)).toEqual(pins);
    check(other, "pinned");
  });

  it("moves what is locked too: a place is no less where it is", () => {
    const editor = open();
    const made = insert(editor);
    const id = put(editor, made, [44, 42]);
    run(editor, "galatsa.basics/lock", { ids: [id] });
    setView(editor, made.map, viewOf([45, 41], 0.3));
    close(geoOf(editor, id), [44, 42]);
  });

  it("leaves a map in a projection of a later version alone, with all on it", () => {
    const editor = open();
    const made = insert(editor);
    const id = put(editor, made, [44, 42]);
    const pins = pinsOf(editor);
    setView(editor, made.map, { ...viewOf([44, 42]), projection: "heart-shaped" });
    const at = editor.live.localPosition(id);
    run(editor, "galatsa.basics/resize", { id: made.frame, w: 700, h: 500 });
    expect(editor.live.localPosition(id)).toEqual(at);
    expect(pinsOf(editor)).toEqual(pins);
    setView(editor, made.map, viewOf([45, 42]));
    close(geoOf(editor, id), [44, 42]);
  });
});

describe("where something is pinned", () => {
  it("is where it is put, moved, dropped or pasted, and nowhere when it leaves the map", () => {
    const editor = open();
    const made = insert(editor);
    const other = insert(editor, viewOf([44, 43], 0.4), { x: 900, y: 0, w: 500, h: 500 });
    const id = put(editor, made, [44, 42]);
    const pin = () => pinOn(elementsNow(editor), id);
    close((pin() as { at: Geo }).at, [44, 42]);
    run(editor, "galatsa.basics/move", { ids: [id], dx: 40, dy: 0 });
    close((pin() as { at: Geo }).at, geoOf(editor, id));
    expect((pin() as { at: Geo }).at[0]).toBeGreaterThan(44.3);
    // Out of the frame, and into another map: at the place it is dropped on there.
    run(editor, "galatsa.basics/move", { ids: [id], dx: 500, dy: 300, target: null });
    expect(pin()).toBeNull();
    run(editor, "galatsa.basics/move", {
      ids: [id],
      dx: 200,
      dy: 10,
      target: other.frame,
    });
    const there = geoOf(editor, id);
    close((pin() as { at: Geo }).at, there);
    // A copy of a place lands where it is pasted, not at the same place on Earth.
    const copied = editor.run<unknown>("galatsa.basics/copy", { ids: [id] });
    if (!copied.ok) throw new Error(copied.reason);
    const at = editor.live.localPosition(id);
    const pasted = editor.run<{ ids: ElementId[] }>("galatsa.basics/paste", {
      fragment: copied.value,
      parent: made.frame,
      dx: 100 - at.x,
      dy: 50 - at.y,
    });
    expect(pasted.ok).toBe(true);
    const [copy] = editor.selection;
    expect(editor.live.localPosition(copy!).x).toBeCloseTo(100, 6);
    expect(
      Math.hypot(geoOf(editor, copy!)[0] - there[0], geoOf(editor, copy!)[1] - there[1]),
    ).toBeGreaterThan(0.5);
    check(editor, "pasted");
  });

  it("is the same in a copy of the map, with all on it", () => {
    const editor = open();
    const made = insert(editor);
    const ids = [put(editor, made, [44, 42]), put(editor, made, [45, 43], FREE)];
    run(editor, "galatsa.basics/duplicate", { ids: [made.frame] });
    const [frame] = editor.selection;
    const now = elementsNow(editor);
    const copies = liesOn(now, frame!);
    expect(copies.map((id) => now.ext(id, PIN_SLOT))).toEqual(
      ids.map((id) => now.ext(id, PIN_SLOT)),
    );
    // Each map moves its own.
    setView(editor, mapIn(now, frame!)!.id, viewOf([43, 41], 0.3));
    check(editor, "two maps");
    expect(editor.live.localPosition(ids[0]!)).not.toEqual(
      editor.live.localPosition(copies[0]!),
    );
  });

  it("is the upper edge of a text, which grows downwards while it is written", () => {
    const editor = open();
    const made = insert(editor);
    const text = editor.run<ElementId>("galatsa.text/insert", {
      parent: made.frame,
      x: 50,
      y: 60,
      w: 60,
      text: "Slag",
    });
    if (!text.ok) throw new Error(text.reason);
    const id = text.value;
    const at = geoOf(editor, id);
    const height = editor.live.get(id)!.size!.h;
    // As typing does: outside a command.
    editor.doc.transact(() => {
      const map = (editor.doc.getMap("elements") as Y.Map<Y.Map<unknown>>).get(id)!;
      map.set("size", { w: 60, h: height * 3 });
    }, "galatsa:text-binding");
    run(editor, "galatsa.basics/move", { ids: [made.frame], dx: 1, dy: 0 });
    expect(editor.live.localPosition(id)).toEqual({ x: 50, y: 60 });
    setView(editor, made.map, viewOf([44, 42.5], 0.1));
    close(geoOf(editor, id), at);
  });

  it("is that of each member of a group, and of what is in a frame that is not seen", () => {
    const editor = open();
    const made = insert(editor);
    const ids = [put(editor, made, [44, 42]), put(editor, made, [45, 43])];
    const more = [put(editor, made, [43.5, 41]), put(editor, made, [43, 42.5])];
    run(editor, "galatsa.basics/group", { ids });
    const [group] = editor.selection;
    run(editor, "galatsa.basics/frame", { ids: more });
    const [inner] = editor.selection;
    setView(editor, made.map, viewOf([45, 41], 0.4));
    const places: Geo[] = [
      [44, 42],
      [45, 43],
      [43.5, 41],
      [43, 42.5],
    ];
    [...ids, ...more].forEach((id, i) => close(geoOf(editor, id), places[i]!));
    run(editor, "galatsa.basics/move", { ids: [group!], dx: 30, dy: 0 });
    for (const [i, id] of ids.entries())
      expect(geoOf(editor, id)[0]).toBeGreaterThan(places[i]![0] + 0.5);
    check(editor, "the group is moved");
    // A frame that is seen is one thing: what is in it stays where it is in it.
    run(editor, "galatsa.basics/set-frame", {
      ids: [inner!],
      key: "style",
      value: "rect",
    });
    for (const id of more) expect(pinOn(elementsNow(editor), id)).toBeNull();
    const inside = more.map((id) => editor.live.localPosition(id));
    const at = geoOf(editor, inner!);
    setView(editor, made.map, viewOf([44, 42], 0.1));
    expect(more.map((id) => editor.live.localPosition(id))).toEqual(inside);
    close(geoOf(editor, inner!), at);
    run(editor, "galatsa.basics/set-frame", {
      ids: [inner!],
      key: "style",
      value: "none",
    });
    for (const id of more) expect(pinOn(elementsNow(editor), id)).not.toBeNull();
    check(editor, "a frame that is not seen again");
  });

  it("is on the nearest map: a small map in the corner of another", () => {
    const editor = open();
    const outer = insert(editor);
    const run2 = editor.run<MadeMap>(MAP_COMMANDS.new, {
      view: viewOf([44, 42], 0.5),
      rect: { x: 10, y: 10, w: 160, h: 90 },
      parent: outer.frame,
    });
    if (!run2.ok) throw new Error(run2.reason);
    const inner = run2.value;
    const id = put(editor, inner, [45, 42]);
    const on = put(editor, outer, [44.5, 42]);
    const corner = geoOf(editor, inner.frame);
    const place = editor.live.localPosition(id);
    setView(editor, outer.map, viewOf([43, 41], 0.2));
    close(geoOf(editor, inner.frame), corner);
    expect(editor.live.localPosition(id)).toEqual(place);
    close(geoOf(editor, on), [44.5, 42]);
    setView(editor, inner.map, viewOf([45, 43], 0.9));
    close(geoOf(editor, id), [45, 42]);
    check(editor, "two maps");
  });

  it("is not on the Earth beside it: that stays in its corner, until it is moved in", () => {
    const editor = open();
    const world: MapView = { ...viewOf([0, 0], 5.6), projection: "world" };
    const made = insert(editor, world);
    const id = editor.run<ElementId>("galatsa.shape/insert", {
      kind: "rect",
      parent: made.frame,
      x: 2,
      y: 2,
      w: 30,
      h: 10,
    });
    if (!id.ok) throw new Error(id.reason);
    const pin = () => pinOn(elementsNow(editor), id.value)?.form;
    expect(pin()).toBe("away");
    const at = editor.live.localPosition(id.value);
    setView(editor, made.map, viewOf([44, 42]));
    run(editor, "galatsa.shape/set-style", {
      ids: [id.value],
      key: "fill",
      value: "#aabbcc",
    });
    expect(pin()).toBe("away");
    expect(editor.live.localPosition(id.value)).toEqual(at);
    run(editor, "galatsa.basics/move", { ids: [id.value], dx: 100, dy: 100 });
    expect(pin()).toBe("whole");
    check(editor, "on the Earth");
  });
});

describe("several users", () => {
  it("lose no place that is added while another changes what the map shows", () => {
    const first = open();
    const made = insert(first);
    const old = put(first, made, [44, 42]);
    const line = put(first, made, [44.5, 42], ARROW);
    const [second, third] = [open(forkDoc(first.doc)), open(forkDoc(first.doc))];
    const geos: Geo[] = [
      [45, 43],
      [43, 41.5],
      [43.4, 43],
    ];
    const added = [put(first, made, geos[0]!), put(second, made, geos[1]!)];
    // And one of them moves what was there.
    const moved = put(second, made, geos[2]!);
    run(second, "galatsa.basics/move", { ids: [old, line], dx: 25, dy: 10 });
    const to = [old, line].map((id) => pinsOf(second).get(id));
    setView(third, made.map, viewOf([42, 44], 0.3));
    run(third, "galatsa.basics/scale", {
      ids: [made.frame],
      anchor: { x: 0, y: 0 },
      factor: 1.5,
    });
    for (let i = 0; i < 2; i++) {
      syncDocs(first.doc, second.doc);
      syncDocs(second.doc, third.doc);
    }
    syncDocs(first.doc, third.doc);
    const before = Y.encodeStateAsUpdate(first.doc);
    expect(Y.encodeStateAsUpdate(first.doc)).toEqual(before);
    // The next command, whatever it is and wherever, puts all right.
    run(first, "galatsa.shape/insert", { kind: "rect", x: 2000, y: 0, w: 10, h: 10 });
    check(first, "after the merge");
    [...added, moved].forEach((id, i) => close(geoOf(first, id), geos[i]!));
    expect([old, line].map((id) => pinsOf(first).get(id))).toEqual(to);
    // For the others too, and what they do at once themselves gives the same.
    run(second, "galatsa.shape/insert", { kind: "rect", x: 2100, y: 0, w: 10, h: 10 });
    syncDocs(first.doc, second.doc);
    syncDocs(second.doc, third.doc);
    syncDocs(first.doc, third.doc);
    for (const editor of [first, second, third]) check(editor, "all of them");
  });

  it("keep what each does to a place, whatever the other does to the map or to it", () => {
    const first = open();
    const { frame, map } = insert(first);
    const args = { parent: frame, x: 200, y: 100, name: "Slag" };
    const made = first.run<ElementId>(MAP_COMMANDS.insertPlace, args);
    if (!made.ok) throw new Error(made.reason);
    const id = made.value;
    const second = open(forkDoc(first.doc));
    const ids = [id];
    run(first, MAP_COMMANDS.setPlace, { ids, key: "color", value: "#b91c1c" });
    run(first, MAP_COMMANDS.putName, { id, side: "s", move: [0, 0] });
    run(second, MAP_COMMANDS.setSymbol, { ids, symbol: "star" });
    run(second, "galatsa.basics/move", { ids, dx: 40, dy: 0 });
    // Letters at each end of the name.
    const write = (editor: Editor, at: number, letters: string): void =>
      edit(editor.doc, () => {
        const text = dataMap(editor.doc, id).get("text") as Y.Text;
        text.insert(at, letters);
      });
    write(first, 0, "Et ");
    write(second, 4, " her");
    setView(first, map, viewOf([44.5, 42], 0.1));
    const geo = geoOf(second, id);
    syncDocs(first.doc, second.doc);
    run(second, MAP_COMMANDS.setPlace, { ids, key: "side", value: "n" });
    syncDocs(first.doc, second.doc);
    for (const editor of [first, second]) {
      const data = elementsNow(editor).data(id) as Record<string, unknown>;
      expect(data).toMatchObject({ color: "#b91c1c", symbol: "star", side: "n" });
      expect(data["text"]).toEqual({ $y: "text", delta: [{ insert: "Et Slag her\n" }] });
      close(geoOf(editor, id), geo);
      check(editor, "merged");
    }
  });

  it("end with everything at its place after any commands at once, with undo and redo", () => {
    for (const seed of [21, 22, 23, 24, 25, 26]) {
      const next = random(seed);
      const first = open();
      const made = insert(first);
      const geo = (): Geo => [43 + 2 * next(), 41 + 2 * next()];
      for (const shape of [{}, FREE, ARROW, SWEEP]) put(first, made, geo(), shape);
      const editors = [first, open(forkDoc(first.doc)), open(forkDoc(first.doc))];
      for (let round = 0; round < 6; round++) {
        for (const editor of editors)
          for (let i = 0; i < 3; i++) {
            const all = standings(editor).map(({ id }) => id);
            const id = all[Math.floor(next() * all.length)]!;
            const size = editor.live.get(made.frame)!.size!;
            const kind = next();
            if (kind < 0.2) setView(editor, made.map, viewOf(geo(), 0.1 + next() / 5));
            else if (kind < 0.45)
              put(editor, made, geo(), [{}, FREE, ARROW][Math.floor(next() * 3)]!);
            else if (kind < 0.65)
              editor.run("galatsa.basics/move", { ids: [id], dx: 20 * next(), dy: 9 });
            else if (kind < 0.75)
              editor.run("galatsa.basics/scale", {
                ids: [made.frame],
                anchor: { x: 0, y: 0 },
                factor: 0.7 + next(),
              });
            else if (kind < 0.85)
              editor.run("galatsa.basics/resize", {
                id: made.frame,
                w: size.w * (0.7 + next()),
                h: size.h,
                x: 30 * next(),
                y: 0,
              });
            else if (kind < 0.9) editor.undo.undo();
            else if (kind < 0.93) editor.undo.redo();
            else if (kind < 0.96) editor.run("galatsa.basics/delete", { ids: [id] });
            else editor.run("galatsa.basics/group", { ids: all.slice(0, 2) });
          }
        const [a, b, c] = editors as [Editor, Editor, Editor];
        syncDocs(a.doc, b.doc);
        syncDocs(b.doc, c.doc);
        syncDocs(a.doc, c.doc);
        // What each has pinned, all have, whoever changed the map meanwhile.
        const pins = pinsOf(a);
        const one = editors[Math.floor(next() * 3)]!;
        run(one, "galatsa.shape/insert", {
          kind: "rect",
          x: 3000 + round,
          y: 0,
          w: 5,
          h: 5,
        });
        check(one, `seed ${seed}, round ${round}`);
        for (const [id, pin] of pins)
          if (!one.live.isGone(id))
            expect(pinsOf(one).get(id), `${seed}, ${round}`).toBe(pin);
        syncDocs(a.doc, b.doc);
        syncDocs(b.doc, c.doc);
        syncDocs(a.doc, c.doc);
        for (const editor of editors) check(editor, `seed ${seed}, round ${round}, all`);
      }
    }
  });
});

describe("a place", () => {
  const placeOf = (editor: Editor, id: ElementId): Record<string, unknown> =>
    elementsNow(editor).data(id) as Record<string, unknown>;
  const nameOf = (editor: Editor, id: ElementId): string =>
    (placeOf(editor, id)["text"] as { delta: { insert: string }[] }).delta
      .map(({ insert: text }) => text)
      .join("");
  /** Where the map draws the town with an id: from its own data, not by a pin. */
  const townOf = async (editor: Editor, map: ElementId, id: string): Promise<Point> => {
    await editor.settled();
    const model = stored(editor, map);
    editor.services.decoded.get(model.cut!.asset, cutDecoder);
    await editor.services.decoded.settled();
    const read = editor.services.decoded.get(model.cut!.asset, cutDecoder);
    if (read.state !== "ready") throw new Error(read.state);
    const { at } = read.value.layers.get("places")!.find((town) => town.id === id)!;
    const { w } = editor.live.get(map)!.size!;
    return { x: (at![0] / GRID) * w, y: (at![1] / GRID) * w };
  };
  const middle = (editor: Editor, id: ElementId): Point => {
    const { x, y } = editor.live.localPosition(id);
    const { w, h } = editor.live.get(id)!.size!;
    return { x: x + w / 2, y: y + h / 2 };
  };

  it("is made of a town of the map, which it takes the place of, and follows it", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    await townOf(editor, map, "p:1");
    const { towns } = namesOn(
      stored(editor, map),
      (
        editor.services.decoded.get(stored(editor, map).cut!.asset, cutDecoder) as {
          value: MapCut;
        }
      ).value,
      editor.live.get(map)!.size!,
    );
    const id = towns[0]!.id;
    const steps = editor.undo.undoStack.length;
    const made = editor.run<ElementId[]>(MAP_COMMANDS.ownPlaces, {
      id: map,
      parts: [`name/${id}`],
    });
    if (!made.ok) throw new Error(made.reason);
    const [place] = made.value as [ElementId];
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect(editor.selection).toEqual([place]);
    expect(editor.live.parentOf(place)).toBe(frame);
    // The map no longer shows the town itself.
    expect(stored(editor, map).names.get(id)).toEqual({ hide: true });
    expect(nameOf(editor, place)).toMatch(/^.+\n$/);
    for (const view of [viewOf([44.3, 42.3], 0.1), viewOf([44, 41.5], 0.2)]) {
      const now = middle(editor, place);
      const town = await townOf(editor, map, id);
      // The map's data has its own grid, a millionth of its width.
      expect(Math.hypot(now.x - town.x, now.y - town.y)).toBeLessThan(640 * 3e-6);
      setView(editor, map, view);
    }
    while (editor.undo.undoStack.length > steps) editor.undo.undo();
    expect(stored(editor, map).names.size).toBe(0);
    expect(editor.live.isGone(place)).toBe(true);
  });

  it("is put where a town that was looked for is, or at coordinates, and nowhere outside the map", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    editor.services.selection.set([frame]);
    maker.places = [
      { id: "c:AAA", name: "Aland", kind: "country", box: [41, 40, 44, 43] },
      // The likeliest by its name is not on the map, and comes after the one that is.
      { id: "p:78", name: "Afar", kind: "town", box: [-70, 10, -70, 10] },
      { id: "p:77", name: "Aby", kind: "town", in: "Aland", box: [43, 42, 43, 42] },
    ];
    maker.searchTakes = 3;
    const finder = new PlaceFinder(
      () => editor.host.commands.context(editor.environment()),
      (key) => key,
      () => {},
    );
    finder.write("A");
    // Enter before the answer: it is waited for.
    await finder.enter();
    // Only towns are found.
    expect(finder.news).toEqual({ what: "added", name: "Aby" });
    const [aby] = editor.selection;
    close(geoOf(editor, aby!), [43, 42]);
    expect(nameOf(editor, aby!)).toBe("Aby\n");
    expect(stored(editor, map).names.get("p:77")).toEqual({ hide: true });
    // The next, with the place selected and not the map.
    finder.write("A");
    await vi.waitFor(() => expect(finder.state.places).toHaveLength(2));
    finder.step(1);
    await finder.enter();
    expect(finder.news).toEqual({ what: "outside", name: "Afar" });
    expect(editor.selection).toEqual([aby]);
    finder.write("42,5 N 44,25 Ø");
    expect(finder.state.places).toHaveLength(1);
    await finder.enter();
    close(geoOf(editor, editor.selection[0]!), [44.25, 42.5]);
    expect(standings(editor)).toHaveLength(2);
    check(editor, "places");
    // In quick mode, coordinates are text like any other.
    editor.services.mode.set("quick");
    maker.places = [];
    finder.write("42.5 44");
    await vi.waitFor(() => expect(finder.state.isMissing).toBe(true));
  });

  it("is made with a click, its name written at once, and stays without one", async () => {
    const editor = open();
    const { frame } = insert(editor);
    editor.tools.select(PLACE_TOOL);
    editor.pointerDown(press(300, 200));
    editor.pointerUp(press(300, 200));
    const { id } = editor.textEdit;
    expect(editor.live.get(id!)!.type).toBe("galatsa.map/place");
    expect(editor.live.parentOf(id!)).toBe(frame);
    const at = middle(editor, id!);
    expect([at.x, at.y]).toEqual([expect.closeTo(200, 6), expect.closeTo(100, 6)]);
    await microtasks();
    expect(editor.tools.current).toBe("galatsa.select/select");
    editor.textEdit.end();
    expect(editor.selection).toEqual([id]);
    expect(editor.live.isGone(id!)).toBe(false);
    // On the canvas beside the map it is one too, and lies on no map.
    editor.tools.select(PLACE_TOOL);
    editor.pointerDown(press(900, 700));
    editor.pointerUp(press(900, 700));
    const { id: beside } = editor.textEdit;
    expect(editor.live.parentOf(beside!)).toBeNull();
    expect(pinOn(elementsNow(editor), beside!)).toBeNull();
    check(editor, "clicked");
  });

  it("has its name on another side, larger, in another colour, each one step; and grows about its middle", () => {
    const editor = open();
    const { frame } = insert(editor);
    const made = editor.run<ElementId>(MAP_COMMANDS.insertPlace, {
      parent: frame,
      x: 200,
      y: 100,
      name: "Slaget ved elva",
    });
    if (!made.ok) throw new Error(made.reason);
    const id = made.value;
    const ids = [id];
    const geo = geoOf(editor, id);
    run(editor, MAP_COMMANDS.putName, { id, side: "w", move: [0.5, -1] });
    expect(placeOf(editor, id)).toMatchObject({ side: "w", move: [0.5, -1] });
    // Another side is that side, not as far from it.
    run(editor, MAP_COMMANDS.setPlace, { ids, key: "side", value: "n" });
    expect(placeOf(editor, id)).toMatchObject({ side: "n", move: [0, 0] });
    const { scale } = placeOf(editor, id) as { scale: number };
    run(editor, MAP_COMMANDS.setPlace, { ids, key: "size", value: 24 * 2 * scale });
    expect(placeOf(editor, id)["scale"]).toBeCloseTo(2 * scale, 9);
    run(editor, MAP_COMMANDS.setSymbol, { ids, symbol: "star" });
    run(editor, MAP_COMMANDS.setPlace, { ids, key: "color", value: "#b91c1c" });
    for (const [key, value] of [
      ["symbol", "star"],
      ["color", "red"],
      ["side", "up"],
      ["size", 0],
      ["style", "No style"],
      ["text", "x"],
      ["toString", "x"],
    ])
      expect(editor.run(MAP_COMMANDS.setPlace, { ids, key, value }).ok).toBe(false);
    expect(
      editor.run(MAP_COMMANDS.setPlace, { ids: [frame], key: "side", value: "n" }).ok,
    ).toBe(false);
    close(geoOf(editor, id), geo);
    // The handle that makes the symbol larger, 26 line units under its middle.
    const { w } = editor.live.get(id)!.size!;
    const { look } = readPlace(placeOf(editor, id) as never, () => {});
    const from = [300, 200 + w / 2 + look.fontSize] as const;
    editor.pointerDown(press(...from));
    editor.pointerMove(press(from[0], 200 + 2 * (from[1] - 200)));
    editor.pointerUp(press(from[0], 200 + 2 * (from[1] - 200)));
    expect(editor.live.get(id)!.size!.w).toBeCloseTo(2 * w, 6);
    close(geoOf(editor, id), geo);
    check(editor, "larger");
  });
});

describe("places that are made larger", () => {
  const scaleOf = (editor: Editor, id: ElementId): number =>
    elementsNow(editor).data(id)["scale"] as number;

  it("stay where they are on Earth, each about its middle, with their names", () => {
    const editor = open();
    const made = insert(editor);
    const ids = [putPlace(editor, made, 200, 100), putPlace(editor, made, 400, 300)];
    const geos = ids.map((id) => geoOf(editor, id));
    const [w, scale] = [editor.live.get(ids[0]!)!.size!.w, scaleOf(editor, ids[0]!)];
    // By the corner of what is selected, which would move them apart.
    const anchor = { x: 0, y: 0 };
    run(editor, "galatsa.basics/scale", { ids, anchor, factor: 3 });
    ids.forEach((id, i) => close(geoOf(editor, id), geos[i]!));
    expect(editor.live.get(ids[1]!)!.size!.w).toBeCloseTo(3 * w, 9);
    expect(scaleOf(editor, ids[1]!)).toBeCloseTo(3 * scale, 9);
    // By a number, which leaves the corner where it is; the name is as it was.
    run(editor, "galatsa.basics/resize", { id: ids[0], w: 2 * w, h: 2 * w });
    close(geoOf(editor, ids[0]!), geos[0]!);
    expect(scaleOf(editor, ids[0]!)).toBeCloseTo(3 * scale, 9);
    // And moved, they are moved.
    run(editor, "galatsa.basics/move", { ids: [ids[0]], dx: 50, dy: 0 });
    expect(geoOf(editor, ids[0]!)[0]).toBeGreaterThan(geos[0]![0] + 0.2);
    check(editor, "larger");
  });

  it("are so with the whole map, by as much", () => {
    const editor = open();
    const made = insert(editor);
    const id = putPlace(editor, made, 200, 100);
    const [geo, pins, scale] = [geoOf(editor, id), pinsOf(editor), scaleOf(editor, id)];
    const { w } = editor.live.get(id)!.size!;
    const anchor = { x: 100, y: 100 };
    run(editor, "galatsa.basics/scale", { ids: [made.frame], anchor, factor: 2 });
    expect(editor.live.get(id)!.size!.w).toBeCloseTo(2 * w, 9);
    expect(scaleOf(editor, id)).toBeCloseTo(2 * scale, 9);
    close(geoOf(editor, id), geo);
    expect(pinsOf(editor)).toEqual(pins);
    editor.undo.undo();
    expect(scaleOf(editor, id)).toBe(scale);
  });
});

describe("what is loosened from the map", () => {
  it("stays where it is in the frame, until it is fastened again where it stands", () => {
    const editor = open();
    const made = insert(editor);
    const title = put(editor, made, [44, 42]);
    const legend = [put(editor, made, [43, 41]), put(editor, made, [43.2, 41.1])];
    run(editor, "galatsa.basics/group", { ids: legend });
    const [group] = editor.selection;
    const visible = (command: string): boolean =>
      editor.host.commands.isVisible(command, editor.environment());
    editor.services.selection.set([title, group!]);
    expect([visible(MAP_COMMANDS.loosen), visible(MAP_COMMANDS.fasten)]).toEqual([
      true,
      false,
    ]);
    const places = () => [title, ...legend].map((id) => editor.live.worldOrigin(id));
    const before = places();
    const steps = editor.undo.undoStack.length;
    run(editor, MAP_COMMANDS.loosen, { ids: [title, group!] });
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect([visible(MAP_COMMANDS.loosen), visible(MAP_COMMANDS.fasten)]).toEqual([
      false,
      true,
    ]);
    setView(editor, made.map, viewOf([46, 43], 0.3));
    expect(places()).toEqual(before);
    // Moved, it is still loose; larger with the whole map.
    run(editor, "galatsa.basics/move", { ids: [title], dx: 10, dy: 0 });
    expect(pinOn(elementsNow(editor), title)).toEqual({ form: "off" });
    run(editor, "galatsa.basics/scale", {
      ids: [made.frame],
      anchor: { x: 100, y: 100 },
      factor: 2,
    });
    expect(editor.live.localPosition(title).x).toBeCloseTo(
      2 * (before[0]!.x - 100 + 10),
      6,
    );
    run(editor, MAP_COMMANDS.fasten, { ids: [title] });
    const geo = geoOf(editor, title);
    setView(editor, made.map, viewOf([44, 42], 0.2));
    close(geoOf(editor, title), geo);
    check(editor, "fastened");
    // Off a map there is nothing to loosen from, and nothing is kept.
    run(editor, "galatsa.basics/move", { ids: [group!], dx: 3000, dy: 0, target: null });
    for (const id of legend) expect(pinOn(elementsNow(editor), id)).toBeNull();
    editor.services.selection.set([group!]);
    expect([visible(MAP_COMMANDS.loosen), visible(MAP_COMMANDS.fasten)]).toEqual([
      false,
      false,
    ]);
  });
});

describe("while it is chosen what a map shows", () => {
  it("all on it is drawn where it goes, and is there when the user is done", async () => {
    await pageKit();
    const editor = open();
    const made = insert(editor);
    const town = put(editor, made, [44, 42], { kind: "ellipse", w: 20, h: 20 });
    const area = put(editor, made, [44.5, 41.5], FREE);
    const from = { params: { fromEl: town } };
    const line = put(editor, made, [44.5, 42.5], { kind: "arrow", w: 80, h: 0, ...from });
    editor.services.selection.set([made.frame]);
    run(editor, MAP_COMMANDS.changeView, { ids: [made.frame] });
    const chooser = chooserOf(editor.doc)!;
    const before = Y.encodeStateAsUpdate(editor.doc);
    chooser.zoom(1.5);
    chooser.pan(0.1, 0.05);
    expect(Y.encodeStateAsUpdate(editor.doc)).toEqual(before);
    const ids = [town, area, line];
    const shown = ids.map((id) => {
      const { size } = editor.scene.element(id)!;
      return { ...editor.scene.localPosition(id), ...size! };
    });
    expect(shown[0]).not.toMatchObject(editor.live.localPosition(town));
    chooser.finish();
    ids.forEach((id, i) => {
      const { x, y } = editor.live.localPosition(id);
      const { w, h } = editor.live.get(id)!.size!;
      for (const [key, value] of Object.entries({ x, y, w, h }))
        expect(shown[i]![key as "x"], `${key} of ${i}`).toBeCloseTo(value, 4);
    });
    check(editor, "done");
    // Escape has all of it where it was.
    run(editor, MAP_COMMANDS.changeView, { ids: [made.frame] });
    const at = editor.live.localPosition(town);
    chooserOf(editor.doc)!.zoom(2);
    chooserOf(editor.doc)!.cancel();
    expect(editor.scene.localPosition(town)).toEqual(at);
  });
});
