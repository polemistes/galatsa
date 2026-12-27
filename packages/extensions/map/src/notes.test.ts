// SPDX-License-Identifier: GPL-3.0-or-later

// The credit and the scale of a map (notes.ts, docs/adr/0087-drawing-fine-maps.md):
// when a source is named and what is written, how long the scale is and when there is
// none, where the notes stand, that they can be read on a small map too, and that no
// name is under them.

import type { ElementData } from "@galatsa/core";
import {
  createRecordingDrawContext,
  type DrawCall,
} from "@galatsa/extension-api/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { readCut, type MapCut } from "./cut.ts";
import { drawMap, lineUnit, placeCut } from "./draw.ts";
import { CREDIT } from "./files/insert.ts";
import { nameTexts } from "./draw-names.ts";
import { makeCut } from "./make/cut.ts";
import { kilometresAcross, projectionOf } from "./make/project.ts";
import { readMap, type DataSource, type MapModel, type MapView } from "./model.ts";
import { namesOn } from "./names-on-map.ts";
import {
  SCALE_ERROR,
  creditText,
  evenScale,
  isCreditOn,
  notesOn,
  roundStretch,
  sourcesOf,
} from "./notes.ts";
import { LANGUAGES, TEST_SOURCE, TEST_VIEW, WORLD_VIEW } from "./test-world.ts";

const ASSET = `sha256-${"0".repeat(64)}`;
const BOX = { id: "m", w: 1920, h: 1080 };
const FREE: DataSource = { name: "Hills", license: "CC0-1.0", credit: "Made up" };
const ASKS: DataSource[] = [
  { name: "Streets", license: "ODbL-1.0", credit: "© Streets", required: true },
  { name: "Tiles", license: "CC-BY-4.0", credit: "© Tiles", required: true },
];

let free: MapCut;
let asking: MapCut;
beforeAll(async () => {
  const make = async (sources: readonly DataSource[]): Promise<MapCut> => {
    const request = { view: TEST_VIEW, aspect: 0.5625, languages: LANGUAGES };
    return (await readCut(await makeCut(request, { ...TEST_SOURCE, sources })))!;
  };
  free = await make([FREE]);
  asking = await make([FREE, ...ASKS]);
});

function model(layers: Record<string, unknown> = {}, more: object = {}): MapModel {
  return readMap(
    {
      view: TEST_VIEW,
      cut: { asset: ASSET, for: "v1" },
      layers: { $y: "map", entries: layers },
      language: "nb",
      ...more,
    } as unknown as ElementData,
    (key, problem) => {
      throw new Error(`${key}: ${problem}`);
    },
  );
}
const notes = (map: MapModel, cut: MapCut, times = 1) =>
  notesOn(map, cut, placeCut(map.view, cut, BOX).k, BOX, times);
function draw(
  map: MapModel,
  cut: MapCut,
  options: Parameters<typeof createRecordingDrawContext>[0] = {},
  box = BOX,
): readonly DrawCall[] {
  const ctx = createRecordingDrawContext({ decoded: { [ASSET]: cut }, ...options });
  drawMap(map, ctx, box);
  return ctx.calls;
}
const written = (calls: readonly DrawCall[]): string[] =>
  calls.flatMap((call) => (call.op === "text" ? [call.text] : []));

describe("the credit", () => {
  it("is there where a source asks for it, and names those who do", () => {
    expect(isCreditOn(model(), free)).toBe(false);
    expect(isCreditOn(model(), asking)).toBe(true);
    expect(written(draw(model(), free))).not.toContain("Made up");
    expect(written(draw(model(), asking))).toContain("© Streets © Tiles");
  });

  it("is as the user says, where the user has said something", () => {
    expect(written(draw(model({ "credit/on": false }), asking)).join()).not.toMatch(/©/);
    const on = model({ "credit/on": true });
    // Nobody asks for it: then everybody is named.
    expect(written(draw(on, free))).toContain("Made up");
    expect(written(draw(on, asking))).toContain("© Streets © Tiles");
  });

  it("names the source of the heights where they are shown, and nobody twice", () => {
    const heights: DataSource = {
      ...FREE,
      name: "Peaks",
      credit: "© Peaks",
      required: true,
    };
    const made = { asset: ASSET, for: "v1", aspect: 0.5625, sources: [heights] };
    const terrain = { relief: made, heights: made };
    expect(isCreditOn(model({}, terrain), free)).toBe(true);
    expect(isCreditOn(model({ "relief/on": false }, terrain), free)).toBe(false);
    const both = model({ "heights/on": true }, terrain);
    expect(creditText(sourcesOf(both, asking))).toBe("© Streets © Tiles © Peaks");
  });

  it("parts those without a sign of their own, and goes over more lines where it is long", () => {
    expect(creditText([FREE, { ...FREE, credit: "Hand" }, FREE])).toBe("Made up · Hand");
    expect(creditText([{ ...FREE, credit: " " }])).toBe("");
    expect(creditText([{ ...FREE, credit: "x".repeat(5000) }])).toHaveLength(1000);
    const long = Array.from({ length: 12 }, (_, i) => ({
      ...FREE,
      credit: `The survey of maps number ${i}`,
    }));
    const [note] = notes(model({ "credit/on": true }), { ...free, sources: long });
    expect(note!.lines.length).toBeGreaterThan(1);
    expect(note!.box[2] - note!.box[0]).toBeLessThan(0.65 * 1920);
  });
});

describe("the scale", () => {
  const view = (projection: string, center: readonly [number, number], km: number) =>
    ({ ...TEST_VIEW, projection, center, width: km / 6371 }) as MapView;

  it("is a round number of kilometres, and metres on a small map", () => {
    for (const [most, text] of [
      [999, "500 km"],
      [1000, "1000 km"],
      [49.9, "20 km"],
      [50, "50 km"],
      [1.2, "1 km"],
      [0.9, "500 m"],
      [0.21, "200 m"],
    ] as const)
      expect(roundStretch(most).text).toBe(text);
  });

  it("is as long as it says on the map", () => {
    const [note] = notes(model({ "scale/on": true }), free);
    expect(note).toMatchObject({ kind: "scale", lines: [{ text: "100 km" }] });
    const { x0, x1 } = note!.bar!;
    // 100 km along the middle of the map, by the projection itself.
    const project = projectionOf(TEST_VIEW, 0.5625, Infinity);
    const [ax] = project([44, 42.5])!;
    const [bx] = project([
      44 + 100 / (111.195 * Math.cos((42.5 * Math.PI) / 180)),
      42.5,
    ])!;
    expect((x1 - x0) / 1920).toBeCloseTo(bx - ax, 3);
  });

  it("is not drawn where the map has not the same scale all over", () => {
    const across = (map: MapView) =>
      evenScale({ kilometres: kilometresAcross(map, 0.5625) ?? undefined! });
    // A region, a country, a continent.
    for (const km of [10, 1000, 4600])
      expect(across(view("equal-area", [15, 54], km)), `${km}`).not.toBeNull();
    expect(across(view("equal-area", [15, 54], 1000))).toBeCloseTo(1000, -1);
    expect(across(view("equal-area", [15, 0], 9000))).toBeNull();
    // Mercator is right of a town, and not of Norway.
    expect(across(view("mercator", [10.4, 63.4], 40))).not.toBeNull();
    expect(across(view("mercator", [10.4, 63.4], 2000))).toBeNull();
    expect(kilometresAcross(WORLD_VIEW, 0.5)).toBeNull();
    const [least, most] = kilometresAcross(view("equal-area", [15, 54], 4600), 0.5625)!;
    expect(most / least).toBeLessThan((1 + SCALE_ERROR) ** 2);
    // Data that does not say.
    expect(evenScale({})).toBeNull();
    const { kilometres: _, ...without } = free;
    expect(notes(model({ "scale/on": true }), without as MapCut)).toEqual([]);
  });
});

describe("where the notes stand", () => {
  it("is at the bottom right, the scale over the credit, or in the corners the user says", () => {
    const [credit, scale] = notes(model({ "scale/on": true }), asking);
    expect([credit!.kind, credit!.align]).toEqual(["credit", "right"]);
    expect([scale!.kind, scale!.align]).toEqual(["scale", "center"]);
    for (const { box } of [credit!, scale!]) expect(box[2]).toBeCloseTo(1920 - 14, 3);
    expect(credit!.box[3]).toBeCloseTo(1080 - 14, 3);
    expect(scale!.box[3]).toBeLessThan(credit!.box[1]);
    // The scale alone is where the credit would be.
    expect(notes(model({ "scale/on": true }), free)[0]!.box[3]).toBeCloseTo(1080 - 14, 3);
    const corners = { "scale/on": true, "scale/corner": "sw", "credit/corner": "nw" };
    const [above, left] = notes(model(corners), asking);
    expect(above!.box.slice(0, 2)).toEqual([14, 14]);
    expect(left!.box[0]).toBeCloseTo(14, 3);
    expect(left!.box[3]).toBeCloseTo(1080 - 14, 3);
  });

  it("is clear of the source of a map file, which is written at the bottom left", () => {
    const long = Array.from({ length: 12 }, (_, i) => ({
      ...ASKS[0]!,
      credit: `© The survey of maps number ${i}`,
    }));
    for (const box of [
      BOX,
      { id: "m", w: 1000, h: 2000 },
      { id: "m", w: 3000, h: 500 },
    ]) {
      const unit = lineUnit(box);
      const [w, h] = [box.w / unit, box.h / unit];
      const map = model({ "scale/on": true });
      const k = placeCut(map.view, asking, { w, h }).k;
      for (const note of notesOn(map, { ...asking, sources: long }, k, { w, h }))
        expect(note.box[0]).toBeGreaterThan(CREDIT.margin + CREDIT.width * w);
    }
  });

  it("is nowhere on a map without a size", () => {
    const map = model({ "scale/on": true });
    for (const none of [0, NaN])
      expect(notesOn(map, asking, none, { w: none, h: 1080 })).toEqual([]);
    expect(
      nameTexts(
        map,
        { id: "m", w: 0, h: 0 },
        {
          decoded: () => ({ state: "ready", value: asking }) as never,
        },
      ),
    ).toEqual([]);
  });

  it("is clear of the names, which find another place", () => {
    // A name the credit falls on: the town in the south, with the credit where it is.
    const plain = namesOn(model(), free, BOX);
    const under = (map: MapModel, cut: MapCut): number => {
      const boxes = notes(map, cut).map(({ box }) => box);
      return namesOn(map, cut, BOX).names.filter(({ box }) =>
        boxes.some(
          (b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1],
        ),
      ).length;
    };
    const wide = Array.from({ length: 40 }, (_, i) => ({
      ...ASKS[0]!,
      credit: `© The very long name of survey ${i}`,
    }));
    const map = model({ "scale/on": true });
    const cut = { ...asking, sources: wide };
    expect(under(map, cut)).toBe(0);
    // The rest stay where they were.
    const boxes = notes(map, cut).map(({ box }) => box);
    const now = new Map(namesOn(map, cut, BOX).names.map((name) => [name.id, name]));
    for (const name of plain.names) {
      const isInTheWay = boxes.some(
        (b) =>
          name.box[0] < b[2] + 6 &&
          name.box[2] > b[0] - 6 &&
          name.box[1] < b[3] + 2 &&
          name.box[3] > b[1] - 2,
      );
      if (!isInTheWay) expect(now.get(name.id)).toEqual(name);
    }
  });

  it("can be read on a map that is a small part of the picture, and is on the map", () => {
    const map = model({ "places/on": false, "countryNames/on": false });
    const box = { id: "m", w: 480, h: 270 };
    /** How many times as large as by itself the credit is, from how far it stands from the edge. */
    const times = (view: { x: number; y: number; w: number; h: number }): number => {
      const credit = draw(map, asking, { scale: 4, view }, box).find(
        (call) => call.op === "text" && call.text.startsWith("©"),
      );
      if (credit?.op !== "text") throw new Error("No credit");
      // The edge, what is under the letters, and from the baseline to the line's top.
      return (box.h - credit.y) / ((14 + (0.2 + 0.988) * 15) / 4);
    };
    expect(times({ x: 0, y: 0, w: 480, h: 270 })).toBeCloseTo(1, 3);
    // A quarter of a slide each way: 14 pixels of 1 080 would be 3.7 times as large.
    expect(times({ x: -700, y: -400, w: 1920, h: 1080 })).toBeCloseTo(3, 3);
    // Half of one: as large as can be read.
    expect(times({ x: 0, y: 0, w: 960, h: 540 })).toBeCloseTo((0.013 * 540) / 3.75, 3);
    // Close up it is as large on the map as it is on all of it.
    expect(times({ x: 400, y: 200, w: 80, h: 45 })).toBeCloseTo(1, 3);
    for (const larger of [1, 2, 3])
      for (const { box: b } of notes(map, asking, larger)) {
        expect(b[0]).toBeGreaterThan(0);
        expect(b[2]).toBeLessThan(1920);
      }
  });
});

it("has the letters of the notes among those an exported page needs", () => {
  const texts = nameTexts(model({ "scale/on": true }), BOX, {
    decoded: () => ({ state: "ready", value: asking }) as never,
  }).map(({ content }) => content);
  expect(texts).toContain("© Streets © Tiles");
  expect(texts).toContain("100 km");
});
