// SPDX-License-Identifier: GPL-3.0-or-later

// Maps against the targets of the drawing (docs/adr/0004-rendering-engine.md:
// 95 % of the frames within 16.7 ms in Chromium and 33 ms in Firefox), while
// the camera flies over them (apps/web/map.html): a continent as the program makes
// it, and a map of 1 000 km, the size the users asked for, with every layer on.
// Making the data of the latter takes less than a second once the map data is
// read, so that it feels like a part of what the user did
// (docs/adr/0073-the-map-element.md).
//
//   pnpm --filter @galatsa/e2e exec playwright test bench-map
//
// Headless and without a graphics card: a check against getting slower, not a
// measurement of a user's machine. Other work on the machine shows in it.

import { expect, test } from "@playwright/test";
import type { FrameStats } from "@galatsa/bench";
import { WEB_PORT } from "./playwright.config.ts";

/** What the page puts on `window` (apps/web/src/map-measure.ts). */
interface MapPage {
  readonly galatsaMap?: {
    measure(): Promise<{
      readonly made: { readonly first: number; readonly again: number };
      readonly bytes: number;
      readonly terrain: {
        readonly [key: string]: {
          readonly first: number;
          readonly again: number;
          readonly bytes: number;
        };
      };
      readonly frames: { readonly [movement: string]: FrameStats };
    }>;
  };
}

const CASES = [
  { name: "Europe", query: "map=europe" },
  { name: "1 000 km, every layer", query: "map=caucasus&layers=all" },
];

for (const { name, query } of CASES)
  test(`${name} is drawn within the targets`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`http://localhost:${WEB_PORT}/map.html?${query}`);
    await page.waitForFunction(
      () => (window as unknown as MapPage).galatsaMap !== undefined,
    );
    const result = await page.evaluate(() =>
      (window as unknown as MapPage).galatsaMap!.measure(),
    );
    const project = testInfo.project.name;
    const { made, bytes, terrain, frames } = result;
    console.log(
      `${project}, ${name}: made in ${made.first.toFixed(0)} ms, again in ${made.again.toFixed(0)} ms, ${(bytes / 1024).toFixed(0)} kB`,
    );
    // Relief and height bands (docs/adr/0079-map-topography.md), one after the other.
    for (const [key, { first, again, bytes: size }] of Object.entries(terrain))
      console.log(
        `  ${key}: made in ${first.toFixed(0)} ms, again in ${again.toFixed(0)} ms, ${(size / 1024).toFixed(0)} kB`,
      );
    for (const [movement, { p50, p95, max }] of Object.entries(frames))
      console.log(
        `  ${movement}: median ${p50.toFixed(1)}, 95 % ${p95.toFixed(1)}, most ${max.toFixed(1)} ms`,
      );
    const target = project.includes("chromium") ? 16.7 : 33;
    for (const [movement, { p95 }] of Object.entries(frames))
      expect(p95, movement).toBeLessThan(target);
    if (query.includes("caucasus")) expect(made.again).toBeLessThan(1000);
    expect(errors).toEqual([]);
  });
