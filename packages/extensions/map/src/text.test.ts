// SPDX-License-Identifier: GPL-3.0-or-later

// A map in words (text.ts): its name, the countries with the most of it, as the
// map shows them, and the towns, in the map's language.

import type { DecodedAsset, TextAbout } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { readCut, type MapCut } from "./cut.ts";
import { makeCut } from "./make/cut.ts";
import en from "./messages/en.ts";
import { readMap, type MapModel } from "./model.ts";
import { LANGUAGES, TEST_SOURCE, TEST_VIEW } from "./test-world.ts";
import { mapText } from "./text.ts";

const model = (data: object = {}): MapModel =>
  readMap(
    {
      view: TEST_VIEW,
      cut: { asset: `sha256-${"a".repeat(64)}`, for: TEST_VIEW.id, aspect: 0.5625 },
      language: "nb",
      ...data,
    } as never,
    () => {},
  );

async function setup(): Promise<
  (read?: DecodedAsset<MapCut>["state"], name?: string) => TextAbout
> {
  const bytes = await makeCut(
    { view: TEST_VIEW, aspect: 0.5625, languages: LANGUAGES },
    TEST_SOURCE,
  );
  const cut = (await readCut(bytes))!;
  return (state = "ready", name = "Kaukasus") => ({
    name,
    decoded: () => ({ state, ...(state === "ready" ? { value: cut } : {}) }) as never,
    t: (label, values = {}) =>
      en[label.slice("galatsa.map:".length) as keyof typeof en].replace(
        /\{(\w+)\}/g,
        (_, key: string) => String(values[key]),
      ),
  });
}

describe("a map in words", () => {
  it("says its name, then its countries and towns", async () => {
    const about = await setup();
    const text = mapText(model(), about());
    expect(text).toMatch(/^Map: Kaukasus\. Shows .+\.$/);
    expect(text).toMatchInlineSnapshot(
      `"Map: Kaukasus. Shows B-land, A-land, Aby, Bby."`,
    );
    expect(mapText(model(), about("ready", ""))).toMatch(/^Map\. Shows /);
  });

  it("says no more than it knows, and nothing until its data is read", async () => {
    const about = await setup();
    expect(mapText(model(), about("missing"))).toBe("Map: Kaukasus");
    expect(mapText(model({ cut: null }), about())).toBe("Map: Kaukasus");
    expect(mapText(model(), about("loading"))).toBe("");
    expect(mapText(model())).toBe("");
  });
});
