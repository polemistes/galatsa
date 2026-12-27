// SPDX-License-Identifier: GPL-3.0-or-later

// Following the lines of a map, in the editor with the program's extensions
// (docs/adr/0085-following-lines-on-a-map.md): what follows a border has the border's
// own points and keeps them on the globe whatever the map shows; each drawing is one
// undo step; the ends of a front go to the places they are clicked on, and follow
// them; and nothing stops where the lines are late, coarse or not to be had.

import type { ElementId } from "@galatsa/core";
import type { Editor } from "@galatsa/editor";
import {
  DRAW_AREA_TOOL,
  MAP_COMMANDS,
  cutDecoder,
  type MapView,
} from "@galatsa/extension-map";
import {
  elementsNow,
  equipForTests,
  following,
  mapIn,
  onMap,
  pinOn,
  placeOnMap,
  planeOf,
  type TestMaker,
} from "@galatsa/extension-map/testing";
import { SHAPE_EXTENSION, SHAPE_PEN_TOOL, SHAPE_TYPE } from "@galatsa/extension-shape";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  closeEditors,
  insert,
  microtasks,
  open,
  press,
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

type Geo = readonly [longitude: number, latitude: number];
type Made = MadeMap & { readonly editor: Editor; readonly view: MapView };
const FRONT = `${SHAPE_EXTENSION}/front`;
/** The map lies here on the canvas. */
const RECT = { x: 100, y: 100, w: 640, h: 360 };

async function ready(): Promise<Made> {
  const editor = open();
  const view = viewOf([44, 42]);
  const made = insert(editor, view, RECT);
  await editor.settled();
  const { cut } = stored(editor, made.map);
  editor.services.decoded.get(cut!.asset, cutDecoder);
  await editor.services.decoded.settled();
  editor.services.selection.set([made.frame]);
  return { editor, view, ...made };
}

/** Where a place is on the canvas. */
function at({ view }: Made, place: Geo): readonly [number, number] {
  const [x, y] = placeOnMap(view, RECT, place);
  return [RECT.x + x, RECT.y + y];
}
const key = (name: string) => ({
  key: name,
  code: name,
  altGraph: false,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
});
function click(made: Made, place: Geo): void {
  const [x, y] = at(made, place);
  made.editor.pointerMove(press(x, y));
  made.editor.pointerDown(press(x, y));
  made.editor.pointerUp(press(x, y));
}

/** Ends the drawing; the tool is done when what the key did is. */
async function enter({ editor }: Made): Promise<void> {
  editor.keyDown(key("Enter"));
  await microtasks();
}

const shapes = ({ editor }: Made): ElementId[] =>
  editor.live
    .drawOrder()
    .filter((id) => editor.live.get(id)?.type === SHAPE_TYPE && !editor.live.isGone(id));
/** The points of a shape, in the space of the map's frame. */
const pointsOf = ({ editor, frame }: Made, id: ElementId) =>
  onMap({ doc: editor.doc, extensions: editor.host }, elementsNow(editor), id, frame)!
    .points!;

/** Every point is where its pin has it, within a millionth of the map's width. */
function check(made: Made, id: ElementId): void {
  const now = elementsNow(made.editor);
  const pin = pinOn(now, id)!;
  const map = mapIn(now, made.frame)!;
  const plane = planeOf(map)!;
  if (pin.form !== "runs") throw new Error(`Pinned as ${pin.form}`);
  const { runs } = pointsOf(made, id);
  expect(runs[0]).toHaveLength(pin.runs[0]!.length);
  const { fastenedTo } = pointsOf(made, id);
  pin.runs[0]!.forEach(({ at }, i) => {
    // An end that is on something is pinned in the middle of that.
    const end = i === 0 ? 0 : i === runs[0]!.length - 1 ? 1 : null;
    if (end !== null && fastenedTo?.[end] != null) return;
    const { x, y } = plane.toMap(at)!;
    const far = Math.hypot(x - runs[0]![i]!.x, y - runs[0]![i]!.y);
    expect(far / map.box.w).toBeLessThan(1e-6);
  });
}

/** Aland and Bland share a border from 40 to 43 degrees north, at 44 east. */
const SOUTH: Geo = [44, 40.5];
const NORTH: Geo = [44, 42.5];

/** Hovers over the map until the lines have been read. */
async function read(made: Made): Promise<void> {
  const [x, y] = at(made, [43, 41]);
  made.editor.pointerMove(press(x, y));
  await vi.waitFor(() => {
    made.editor.pointerMove(press(x, y));
    expect(following()).toBe("ready");
  });
}

it("draws a territory along a border in four clicks, which stays there", async () => {
  const made = await ready();
  const { editor, map } = made;
  run(editor, MAP_COMMANDS.drawArea, { ids: [made.frame] });
  expect(editor.tools.current).toBe(DRAW_AREA_TOOL);
  await read(made);
  const steps = editor.undo.undoStack.length;
  for (const place of [SOUTH, NORTH, [46, 42.4], [46, 40.6]] as Geo[]) click(made, place);
  await enter(made);
  expect(editor.undo.undoStack).toHaveLength(steps + 1);
  const [id] = shapes(made);
  // The border has a point for each 0.015 degrees.
  const points = pointsOf(made, id!);
  expect(points.isArea).toBe(true);
  expect(points.runs[0]!.length).toBeGreaterThan(120);
  const pin = pinOn(elementsNow(editor), id!);
  check(made, id!);
  // Whatever the map shows.
  for (const view of [
    viewOf([44, 41], 0.05),
    { ...viewOf([10, 20], 5.6), projection: "world" as const },
    viewOf([44, 42], 0.3),
  ]) {
    run(editor, MAP_COMMANDS.setView, { id: map, view });
    expect(pinOn(elementsNow(editor), id!)).toEqual(pin);
    check(made, id!);
  }
  for (let i = 0; i < 4; i++) editor.undo.undo();
  expect(shapes(made)).toEqual([]);
  editor.undo.redo();
  expect(shapes(made)).toEqual([id]);
  check(made, id!);
});

it("fastens the ends of a front to the places they are clicked on, and keeps them there", async () => {
  const made = await ready();
  const { editor, frame } = made;
  const place = (name: string, [x, y]: readonly [number, number]): ElementId => {
    const args = { x: x - RECT.x, y: y - RECT.y, parent: frame, name };
    const outcome = editor.run<ElementId>(MAP_COMMANDS.insertPlace, args);
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.value;
  };
  const [west, east]: [Geo, Geo] = [
    [42.6, 41.4],
    [45.2, 41.2],
  ];
  const [a, b] = [place("A", at(made, west)), place("B", at(made, east))];
  editor.tools.select(FRONT);
  await read(made);
  for (const point of [west, [43.5, 41.8], east] as Geo[]) click(made, point);
  await enter(made);
  const [id] = shapes(made);
  expect(pointsOf(made, id!).fastenedTo).toEqual([a, b]);
  check(made, id!);
  const before = pointsOf(made, id!).runs[0]!;
  // The end goes with its place, in the same step; the rest stays.
  const steps = editor.undo.undoStack.length;
  run(editor, "galatsa.basics/move", { ids: [b], dx: 20, dy: 30 });
  expect(editor.undo.undoStack).toHaveLength(steps + 1);
  const after = pointsOf(made, id!).runs[0]!;
  expect(after.at(-1)!.x - before.at(-1)!.x).toBeCloseTo(20, 1);
  expect(after[1]).toMatchObject({
    x: expect.closeTo(before[1]!.x, 6) as number,
    y: expect.closeTo(before[1]!.y, 6) as number,
  });
});

it("draws arrows from town to town, fastened to neither the map nor an area under them", async () => {
  const made = await ready();
  const { editor } = made;
  run(editor, MAP_COMMANDS.drawArea, { ids: [made.frame] });
  await read(made);
  for (const place of [SOUTH, NORTH, [47, 42.4], [47, 40.6]] as Geo[]) click(made, place);
  await enter(made);
  const [area] = shapes(made);
  // Bby, on the small world's map; three pixels beside it.
  const town: Geo = [46, 41];
  const [x, y] = at(made, town);
  editor.tools.select(`${SHAPE_EXTENSION}/sweep`);
  const from = at(made, [45.2, 42]);
  editor.pointerDown(press(...from));
  editor.pointerMove(press(x + 10, y + 10));
  editor.pointerUp(press(x + 2, y - 2));
  const arrow = shapes(made).find((id) => id !== area)!;
  const { runs, fastenedTo } = pointsOf(made, arrow);
  expect(fastenedTo).toEqual([null, null]);
  const end = runs[0]!.at(-1)!;
  expect(end.x).toBeCloseTo(x - RECT.x, 3);
  expect(end.y).toBeCloseTo(y - RECT.y, 3);
});

it("draws on while the lines are read, and goes to them when they come", async () => {
  const made = await ready();
  const { editor } = made;
  let come = (): void => {};
  const { lines } = maker;
  maker.lines = async (request) => {
    await new Promise<void>((resolve) => (come = resolve));
    return lines(request);
  };
  editor.tools.select(SHAPE_PEN_TOOL);
  click(made, SOUTH);
  expect(following()).toBe("reading");
  click(made, NORTH);
  // Done before they are there: as it was seen.
  await enter(made);
  expect(pointsOf(made, shapes(made)[0]!).runs[0]).toHaveLength(2);
  editor.tools.select(SHAPE_PEN_TOOL);
  click(made, SOUTH);
  click(made, NORTH);
  come();
  await vi.waitFor(() => expect(following()).not.toBe("reading"));
  await enter(made);
  const last = shapes(made).at(-1)!;
  expect(pointsOf(made, last).runs[0]!.length).toBeGreaterThan(120);
});

it("draws straight lines where there are none to be had, and tries again the next time", async () => {
  const made = await ready();
  const { editor } = made;
  const { lines } = maker;
  maker.lines = () => Promise.reject(new Error("Gone"));
  editor.tools.select(SHAPE_PEN_TOOL);
  click(made, SOUTH);
  await vi.waitFor(() => expect(following()).toBe("failed"));
  click(made, NORTH);
  await enter(made);
  expect(pointsOf(made, shapes(made)[0]!).runs[0]).toHaveLength(2);
  maker.lines = lines;
  editor.tools.select(SHAPE_PEN_TOOL);
  await read(made);
  click(made, SOUTH);
  click(made, NORTH);
  await enter(made);
  expect(pointsOf(made, shapes(made).at(-1)!).runs[0]!.length).toBeGreaterThan(120);
});

it("says that the lines are coarse, once, and follows them", async () => {
  const made = await ready();
  const { editor } = made;
  maker.missing = "offline";
  for (let i = 0; i < 2; i++) {
    editor.tools.select(SHAPE_PEN_TOOL);
    await read(made);
    if (i === 0) {
      expect(editor.notice?.message).toBe("galatsa.map:follow.offline");
      editor.dismissNotice();
    }
    click(made, SOUTH);
    click(made, NORTH);
    await enter(made);
  }
  expect(editor.notice).toBeNull();
  expect(pointsOf(made, shapes(made).at(-1)!).runs[0]!.length).toBeGreaterThan(120);
});

it("follows nothing while it is turned off, and remembers it", async () => {
  const made = await ready();
  const { editor } = made;
  editor.tools.select(SHAPE_PEN_TOOL);
  await read(made);
  run(editor, MAP_COMMANDS.followLines);
  expect(editor.services.settings.get("galatsa.map.follow")).toBe(false);
  const off: Geo = [44.1, 40.5];
  click(made, off);
  click(made, NORTH);
  await enter(made);
  const [first, ...more] = pointsOf(made, shapes(made)[0]!).runs[0]!;
  expect(more).toHaveLength(1);
  const [x, y] = at(made, off);
  expect(first).toMatchObject({ x: x - RECT.x, y: y - RECT.y });
  editor.tools.select(SHAPE_PEN_TOOL);
  run(editor, MAP_COMMANDS.followLines);
  expect(editor.services.settings.get("galatsa.map.follow")).toBe(true);
});
