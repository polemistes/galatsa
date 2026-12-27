// SPDX-License-Identifier: GPL-3.0-or-later

// A map file in the editor with the program's extensions
// (docs/adr/0086-importing-map-files.md): dropped on a map or beside it, picked, asked
// about, and put on the map as one undo step, fastened to the globe where the file has
// it; given up; and one that is no good.

import type { ElementId } from "@galatsa/core";
import { forkDoc, syncDocs, toSnapshot } from "@galatsa/core/ydoc";
import type { Editor } from "@galatsa/editor";
import { FILE_TOOL, MAP_COMMANDS, PIN_SLOT, type MapView } from "@galatsa/extension-map";
import {
  MapFile,
  elementsNow,
  equipForTests,
  fileChooserOf,
  mapIn,
  onMap,
  openFilesWith,
  pinOn,
  planeOf,
  type FileChooser,
} from "@galatsa/extension-map/testing";
import { SHAPE_TYPE, lettersOf, readShape, shapeKinds } from "@galatsa/extension-shape";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeEditors,
  insert,
  microtasks,
  open,
  press,
  run,
  viewOf,
} from "./test-editor.ts";

vi.setConfig({ testTimeout: 60_000 });
/** The files that are open, by their names. */
let opened: string[] = [];
/** One that is read until it is stopped. */
let endless = "";
beforeEach(() => {
  equipForTests();
  opened = [];
  endless = "";
  // The reader itself, without a worker round it.
  openFilesWith(async (blob, progress, signal) => {
    const name = (blob as File).name;
    if (name === endless)
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("Stopped"))),
      );
    const file = new MapFile(new Uint8Array(await blob.arrayBuffer()), progress);
    const isOpen = (): void => {
      if (signal.aborted || !opened.includes(name)) throw new Error("Closed");
    };
    opened.push(name);
    return {
      facts: async (language) => (isOpen(), file.facts(language)),
      count: async (choice) => (isOpen(), file.count(choice)),
      make: async (choice) => (isOpen(), file.make(choice)),
      close: () => (opened = opened.filter((one) => one !== name)),
    };
  });
});
afterEach(closeEditors);

type XY = readonly [number, number];
const ring = ([x, y]: XY, w: number, h = w): XY[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
const feature = (type: string, coordinates: unknown, properties: object) => ({
  type: "Feature",
  properties,
  geometry: { type, coordinates },
});
/** Round the middle of the map `insert` makes, but for one that is far away. */
const FEATURES = [
  feature("Polygon", [ring([42, 41], 2), ring([42.5, 41.5], 0.5)], {
    name: "West",
    from: -100,
    to: 1914,
  }),
  feature("Polygon", [ring([44, 41], 2)], { name: "East", from: 1900, to: 2000 }),
  feature("LineString", [[42, 42], [45, 42.5]], { name: "Road", from: 1900, to: null }), // prettier-ignore
  feature("Point", [44.8, 41.7], { name: "Town", from: 1900, to: 1950 }),
  feature("Polygon", [ring([-70, -30], 9)], { name: "Far", from: 1900, to: 2000 }),
  feature("Point", [-70, -30], { name: "Farther", from: 1900, to: 2000 }),
];
const fileOf = (
  features: unknown[] = FEATURES,
  name = "lands.geojson",
  more = {},
): File =>
  new File([JSON.stringify({ type: "FeatureCollection", ...more, features })], name);

/** The chooser, when it knows how much there is. */
async function asked(editor: Editor): Promise<FileChooser> {
  await vi.waitFor(() => {
    const chooser = fileChooserOf(editor.doc);
    expect(chooser?.state.all ?? null).not.toBeNull();
  });
  return fileChooserOf(editor.doc)!;
}
async function inserted(editor: Editor): Promise<void> {
  await vi.waitFor(() => expect(editor.services.imports.running()).toBe(false));
}

const names = (editor: Editor, ids: readonly ElementId[]): string[] =>
  ids.map((id) => toSnapshot(editor.doc).elements[id]!.name);
const lettersIn = (editor: Editor, id: ElementId): string => {
  const { name } = readShape(shapeKinds, editor.scene.stored(id)!.data, () => {});
  return name === null ? "" : lettersOf(name);
};
const alive = (editor: Editor, parent: ElementId | null): ElementId[] =>
  editor.live.children(parent).filter((id) => !editor.live.isGone(id));

/** Everything on the map of a frame is where its pin has it. */
function check(editor: Editor, frame: ElementId): void {
  const now = elementsNow(editor);
  const map = mapIn(now, frame)!;
  const plane = planeOf(map)!;
  for (const id of alive(editor, frame)) {
    const pin = pinOn(now, id);
    if (pin === null || pin.form === "off") continue;
    const item = onMap({ doc: editor.doc, extensions: editor.host }, now, id, frame)!;
    const [is, says] =
      pin.form === "whole"
        ? [
            [{ x: item.place.x + item.place.w / 2, y: item.place.y + item.place.h / 2 }],
            [plane.toMap(pin.at)!],
          ]
        : [
            item.points!.runs.flat(),
            "runs" in pin ? pin.runs.flat().map(({ at }) => plane.toMap(at)!) : [],
          ];
    expect(is).toHaveLength(says.length);
    is.forEach((point, i) => {
      expect(Math.hypot(point.x - says[i]!.x, point.y - says[i]!.y)).toBeLessThan(1e-3);
    });
  }
}

describe("a map file that is dropped on a map", () => {
  it("is asked about, and comes as areas, lines and places in one undo step", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    const steps = editor.undo.undoStack.length;
    await editor.importFiles([fileOf()], { x: 400, y: 300 });
    const chooser = await asked(editor);
    // Nothing is written before the user says so.
    expect(editor.undo.undoStack).toHaveLength(steps);
    expect(editor.tools.current).toBe(FILE_TOOL);
    expect(editor.services.imports.running()).toBe(false);
    const { state } = chooser;
    expect(state).toMatchObject({ target: frame, field: "name", year: 2000 });
    expect(state.facts!.years).toEqual({ form: "span", first: -100, last: 2000 });
    // Of a file with years, today's countries are out of the way.
    expect(state.hidesCountries).toBe(true);
    chooser.setYear(1914);
    await vi.waitFor(() => expect(chooser.counted?.areas).toBe(2));
    // The one that is far away is not on the map.
    expect([chooser.state.isSeenOnly, chooser.state.all!.areas]).toEqual([true, 3]);
    expect(await chooser.insert()).toBe(true);
    await inserted(editor);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect(opened).toEqual([]);
    expect(fileChooserOf(editor.doc)).toBeNull();
    const made = editor.selection;
    // The largest under the others; a place has its name as its text.
    expect(names(editor, made)).toEqual(["East", "West", "Road", ""]);
    expect(made.map((id) => editor.live.get(id)!.type)).toEqual([
      SHAPE_TYPE,
      SHAPE_TYPE,
      SHAPE_TYPE,
      "galatsa.map/place",
    ]);
    expect(alive(editor, frame)).toEqual([map, ...made]);
    const forms = made.map((id) => pinOn(elementsNow(editor), id));
    expect(forms.map((pin) => pin!.form)).toEqual(["runs", "runs", "runs", "whole"]);
    expect(forms[0]).toMatchObject({ isArea: true });
    // To the last decimal, as the file has it.
    expect(forms[3]).toEqual({ form: "whole", at: [44.8, 41.7], edge: "middle" });
    check(editor, frame);
    expect(lettersIn(editor, made[1]!)).toBe("West");
    const { layers } = editor.scene.stored(map)!.data as {
      layers: { entries: object };
    };
    expect(layers.entries).toEqual({ "borders/on": false, "countryNames/on": false });
    editor.undo.undo();
    expect(alive(editor, frame)).toEqual([map]);
    expect(
      (editor.scene.stored(map)!.data as { layers: { entries: object } }).layers.entries,
    ).toEqual({});
    editor.undo.redo();
    expect(alive(editor, frame)).toHaveLength(5);
    check(editor, frame);
  });

  it("follows the globe when the map shows something else", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    await editor.importFiles([fileOf()], { x: 400, y: 300 });
    await (await asked(editor)).insert();
    await inserted(editor);
    const pins = (): unknown[] =>
      alive(editor, frame).map((id) => elementsNow(editor).ext(id, PIN_SLOT));
    const before = pins();
    for (const view of [
      viewOf([46, 43], 0.05),
      { ...viewOf([44, 42], 0.3), projection: "mercator" as const },
      { ...viewOf([0, 0], 5.6), projection: "world" as const },
    ] satisfies MapView[]) {
      run(editor, MAP_COMMANDS.setView, { id: map, view });
      check(editor, frame);
      expect(pins()).toEqual(before);
    }
  });

  it("does not lose what another user does at the same time", async () => {
    const editor = open();
    const { frame } = insert(editor);
    const other = open(forkDoc(editor.doc));
    await editor.importFiles([fileOf()], { x: 400, y: 300 });
    const chooser = await asked(editor);
    chooser.setYear(1914);
    await vi.waitFor(() => expect(chooser.counted?.areas).toBe(2));
    await chooser.insert();
    await inserted(editor);
    run(other, MAP_COMMANDS.insertPlace, { x: 9, y: 9, parent: frame, name: "Mine" });
    syncDocs(editor.doc, other.doc);
    expect(alive(editor, frame)).toHaveLength(6);
    expect(toSnapshot(editor.doc)).toEqual(toSnapshot(other.doc));
  });

  it("has its source written at the bottom, where it stays", async () => {
    const editor = open();
    const { frame, map } = insert(editor);
    const file = fileOf(FEATURES, "a.json", { attribution: "The makers" });
    await editor.importFiles([file], { x: 400, y: 300 });
    const chooser = await asked(editor);
    expect(chooser.state.credit).toBe("The makers");
    chooser.choose({ credit: " The makers, 2026 ", writesNames: false });
    await chooser.insert();
    await inserted(editor);
    const credit = alive(editor, frame).at(-1)!;
    expect(editor.live.get(credit)!.type).toBe("galatsa.text/text");
    expect(pinOn(elementsNow(editor), credit)).toEqual({ form: "off" });
    const { y } = editor.live.localPosition(credit);
    expect(y + editor.live.get(credit)!.size!.h).toBeLessThan(360);
    expect(y).toBeGreaterThan(300);
    // It is no part of what the user goes on with.
    expect(editor.selection).not.toContain(credit);
    expect(lettersIn(editor, editor.selection[0]!)).toBe("");
    run(editor, MAP_COMMANDS.setView, { id: map, view: viewOf([10, 60], 0.2) });
    expect(editor.live.localPosition(credit).y).toBe(y);
  });

  it("comes on the map that is clicked, or chosen, and not on one that is locked", async () => {
    const editor = open();
    const first = insert(editor, viewOf([44, 42]), { x: 0, y: 0, w: 320, h: 180 });
    const second = insert(editor, viewOf([44, 42]), { x: 400, y: 0, w: 320, h: 180 });
    const locked = insert(editor, viewOf([44, 42]), { x: 0, y: 400, w: 320, h: 180 });
    run(editor, "galatsa.basics/lock", { ids: [locked.frame] });
    await editor.importFiles([fileOf()], { x: 100, y: 100 });
    const chooser = await asked(editor);
    expect(chooser.state.targets.map(({ id }) => id)).toEqual([
      first.frame,
      second.frame,
    ]);
    expect(chooser.state.target).toBe(first.frame);
    // It is seen which one it is.
    expect(editor.selection).toEqual([first.frame]);
    editor.pointerDown(press(500, 100));
    editor.pointerUp(press(500, 100));
    expect(chooser.state.target).toBe(second.frame);
    expect(editor.selection).toEqual([second.frame]);
    editor.pointerDown(press(100, 500));
    editor.pointerUp(press(100, 500));
    expect(chooser.state.target).toBe(second.frame);
    await vi.waitFor(() => expect(chooser.counted).not.toBeNull());
    await chooser.insert();
    await inserted(editor);
    expect(alive(editor, first.frame)).toHaveLength(1);
    expect(alive(editor, second.frame).length).toBeGreaterThan(1);
  });
});

describe("a map file without a map for it", () => {
  it("gets a map that shows what is in it, where it was dropped", async () => {
    const editor = open();
    await editor.importFiles([fileOf(FEATURES.slice(0, 4), "my_lands.geojson")], {
      x: 700,
      y: 500,
    });
    const chooser = await asked(editor);
    expect([chooser.state.target, chooser.state.targets]).toEqual([null, []]);
    expect(editor.undo.undoStack).toHaveLength(0);
    await chooser.insert();
    await inserted(editor);
    expect(editor.undo.undoStack).toHaveLength(1);
    const [frame] = alive(editor, null);
    expect(names(editor, [frame!])).toEqual(["my lands"]);
    const { x, y } = editor.live.localPosition(frame!);
    const { w, h } = editor.live.get(frame!)!.size!;
    expect([x + w / 2, y + h / 2]).toEqual([700, 500]);
    const map = mapIn(elementsNow(editor), frame!)!;
    expect(map.view.center[0]).toBeCloseTo(44, 0);
    // All of it is there to be seen.
    for (const id of editor.selection) {
      const at = editor.live.localPosition(id);
      const { w: wide, h: high } = editor.live.get(id)!.size!;
      expect(at.x).toBeGreaterThan(0);
      expect(at.x + wide).toBeLessThan(w);
      expect(at.y).toBeGreaterThan(0);
      expect(at.y + high).toBeLessThan(h);
    }
    check(editor, frame!);
    editor.undo.undo();
    expect(alive(editor, null)).toEqual([]);
  });

  it("gets a new one where the map shows nothing of it, unless the user wants it there", async () => {
    const editor = open();
    const { frame } = insert(editor, viewOf([-100, 40], 0.1));
    await editor.importFiles([fileOf()], { x: 400, y: 300 });
    const chooser = await asked(editor);
    expect(chooser.state).toMatchObject({ target: null, isBeside: true });
    // Another file, or another year, may be there to be seen.
    expect(chooser.state.targets).toHaveLength(1);
    chooser.setTarget(frame);
    await vi.waitFor(() => expect(chooser.state.seen).not.toBeNull());
    expect(chooser.state).toMatchObject({ target: frame, isBeside: true });
    expect(chooser.state.isSeenOnly).toBe(false);
    await chooser.insert();
    await inserted(editor);
    expect(alive(editor, null)).toEqual([frame]);
    check(editor, frame);
  });

  it("goes on the map again when a year is chosen that it shows something of", async () => {
    const editor = open();
    const { frame } = insert(editor);
    const old = feature("Point", [-70, -30], { name: "Old", from: -900, to: -800 });
    await editor.importFiles([fileOf([...FEATURES, old])], { x: 400, y: 300 });
    const chooser = await asked(editor);
    for (const [year, target] of [
      [-850, null],
      [1914, frame],
      [-850, null],
      [1950, frame],
    ] as const) {
      chooser.setYear(year);
      await vi.waitFor(() =>
        expect([chooser.state.target, chooser.state.isBeside]).toEqual([
          target,
          target === null,
        ]),
      );
    }
    // The map is deleted meanwhile: the user is asked about a new one, and nothing is lost.
    run(editor, "galatsa.basics/delete", { ids: [frame] });
    expect(await chooser.insert()).toBe(false);
    await vi.waitFor(() => expect(chooser.state).toMatchObject({ target: null, targets: [] })); // prettier-ignore
    await vi.waitFor(() => expect(chooser.canInsert).toBe(true));
    expect(await chooser.insert()).toBe(true);
    await inserted(editor);
    expect(alive(editor, null)).toHaveLength(1);
  });

  it("goes on the map that is selected, where it was picked from a menu", async () => {
    const editor = open();
    const { frame } = insert(editor, viewOf([44, 42]), { x: 0, y: 0, w: 320, h: 180 });
    insert(editor, viewOf([44, 42]), { x: 340, y: 310, w: 320, h: 180 });
    editor.services.selection.set([frame]);
    await editor.importFiles([fileOf()]);
    expect((await asked(editor)).state.target).toBe(frame);
    fileChooserOf(editor.doc)!.cancel();
    // With nothing selected, on the one in the middle of what is seen.
    editor.services.selection.set([]);
    await editor.importFiles([fileOf()]);
    const { target } = (await asked(editor)).state;
    expect([null, frame]).not.toContain(target);
  });
});

describe("a map file that is given up, or no good", () => {
  it("leaves nothing behind", async () => {
    const editor = open();
    insert(editor);
    const steps = editor.undo.undoStack.length;
    for (const leave of [
      () => editor.keyDown({ key: "Escape", code: "Escape" } as never),
      () => fileChooserOf(editor.doc)!.cancel(),
      () => editor.tools.select("galatsa.select/select"),
    ]) {
      await editor.importFiles([fileOf()], { x: 400, y: 300 });
      await asked(editor);
      expect(opened).toEqual(["lands.geojson"]);
      leave();
      await microtasks();
      expect(fileChooserOf(editor.doc)).toBeNull();
      expect(opened).toEqual([]);
      expect(editor.tools.current).not.toBe(FILE_TOOL);
    }
    expect(editor.undo.undoStack).toHaveLength(steps);
  });

  it("makes room for the next, or for none where another tool is picked", async () => {
    const editor = open();
    insert(editor);
    const two = [fileOf(FEATURES, "a.geojson"), fileOf(FEATURES, "b.geojson")];
    await editor.importFiles(two, { x: 400, y: 300 });
    const first = await asked(editor);
    expect(first.state.name).toBe("a.geojson");
    first.cancel();
    await microtasks();
    const second = await asked(editor);
    expect(second.state.name).toBe("b.geojson");
    await second.insert();
    await inserted(editor);
    expect([opened, fileChooserOf(editor.doc)]).toEqual([[], null]);
    await editor.importFiles(two, { x: 400, y: 300 });
    await asked(editor);
    editor.tools.select("galatsa.select/select");
    expect([opened, fileChooserOf(editor.doc)]).toEqual([[], null]);
    // Stopped while the second is read, the first is closed too.
    endless = "b.geojson";
    const reading = editor.importFiles(two, { x: 400, y: 300 });
    await vi.waitFor(() => expect(opened).toContain("a.geojson"));
    editor.cancelImport();
    expect(await reading).toBe(false);
    expect([opened, fileChooserOf(editor.doc)]).toEqual([[], null]);
  });

  it("is told what is the matter with it", async () => {
    const editor = open();
    const told: string[] = [];
    editor.subscribe(() => {
      const { notice } = editor;
      if (notice !== null && told.at(-1) !== notice.message) told.push(notice.message);
    });
    for (const file of [
      new File(["<html></html>"], "a.kml"),
      new File(['{"a": 1}'], "a.json"),
      new File([JSON.stringify(FEATURES[0]).slice(0, 90)], "a.geojson"),
      fileOf([feature("Point", [598_000, 6_643_000], {})], "utm.geojson"),
      fileOf(FEATURES, "b.geojson", {
        crs: { type: "name", properties: { name: "EPSG:25833" } },
      }),
    ])
      await editor.importFiles([file]);
    expect(
      told.map((message) => message.replace("galatsa.map:file.problem.", "")),
    ).toEqual(["not-map", "damaged", "coordinates", "system"]);
    expect(editor.live.children(null)).toEqual([]);
    expect(editor.tools.current).not.toBe(FILE_TOOL);
  });

  it("tells in the end what did not come", async () => {
    const editor = open();
    const world = [ring([-180, -90], 360, 180)];
    await editor.importFiles([
      fileOf([
        ...FEATURES,
        feature("Polygon", world, { name: "World" }),
        { type: "Feature", properties: {}, geometry: null },
        feature("Point", [0, 100], {}),
      ]),
    ]);
    await (await asked(editor)).insert();
    await inserted(editor);
    const report = editor.importReport!.map(({ message, values }) => [
      message.split(":")[1],
      values?.["count"],
    ]);
    expect(report).toEqual([
      ["file.nowhere", 2],
      ["file.undrawn", 1],
    ]);
  });
});

describe("the command that puts a file on a map", () => {
  it("wants places on Earth, and a map that is there", () => {
    const editor = open();
    const { frame } = insert(editor);
    const args = {
      onto: frame,
      areas: [{ name: "a", rings: [ring([42, 41], 2).slice(1)], tint: 0 }],
      lines: [],
      places: [],
      writesNames: true,
      hidesCountries: false,
      credit: "",
    };
    const can = (change: object): boolean =>
      editor.isEnabled(MAP_COMMANDS.insertFile, { ...args, ...change });
    expect(can({})).toBe(true);
    for (const change of [
      { onto: "gone" },
      { onto: undefined },
      { areas: [] },
      { areas: undefined },
      { places: [{ name: "x", at: [0, 91] }] },
      { places: [{ name: "x", at: [NaN, 0] }] },
      { lines: [{ name: "x", runs: [[[181, 0], [0, 0]]] }] }, // prettier-ignore
    ])
      expect(can(change), JSON.stringify(change)).toBe(false);
  });
});
