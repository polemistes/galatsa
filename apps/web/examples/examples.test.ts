// SPDX-License-Identifier: GPL-3.0-or-later

// The presentations that come with the program
// (docs/adr/0091-an-example-with-maps.md) are of the program as it is now: they open
// without a word, their maps have the data for what they show, of the map data
// there is, and both languages have the same in them. When one of these fails after
// a change of a map or a file, tests/e2e/make-map-example.ts makes them again.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AssetId } from "@galatsa/core";
import { MAP_TYPE, cutDecoder, readMap } from "@galatsa/extension-map";
import { mapView } from "@galatsa/extension-map/view";
import { readGalatsaFile } from "@galatsa/format";
import { DATA_SET } from "@galatsa/map-data";
import { describe, expect, it } from "vitest";
import en from "../src/messages/en.ts";
import nb from "../src/messages/nb.ts";

const read = (language: string) =>
  readGalatsaFile(
    readFileSync(join(import.meta.dirname, `england-1066.${language}.galatsa`)),
  );

describe.each([
  ["nb", nb],
  ["en", en],
] as const)("the example in %s", (language, messages) => {
  it("opens without a word, with the name it has on the start page", async () => {
    const { snapshot, assets, warnings } = await read(language);
    expect(warnings).toEqual([]);
    expect(snapshot.title).toBe(messages["example.england"]);
    expect([...assets.keys()].sort()).toEqual(Object.keys(snapshot.assets).sort());
  });

  it("has maps of the map data there is, made for what they show", async () => {
    const { snapshot, assets } = await read(language);
    const maps = Object.values(snapshot.elements).filter(({ type }) => type === MAP_TYPE);
    expect(maps).toHaveLength(3);
    for (const { data, typeVersion } of maps) {
      expect(typeVersion).toBe(mapView.typeVersion);
      const problems: string[] = [];
      const model = readMap(data!, (problem) => problems.push(String(problem)));
      expect(problems).toEqual([]);
      expect(model.cut?.for).toBe(model.view.id);
      expect(model.language).toBe(language);
      const cut = await cutDecoder.decode(
        assets.get(model.cut!.asset as AssetId)!.slice() as Uint8Array<ArrayBuffer>,
      );
      expect(cut!.data).toBe(DATA_SET);
      expect(cut!.sources.map(({ name }) => name)).toContain("Natural Earth");
      // Nothing of the services of others: that has terms of its own.
      expect(cut!.sources.every(({ required }) => required !== true)).toBe(true);
    }
  });

  it("has a path of four slides with notes, three of them shown step by step", async () => {
    const { snapshot } = await read(language);
    const stops = Object.values(snapshot.stops);
    expect(stops).toHaveLength(4);
    expect(stops.every(({ notes }) => JSON.stringify(notes).length > 60)).toBe(true);
    const steps = stops.map(({ builds }) => Object.keys(builds ?? {}).length);
    expect(steps.sort()).toEqual([0, 3, 5, 5]);
  });
});

it("the example is the same in both languages, but for the words", async () => {
  const types = async (language: string) =>
    Object.values((await read(language)).snapshot.elements)
      .map(({ type }) => type)
      .sort();
  expect(await types("nb")).toEqual(await types("en"));
});
