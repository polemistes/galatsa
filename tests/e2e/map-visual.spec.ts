// SPDX-License-Identifier: GPL-3.0-or-later

// Pictures of maps made from the real map data by the page itself
// (apps/web/map.html, docs/adr/0073-the-map-element.md): Europe, the Caucasus,
// Fiji across the date line, the world, Kashmir with its areas hatched, and
// Antarctica: one area of ice as the United Nations have it, and with borders
// over the ice as the states with claims there do; and the other colour sets, one
// with every disputed area marked.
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
/**
 * The share of pixels that may look different (threshold 0.1): each engine
 * smooths edges its own way. Measured: 0.0 % in Firefox for the shapes, and with
 * the names on (docs/adr/0080-names-on-a-map.md) at most 1.0 %, all of it in the
 * edges of letters. A tripwire for something drawn wrong or not at all, not a
 * limit of what is good enough; where each name is, is compared by
 * map-names.spec.ts.
 */
const MOST_DIFFERING = 0.03;

const MAPS = {
  europe: "map=europe",
  caucasus: "map=caucasus",
  fiji: "map=fiji",
  world: "map=world",
  kashmir: "map=kashmir",
  antarctica: "map=antarctica",
  "antarctica-claims": "map=antarctica&recognition=c:NOR",
  // The other colour sets (docs/adr/0078-layers-colours-and-disputed-areas.md).
  "europe-political": "map=europe&theme=political",
  "nordic-plain": "map=nordic&theme=plain",
  "caucasus-dark": "map=caucasus&theme=dark&recognition=marked",
};

/** What the page puts on `window` (apps/web/src/map-measure.ts). */
interface MapPage {
  readonly galatsaMap?: {
    readonly ready: Promise<void>;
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
    const data = await page.evaluate(async () => {
      const { ready, show } = (window as unknown as MapPage).galatsaMap!;
      await ready;
      show(0.5, 0.5, 1);
      return document.querySelector("canvas")!.toDataURL("image/png");
    });
    const drawn = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
    writeFileSync(testInfo.outputPath(`${map}.png`), drawn);
    const stored = join(PICTURES, `${map}.png`);
    if (process.env["GALATSA_DRAW_MAPS"] === "1") {
      mkdirSync(PICTURES, { recursive: true });
      writeFileSync(stored, drawn);
    }
    expect(existsSync(stored), `${stored} is there`).toBe(true);
    const mediaType = "image/png";
    const share = await differingShare(
      page,
      [
        { bytes: drawn, mediaType },
        { bytes: readFileSync(stored), mediaType },
      ],
      SIZE,
      0.1,
    );
    testInfo.annotations.push({
      type: "differing share",
      description: share.toFixed(5),
    });
    console.log(`${testInfo.project.name}, ${map}: ${(100 * share).toFixed(3)} %`);
    expect(share).toBeLessThan(MOST_DIFFERING);
    expect(errors).toEqual([]);
  });
