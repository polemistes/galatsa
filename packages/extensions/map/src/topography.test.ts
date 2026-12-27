// SPDX-License-Identifier: GPL-3.0-or-later

// Drawing the relief and the height bands (topography.ts): where in the order,
// how strong, only on the land, and what is made for another view where it
// belongs or not at all.

import type { AssetId, ElementData } from "@galatsa/core";
import {
  createRecordingDrawContext,
  type DrawCall,
} from "@galatsa/extension-api/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { readCut, type MapCut } from "./cut.ts";
import { drawMap } from "./draw.ts";
import { makeBands } from "./make/bands.ts";
import { makeCut } from "./make/cut.ts";
import { readMap, type MapModel, type MapView } from "./model.ts";
import { TEST_SOURCE, TEST_VIEW, testHeights } from "./test-world.ts";
import { themeOf } from "./theme.ts";

const [CUT, RELIEF, HEIGHTS] = ["0", "1", "2"].map(
  (digit): AssetId => `sha256-${digit.repeat(64)}`,
) as [AssetId, AssetId, AssetId];
const BOX = { id: "m", w: 1920, h: 1080 };
const ASPECT = BOX.h / BOX.w;
const atlas = themeOf("atlas");
const { land, forest } = atlas.layers;

let cut: MapCut;
let bands: MapCut;
beforeAll(async () => {
  const request = { view: TEST_VIEW, aspect: ASPECT };
  cut = (await readCut(await makeCut({ ...request, languages: [] }, TEST_SOURCE)))!;
  bands = (await readCut((await makeBands(request, testHeights(1 / 10))).bytes))!;
});

const made = (asset: string, view: MapView = TEST_VIEW) => ({
  asset,
  for: view.id,
  aspect: ASPECT,
});
const map = (entries: Record<string, unknown>) => ({ $y: "map", entries });
function model(
  layers: Record<string, unknown> = {},
  data: Record<string, unknown> = {},
): MapModel {
  return readMap(
    {
      view: TEST_VIEW,
      cut: made(CUT),
      relief: made(RELIEF),
      heights: made(HEIGHTS),
      layers: map(layers),
      ...data,
    } as unknown as ElementData,
    (key, problem) => {
      throw new Error(`${key}: ${problem}`);
    },
  );
}

type Options = NonNullable<Parameters<typeof createRecordingDrawContext>[0]>;
function draw(of: MapModel, options: Options = {}): readonly DrawCall[] {
  const ctx = createRecordingDrawContext({
    decoded: { [CUT]: cut, [HEIGHTS]: bands },
    ...options,
  });
  drawMap(of, ctx, BOX);
  return ctx.calls;
}
/** A call in a word: the colour filled, the picture, the opacity. */
const wordOf = (call: DrawCall): string =>
  call.op === "fill"
    ? String(call.color)
    : call.op === "image"
      ? "image"
      : call.op === "begin-opacity"
        ? `opacity ${call.alpha}`
        : call.op;
const words = (calls: readonly DrawCall[]): string[] => calls.map(wordOf);
const image = (calls: readonly DrawCall[]) => calls.find((call) => call.op === "image");
/** What is outside a call: the clips and opacities that hold when it is made. */
function around(calls: readonly DrawCall[], op: string): string[] {
  const open: string[] = [];
  for (const call of calls) {
    if (call.op === op) return open;
    if (call.op.startsWith("begin-")) open.push(wordOf(call));
    else if (call.op.startsWith("end-")) open.pop();
  }
  throw new Error(`No ${op}`);
}

describe("the relief", () => {
  it("lies over all of the box, over the land and under the water, as strong as the map says", () => {
    const calls = draw(model());
    expect(image(calls)).toMatchObject({ asset: RELIEF });
    const { dest } = image(calls) as { dest: { x: number; y: number; w: number } };
    expect(dest.x).toBeCloseTo(0, 9);
    expect(dest.y).toBeCloseTo(0, 9);
    expect(dest.w).toBeCloseTo(BOX.w, 9);
    const order = words(calls);
    const at = order.indexOf("image");
    expect(order.lastIndexOf(land.fill as string)).toBeLessThan(at);
    expect(order.indexOf(atlas.layers.lakes.fill as string, 2)).toBeGreaterThan(at);
    expect(around(calls, "image")).toContain(`opacity ${atlas.layers.relief.strength}`);
    const faint = draw(model({ "relief/strength": 0.25 }));
    expect(around(faint, "image")).toContain("opacity 0.25");
  });

  it("is not drawn when it is off, has no strength, is not made, or is for a view nobody has seen", () => {
    for (const none of [
      model({ "relief/on": false }),
      model({ "relief/strength": 0 }),
      model({}, { relief: null }),
      model({}, { relief: { asset: RELIEF, for: "unseen", aspect: ASPECT } }),
      model({}, { cut: null }),
    ])
      expect(image(draw(none))).toBeUndefined();
  });

  it("has the shore drawn over it only where its pixels are seen", () => {
    // 1 000 km is 1 079 pixels wide: on a screen as wide the shore is in the picture.
    const clips = (scale: number) =>
      around(draw(model(), { scale }), "image").filter((word) => word === "begin-clip");
    expect(clips(0.5)).toHaveLength(1);
    expect(clips(1)).toHaveLength(2);
    expect(clips(8)).toHaveLength(2);
  });

  it("of the view before stays where it is on the globe until the new one is there", () => {
    draw(model());
    // A side was dragged: more of the world to the right.
    const wider: MapView = {
      ...TEST_VIEW,
      id: "wider",
      width: 1.5 * TEST_VIEW.width,
      offset: [TEST_VIEW.width / 4, 0],
    };
    const { dest } = image(draw(model({}, { view: wider }))) as unknown as {
      dest: { x: number; w: number };
    };
    expect(dest.x).toBeCloseTo(0, 6);
    expect(dest.w).toBeCloseTo(BOX.w / 1.5, 6);
    // In another projection the old map is shown whole until the new one is
    // there, and then the old relief belongs nowhere.
    const other: MapView = { ...TEST_VIEW, id: "other", center: [40, 42] };
    expect(image(draw(model({}, { view: other })))).toBeDefined();
    const next = { ...cut, projection: { ...cut.projection, center: other.center } };
    const map = model({}, { view: other, cut: made(CUT, other) });
    expect(image(draw(map, { decoded: { [CUT]: next } }))).toBeUndefined();
  });
});

describe("the height bands", () => {
  const colours = atlas.heights as readonly string[];

  it("take the place of the land's colour, each over the one below, under the forest", () => {
    const calls = draw(model({ "heights/on": true, "relief/on": false }));
    const fills = words(calls).filter((word) => word.startsWith("#"));
    const used = fills.filter((fill) => colours.includes(fill));
    // The mountain of the small world is 3 000 m high.
    expect([...new Set(used)]).toEqual(colours.slice(0, 6));
    expect(fills).not.toContain(land.fill);
    expect(fills).not.toContain(forest.fill);
    expect(around(calls, "end-clip")).not.toContain("opacity 1");
  });

  it("are the land's own colour until they are there, and when they are for another place", () => {
    const plain = words(draw(model({ "relief/on": false })));
    const on = { "heights/on": true, "relief/on": false };
    for (const none of [
      draw(model(on), { loading: [HEIGHTS], decoded: { [CUT]: cut } }),
      draw(model(on, { heights: null })),
      draw(model(on), {
        decoded: {
          [CUT]: cut,
          [HEIGHTS]: { ...bands, projection: { ...bands.projection, center: [0, 0] } },
        },
      }),
      draw(model({ ...on, "heights/strength": 0 })),
    ])
      expect(words(none)).toEqual(plain);
  });

  it("let the land through when they are not at full strength, none lying on another", () => {
    const calls = draw(
      model({ "heights/on": true, "heights/strength": 0.5, "relief/on": false }),
    );
    const from = calls.findIndex(
      (call) => call.op === "begin-opacity" && call.alpha === 0.5,
    );
    expect(words(calls.slice(0, from))).toContain(land.fill);
    const filled = calls.slice(from).filter((call) => call.op === "fill");
    // How many times each place is covered, by the rings of each path about it.
    const covers = (x: number, y: number): number => {
      let count = 0;
      for (const { path } of filled) {
        let turns = 0;
        let [startX, startY, px, py] = [0, 0, 0, 0];
        const edge = (ax: number, ay: number, bx: number, by: number): void => {
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
            turns += by > ay ? 1 : -1;
        };
        for (const op of path) {
          const [name, ...numbers] = op.split(/[(),]/);
          const [a = 0, b = 0, w = 0, h = 0] = numbers.map(Number);
          if (name === "moveTo") [startX, startY, px, py] = [a, b, a, b];
          else if (name === "lineTo") {
            edge(px, py, a, b);
            [px, py] = [a, b];
          } else if (name === "rect") {
            edge(a + w, b, a + w, b + h);
            edge(a, b + h, a, b);
          } else edge(px, py, startX, startY);
        }
        if (turns !== 0) count++;
      }
      return count;
    };
    let seed = 9;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 60; n++)
      expect(covers(900 * random() + 300, 700 * random() + 150)).toBe(1);
  });

  it("leave a country the user gave a colour its own", () => {
    const calls = draw(
      model(
        { "heights/on": true, "relief/on": false },
        { areas: map({ "c:AAA": { fill: "#ff0000" } }) },
      ),
    );
    const order = words(calls);
    expect(order.indexOf("#ff0000")).toBeGreaterThan(order.lastIndexOf(colours[5]!));
  });
});
