// SPDX-License-Identifier: GPL-3.0-or-later

// A measurement, not a test in the usual sets: how a page with a video in
// it opens from disk as the video grows (docs/adr/0035, "Video and sound").
// A presentation of one slide with the test video is exported from the
// editor with the video in the page; from it, pages with 25, 100, 200 and
// 400 MB of video are made by adding parts of noise to the video's (the
// player's script and its hash are untouched). Each is opened from disk in
// a fresh Chromium and Firefox: the time until the start screen is ready,
// the time from Start until the video plays (it is put together from its
// parts first), and the memory of that browser above what it took with an
// empty page (PSS of its processes, Linux), after opening and at its
// highest. Prints one line per page and browser. Skipped unless
// GALATSA_MEASURE is set; run by hand:
//   GALATSA_MEASURE=1 pnpm e2e export-html-media-measure.spec.ts --project=chromium

import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium, expect, firefox, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";
import { browserMemory } from "./process-memory.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;
/** The size of a video's part in the page (MEDIA_PART_BYTES in export-html). */
const PART = 3 * 1024 * 1024;
const SIZES_MB = [25, 100, 200, 400];

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  importing: boolean;
  importFiles(files: File[]): Promise<boolean>;
  live: { ids(): Iterable<string>; get(id: string): { type: string } | undefined };
}

function saveOverPrivateFiles(): void {
  const w = window as unknown as { showSaveFilePicker?: unknown };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

/** A slide with the test video, exported with the video in the page; the page's text. */
async function basePage(page: Page): Promise<string> {
  await page.addInitScript(saveOverPrivateFiles);
  await page.goto(URL);
  await page.waitForFunction(
    () =>
      Boolean(
        (
          window as unknown as { galatsaDev?: { editor(): unknown } }
        ).galatsaDev?.editor(),
      ),
    null,
    { timeout: 90_000 },
  );
  const clip = [
    ...readFileSync(new globalThis.URL("./fixtures/media/clip.webm", import.meta.url)),
  ];
  await page.evaluate(async (bytes) => {
    const editor = (
      window as unknown as { galatsaDev: { editor(): DevEditor } }
    ).galatsaDev.editor();
    await editor.importFiles([
      new File([new Uint8Array(bytes)], "clip.webm", { type: "video/webm" }),
    ]);
    for (let i = 0; i < 200 && editor.importing; i++)
      await new Promise((done) => setTimeout(done, 50));
    const video = [...editor.live.ids()].find(
      (id) => editor.live.get(id)?.type === "galatsa.media/video",
    )!;
    if (!editor.run("galatsa.routes/add-stops-from-elements", { ids: [video] }).ok)
      throw new Error("No stop");
  }, clip);
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Presentation as an HTML file" }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await box.locator('[data-id="export-file-name"]').fill("base");
  await box.getByRole("button", { name: "Export" }).click();
  await expect(box.locator('[data-id="export-ready"]')).toHaveText(/is ready/, {
    timeout: 60_000,
  });
  await box.getByRole("button", { name: "Save …" }).click();
  await expect(page.locator(".galatsa-ui")).toContainText("Exported to “base.html”.");
  const bytes = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const file = await (await root.getFileHandle("base.html")).getFile();
    return [...new Uint8Array(await file.arrayBuffer())];
  });
  return Buffer.from(bytes).toString("utf8");
}

/** The page with `mb` megabytes of video: the video's part, then parts of noise. */
function grown(base: string, mb: number): string {
  const media =
    /"media":\{"(sha256-[0-9a-f]{64})":\{"mediaType":"video\/webm","parts":\[(\d+)\]\}\}/.exec(
      base,
    );
  if (media === null) throw new Error("The page has no video in parts");
  const first = Number(media[2]);
  const highest = Math.max(
    ...[...base.matchAll(/id="galatsa-part-(\d+)"/g)].map((m) => Number(m[1])),
  );
  const count = Math.max(0, Math.round((mb * 1e6) / PART) - 1);
  const numbers = Array.from({ length: count }, (_, i) => highest + 1 + i);
  const noise = randomBytes(PART).toString("base64");
  const parts = numbers
    .map(
      (n) =>
        `<script type="application/octet-stream" id="galatsa-part-${n}">${noise}</script>\n`,
    )
    .join("");
  const json = base.replace(
    media[0],
    media[0].replace(`[${first}]`, `[${[first, ...numbers].join(",")}]`),
  );
  // The new parts before the player's script, which is the last script.
  const at = json.lastIndexOf("<script>");
  return json.slice(0, at) + parts + json.slice(at);
}

test("a page with a video in it, opened from disk, as the video grows: time and memory", async ({
  page,
}, testInfo) => {
  test.skip(!process.env["GALATSA_MEASURE"], "a measurement, run by hand");
  test.setTimeout(60 * 60_000);
  const base = await basePage(page);
  await page.close();
  for (const mb of SIZES_MB) {
    const path = testInfo.outputPath(`video-${mb}.html`);
    writeFileSync(path, grown(base, mb));
    const fileMB = Math.round(readFileSync(path).length / 1e6);
    for (const [name, engine] of [
      ["chromium", chromium],
      ["firefox", firefox],
    ] as const) {
      const browser = await engine.launch();
      const shown = await (await browser.newContext()).newPage();
      await shown.goto("about:blank");
      await shown.waitForTimeout(1000);
      const empty = browserMemory() ?? 0;
      let peak = empty;
      const sampler = setInterval(() => {
        const now = browserMemory();
        if (now !== null && now > peak) peak = now;
      }, 100);
      const began = Date.now();
      await shown.goto(pathToFileURL(path).href, { timeout: 10 * 60_000 });
      await expect(shown.locator(".gs-start")).toHaveAttribute("data-fonts", "loaded", {
        timeout: 10 * 60_000,
      });
      const readyMs = Date.now() - began;
      await shown.waitForTimeout(1000);
      const opened = browserMemory() ?? 0;
      const start = Date.now();
      await shown.getByRole("button", { name: "Start", exact: true }).click();
      // Played, or refused for the noise after it: either way put together.
      const state = await shown
        .waitForFunction(
          () => {
            const video = document.querySelector("video");
            if (video === null) return null;
            if (video.error !== null) return `error ${video.error.code}`;
            return !video.paused && video.currentTime > 0 ? "playing" : null;
          },
          null,
          { timeout: 10 * 60_000, polling: 50 },
        )
        .then((handle) => handle.jsonValue());
      const playMs = Date.now() - start;
      await shown.waitForTimeout(1000);
      clearInterval(sampler);
      const mib = (n: number) => Math.round(n / 1e6);
      const line = {
        browser: name,
        videoMB: mb,
        fileMB,
        readyS: +(readyMs / 1000).toFixed(1),
        playS: +(playMs / 1000).toFixed(1),
        state,
        openedMB: mib(opened - empty),
        peakMB: mib(peak - empty),
      };
      console.log(`html media measure ${JSON.stringify(line)}`);
      await testInfo.attach(`measure-${name}-${mb}`, { body: JSON.stringify(line) });
      await browser.close();
    }
  }
});
