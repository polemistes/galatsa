// SPDX-License-Identifier: GPL-3.0-or-later

// Pictures of maps made from the real map data by the page itself
// (apps/web/map.html, docs/adr/0073-the-map-element.md): Europe, the Caucasus,
// Fiji across the date line, the world, Kashmir with its areas hatched, and
// Antarctica: one area of ice as the United Nations have it, and with borders
// over the ice as the states with claims there do; and the other colour sets, one
// with every disputed area marked. They have relief and forest where a new map
// has (docs/adr/0079-map-topography.md); one also has the colours of heights, at
// full strength and half, and one is close up, with the shore drawn sharp over both.
// One is so small that its roads have edges, and has its scale and its sources written on it.
// Every engine is compared with the same stored pictures (fixtures/maps, drawn
// by Chromium): a map must look the same wherever it is opened. Runs in the
// "chromium", "editor-firefox" and "editor-webkit" projects.
//
// To draw the stored pictures again, look at them, and check them in:
//   GALATSA_DRAW_MAPS=1 pnpm --filter @galatsa/e2e exec playwright test map-visual --project chromium

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { differingShare } from "./picture-support.ts";
import { WEB_PORT } from "./playwright.config.ts";

const PICTURES = join(import.meta.dirname, "fixtures", "maps");
const SIZE = { width: 1280, height: 720 };
/** With mountains and forest a picture is 1.5 MB as PNG, and 0.2 as this, which looks the same. */
const STORED_QUALITY = 0.92;
/**
 * The mean colours of squares of three pixels are compared: each engine smooths the
 * edges of letters its own way (docs/adr/0080-names-on-a-map.md), 3 % of all pixels
 * on the map of Europe, and nobody sees it.
 */
const SQUARE = 3;
/**
 * The share of squares that may look different (threshold 0.1). Measured: at most
 * 0.24 % in Firefox and 0.60 in WebKitGTK; towns written 15 % too large are
 * 2.3 %, and a picture 7 % too dark is 1.4. A tripwire for something drawn wrong
 * or not at all, not a limit of what is good enough; where each name is, is
 * compared by map-names.spec.ts.
 */
const MOST_DIFFERING = 0.01;

const set = (layers: object): string => encodeURIComponent(JSON.stringify(layers));
const MAPS = {
  europe: "map=europe",
  caucasus: "map=caucasus",
  fiji: "map=fiji",
  world: "map=world",
  kashmir: "map=kashmir",
  antarctica: "map=antarctica",
  "antarctica-claims": "map=antarctica&recognition=c:NOR",
  "caucasus-heights": `map=caucasus&set=${set({ "heights/on": true, "forest/on": false })}`,
  "caucasus-half": `map=caucasus&set=${set({ "heights/on": true, "heights/strength": 0.5 })}`,
  "norway-close": `map=norway&set=${set({ "heights/on": true })}`,
  // The other colour sets (docs/adr/0078-layers-colours-and-disputed-areas.md).
  "europe-political": "map=europe&theme=political",
  "nordic-plain": "map=nordic&theme=plain",
  "caucasus-dark": "map=caucasus&theme=dark&recognition=marked",
  // Roads with edges, by their class, and the two notes in the corners (docs/adr/0087).
  "oslo-notes": `map=oslo&set=${set({ "scale/on": true, "credit/on": true })}`,
};
/** What a map has to be looked at close up: the point in the middle, and the zoom. */
const LOOKS: { readonly [map: string]: readonly [number, number, number] } = {
  "norway-close": [0.42, 0.62, 5],
};

/** What the page puts on `window` (apps/web/src/map-measure.ts). */
interface MapPage {
  readonly galatsaMap?: {
    readonly ready: Promise<void>;
    settled(): Promise<void>;
    show(x: number, y: number, zoom: number): void;
  };
}

for (const [map, query] of Object.entries(MAPS))
  test(`the map "${map}" looks the same in every browser`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`http://localhost:${WEB_PORT}/map.html?${query}`);
    await page.waitForFunction(
      () => (window as unknown as MapPage).galatsaMap !== undefined,
      null,
      { timeout: 60_000 },
    );
    const look = LOOKS[map] ?? ([0.5, 0.5, 1] as const);
    const [png, webp] = await page.evaluate(
      async ([x, y, zoom, quality]) => {
        const { settled, ready, show } = (window as unknown as MapPage).galatsaMap!;
        await ready;
        show(x, y, zoom);
        await settled();
        const canvas = document.querySelector("canvas")!;
        return ["image/png", "image/webp"].map((type) => {
          const url = canvas.toDataURL(type, quality);
          return url.slice(url.indexOf(",") + 1);
        });
      },
      [...look, STORED_QUALITY] as [number, number, number, number],
    );
    const drawn = Buffer.from(png!, "base64");
    writeFileSync(testInfo.outputPath(`${map}.png`), drawn);
    const stored = join(PICTURES, `${map}.webp`);
    if (process.env["GALATSA_DRAW_MAPS"] === "1") {
      mkdirSync(PICTURES, { recursive: true });
      writeFileSync(stored, Buffer.from(webp!, "base64"));
    }
    expect(existsSync(stored), `${stored} is there`).toBe(true);
    const share = await differingShare(
      page,
      [
        { bytes: drawn, mediaType: "image/png" },
        { bytes: readFileSync(stored), mediaType: "image/webp" },
      ],
      SIZE,
      0.1,
      SQUARE,
    );
    testInfo.annotations.push({
      type: "differing share",
      description: share.toFixed(5),
    });
    console.log(`${testInfo.project.name}, ${map}: ${(100 * share).toFixed(3)} %`);
    expect(share).toBeLessThan(MOST_DIFFERING);
    expect(errors).toEqual([]);
  });
