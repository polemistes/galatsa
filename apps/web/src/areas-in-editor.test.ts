// SPDX-License-Identifier: GPL-3.0-or-later

// Areas of the user's own on a map, in the editor with the program's extensions
// (docs/adr/0084-areas-on-a-map.md): made of what is picked, as one undo step; under
// the places and over the map; where the globe has them whatever the map shows, also
// where it cuts the world open through them; drawn with the pen; with a name; and what
// two users do at the same time is not lost.

import { type ElementId } from "@galatsa/core";
import {
  dataMap,
  edit,
  forkDoc,
  setData,
  syncDocs,
  toSnapshot,
} from "@galatsa/core/ydoc";
import type { Editor } from "@galatsa/editor";
import {
  DRAW_AREA_TOOL,
  MAP_COMMANDS,
  PIN_SLOT,
  cutDecoder,
  lineUnit,
  type MapView,
} from "@galatsa/extension-map";
import {
  elementsNow,
  equipForTests,
  mapFrameOf,
  mapIn,
  onMap,
  panelState,
  pinOn,
  placeOnMap,
  planeOf,
  type TestMaker,
} from "@galatsa/extension-map/testing";
import {
  SHAPE_PEN_TOOL,
  SHAPE_POINT_TOOL,
  SHAPE_SET,
  SHAPE_SET_NAME,
  SHAPE_SET_NODES,
  SHAPE_TYPE,
  SHAPE_WRITE_NAME,
  lettersOf,
  nameMiddle,
  nodesToLocal,
  readShape,
  shapeKinds,
  type PathNodes,
  type ShapeModel,
} from "@galatsa/extension-shape";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Y from "yjs";
import {
  closeEditors,
  insert,
  memoryAssets,
  open,
  press,
  random,
  run,
  stored,
  viewOf,
  type MadeMap,
} from "./test-editor.ts";

vi.setConfig({ testTimeout: 60_000 });
let maker: TestMaker;
beforeEach(() => {
  maker = equipForTests();
});
afterEach(closeEditors);

type Geo = readonly [number, number];
const ALAND: Geo = [42, 41];
const BLAND: Geo = [46, 44];
const LAKE: Geo = [46, 42.4];

/** A map with its data, read as the canvas reads it, and its frame selected. */
async function ready(
  editor = open(),
  view?: MapView,
): Promise<MadeMap & { editor: Editor }> {
  const made = insert(editor, view);
  await editor.settled();
  const { cut } = stored(editor, made.map);
  editor.services.decoded.get(cut!.asset, cutDecoder);
  await editor.services.decoded.settled();
  editor.services.selection.set([made.frame]);
  return { editor, ...made };
}

const pick = (
  editor: Editor,
  { frame, map }: MadeMap,
  parts: readonly string[],
): void => {
  editor.services.selection.set([frame]);
  const [anchor] = parts;
  editor.services.parts.set({
    id: map,
    frame,
    anchor: anchor!,
    focus: parts.at(-1)!,
    parts,
  });
};

/** The areas there are, in the order they lie. */
const areas = (editor: Editor): ElementId[] =>
  editor.live
    .drawOrder()
    .filter((id) => editor.live.get(id)?.type === SHAPE_TYPE && !editor.live.isGone(id));

/** "Make a shape of …" with what is picked, and what comes of it. */
async function make(editor: Editor, { frame }: MadeMap): Promise<ElementId> {
  const before = new Set(areas(editor));
  run(editor, MAP_COMMANDS.makeArea, { ids: [frame] });
  await vi.waitFor(() => expect(editor.services.imports.running()).toBe(false));
  const made = areas(editor).filter((id) => !before.has(id));
  expect(made).toHaveLength(1);
  return made[0]!;
}

const shape = (editor: Editor, id: ElementId): ShapeModel =>
  readShape(shapeKinds, editor.scene.stored(id)!.data, () => {});
const nodesOf = (editor: Editor, id: ElementId): PathNodes =>
  shape(editor, id).params["nodes"] as PathNodes;

/** What an element is called in lists. */
const nameOf = (editor: Editor, id: ElementId): string =>
  toSnapshot(editor.doc).elements[id]!.name;
const contextOf = (editor: Editor) => editor.host.commands.context(editor.environment());

/** Every area on a map is where its pin has it, within a millionth of the map's width. */
function check(editor: Editor, why = ""): void {
  const now = elementsNow(editor);
  for (const id of areas(editor)) {
    const frame = mapFrameOf(now, id);
    const pin = pinOn(now, id);
    if (frame === null) {
      expect(pin, why).toBeNull();
      continue;
    }
    const map = mapIn(now, frame)!;
    const plane = planeOf(map)!;
    if (pin?.form !== "runs") continue;
    // Behind the globe it is out of sight, wherever it is.
    if (pin.runs.every((ring) => ring.every(({ at }) => plane.toMap(at) === null)))
      continue;
    const rings = pin.runs.flatMap((ring) => plane.toRings(ring));
    const runs = onMap({ doc: editor.doc, extensions: editor.host }, now, id, frame)!
      .points!.runs;
    expect(
      runs.map((one) => one.length),
      `${why}: as many points`,
    ).toEqual(rings.map((one) => one.length));
    const far = Math.max(
      ...rings.flatMap((ring, k) =>
        ring.map((point, i) =>
          Math.hypot(point.x - runs[k]![i]!.x, point.y - runs[k]![i]!.y),
        ),
      ),
    );
    expect(far / map.box.w, `${why}: where its pin has it`).toBeLessThan(1e-6);
  }
}

const setView = (editor: Editor, { map }: MadeMap, view: MapView): void =>
  run(editor, MAP_COMMANDS.setView, { id: map, view });
const WORLD: MapView = { ...viewOf([0, 0], 5.6), projection: "world" };

describe("an area made of what is picked on a map", () => {
  it("is one free shape, fastened to the globe, in one undo step", async () => {
    const { editor, ...made } = await ready();
    pick(editor, made, ["c:AAA"]);
    const steps = editor.undo.undoStack.length;
    const id = await make(editor, made);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect(editor.selection).toEqual([id]);
    expect(editor.live.parentOf(id)).toBe(made.frame);
    expect(nameOf(editor, id)).toBe("Aland");
    // With Cland, which is shown as part of it, and without the border between them; the hole is there.
    const nodes = nodesOf(editor, id);
    expect(nodes.map((one) => one.closed)).toEqual([true, true]);
    const pin = pinOn(elementsNow(editor), id)!;
    expect(pin).toMatchObject({ form: "runs", isArea: true });
    check(editor);
    editor.undo.undo();
    expect(areas(editor)).toEqual([]);
    editor.undo.redo();
    expect(areas(editor)).toEqual([id]);
    check(editor);
  });

  it("has the borders the map has, and is what all that is picked is together", async () => {
    const { editor, ...made } = await ready();
    run(editor, MAP_COMMANDS.setRecognition, { ids: [made.map], recognition: "c:BBB" });
    pick(editor, made, ["c:BBB"]);
    const one = await make(editor, made);
    // Bland with Cland, and its part in the hole of Aland.
    expect(nodesOf(editor, one)).toHaveLength(2);
    pick(editor, made, ["c:AAA", "c:BBB"]);
    const both = await make(editor, made);
    expect(nodesOf(editor, both)).toHaveLength(1);
    expect(nameOf(editor, both)).toBe("Aland and Bland");
    check(editor);
  });

  it("is made of a lake, and of what has the name that is picked", async () => {
    const { editor, ...made } = await ready();
    const { w, h } = editor.live.get(made.map)!.size!;
    const at = (place: Geo): [number, number] => {
      const [x, y] = placeOnMap(stored(editor, made.map).view, { w, h }, place);
      return [100 + x, 100 + y];
    };
    vi.useFakeTimers({ toFake: ["performance"] });
    try {
      const click = (place: Geo): void => {
        vi.advanceTimersByTime(1000);
        editor.pointerDown(press(...at(place)));
        editor.pointerUp(press(...at(place)));
      };
      click(LAKE);
      expect(editor.services.parts.get()?.parts).toEqual(["l:1"]);
      expect(panelState(contextOf(editor))!.picked).toMatchObject({
        names: ["The lake"],
        whole: null,
      });
      click(ALAND);
      expect(editor.services.parts.get()?.parts).toEqual(["c:AAA"]);
    } finally {
      vi.useRealTimers();
    }
    pick(editor, made, ["name/l:1"]);
    const id = await make(editor, made);
    expect(nameOf(editor, id)).toBe("The lake");
    // Its four corners, and one more on a side that is longer than a degree.
    expect(nodesOf(editor, id)[0]!.points).toHaveLength(5);
  });

  it("lies over the map and the areas there, and under everything else", async () => {
    const { editor, ...made } = await ready();
    run(editor, MAP_COMMANDS.insertPlace, {
      x: 100,
      y: 100,
      parent: made.frame,
      name: "A",
    });
    pick(editor, made, ["c:AAA"]);
    const first = await make(editor, made);
    pick(editor, made, ["c:BBB"]);
    const second = await make(editor, made);
    const order = editor.live
      .children(made.frame)
      .filter((id) => !editor.live.isGone(id));
    expect(order.slice(0, 3)).toEqual([made.map, first, second]);
    expect(editor.live.get(order[3]!)!.type).toBe("galatsa.map/place");
  });

  it("looks as suits the map, and unlike the area beside it", async () => {
    const { editor, ...made } = await ready();
    const looks: ShapeModel[] = [];
    for (const id of ["c:AAA", "c:BBB", "d:ccc"]) {
      pick(editor, made, [id]);
      looks.push(shape(editor, await make(editor, made)));
    }
    expect(new Set(looks.map(({ stroke }) => stroke)).size).toBe(3);
    expect(new Set(looks.map(({ fill }) => (fill as { angle: number }).angle)).size).toBe(
      3,
    );
    for (const { fill, stroke } of looks) {
      expect(fill).toMatchObject({ kind: "pattern", pattern: "hatch" });
      // What is under it is seen.
      const { background } = fill as { background: string };
      expect(background).toMatch(new RegExp(`^${stroke}[0-4][0-9a-f]$`));
    }
    run(editor, MAP_COMMANDS.setTheme, { ids: [made.map], theme: "dark" });
    pick(editor, made, ["c:AAA"]);
    const dark = shape(editor, await make(editor, made));
    expect(looks.map(({ stroke }) => stroke)).not.toContain(dark.stroke);
    expect(dark.name!.outline).not.toBe(looks[0]!.name!.outline);
  });

  it("stays with the map where countries are picked one after another", async () => {
    const { editor, ...made } = await ready();
    run(editor, MAP_COMMANDS.pickAreas, { ids: [made.frame] });
    pick(editor, made, ["c:AAA"]);
    await make(editor, made);
    expect(editor.selection).toEqual([made.frame]);
    expect(editor.services.parts.get()).toBeNull();
  });

  it("says why there is none, that it is coarser, and that it has less detail", async () => {
    const { editor, ...made } = await ready();
    const told: string[] = [];
    vi.spyOn(editor.services.notices, "show").mockImplementation((message) => {
      told.push(message.split(":")[1]!);
    });
    pick(editor, made, ["s:gone"]);
    run(editor, MAP_COMMANDS.makeArea, { ids: [made.frame] });
    await vi.waitFor(() => expect(told).toEqual(["territory.none"]));
    expect(areas(editor)).toEqual([]);
    maker.missing = "offline";
    pick(editor, made, ["c:AAA"]);
    await make(editor, made);
    maker.missing = "absent";
    pick(editor, made, ["c:AAA"]);
    await make(editor, made);
    expect(told).toEqual(["territory.none", "territory.offline", "territory.coarser"]);
    maker.missing = false;
    const { area } = maker;
    maker.area = async (request) => ({ ...(await area(request))!, off: 0.01 });
    pick(editor, made, ["c:AAA"]);
    await make(editor, made);
    maker.area = () => Promise.reject(new Error("no worker"));
    pick(editor, made, ["c:AAA"]);
    run(editor, MAP_COMMANDS.makeArea, { ids: [made.frame] });
    await vi.waitFor(() =>
      expect(told.slice(3)).toEqual(["territory.simpler", "territory.failed"]),
    );
  });

  it("is not offered where nothing is picked, or the map is locked", async () => {
    const { editor, ...made } = await ready();
    const can = (): boolean =>
      editor.isEnabled(MAP_COMMANDS.makeArea, { ids: [made.frame] });
    expect(can()).toBe(false);
    pick(editor, made, ["m:1"]);
    expect(can()).toBe(false);
    // The name of a town, which is in the way of the land it lies on, is for its country.
    pick(editor, made, ["name/p:1"]);
    expect(can()).toBe(true);
    pick(editor, made, ["c:AAA"]);
    expect(can()).toBe(true);
    run(editor, "galatsa.basics/lock", { ids: [made.frame] });
    expect(editor.run(MAP_COMMANDS.makeArea, { ids: [made.frame] }).ok).toBe(false);
  });
});

describe("the menu of a right click on a map", () => {
  it("is for the country there, by its name", async () => {
    const { editor, ...made } = await ready();
    const { w, h } = editor.live.get(made.map)!.size!;
    const [x, y] = placeOnMap(stored(editor, made.map).view, { w, h }, BLAND);
    editor.pickForMenu({ x: 100 + x, y: 100 + y });
    expect(editor.services.parts.get()?.parts).toEqual(["c:BBB"]);
    const { definition, extension } = editor.host.commands.get(MAP_COMMANDS.makeArea)!;
    const ctx = editor.host.commands.context(editor.environment(), extension);
    expect(definition.selectionMenu!.text!(ctx)).toBe("Make a shape of Bland");
    // On one of several that are picked, it is for them all.
    pick(editor, made, ["c:AAA", "c:BBB"]);
    editor.pickForMenu({ x: 100 + x, y: 100 + y });
    expect(definition.selectionMenu!.text!(ctx)).toBe("Make a shape of Aland and Bland");
  });
});

describe("an area on a map that shows something else", () => {
  it("stays on its place on Earth, and its pin is never written", async () => {
    const { editor, ...made } = await ready();
    pick(editor, made, ["c:AAA", "c:BBB"]);
    const id = await make(editor, made);
    const pin = (): string => JSON.stringify(elementsNow(editor).ext(id, PIN_SLOT));
    const before = pin();
    const drawn = JSON.stringify(nodesOf(editor, id));
    for (const view of [
      viewOf([46, 43], 0.05),
      { ...viewOf([44, 42], 0.3), projection: "mercator" as const },
      WORLD,
      { ...viewOf([100, 20], 2.2), projection: "globe" as const },
      viewOf([10, 60], 0.2),
    ]) {
      setView(editor, made, view);
      check(editor, view.projection);
      expect(pin()).toBe(before);
    }
    for (let i = 0; i < 5; i++) editor.undo.undo();
    expect(JSON.stringify(nodesOf(editor, id))).toBe(drawn);
  });

  it("is cut where the map cuts the world, and one again where it does not", async () => {
    const { editor, ...made } = await ready(open(), viewOf([179, -17.5], 0.2));
    pick(editor, made, ["c:FFF"]);
    const id = await make(editor, made);
    const whole = nodesOf(editor, id)[0]!.points.length;
    expect(nodesOf(editor, id)).toHaveLength(1);
    setView(editor, made, WORLD);
    expect(nodesOf(editor, id)).toHaveLength(2);
    check(editor);
    // One piece at each side of the map.
    const { w } = editor.live.get(made.map)!.size!;
    expect(editor.live.get(id)!.size!.w).toBeGreaterThan(0.8 * w);
    setView(editor, made, viewOf([-179, -17], 0.3));
    expect(nodesOf(editor, id)).toHaveLength(1);
    expect(nodesOf(editor, id)[0]!.points).toHaveLength(whole);
    check(editor);
  });

  it("keeps what it is on Earth when a point of it is moved, also in two pieces", async () => {
    const { editor, ...made } = await ready(open(), viewOf([179, -17.5], 0.2));
    pick(editor, made, ["c:FFF"]);
    const id = await make(editor, made);
    setView(editor, made, { ...WORLD, id: "world-2" });
    const pinned = pinOn(elementsNow(editor), id)!;
    const was = "runs" in pinned ? pinned.runs[0]!.map(({ at }) => at.join()) : [];
    const { w, h } = editor.live.get(id)!.size!;
    const nodes = nodesToLocal(nodesOf(editor, id), w, h).map((one) => ({
      ...one,
      points: one.points.map((point) => ({ ...point })),
    }));
    // The corner in the north-west: only that one is somewhere else now.
    const corner = nodes[0]!.points.reduce((best, point) =>
      point.x + point.y < best.x + best.y ? point : best,
    );
    corner.y -= 3;
    run(editor, SHAPE_SET_NODES, { id, nodes });
    const now = pinOn(elementsNow(editor), id)!;
    expect(now).toMatchObject({ form: "runs", isArea: true });
    const is = new Set("runs" in now ? now.runs.flat().map(({ at }) => at.join()) : []);
    expect(was.filter((at) => !is.has(at))).toHaveLength(1);
    check(editor);
    setView(editor, made, viewOf([179, -17], 0.3));
    check(editor);
  });

  it("holds after any commands, undone and done again", async () => {
    for (const seed of [1, 2, 3, 4]) {
      const next = random(seed);
      const { editor, ...made } = await ready(open(), viewOf([179, -17.5], 0.2));
      pick(editor, made, ["c:FFF"]);
      await make(editor, made);
      pick(editor, made, ["c:AAA"]);
      await make(editor, made);
      const some = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
      for (let step = 0; step < 40; step++) {
        const kind = next();
        const id = some(areas(editor));
        let why = `seed ${seed}, step ${step}: `;
        if (kind < 0.15 && editor.undo.undoStack.length > 4) {
          why += "undo";
          editor.undo.undo();
        } else if (kind < 0.25 && editor.undo.redoStack.length > 0) {
          why += "redo";
          editor.undo.redo();
        } else if (kind < 0.7) {
          why += "view";
          setView(editor, made, {
            ...viewOf([360 * next() - 180, 120 * next() - 60], 0.2 + 5 * next()),
            projection: some(["world", "mercator", "equal-area", "globe", "conformal"]),
            parallels: [30, 50],
            turn: some([0, 0, 40]),
          });
        } else if (kind < 0.8) {
          why += "size";
          const { w, h } = editor.live.get(made.frame)!.size!;
          const by = [0.6 + 0.8 * next(), 0.6 + 0.8 * next()] as const;
          run(editor, "galatsa.basics/resize", {
            id: made.frame,
            w: w * by[0],
            h: h * by[1],
          });
        } else if (kind < 0.9) {
          why += "move";
          const args = { ids: [id], dx: 20 * next() - 10, dy: 20 * next() - 10 };
          run(editor, "galatsa.basics/move", args);
        } else {
          why += "colour";
          run(editor, SHAPE_SET, {
            ids: [id],
            key: "fill",
            value: `#1234${10 + step}80`,
          });
        }
        check(editor, why);
      }
      closeEditors();
    }
  });
});

describe("two users with areas on a map", () => {
  /** Two editors of one document, and a way to give each what the other has done. */
  async function pair() {
    const assets = memoryAssets();
    const first = await ready(open(undefined, assets));
    pick(first.editor, first, ["c:AAA"]);
    const area = await make(first.editor, first);
    const doc: Y.Doc = forkDoc(first.editor.doc);
    const other = open(doc, assets);
    return { ...first, other, area, sync: () => syncDocs(first.editor.doc, doc) };
  }

  it("lose nothing: one changes what the map shows, the other makes, moves and names", async () => {
    const { editor, other, area, sync, ...made } = await pair();
    setView(editor, made, viewOf([45, 43], 0.08));
    run(other, SHAPE_SET, { ids: [area], key: "stroke", value: "#00ff00" });
    const text = dataMap(other.doc, area).get("text") as Y.Text;
    edit(other.doc, () => text.insert(0, "Riket"));
    await other.settled();
    other.services.decoded.get(stored(other, made.map).cut!.asset, cutDecoder);
    await other.services.decoded.settled();
    pick(other, made, ["c:BBB"]);
    const second = await make(other, made);
    sync();
    for (const one of [editor, other]) {
      expect(areas(one).sort()).toEqual([area, second].sort());
      expect(shape(one, area).stroke).toBe("#00ff00");
      expect(lettersOf(shape(one, area).name!)).toBe("Riket");
      // The next command, whatever it is, puts all where the pins say.
      run(one, SHAPE_SET, { ids: [area], key: "opacity", value: 0.9 });
      check(one);
    }
  });

  it("both write in a name: both are there", async () => {
    const { editor, other, area, sync } = await pair();
    const write = (one: Editor, at: number, letters: string): void =>
      edit(one.doc, () =>
        (dataMap(one.doc, area).get("text") as Y.Text).insert(at, letters),
      );
    write(editor, 0, "Riket");
    sync();
    write(editor, 0, "Det nye ");
    write(other, 5, " i nord");
    sync();
    for (const one of [editor, other])
      expect(lettersOf(shape(one, area).name!)).toBe("Det nye Riket i nord");
  });
});

describe("the data of an area", () => {
  it("keeps what this version does not know, whatever is done to it", async () => {
    const { editor, ...made } = await ready();
    pick(editor, made, ["c:AAA"]);
    const id = await make(editor, made);
    edit(editor.doc, () => setData(editor.doc, id, "later", { a: [1, 2] }));
    setView(editor, made, viewOf([45, 43], 0.08));
    run(editor, SHAPE_SET_NAME, { ids: [id], key: "textColor", value: "#ff0000" });
    run(editor, "galatsa.basics/move", { ids: [id], dx: 3, dy: 4 });
    expect(editor.scene.stored(id)!.data["later"]).toEqual({ a: [1, 2] });
  });

  it("has nothing of what was taken away in it", async () => {
    const { editor, ...made } = await ready();
    pick(editor, made, ["c:AAA", "c:BBB"]);
    const id = await make(editor, made);
    const points = nodesOf(editor, id)[0]!.points.length;
    const { w, h } = editor.live.get(id)!.size!;
    const [one] = nodesToLocal(nodesOf(editor, id), w, h);
    const nodes = [{ ...one!, points: one!.points.slice(0, 40) }];
    run(editor, SHAPE_SET_NODES, { id, nodes });
    expect(points).toBeGreaterThan(100);
    const pin = pinOn(elementsNow(editor), id)!;
    expect("runs" in pin && pin.runs.map((ring) => ring.length)).toEqual([40]);
  });
});

describe("an area drawn on a map", () => {
  const PLACES: readonly [number, number][] = [
    [200, 200],
    [400, 210],
    [380, 330],
    [210, 300],
  ];
  function draw(editor: Editor, places = PLACES, end = "Enter"): void {
    for (const [x, y] of places) {
      editor.pointerDown(press(x, y));
      editor.pointerUp(press(x, y));
    }
    if (end === "Enter")
      editor.keyDown({
        key: "Enter",
        code: "Enter",
        altGraph: false,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      });
    else {
      const [x, y] = places[0]!;
      editor.pointerDown(press(x, y));
      editor.pointerUp(press(x, y));
    }
  }

  it("is closed whatever ends it, and lies and looks as the others do", async () => {
    const { editor, ...made } = await ready();
    run(editor, MAP_COMMANDS.insertPlace, {
      x: 100,
      y: 100,
      parent: made.frame,
      name: "A",
    });
    editor.services.selection.set([made.frame]);
    run(editor, MAP_COMMANDS.drawArea, { ids: [made.frame] });
    expect(editor.tools.current).toBe(DRAW_AREA_TOOL);
    const steps = editor.undo.undoStack.length;
    draw(editor);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    const [id] = areas(editor);
    expect(nodesOf(editor, id!)).toMatchObject([{ closed: true }]);
    expect(shape(editor, id!).fill).toMatchObject({ kind: "pattern" });
    expect(shape(editor, id!).name).not.toBeNull();
    const order = editor.live
      .children(made.frame)
      .filter((one) => !editor.live.isGone(one));
    expect(order.indexOf(id!)).toBe(1);
    expect(pinOn(elementsNow(editor), id!)).toMatchObject({ isArea: true });
    check(editor);
    // Two corners are no area.
    run(editor, MAP_COMMANDS.drawArea, { ids: [made.frame] });
    draw(editor, PLACES.slice(0, 2));
    expect(areas(editor)).toHaveLength(1);
  });

  it("is what the pen draws there when it is closed; and a line where it is not", async () => {
    const { editor } = await ready();
    editor.tools.select(SHAPE_PEN_TOOL);
    draw(editor, PLACES, "first");
    const [area] = areas(editor);
    expect(shape(editor, area!).fill).toMatchObject({ kind: "pattern" });
    editor.tools.select(SHAPE_PEN_TOOL);
    draw(editor);
    const line = areas(editor).find((id) => id !== area)!;
    expect(nodesOf(editor, line)).toMatchObject([{ closed: false }]);
    expect(shape(editor, line).name).toBeNull();
    expect(pinOn(elementsNow(editor), line)).not.toHaveProperty("isArea");
    // Beside the map it is a shape like others.
    editor.tools.select(SHAPE_PEN_TOOL);
    draw(
      editor,
      PLACES.map(([x, y]) => [x + 580, y + 400] as const),
      "first",
    );
    const beside = areas(editor).at(-1)!;
    expect(editor.live.parentOf(beside)).toBeNull();
    expect(shape(editor, beside)).toMatchObject({ fill: "#93c5fd", name: null });
  });
});

describe("the name in an area", () => {
  it("is written with a double click, but on its points' tool in advanced mode only on the letters", async () => {
    const { editor, ...made } = await ready();
    pick(editor, made, ["c:BBB"]);
    const id = await make(editor, made);
    const { frame } = made;
    const box = editor.live.get(id)!.size!;
    const at = editor.live.localPosition(id);
    const middle = nameMiddle(shapeKinds, shape(editor, id), box)!;
    const twice = (x: number, y: number): void => {
      const { x: fx, y: fy } = editor.live.worldOrigin(frame);
      for (let i = 0; i < 2; i++) {
        editor.pointerDown(press(fx + at.x + x, fy + at.y + y));
        editor.pointerUp(press(fx + at.x + x, fy + at.y + y));
      }
    };
    const beside = middle.y + 0.8 * middle.room;
    twice(middle.x, beside);
    expect(editor.tools.current).toBe(SHAPE_POINT_TOOL);
    expect(editor.textEdit.id).toBeNull();
    editor.tools.selectDefault();
    const text = dataMap(editor.doc, id).get("text") as Y.Text;
    edit(editor.doc, () => text.insert(0, "Riket"));
    twice(middle.x, middle.y);
    expect(editor.textEdit.id).toBe(id);
    editor.textEdit.end();
    editor.services.mode.set("quick");
    vi.useFakeTimers({ toFake: ["performance"] });
    vi.advanceTimersByTime(5000);
    try {
      twice(middle.x, beside);
    } finally {
      vi.useRealTimers();
    }
    expect(editor.textEdit.id).toBe(id);
  });

  it("is as large as suits the map, and grows with the map and not with what it shows", async () => {
    const { editor, ...made } = await ready();
    pick(editor, made, ["c:AAA"]);
    const id = await make(editor, made);
    const size = (): number => shape(editor, id).name!.look.fontSize;
    const box = editor.live.get(made.map)!.size!;
    expect(size()).toBeCloseTo(36 * lineUnit(box), 6);
    const before = size();
    setView(editor, made, viewOf([44, 42], 0.05));
    expect(size()).toBe(before);
    run(editor, "galatsa.basics/scale", {
      ids: [made.frame],
      factor: 2,
      anchor: { x: 0, y: 0 },
    });
    expect(size()).toBeCloseTo(2 * before, 6);
    check(editor);
  });

  it("is offered for one area, and nothing is read of hundreds that are selected", async () => {
    const { editor, ...made } = await ready();
    pick(editor, made, ["c:AAA"]);
    const id = await make(editor, made);
    const ids = Array.from({ length: 500 }, () => id);
    const reads = vi.spyOn(editor.live, "get");
    const stored = vi.spyOn(editor.doc, "getMap");
    expect(editor.isEnabled(SHAPE_WRITE_NAME, { ids })).toBe(false);
    // It is asked at every step of the camera.
    expect(reads.mock.calls.length + stored.mock.calls.length).toBeLessThan(20);
    expect(editor.isEnabled(SHAPE_WRITE_NAME, { ids: [id] })).toBe(true);
  });

  it("can be written in an area that was made without one, and has fields when it is", async () => {
    const { editor, ...made } = await ready();
    const free = {
      kind: "path",
      params: {
        nodes: [
          {
            closed: true,
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 0 },
              { x: 1, y: 1 },
            ],
          },
        ],
      },
    };
    const id = editor.run<ElementId>("galatsa.shape/insert", {
      ...free,
      ...{ x: 10, y: 10, w: 100, h: 100, parent: made.frame },
    });
    if (!id.ok) throw new Error(id.reason);
    expect(shape(editor, id.value).name).toBeNull();
    const steps = editor.undo.undoStack.length;
    editor.runFromShortcut(SHAPE_WRITE_NAME);
    expect(editor.undo.undoStack).toHaveLength(steps + 1);
    expect(editor.textEdit.id).toBe(id.value);
    const text = dataMap(editor.doc, id.value).get("text") as Y.Text;
    edit(editor.doc, () => text.insert(0, "Leiren"));
    const args = { ids: [id.value], key: "size", value: 50 };
    run(editor, SHAPE_SET_NAME, args);
    expect(shape(editor, id.value).name!.look.fontSize).toBeCloseTo(50, 9);
    expect(editor.isEnabled(SHAPE_SET_NAME, { ...args, value: -1 })).toBe(false);
    expect(editor.isEnabled(SHAPE_SET_NAME, { ...args, key: "nodes" })).toBe(false);
  });
});
