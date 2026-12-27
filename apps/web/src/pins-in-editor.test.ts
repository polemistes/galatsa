// SPDX-License-Identifier: GPL-3.0-or-later

// What lies on a map in the editor with the program's extensions
// (docs/adr/0082-places-and-pins.md): it stands where its pin says after any
// command, after an undo and a redo; the pin says where the user put it; and what
// users do at the same time is not lost.

import { FRAME_TYPE, GROUP_TYPE, type ElementId, type Point } from "@galatsa/core";
import { forkDoc, setExt, syncDocs } from "@galatsa/core/ydoc";
import type { Editor } from "@galatsa/editor";
import { MAP_COMMANDS, PIN_SLOT, type MapView } from "@galatsa/extension-map";
import {
  elementsNow,
  equipForTests,
  liesOn,
  mapFrameOf,
  mapIn,
  onMap,
  pinOn,
  planeOf,
  type OnMap,
} from "@galatsa/extension-map/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  closeEditors,
  insert,
  open,
  random,
  run,
  stored,
  viewOf,
  type MadeMap,
} from "./test-editor.ts";

vi.setConfig({ testTimeout: 120_000 });
beforeEach(() => void equipForTests());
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
      if (pin!.form === "off" || pin!.form === "away") continue;
      const far = (p: Point, geo: Geo): number => {
        const at = plane.toMap(geo);
        if (at === null) return 0; // Behind the globe: looked at by the tests of that.
        return Math.hypot(p.x - at.x, p.y - at.y) / box.w;
      };
      const { x, y, w, h } = item.place;
      const off =
        pin!.form === "whole"
          ? far({ x: x + w / 2, y: pin!.edge === "top" ? y : y + h / 2 }, pin!.at)
          : Math.max(
              ...pin!.runs.flatMap((points, k) => {
                const run = item.points!.runs[k]!;
                expect(run.length).toBe(points.length);
                return points.flatMap(({ at, in: into, out: outOf }, i) => {
                  const last = pin!.runs.length - 1;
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
  if (next() < 0.5) run(editor, "galatsa.text/insert", { ...at, text: "Slag\nved elva", w: 90 });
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
          why += "a text or a stroke";
          putOther(editor, pick(all), next);
        } else if (kind < 0.42 || found.length < 3) {
          why += "something new";
          const shape = pick<object>([{}, FREE, ARROW, SWEEP, { kind: "ellipse", rot: 1 }]);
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
            found.find((f) => editor.live.get(f)!.type === FRAME_TYPE && next() < 0.6) ?? id;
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
            ["galatsa.basics/rotate", { ids: [id, other], by: next(), about: { x: 9, y: 9 } }],
            ["galatsa.basics/group", { ids: [id, other] }],
            ["galatsa.basics/ungroup", { ids: [group] }],
            ["galatsa.basics/move", { ids: [group], dx: 15 * next(), dy: 4 }],
            ["galatsa.basics/frame", { ids: [id, other] }],
            ["galatsa.basics/set-frame", { ids: [inner], key: "style", value: "rounded" }],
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
          const isOfMap = one === map || one === frame || (ids?.length === 1 && ids[0] === frame);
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
