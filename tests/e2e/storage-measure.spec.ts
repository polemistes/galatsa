// SPDX-License-Identifier: GPL-3.0-or-later

// The measurement assets as Blobs start with (docs/adr/0065, "Measurements"):
// a large file chosen by the user is stored in IndexedDB, the page is loaded
// again (a new start), the asset's handle is taken from the store and read
// through. The memory of the browser's processes is read at each step
// (Linux; elsewhere only the times and what the store kept are told).
//
// STORAGE_MEASURE_FILE names the file (any bytes; 1 GB for the ADR), and
// STORAGE_MEASURE_BROWSER the browser: chromium (default), firefox or webkit.
// The browser runs with a profile on the disk, as the user's does; a second
// one without (Playwright's usual context, like a private window) tells
// whether the store kept a Blob there. Without the file the test is skipped.
//
//   head -c 1000000000 /dev/urandom > big.bin
//   STORAGE_MEASURE_FILE=big.bin STORAGE_MEASURE_BROWSER=firefox \
//     pnpm --filter @galatsa/e2e exec playwright test storage-measure --project=chromium

import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, firefox, test, webkit, type Page } from "@playwright/test";
import { BENCH_PORT } from "./playwright.config.ts";
import { browserMemory } from "./process-memory.ts";

const FILE = process.env["STORAGE_MEASURE_FILE"];
const BROWSER = process.env["STORAGE_MEASURE_BROWSER"] ?? "chromium";
const URL = `http://localhost:${BENCH_PORT}/storage-check.html`;

type CheckWindow = Window & {
  galatsaStorageCheck?: Record<string, (...args: unknown[]) => unknown>;
};

async function load(page: Page): Promise<void> {
  await page.goto(URL);
  await page.waitForFunction(
    () => (window as CheckWindow).galatsaStorageCheck !== undefined,
  );
}

function call<T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    ([n, a]) => (window as CheckWindow).galatsaStorageCheck![n]!(...a),
    [name, args] as const,
  ) as Promise<T>;
}

test.describe("a large file in the browser's store (STORAGE_MEASURE_FILE)", () => {
  test.skip(FILE === undefined, "STORAGE_MEASURE_FILE is not set");

  test("memory and time: stored, after a new start, and read through its handle", async () => {
    test.setTimeout(1_800_000);
    const type = { chromium, firefox, webkit }[BROWSER];
    if (type === undefined) throw new Error(`Unknown browser ${BROWSER}`);
    const size = statSync(FILE!).size;
    /** PSS of the browser's processes in MB (shared pages counted once), or null off Linux. */
    const mb = (): number | null => {
      const bytes = browserMemory();
      return bytes === null ? null : Math.round(bytes / 1e6);
    };
    const settle = (page: Page) => page.waitForTimeout(5000);
    const profile = mkdtempSync(join(tmpdir(), "galatsa-storage-measure-"));
    const figures: Record<string, unknown> = { browser: BROWSER, size };
    try {
      const context = await type.launchPersistentContext(profile, { headless: true });
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        await load(page);
        await call(page, "reset");
        // The backend's contract, with its Blob operations, in this browser.
        figures["contract"] = await call(page, "contract").then(
          () => true,
          (error: unknown) => String(error),
        );
        figures["probe"] = await call(page, "blobProbe");
        await settle(page);
        figures["base"] = mb();
        await page.evaluate(() => {
          const input = document.createElement("input");
          input.type = "file";
          input.id = "measure-file";
          document.body.append(input);
        });
        await page.setInputFiles("#measure-file", FILE!);
        const stored = await call<{
          slot: string;
          id: string;
          ms: number;
          stored: boolean;
          storedAsBlob: boolean;
        }>(page, "storeChosen");
        await settle(page);
        figures["stored"] = mb();
        figures["storeSeconds"] = Math.round(stored.ms / 100) / 10;
        figures["kept"] = stored.stored;
        figures["storedAsBlob"] = stored.storedAsBlob;
        // A new start.
        await page.reload();
        await page.waitForFunction(
          () => (window as CheckWindow).galatsaStorageCheck !== undefined,
        );
        const reopened = await call<{ size: number }>(
          page,
          "reopen",
          stored.slot,
          stored.id,
        );
        await settle(page);
        figures["reopenedWithHandle"] = mb();
        figures["handleSize"] = reopened.size;
        const read = await call<{ id: string; ms: number }>(page, "readHeld");
        figures["readSeconds"] = Math.round(read.ms / 100) / 10;
        figures["readRight"] = read.id === stored.id;
        await settle(page);
        figures["afterRead"] = mb();
        await call(page, "reset");
      } finally {
        await context.close();
      }
      // Without a profile on the disk, as in a private window.
      const browser = await type.launch({ headless: true });
      try {
        const page = await (await browser.newContext()).newPage();
        await load(page);
        await call(page, "reset");
        figures["withoutProfileProbe"] = await call(page, "blobProbe");
        const result = await call<Record<string, boolean>>(page, "blobAssets", 9_000_000);
        figures["withoutProfile"] = result;
        figures["withoutProfileContract"] = await call(page, "contract").then(
          () => true,
          (error: unknown) => String(error),
        );
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
    const line = `[storage-measure] ${JSON.stringify(figures)}`;
    test.info().annotations.push({ type: "storage", description: line });
    console.log(line);
    expect(figures["readRight"]).toBe(true);
  });
});
