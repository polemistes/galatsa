// SPDX-License-Identifier: GPL-3.0-or-later

// The measurement of docs/adr/NNNN-same-text-everywhere.md: the test set of
// texts (bench/src/text-samples.ts) laid out with the browser's layout in
// this browser, written as JSON to TEXT_LAYOUT_OUT (a folder), or to the
// test's output folder. bench/src/text-compare.ts compares the files of
// several browsers. Runs only when TEXT_LAYOUT_MEASURE is set (the
// text-layout workflow, or by hand):
//
//     TEXT_LAYOUT_MEASURE=1 TEXT_LAYOUT_OUT=/some/folder \
//       pnpm --filter @galatsa/e2e exec playwright test text-layout-measure \
//       --project=chromium --project=editor-firefox

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { TextLayoutReport } from "@galatsa/bench/text-layout";
import { BENCH_PORT } from "./playwright.config.ts";

test.skip(!process.env["TEXT_LAYOUT_MEASURE"], "a measurement, run on request");

test("the test set of texts, laid out in this browser", async ({
  page,
  browser,
  browserName,
}, testInfo) => {
  test.setTimeout(180_000);
  await page.goto(`http://localhost:${BENCH_PORT}/text-layout.html`);
  await page.waitForFunction(() => window.galatsaTextLayout !== undefined, null, {
    timeout: 150_000,
  });
  const report = (await page.evaluate(() => window.galatsaTextLayout)) as
    TextLayoutReport | { error: string };
  if ("error" in report) throw new Error(report.error);
  expect(report.provisional).toBe(0);
  const folder = process.env["TEXT_LAYOUT_OUT"] ?? testInfo.outputPath();
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${testInfo.project.name}.json`);
  // The user agent of a device preset is not the browser's own: name it.
  const engine = `${browserName} ${browser.version()} on ${process.platform}`;
  writeFileSync(file, JSON.stringify({ ...report, engine }));
  console.log(
    `${testInfo.project.name}: ${Object.keys(report.cases).length} cases in ${report.ms} ms -> ${file}`,
  );
});
