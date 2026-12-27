// SPDX-License-Identifier: GPL-3.0-or-later

// The disputed areas of the real map data
// (docs/adr/0078-layers-colours-and-disputed-areas.md): every one of them in
// every way it can be shown, and what is offered where. Who has an area how is
// the map data's (@galatsa/map-data); here it is shown as it says.

import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { readCut, type CutItem, type MapCut } from "./cut.ts";
import {
  NamesOn,
  choiceNow,
  disputedOn,
  isAsSet,
  isWithoutSource,
  placingsOf,
  hasCountries,
  setsOn,
  wronglyShown,
} from "./disputes.ts";
import { mapScene, shownAs, type MapScene } from "./draw.ts";
import { makeCut } from "./make/cut.ts";
import { WorldSource } from "./make/world.ts";
import { ALL_MARKED, WORLD_VIEW, readMap, type MapModel, type MapView } from "./model.ts";
import { themeOf } from "./theme.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const source = new WorldSource(async (file) => new Uint8Array(await readFile(file)));
const near = (longitude: number, latitude: number, kilometres: number): MapView => ({
  ...WORLD_VIEW,
  id: "near",
  projection: "equal-area",
  center: [longitude, latitude],
  width: kilometres / 6371,
});
async function make(view: MapView): Promise<MapCut> {
  const languages = ["nb", "nn", "en"];
  return (await readCut(await makeCut({ view, aspect: 0.5, languages }, source)))!;
}
/** A map that says so of its borders, each country in its own colour. */
function model(
  recognition = "un",
  disputed: Record<string, string> = {},
  areas: Record<string, unknown> = {},
): MapModel {
  const map = (entries: object) => ({ $y: "map", entries });
  return readMap(
    {
      recognition,
      disputed: map(disputed),
      areas: map(areas),
      layers: map({ "land/by": "country" }),
    } as never,
    (key, problem) => {
      throw new Error(`${key}: ${problem}`);
    },
  );
}

let world: MapCut;
beforeAll(async () => {
  world = await make(WORLD_VIEW);
});
const byId = (id: string): CutItem => world.layers.get("land")!.find((i) => i.id === id)!;
const fillOf = (scene: MapScene, id: string): unknown => {
  const step = scene.steps.find(
    (one) => one.kind === "fill" && one.items.some((item) => item.id === id),
  );
  return step?.kind === "fill" ? step.fill : undefined;
};
const hatched = (scene: MapScene): (string | undefined)[] =>
  scene.steps.flatMap((step) =>
    step.kind === "hatch" ? step.items.map(({ id }) => id) : [],
  );
/** The lines drawn between two areas, by their ids in any order. */
const linesBetween = (scene: MapScene, a: string, b: string): number =>
  scene.steps.reduce(
    (sum, step) =>
      step.kind === "line"
        ? sum +
          step.items.filter(({ between }) => between?.includes(a) && between.includes(b))
            .length
        : sum,
    0,
  );

describe("every disputed area", () => {
  it("is on the map of the world, with a way to show it for each side and each set", () => {
    const areas = disputedOn(world);
    expect(areas).toHaveLength(66);
    const names = new NamesOn(world, "nb");
    for (const item of areas) {
      const placings = placingsOf(world, item).map(({ placing }) => placing);
      const id = item.id!;
      expect(names.area(id), id).not.toBe(id);
      expect(new Set(placings).size, id).toBe(placings.length);
      expect(placings, id).toContain("marked");
      // Those that hold it, those that claim it, and wherever a set has it.
      const sides = [...item.controlledBy!, ...item.claimedBy!].filter(
        (s) => s !== "self",
      );
      for (const side of sides) expect(placings, id).toContain(`of:${side}`);
      for (const placing of Object.values(item.placements!)) {
        const shown = shownAs(model("un", { [id]: placing }), item);
        const same = placings.some(
          (one) =>
            JSON.stringify(shownAs(model("un", { [id]: one }), item)) ===
            JSON.stringify(shown),
        );
        expect(same, `${id} ${placing}`).toBe(true);
      }
      for (const placing of placings)
        if (placing.startsWith("of:"))
          expect(names.area(placing.slice(3)), `${id} ${placing}`).not.toBe(
            placing.slice(3),
          );
    }
  });

  it("is hatched, by itself or a part of a country, as is chosen for it", () => {
    const political = themeOf("political");
    for (const item of disputedOn(world)) {
      const id = item.id!;
      for (const { placing } of placingsOf(world, item)) {
        const chosen = model("un", { [id]: placing });
        const why = `${id} ${placing}`;
        const scene = mapScene({ ...chosen, theme: "political" }, world);
        expect(choiceNow(chosen, item, placingsOf(world, item)), why).toBe(placing);
        expect(hatched(scene).includes(id), why).toBe(placing === "marked");
        const as = placing.startsWith("of:") ? placing.slice(3) : (item.country ?? id);
        if (placing === "marked") continue;
        // The colour of what it is part of, and no line between them.
        const { tint } = byId(as);
        expect(fillOf(scene, id), why).toBe(political.tints[tint!]);
        expect(linesBetween(scene, id, as === id ? "" : as), why).toBe(0);
        if (as !== id && byId(as).box !== null)
          expect(fillOf(scene, as), why).toBe(fillOf(scene, id));
      }
    }
  });

  it("has a colour of its own, or that of the country it is shown as part of", () => {
    const red = { fill: "#ff0000" };
    const blue = { fill: "#0000ff" };
    const of = (areas: Record<string, unknown>) =>
      fillOf(mapScene(model("un", {}, areas), world), "d:crimea");
    expect(of({ "c:UKR": red })).toBe("#ff0000");
    expect(of({ "c:RUS": red })).not.toBe("#ff0000");
    expect(of({ "c:UKR": red, "d:crimea": blue })).toBe("#0000ff");
  });

  it("is marked where the map marks them all, but for one the user has chosen for; territories are not", () => {
    const marked = model(ALL_MARKED, { "d:kosovo": "own" });
    const shown = hatched(mapScene(marked, world));
    const areas = disputedOn(world).map(({ id }) => id!);
    expect(shown.sort()).toEqual(areas.filter((id) => id !== "d:kosovo").sort());
    expect(shownAs(marked, byId("c:GRL")).marked).toBe(false);
  });
});

describe("the sets of borders", () => {
  it("are followed: the same area otherwise by each", () => {
    const as = (set: string, id: string) => shownAs(model(set), byId(id));
    expect(as("un", "d:crimea")).toEqual({ as: "c:UKR", marked: false });
    expect(as("c:RUS", "d:crimea")).toEqual({ as: "c:RUS", marked: false });
    expect(as("un", "d:kosovo")).toEqual({ as: "c:SRB", marked: false });
    expect(as("c:NOR", "d:kosovo")).toEqual({ as: "d:kosovo", marked: false });
    expect(as("eu", "d:kosovo")).toEqual({ as: "d:kosovo", marked: true });
    // A set the map does not know, and one that says nothing of it, are the UN's.
    expect(as("c:XXX", "d:crimea")).toEqual({ as: "c:UKR", marked: false });
  });

  it("are offered where they disagree, those asked for first, then the parties", async () => {
    const cut = await make(near(32, 48, 1500));
    const { areas, offered, same, unknown } = setsOn(cut);
    expect(areas.map(({ id }) => id)).toContain("d:crimea");
    expect(offered[0]![0]).toBe("un");
    expect(offered[1]).toContain("c:RUS");
    const all = [...offered.flat(), ...same, ...unknown];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(cut.recognitions.length);
    // One that is said to have them as the UN does has a source for each.
    for (const set of same)
      for (const { placements } of areas)
        expect(Object.hasOwn(placements!, set)).toBe(true);
    for (const set of offered.flat().slice(1))
      expect(
        areas.some(
          (item) =>
            JSON.stringify(shownAs(model(set), item)) !==
            JSON.stringify(shownAs(model(), item)),
        ),
        set,
      ).toBe(true);
  });

  it("are no choice where nothing is disputed", async () => {
    const cut = await make(near(17, 65, 1800));
    expect(disputedOn(cut)).toEqual([]);
    expect(setsOn(cut)).toEqual({ areas: [], offered: [], same: [], unknown: [] });
  });

  it("say so where no source was found, and not where the user has chosen", () => {
    const item = byId("d:falkland-islands");
    expect(isWithoutSource(model("c:NOR"), world, item)).toBe(true);
    expect(isWithoutSource(model("c:ARG"), world, item)).toBe(false);
    expect(isWithoutSource(model("un"), world, item)).toBe(false);
    expect(isWithoutSource(model("c:NOR", { [item.id!]: "own" }), world, item)).toBe(
      false,
    );
  });

  it("without fine lines are wrong only where they are to be other than the United Nations have them", () => {
    const junagadh = byId("d:junagadh");
    const wrong = (set: string, own = {}, isWithCountries = true): number =>
      wronglyShown(model(set, own), [junagadh], isWithCountries).length;
    expect([wrong("un"), wrong("c:IND"), wrong("c:NOR")]).toEqual([0, 0, 0]);
    expect([wrong("c:PAK"), wrong(ALL_MARKED)]).toEqual([1, 1]);
    expect(wrong("un", { "d:junagadh": "of:c:PAK" })).toBe(1);
    expect(wrong("c:PAK", { "d:junagadh": "of:c:IND" })).toBe(0);
    // A map without countries has none of them as it is to.
    expect(wrong("un", {}, false)).toBe(1);
    expect(hasCountries(world)).toBe(true);
    const nobody = [{ ...junagadh, id: undefined }] as unknown as CutItem[];
    expect(hasCountries({ layers: new Map([["land", nobody]]) })).toBe(false);
  });

  it("know what is no change", () => {
    const crimea = byId("d:crimea");
    expect(isAsSet(model("un"), crimea, "of:c:UKR")).toBe(true);
    expect(isAsSet(model("c:RUS"), crimea, "of:c:UKR")).toBe(false);
    // The West Bank by itself is Palestine: the same thing, offered once.
    const bank = byId("d:west-bank");
    expect(isAsSet(model("un"), bank, "own")).toBe(true);
    const placings = placingsOf(world, bank).map(({ placing }) => placing);
    expect(placings).toContain("of:c:PSE");
    expect(placings).not.toContain("own");
  });

  it("are listed as the language has it", () => {
    const names = new NamesOn(world, "nb");
    expect(names.list(["A", "B", "C"])).toBe("A, B og C");
    expect(names.set("c:NOR")).toBe("Norge");
    expect(new NamesOn(world, "en").set("un")).toBe("UN");
    expect(names.sortedSets(["c:SWE", "c:NOR", "c:AUS", "un"])).toEqual([
      "un",
      "c:NOR",
      "c:AUS",
      "c:SWE",
    ]);
  });
});
