// SPDX-License-Identifier: GPL-3.0-or-later

// Draws the web edition's PNG icons from their SVG sources in apps/web/icons
// with headless Chromium (docs/adr/0027). Not a test: run it by hand after
// changing an SVG, and check the pictures in:
//
//   pnpm --filter @galatsa/e2e exec node render-icons.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const ICONS = join(import.meta.dirname, "..", "..", "apps", "web", "icons");

/** Each PNG: its SVG source and its size in pixels. */
const PICTURES: ReadonlyArray<readonly [png: string, svg: string, size: number]> = [
  ["galatsa-192.png", "galatsa.svg", 192],
  ["galatsa-512.png", "galatsa.svg", 512],
  ["galatsa-maskable-512.png", "galatsa-maskable.svg", 512],
  // Apple's home screen icon: a full square, which the system rounds itself.
  ["galatsa-180.png", "galatsa-maskable.svg", 180],
];

const browser = await chromium.launch({ headless: true });
try {
  for (const [png, svg, size] of PICTURES) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const source = readFileSync(join(ICONS, svg), "utf8");
    const data = `data:image/svg+xml;base64,${Buffer.from(source).toString("base64")}`;
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}img{display:block}</style>` +
        `<img src="${data}" width="${size}" height="${size}">`,
    );
    await page.locator("img").evaluate((img: HTMLImageElement) => img.decode());
    await page.screenshot({ path: join(ICONS, png), omitBackground: true });
    await page.close();
    console.log(`${png}: ${size} × ${size}`);
  }
} finally {
  await browser.close();
}
