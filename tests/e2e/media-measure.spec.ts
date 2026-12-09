// SPDX-License-Identifier: GPL-3.0-or-later

// The measurements F3-09a starts with (docs/adr/0064, "Measurements"): a
// video of 1920 by 1080 pictures at 30 a second, drawn into the canvas while
// the presentation plays it full screen (way A), and the memory a file of
// 300 MB takes once it is added and played. The files are too large for the
// repository; MEDIA_MEASURE_DIR names a folder with `hd.webm` (12 s of
// 1080p30) and, for the memory, `big.webm` (about 250 MB) and `huge.webm`
// (about 1 GB, docs/adr/0065). Without it the tests are skipped. Made with:
//
//   ffmpeg -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=12" -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -row-mt 1 -b:v 6M hd.webm
//   ffmpeg -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=50,noise=alls=40:allf=t" -c:v libvpx -deadline realtime -cpu-used 8 -b:v 40M -minrate 40M -maxrate 40M -bufsize 20M big.webm
//   ffmpeg -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=200,noise=alls=40:allf=t" -c:v libvpx -deadline realtime -cpu-used 8 -b:v 40M -minrate 40M -maxrate 40M -bufsize 20M huge.webm

import { execSync } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";
import { browserMemory } from "./process-memory.ts";
import { presentationReady } from "./start-page.ts";
import { openEmpty, type Dev } from "./text-support.ts";

const DIR = process.env["MEDIA_MEASURE_DIR"];

interface Measured {
  readonly live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
  };
  readonly importing: boolean;
  readonly presenting: {
    media: {
      state(id: string): string | undefined;
      elementOf(id: string): HTMLVideoElement | null;
    };
    stage: { renderer: { stats: { frames: number; lastFrameMs: number } } };
  } | null;
  readonly services: { selection: { set(ids: string[]): void } };
  importFiles(files: File[]): Promise<boolean>;
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
}

/** A server of MEDIA_MEASURE_DIR's files, streamed from disk (a body of 300 MB does not go through Playwright). */
let server: Server | null = null;
async function serve(): Promise<string> {
  if (server === null) {
    server = createServer((request, response) => {
      const name = decodeURIComponent((request.url ?? "/").slice(1));
      if (!/^[a-z]+\.webm$/.test(name)) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        "content-type": "video/webm",
        "access-control-allow-origin": "*",
      });
      createReadStream(join(DIR!, name)).pipe(response);
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  }
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Imports a file of MEDIA_MEASURE_DIR into the page's document. */
async function importServed(
  page: Page,
  name: string,
): Promise<{ id: string; ms: number }> {
  const url = `${await serve()}/${name}`;
  return page.evaluate(async (u) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as Measured;
    const blob = await (await fetch(u)).blob();
    const started = performance.now();
    await editor.importFiles([new File([blob], "video.webm", { type: "video/webm" })]);
    for (let i = 0; i < 1200 && editor.importing; i++)
      await new Promise((done) => setTimeout(done, 50));
    const id = [...editor.live.ids()].find(
      (i) => editor.live.get(i)?.type === "galatsa.media/video",
    );
    if (id === undefined) throw new Error("Not imported");
    return { id, ms: performance.now() - started };
  }, url);
}

/** Presents the video full screen (one slide of it) and waits until it plays. */
async function present(page: Page, id: string): Promise<void> {
  await page.evaluate((v) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as Measured;
    if (!editor.run("galatsa.routes/add-stops-from-elements", { ids: [v] }).ok)
      throw new Error("No stop");
    editor.services.selection.set([]);
  }, id);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect
    .poll(
      () =>
        page.evaluate(
          (v) =>
            (
              (window as unknown as Dev).galatsaDev.editor() as Measured
            ).presenting?.media.state(v),
          id,
        ),
      { timeout: 30_000 },
    )
    .toBe("playing");
}

test.describe("measurements of videos (MEDIA_MEASURE_DIR)", () => {
  test.skip(DIR === undefined, "MEDIA_MEASURE_DIR is not set");
  test.afterAll(() => {
    server?.close();
    server = null;
  });

  test("1080p30 drawn into the canvas, full screen in the presentation", async ({
    page,
    browserName,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openEmpty(page);
    const { id } = await importServed(page, "hd.webm");
    await present(page, id);
    const result = await page.evaluate(async (v) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as Measured;
      const player = editor.presenting!;
      const video = player.media.elementOf(v)!;
      const stats = player.stage.renderer.stats;
      const q0 = video.getVideoPlaybackQuality();
      const f0 = stats.frames;
      const times: number[] = [];
      let last = stats.frames;
      const started = performance.now();
      await new Promise<void>((done) => {
        const tick = (): void => {
          if (stats.frames !== last) {
            last = stats.frames;
            times.push(stats.lastFrameMs);
          }
          if (performance.now() - started < 8000) requestAnimationFrame(tick);
          else done();
        };
        requestAnimationFrame(tick);
      });
      const seconds = (performance.now() - started) / 1000;
      const q1 = video.getVideoPlaybackQuality();
      times.sort((a, b) => a - b);
      return {
        drawsPerSecond: (stats.frames - f0) / seconds,
        frameMsP50: times[Math.floor(times.length * 0.5)] ?? 0,
        frameMsP95: times[Math.floor(times.length * 0.95)] ?? 0,
        videoFrames: q1.totalVideoFrames - q0.totalVideoFrames,
        dropped: q1.droppedVideoFrames - q0.droppedVideoFrames,
        seconds,
      };
    }, id);
    console.log(
      `[${browserName}] 1080p30 drawn into the canvas: ${JSON.stringify(result)}`,
    );
    expect(result.drawsPerSecond).toBeGreaterThan(0);
  });

  test("the memory of a file of 250 MB, added and played", async ({
    page,
    browserName,
  }) => {
    test.skip(!existsSync(join(DIR ?? "", "big.webm")), "no big.webm");
    test.setTimeout(300_000);
    const pattern =
      browserName === "firefox" ? "ms-playwright/firefox" : "ms-playwright/chromium";
    /** Resident memory of the browser's processes, in MB (shared pages counted in each). */
    const rss = (): number => {
      const out = execSync("ps -eo rss=,args=", { encoding: "utf8", maxBuffer: 1 << 24 });
      let kb = 0;
      for (const line of out.split("\n")) {
        if (!line.includes(pattern)) continue;
        kb += Number(line.trim().split(/\s+/, 1)[0]) || 0;
      }
      return Math.round(kb / 1024);
    };
    const settle = async (): Promise<void> => {
      if (browserName === "chromium") {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("HeapProfiler.collectGarbage");
        await cdp.detach();
      }
      await page.waitForTimeout(3000);
    };
    await openEmpty(page);
    await settle();
    const base = rss();
    const imported = await importServed(page, "big.webm");
    await settle();
    const afterImport = rss();
    await present(page, imported.id);
    await page.waitForTimeout(5000);
    await settle();
    const playing = rss();
    console.log(
      `[${browserName}] 250 MB: base ${base} MB, after adding +${afterImport - base} MB (${Math.round(imported.ms)} ms), playing +${playing - base} MB`,
    );
    expect(afterImport).toBeGreaterThan(0);
  });

  test("the memory of a file of 1 GB: stored, after a new start, and played from the store", async ({
    page,
    browserName,
  }) => {
    const path = join(DIR ?? "", "huge.webm");
    test.skip(!existsSync(path), "no huge.webm");
    test.skip(browserMemory() === null, "memory is read from /proc (Linux)");
    test.setTimeout(900_000);
    /** PSS of the browser's processes, shared pages counted once, in MB. */
    const mb = (): number => Math.round(browserMemory()! / 1e6);
    const settle = async (): Promise<void> => {
      if (browserName === "chromium") {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("HeapProfiler.collectGarbage");
        await cdp.detach();
      }
      await page.waitForTimeout(5000);
    };
    const video = (): Promise<string | undefined> =>
      page.evaluate(() => {
        const editor = (window as unknown as Dev).galatsaDev.editor() as Measured;
        return [...editor.live.ids()].find(
          (i) => editor.live.get(i)?.type === "galatsa.media/video",
        );
      });
    // A stored presentation, as the program starts without a scene.
    await page.goto(`http://localhost:${WEB_PORT}/?lang=en`);
    await presentationReady(page);
    await settle();
    const base = mb();
    // The user's file, chosen on the disk: the page gets it as a File the
    // browser reads from the disk.
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.type = "file";
      input.id = "measure-file";
      document.body.append(input);
    });
    await page.setInputFiles("#measure-file", path);
    const imported = await page.evaluate(async () => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as Measured;
      const input = document.getElementById("measure-file") as HTMLInputElement;
      const file = input.files![0]!;
      input.remove();
      const started = performance.now();
      await editor.importFiles([file]);
      for (let i = 0; i < 12_000 && editor.importing; i++)
        await new Promise((done) => setTimeout(done, 50));
      return { ms: performance.now() - started, size: file.size };
    });
    expect(await video()).toBeDefined();
    const where = await page.evaluate(async () => {
      type Session = {
        slot: string;
        isStored(id: string): boolean;
        getAsset(id: string): Promise<Blob | undefined>;
      };
      const dev = window as unknown as Dev & {
        galatsaDev: { app(): { state: { document: { session: Session } | null } } };
      };
      const session = dev.galatsaDev.app().state.document!.session;
      const editor = dev.galatsaDev.editor() as {
        live: { ids(): Iterable<string> };
        scene: {
          element(
            id: string,
          ): { type: string; data: Record<string, unknown> } | undefined;
        };
      };
      const id = [...editor.live.ids()].find(
        (i) => editor.scene.element(i)?.type === "galatsa.media/video",
      )!;
      const asset = String(editor.scene.element(id)!.data["asset"]);
      return {
        slot: session.slot,
        stored: session.isStored(asset),
        size: (await session.getAsset(asset))?.size ?? 0,
      };
    });
    expect(where.stored).toBe(true);
    expect(where.size).toBe(imported.size);
    await settle();
    const stored = mb();
    // A new start: the page is loaded again and the presentation opened from
    // the store.
    await page.reload();
    await page.waitForFunction(
      () =>
        (window as unknown as { galatsaDev?: { app(): unknown } }).galatsaDev?.app() !=
        null,
      null,
      { timeout: 90_000 },
    );
    await page.evaluate(async (slot) => {
      const dev = window as unknown as {
        galatsaDev: {
          ready: Promise<{ openStored(slot: string): Promise<{ ok: boolean }> }>;
          editor(): unknown;
        };
      };
      if (!dev.galatsaDev.editor()) {
        const result = await (await dev.galatsaDev.ready).openStored(slot);
        if (!result.ok) throw new Error("Not opened");
      }
    }, where.slot);
    await page.waitForFunction(
      () => Boolean((window as unknown as Dev).galatsaDev.editor()),
      null,
      { timeout: 90_000 },
    );
    await settle();
    const reopened = mb();
    const id = await video();
    expect(id).toBeDefined();
    await present(page, id!);
    await page.waitForTimeout(10_000);
    await settle();
    const playing = mb();
    const line =
      `[${browserName}] ${Math.round(imported.size / 1e6)} MB file: base ${base} MB, ` +
      `stored +${stored - base} MB (${Math.round(imported.ms / 1000)} s), ` +
      `new start +${reopened - base} MB, playing +${playing - base} MB`;
    test.info().annotations.push({ type: "memory", description: line });
    console.log(line);
  });
});
