// SPDX-License-Identifier: GPL-3.0-or-later

// The name in the middle of an area, and runs of very many points
// (docs/adr/0084-areas-on-a-map.md): read totally, drawn where there is most room,
// found with the pointer, and stored and drawn at a fraction of the cost.

import type { ElementData } from "@galatsa/core";
import { createRecordingDrawContext } from "@galatsa/extension-api/testing";
import { describe, expect, it } from "vitest";
import { nameLetters, nameMiddle } from "./draw.ts";
import {
  MAX_POINTS,
  NODES_KEY,
  allowsNodes,
  lettersOf,
  nodesJson,
  readNodes,
  readShape,
  shapeKinds,
  shapeView,
  type PathNodes,
  type ShapeModel,
} from "./index.ts";

const text = (letters: string) => ({ $y: "text", delta: [{ insert: `${letters}\n` }] });
/** An L of two bars: a wide one to the left, and a narrow one along the bottom. */
const ELL = [
  [0, 0],
  [0.4, 0],
  [0.4, 0.8],
  [1, 0.8],
  [1, 1],
  [0, 1],
].map(([x, y]) => ({ x: x!, y: y! }));
const BOX = { id: "a", w: 200, h: 100 };
const ABOUT = { decoded: () => ({ state: "missing" }) as const };

const read = (data: object): { model: ShapeModel; reports: string[] } => {
  const reports: string[] = [];
  const model = readShape(shapeKinds, data as ElementData, (key) => reports.push(key));
  return { model, reports };
};
const area = (more: object = {}, closed = true): ShapeModel =>
  read({
    kind: "path",
    nodes: [{ closed, points: ELL }],
    text: text("Riket"),
    ...more,
  }).model;

describe("the name of an area", () => {
  it("is read totally: what does not fit is reported and is as if it were not there", () => {
    expect(read({ kind: "rect" }).model.name).toBeNull();
    const full = {
      kind: "path",
      text: text("Riket"),
      textStyle: "title",
      textScale: 0.5,
      textColor: "#112233",
      textOutline: "#ffffff",
    };
    const { model, reports } = read(full);
    expect(reports).toEqual([]);
    expect(model.name).toMatchObject({
      style: "title",
      scale: 0.5,
      color: "#112233",
      outline: "#ffffff",
      look: { align: "center", color: "#112233", fontSize: 32, bold: true },
    });
    expect(lettersOf(model.name!)).toBe("Riket");
    const wrong = read({
      kind: "path",
      text: 7,
      textStyle: 3,
      textScale: -1,
      textColor: "red",
      textOutline: [],
    });
    expect(wrong.reports.sort()).toEqual([
      "text",
      "textColor",
      "textOutline",
      "textScale",
      "textStyle",
    ]);
    expect(wrong.model.name).toMatchObject({ style: "body", scale: 1, color: null });
    // A style of a later version is kept, and written as body text.
    expect(read({ ...full, textStyle: "map-label" }).model.name).toMatchObject({
      style: "map-label",
      look: { fontSize: 12 },
    });
  });

  it("stands where there is most room, and not in the middle of the box", () => {
    const { x, y, room } = nameMiddle(shapeKinds, area(), BOX)!;
    // In the wide bar, 80 across.
    expect(x).toBeCloseTo(40, 0);
    expect(y).toBeGreaterThan(38);
    expect(y).toBeLessThan(62);
    expect(room).toBeCloseTo(40, 0);
    // Of two parts, in the larger one; and not in its hole.
    const square = (x: number, y: number, size: number) => ({
      closed: true,
      points: [
        { x, y },
        { x: x + size, y },
        { x: x + size, y: y + size },
        { x, y: y + size },
      ],
    });
    const hole = square(0.35, 0.35, 0.3);
    const parted = area({
      nodes: [
        square(0, 0, 0.1),
        square(0.2, 0.2, 0.8),
        { closed: true, points: [...hole.points].reverse() },
      ],
    });
    const middle = nameMiddle(shapeKinds, parted, BOX)!;
    expect(middle.x / BOX.w).toBeGreaterThan(0.65);
    expect(middle.y / BOX.h).toBeGreaterThan(0.2);
  });

  it("is found at once in a sliver, and in what has no inside", () => {
    const strip = { id: "a", w: 1e9, h: 1 };
    const started = performance.now();
    expect(nameMiddle(shapeKinds, area(), strip)).not.toBeNull();
    expect(nameMiddle(shapeKinds, area(), { ...strip, h: 1e-9 })).not.toBeNull();
    const flat = [0, 0.3, 0.9].map((x) => ({ x, y: 0.5 }));
    expect(
      nameMiddle(shapeKinds, area({ nodes: [{ closed: true, points: flat }] }), BOX),
    ).toMatchObject({ y: 50, room: 0 });
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("is drawn there with a line round its letters, and only in what has an inside", () => {
    const drawn = (model: ShapeModel, scale = 1) => {
      const ctx = createRecordingDrawContext({ scale });
      shapeView.draw(model, ctx, BOX);
      return ctx.calls.filter((call) => call.op === "text");
    };
    const [name, ...more] = drawn(area({ textOutline: "#ffffff" }));
    expect(more).toEqual([]);
    expect(name).toBeDefined();
    expect(drawn(area({}, false))).toEqual([]);
    expect(drawn(area({ text: text("") }))).toEqual([]);
    // Too small to be read.
    expect(drawn(area(), 0.1)).toEqual([]);
    // A shape that becomes another kind keeps it.
    expect(drawn(area({ kind: "ellipse" }))).toHaveLength(1);
  });

  it("is told to those who hear the presentation, and its font to an exported page", () => {
    expect(shapeView.text!(area())).toBe("Riket");
    expect(shapeView.text!(read({ kind: "rect" }).model)).toBe("");
    expect(shapeView.texts!(area(), BOX, ABOUT)).toHaveLength(1);
    expect(shapeView.texts!(area({}, false), BOX, ABOUT)).toEqual([]);
    expect(shapeView.settingsOf!(read({ kind: "rect" }).model)).toEqual([]);
    expect(shapeView.settingsOf!(area()).join()).toContain("galatsa.text.style.body");
  });

  it("is a part of what is hit and of what is drawn, also outside the outline", () => {
    const long = area({ text: text("Et rike med et svært langt navn"), fill: null });
    const letters = nameLetters(shapeKinds, long, BOX)!;
    expect(letters.x).toBeLessThan(-50);
    const at = { x: letters.x + 5, y: letters.y + letters.h / 2 };
    expect(shapeView.hitTest!(long, at, BOX, 0)).toBe(true);
    expect(shapeView.bounds!(long, BOX).x).toBeLessThan(letters.x);
    expect(shapeView.hitTest!(area({ text: text(""), fill: null }), at, BOX, 0)).toBe(
      false,
    );
  });
});

describe("a run of very many points", () => {
  /** A ring of `count` points round the middle of the box. */
  const ring = (count: number): PathNodes => [
    {
      closed: true,
      points: Array.from({ length: count }, (_, i) => {
        const angle = (2 * Math.PI * i) / count;
        return { x: 0.5 + 0.5 * Math.cos(angle), y: 0.5 + 0.5 * Math.sin(angle) };
      }),
    },
  ];

  it("is stored as one list of numbers, and read as it was written", () => {
    const long = ring(100);
    const [json] = nodesJson(long);
    expect(json!.points).toHaveLength(200);
    expect(typeof json!.points[0]).toBe("number");
    expect(allowsNodes([json])).toBe(true);
    expect(readNodes([json])).toEqual(long);
    // A short one, and one with a curve, as before.
    expect(nodesJson(ring(20))[0]!.points[0]).toHaveProperty("x");
    const [curved] = ring(100);
    const points = curved!.points.map((p, i) =>
      i === 3 ? { ...p, out: { x: 0, y: 0 } } : p,
    );
    expect(nodesJson([{ closed: true, points }])[0]!.points[3]).toHaveProperty("out");
  });

  it("is refused where it is no such list, or has too many points", () => {
    const run = (points: unknown) => [{ closed: true, points }];
    for (const points of [
      [1, 2, 3],
      [1, "2"],
      [1, null],
      [NaN, 1],
      [1, { x: 1, y: 1 }],
    ]) {
      expect(readNodes(run(points)), JSON.stringify(points)).toBeUndefined();
      expect(allowsNodes(run(points))).toBe(false);
    }
    const many = Array.from({ length: 2 * MAX_POINTS + 2 }, () => 0.5);
    expect(allowsNodes(run(many))).toBe(false);
    expect(readNodes(run(many))![0]!.points).toHaveLength(MAX_POINTS);
    expect(allowsNodes(run([2 ** 21, 0, 0, 0]))).toBe(false);
  });

  it("is drawn without the points that cannot be told apart, and hit with all of them", () => {
    const model = read({ kind: "path", [NODES_KEY]: nodesJson(ring(5000)) }).model;
    const pathAt = (scale: number): readonly string[] => {
      const ctx = createRecordingDrawContext({ scale });
      shapeView.draw(model, ctx, BOX);
      const fill = ctx.calls.find((call) => call.op === "fill");
      return fill?.op === "fill" ? fill.path : [];
    };
    expect(pathAt(1).length).toBeLessThan(1700);
    expect(pathAt(1).length).toBeGreaterThan(500);
    expect(pathAt(100).length).toBeGreaterThan(4900);
    expect(shapeView.hitTest!(model, { x: 199.9, y: 50 }, BOX, 0)).toBe(true);
    expect(shapeView.bounds!(model, BOX).w).toBeGreaterThan(200);
  });
});
