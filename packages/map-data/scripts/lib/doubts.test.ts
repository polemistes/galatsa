// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type { NameEntry } from "../../src/names.ts";
import { doubtsOf } from "./doubts.ts";

const entry = (
  id: string,
  names: Partial<NameEntry>,
  box: NameEntry["box"] = [20, 45, 21, 46],
): NameEntry => ({
  id,
  nb: undefined,
  nn: undefined,
  en: "",
  also: [],
  rank: 1,
  in: undefined,
  population: 0,
  box,
  ...names,
});

describe("what to look at among the names", () => {
  it("is a word in English, but not where English is the place's own", () => {
    const upland = entry("g:1", { en: "Stavropol Upland" });
    expect(doubtsOf(upland, "nb")).toEqual(["foreign"]);
    expect(doubtsOf(entry("g:1", { en: "Grampian Mts." }), "nb")).toEqual(["foreign"]);
    const plains = entry("g:2", { en: "Great Plains" }, [-105, 35, -95, 49]);
    expect(doubtsOf(plains, "nb")).toEqual([]);
    expect(doubtsOf(entry("g:3", { nb: "Island", en: "Iceland" }), "nb")).toEqual([]);
  });

  it("is a letter that is lost, and an accent another spelling has", () => {
    const river = entry("r:1", { en: "Kiz?lirmak" });
    expect(doubtsOf(river, "nb")).toContain("letters");
    const town = { nb: "Kecskemet", en: "Kecskemét", in: "c:HUN" };
    expect(doubtsOf(entry("p:1", town), "nb")).toEqual(["letters"]);
    // Norwegian leaves these out.
    const hanoi = { nb: "Hue", en: "Huế", in: "c:VNM" };
    expect(doubtsOf(entry("p:2", hanoi), "nb")).toEqual([]);
  });

  it("is what tells two places apart, and a bay with the other ending", () => {
    const town = entry("p:1", { nb: "Colima by", nn: "Byen Colima", en: "Colima" });
    expect(doubtsOf(town, "nb")).toEqual(["addition"]);
    expect(doubtsOf(town, "nn")).toEqual(["addition"]);
    const bay = entry("m:1", { nb: "Rigabukten", nn: "Rigabukta", en: "Gulf of Riga" });
    expect(doubtsOf(bay, "nb")).toEqual(["bukten"]);
    expect(doubtsOf(bay, "nn")).toEqual([]);
  });
});
