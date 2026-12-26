// SPDX-License-Identifier: GPL-3.0-or-later

// Moving about in the world (look.ts): what the pointer took hold of stays
// under it, in every projection, near the poles and across the date line; the
// program's choice of projection; and what a search and the quick choices show.

import { readFile } from "node:fs/promises";
import { openNames, type MapNames } from "@galatsa/map-data";
import { namesFile } from "@galatsa/map-data/files";
import { describe, expect, it } from "vitest";
import { viewFilling, worldLook } from "../fit.ts";
import { isView, isWindow } from "../model.ts";
import { projectionOf } from "./project.ts";
import {
  lookAt,
  moveTo,
  panned,
  pinched,
  placeAt,
  projectedIn,
  turnedTo,
  zoomed,
  type Look,
  type Place,
} from "./look.ts";
import { QUICK_LOOKS } from "./quick.ts";
import { findPlaces } from "./search.ts";

const ASPECT = 0.5625;
const look = (projection: string, center: Place, width: number, turn = 0): Look => ({
  projection,
  auto: false,
  center,
  turn,
  parallels: projection === "conformal" ? [center[1] - 5, center[1] + 5] : null,
  width,
  offset: [0, 0],
});
/** How far apart two places are on the globe, in degrees. */
const apart = (a: Place, b: Place): number => {
  const r = Math.PI / 180;
  const cos =
    Math.sin(a[1] * r) * Math.sin(b[1] * r) +
    Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.cos((a[0] - b[0]) * r);
  return Math.acos(Math.min(1, cos)) / r;
};
const on = (l: Look, place: Place): [number, number] =>
  projectionOf(l, ASPECT, Infinity)([...place])!;

/** Numbers from 0 to 1, the same every time. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("moving about", () => {
  it("keeps what the pointer took hold of under it, in every projection", () => {
    const next = random(7);
    let moved = 0;
    for (let i = 0; i < 400; i++) {
      const projection = ["equal-area", "world", "conformal", "mercator", "globe"][
        i % 5
      ]!;
      const width = 0.05 + next() * 1.2;
      const from = look(
        projection,
        [next() * 360 - 180, next() * 100 - 50],
        width,
        i % 3 === 0 ? next() * 60 - 30 : 0,
      );
      const start: [number, number] = [next(), next() * ASPECT];
      const place = placeAt(from, ASPECT, start);
      if (place === null) continue;
      const to: [number, number] = [next(), next() * ASPECT];
      const after = moveTo(from, ASPECT, place, to);
      expect(isWindow(after)).toBe(true);
      // The middle stops where the world does.
      if (Math.abs(after.center[1]) > 75) continue;
      if (projection === "world" && width * ASPECT > 0.2) continue;
      const at = on(after, place);
      expect(Math.hypot(at[0] - to[0], at[1] - to[1])).toBeLessThan(1e-4);
      moved++;
    }
    expect(moved).toBeGreaterThan(250);
  });

  it("zooms about the pointer, and gives what two fingers hold", () => {
    const from = look("equal-area", [44, 42], 0.3);
    const place = placeAt(from, ASPECT, [0.8, 0.1])!;
    const near = zoomed(from, ASPECT, [0.8, 0.1], 3);
    expect(near.width).toBeCloseTo(0.1, 6);
    expect(on(near, place)[0]).toBeCloseTo(0.8, 5);
    expect(on(near, place)[1]).toBeCloseTo(0.1, 5);
    const both = pinched(from, ASPECT, [0.8, 0.1], [0.4, 0.3], 2);
    expect(on(both, place)[0]).toBeCloseTo(0.4, 5);
    expect(on(both, place)[1]).toBeCloseTo(0.3, 5);
  });

  it("goes across the date line, and stops at a pole with north still up", () => {
    const fiji = look("equal-area", [178, -17], 0.2);
    let at = fiji;
    for (let i = 0; i < 5; i++) at = panned(at, ASPECT, 0.5, 0);
    expect(at.center[0]).toBeLessThan(-150);
    let north = look("equal-area", [20, 70], 0.8);
    for (let i = 0; i < 20; i++) north = panned(north, ASPECT, 0, -0.3);
    expect(north.center[1]).toBeGreaterThan(85);
    expect(north.center[1]).toBeLessThanOrEqual(90);
    // And back again.
    const [longitude] = north.center;
    for (let i = 0; i < 6; i++) north = panned(north, ASPECT, 0, 0.3);
    expect(north.center[1]).toBeLessThan(60);
    expect(north.center[0]).toBeCloseTo(longitude, 5);
  });

  it("chooses the projection by how much is shown, and lets the user choose", () => {
    const europe = lookAt([-12, 34, 45, 71], ASPECT);
    expect(europe).toMatchObject({ projection: "equal-area", auto: true });
    const out = zoomed(europe, ASPECT, [0.5, 0.28], 0.2);
    expect(out.projection).toBe("world");
    // Not farther out than the whole world.
    expect(zoomed(out, ASPECT, [0.5, 0.28], 0.01).width).toBe(worldLook(ASPECT).width);
    expect(zoomed(out, ASPECT, [0.5, 0.28], 5).projection).toBe("equal-area");
    const conformal = projectedIn(europe, ASPECT, "conformal");
    expect(conformal.auto).toBe(false);
    expect(conformal.parallels).not.toBeNull();
    expect(isWindow(conformal)).toBe(true);
    expect(projectedIn(conformal, ASPECT, "auto")).toMatchObject({
      projection: "equal-area",
      auto: true,
      parallels: null,
    });
    const turned = turnedTo(europe, ASPECT, 30);
    expect(turned.turn).toBe(30);
    expect(turned.center).toEqual(europe.center);
  });

  it("goes on from a map that got more at one side, with its middle where it was", () => {
    const view = { ...look("equal-area", [10, 60], 0.2), id: "a", auto: true };
    const wide = viewFilling(
      view,
      { x: 0, y: 0, w: 100, h: 56.25 },
      { w: 180, h: 56.25 },
    );
    const aspect = 56.25 / 180;
    const middle = placeAt(wide, aspect, [0.5, aspect / 2])!;
    expect(middle[0]).toBeGreaterThan(12);
    const next = panned(wide, aspect, 0, 0);
    expect(next.offset).toEqual([0, 0]);
    expect(apart(next.center, middle)).toBeLessThan(1e-5);
  });
});

describe("what a map shows when its box changes", () => {
  it("keeps every place where it is in the frame", () => {
    const view = { ...look("equal-area", [44, 42], 0.2, 12), id: "a", auto: true };
    // The frame got 40 at its left side and 25 at its top: the map stands so far in.
    const next = viewFilling(view, { x: 40, y: 25, w: 100, h: 50 }, { w: 140, h: 75 });
    expect(isView(next)).toBe(true);
    expect(next.id).not.toBe("a");
    for (const place of [
      [44, 42],
      [40, 45],
      [49, 39.5],
    ] as Place[]) {
      const before = projectionOf(view, 0.5, Infinity)([...place])!;
      const after = projectionOf(next, 75 / 140, Infinity)([...place])!;
      expect(after[0] * 140).toBeCloseTo(before[0] * 100 + 40, 8);
      expect(after[1] * 140).toBeCloseTo(before[1] * 100 + 25, 8);
    }
  });
});

describe("a look at a place", () => {
  const open = async (part: "50m" | "10m"): Promise<MapNames> => {
    const opened = await openNames(new Uint8Array(await readFile(namesFile(part))));
    if (!opened.ok) throw new Error(opened.problem);
    return opened.value;
  };
  it("has all of it, with air round it, whatever the shape of the map", async () => {
    const files = [await open("50m"), await open("10m")];
    const find = (text: string, language = "nb") =>
      findPlaces(files, { text, language, limit: 8 });
    for (const text of ["Kaukasus", "Norge", "Russland", "Fiji", "New Zealand", "Chile"])
      for (const aspect of [0.3, ASPECT, 1, 2]) {
        const [place] = find(text);
        const at = lookAt(place!.box, aspect);
        const [west, south, east, north] = place!.box;
        const project = projectionOf(at, aspect, Infinity);
        for (let i = 0; i <= 10; i++)
          for (let j = 0; j <= 10; j++) {
            const [x, y] = project([
              west + (i / 10) * (east - west),
              south + (j / 10) * (north - south),
            ])!;
            // Russia on a low, wide map is close to the top: past it is nothing.
            expect(x, `${text} ${aspect}`).toBeGreaterThan(0.01);
            expect(x).toBeLessThan(0.99);
            expect(y).toBeGreaterThan(0);
            expect(y).toBeLessThan(aspect);
          }
      }
    expect(find("Kaukasus")[0]).toMatchObject({ name: "Kaukasus", kind: "region" });
    expect(lookAt(find("Bergen")[0]!.box, ASPECT).width).toBeCloseTo(250 / 6371, 4);
    expect(lookAt(find("Antarktis")[0]!.box, ASPECT).center[1]).toBe(-90);
  });

  it("is found by its Norwegian and English names, a country before what shares its name", async () => {
    const files = [await open("50m"), await open("10m")];
    const first = (text: string, language: string): string[] =>
      findPlaces(files, { text, language, limit: 3 }).map(
        (place) => `${place.name} ${place.kind}`,
      );
    expect(first("Georgia", "nb")[0]).toBe("Georgia country");
    expect(first("Luxembourg", "nb")[0]).toBe("Luxembourg country");
    expect(first("Mexico", "en")[0]).toBe("Mexico country");
    expect(first("Germany", "nb")[0]).toBe("Tyskland country");
    expect(first("tyskl", "en")[0]).toBe("Germany country");
    expect(first("svartehavet", "nb")[0]).toBe("Svartehavet sea");
    // Not the provinces called Nord.
    expect(first("nord", "nb").slice(1)).toEqual([
      "Nord-Korea country",
      "Nord-Makedonia country",
    ]);
    // A town before the province of the same name round it.
    const tbilisi = findPlaces(files, { text: "tbilisi", language: "nb", limit: 1 })[0]!;
    expect(tbilisi).toMatchObject({ kind: "town", in: "Georgia" });
    expect(first("", "nb")).toEqual([]);
    expect(first("qqqqqq", "nb")).toEqual([]);
  });

  it("is ready for the world, its parts and the Nordic countries", () => {
    expect(QUICK_LOOKS.map(({ key }) => key)).toEqual([
      "world",
      "europe",
      "nordic",
      "africa",
      "asia",
      "north-america",
      "south-america",
      "oceania",
      "antarctica",
    ]);
    for (const { key, box } of QUICK_LOOKS) {
      const at = box === null ? worldLook(ASPECT) : lookAt(box, ASPECT);
      expect(isWindow(at), key).toBe(true);
      expect(at.projection, key).toBe(key === "world" ? "world" : "equal-area");
    }
  });
});
