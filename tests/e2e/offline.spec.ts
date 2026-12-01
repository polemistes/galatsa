// SPDX-License-Identifier: GPL-3.0-or-later

// The web edition without a network (docs/adr/0027), on the production build
// served from /galatsa/ as GitHub Pages serves it:
//
// - after one visit, with the network off and the server stopped, the page
//   starts again, and a presentation is opened from a file, changed and
//   saved to the same file;
// - the manifest is valid and the page installable (Chromium);
// - a newly published version is announced, does not take over by itself,
//   and takes over when the user says so, with the open presentation opened
//   again and nothing lost.
//
// The build is made once into a folder of its own and served by a small
// server here, which can stop (no network at all, not only the browser's
// offline switch) and can switch to a "next version" of the site.
//
// Chromium saves and opens through the File System Access API over files of
// the origin private file system (as shell.spec.ts does). Firefox saves by
// download and opens through the file chooser; a download does not count as
// saved to a file, so each start offers the work for recovery first. Runs in
// the "chromium" and "editor-firefox" projects (the manifest test in Chromium
// only, which can tell whether a page can be installed).

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { OFFLINE_PORT } from "./playwright.config.ts";

const ORIGIN = `http://localhost:${OFFLINE_PORT}`;
const BASE = `${ORIGIN}/galatsa/`;
const PAGE = `${BASE}?lang=en`;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
};

/** The site's folders: the build, and the same with a new version of the worker. */
let first = "";
let next = "";
let work = "";

/** The site's server: serves `root` under /galatsa/, as GitHub Pages does. */
class Site {
  root = first;
  requests: string[] = [];
  #server: Server | null = null;

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", ORIGIN);
      this.requests.push(url.pathname);
      if (!url.pathname.startsWith("/galatsa/")) {
        res.writeHead(404).end();
        return;
      }
      let path = decodeURIComponent(url.pathname.slice("/galatsa/".length));
      if (path === "") path = "index.html";
      const file = normalize(join(this.root, path));
      if (!file.startsWith(this.root)) {
        res.writeHead(404).end();
        return;
      }
      let body: Buffer;
      try {
        body = readFileSync(file);
      } catch {
        res.writeHead(404).end();
        return;
      }
      // GitHub Pages lets browsers keep files for ten minutes.
      res.writeHead(200, {
        "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        "Cache-Control": "max-age=600",
      });
      res.end(body);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(OFFLINE_PORT, "localhost", resolve);
    });
    this.#server = server;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    if (server === null) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test.beforeAll(() => {
  test.setTimeout(240_000);
  work = mkdtempSync(join(tmpdir(), "galatsa-offline-"));
  first = join(work, "first");
  next = join(work, "next");
  const build = spawnSync(
    "pnpm",
    [
      "--filter",
      "@galatsa/web",
      "exec",
      "vite",
      "build",
      "--outDir",
      first,
      "--emptyOutDir",
    ],
    { encoding: "utf8", shell: process.platform === "win32" },
  );
  if (build.status !== 0)
    throw new Error(`The build failed:\n${build.stdout}\n${build.stderr}`);
  // The next version: the same files, a page that says which it is, and a
  // worker with another version (as a new build would have).
  cpSync(first, next, { recursive: true });
  const page = join(next, "index.html");
  writeFileSync(
    page,
    readFileSync(page, "utf8").replace(
      "</head>",
      '<meta name="galatsa-e2e-version" content="next"></head>',
    ),
  );
  const worker = join(next, "sw.js");
  writeFileSync(
    worker,
    readFileSync(worker, "utf8").replace(/"version":"([0-9a-f]+)"/, '"version":"$1next"'),
  );
});

test.afterAll(() => {
  if (work !== "") rmSync(work, { recursive: true, force: true });
});

/**
 * Chromium: the pickers of the File System Access API give files of the
 * origin private file system: saving makes (or picks) a file by the
 * suggested name, opening picks the first presentation there. `saves` counts
 * the times the save picker was asked.
 */
function pickersOverPrivateFiles(): void {
  const w = window as unknown as {
    showSaveFilePicker?: unknown;
    showOpenFilePicker?: unknown;
    galatsaPicks?: { saves: number; opens: number };
  };
  if (typeof w.showSaveFilePicker !== "function") return;
  const picks = { saves: 0, opens: 0 };
  w.galatsaPicks = picks;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    picks.saves++;
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
  w.showOpenFilePicker = async () => {
    picks.opens++;
    const root = (await navigator.storage.getDirectory()) as FileSystemDirectoryHandle & {
      values(): AsyncIterable<FileSystemHandle>;
    };
    for await (const handle of root.values())
      if (handle.kind === "file" && handle.name.endsWith(".galatsa")) return [handle];
    throw new DOMException("No presentation", "AbortError");
  };
}

interface Dev {
  galatsaDev: {
    editor(): {
      readonly doc: unknown;
      readonly live: { ids(): Iterable<string>; isGone(id: string): boolean };
      readonly scene: { element(id: string): { type: string } | undefined };
    } | null;
  };
  galatsaMark?: unknown;
  galatsaPicks?: { saves: number; opens: number };
}

/** The types of the open presentation's elements, sorted. */
async function elementTypes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor();
    if (editor === null) return [];
    return [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id))
      .map((id) => editor.scene.element(id)?.type ?? "?")
      .filter((type) => type !== "?")
      .sort();
  });
}

/** Waits until the editor shows a presentation. */
async function editorReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await expect(page.locator(".galatsa-canvas")).toBeVisible();
}

/** Waits until the service worker is active and has kept the program's files. */
async function workerReady(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    return (await caches.keys()).filter((name) => name.startsWith("galatsa-v-"));
  });
}

/** Draws a rectangle with the toolbar and the mouse, at an offset from the canvas's corner. */
async function drawRectangle(page: Page, x: number, y: number): Promise<void> {
  const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
  await toolbar.locator('button[data-id="galatsa.shape/rect"]').click();
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  await page.mouse.move(box.x + x, box.y + y);
  await page.mouse.down();
  await page.mouse.move(box.x + x + 160, box.y + y + 100, { steps: 6 });
  await page.mouse.up();
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/** Every request the context makes, so that nothing goes anywhere but the site. */
function collectRequests(context: BrowserContext): string[] {
  const urls: string[] = [];
  context.on("request", (request) => urls.push(request.url()));
  return urls;
}

test.describe("the web edition without a network", () => {
  let site: Site;

  test.beforeEach(async () => {
    site = new Site();
    site.root = first;
    await site.start();
  });

  test.afterEach(async () => {
    await site.stop();
  });

  test("after one visit, the page starts and a presentation is opened and saved with the network off", async ({
    browser,
    browserName,
  }, testInfo) => {
    test.setTimeout(180_000);
    const chromium = browserName === "chromium";
    const context = await browser.newContext();
    const requests = collectRequests(context);
    await context.addInitScript(pickersOverPrivateFiles);
    const page = await context.newPage();
    const errors = collectErrors(page);
    const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
    const saveButton = toolbar.locator('button[data-id="editor/save-file"]');
    let downloads = 0;

    /**
     * Saves with the toolbar's button. Chromium: through the API, to the
     * file of the private file system. Firefox: as a download, kept here.
     */
    const save = async (): Promise<string | null> => {
      if (chromium) {
        await saveButton.click();
        await expect(page.locator(".galatsa-save-status")).toHaveText(/Saved/);
        return null;
      }
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        saveButton.click(),
      ]);
      const path = testInfo.outputPath(`saved-${++downloads}.galatsa`);
      await download.saveAs(path);
      return path;
    };

    /** Opens a presentation file with the toolbar's button (Firefox: the file at `path`). */
    const open = async (path: string | null): Promise<void> => {
      await page.evaluate(() => {
        const dev = window as unknown as Dev;
        dev.galatsaMark = dev.galatsaDev.editor()!.doc;
      });
      const button = toolbar.locator('button[data-id="editor/open-file"]');
      if (chromium) await button.click();
      else {
        const [chooser] = await Promise.all([
          page.waitForEvent("filechooser"),
          button.click(),
        ]);
        await chooser.setFiles(path!);
      }
      await page.waitForFunction(() => {
        const dev = window as unknown as Dev;
        const editor = dev.galatsaDev.editor();
        return editor !== null && editor.doc !== dev.galatsaMark;
      });
    };

    /**
     * Reloads the page. A download does not count as saved to a file
     * (docs/adr/0006 section 6), so in Firefox the work is offered for
     * recovery, once per presentation; "Not now" goes on to the next, and
     * then to a new presentation.
     */
    const startAgain = async (offers: number): Promise<void> => {
      await page.reload();
      if (!chromium) {
        const offer = page.getByRole("dialog", { name: "Unsaved work" });
        for (let i = 0; i < offers; i++) {
          await expect(offer).toBeVisible({ timeout: 90_000 });
          await offer.getByRole("button", { name: "Not now" }).click();
        }
      }
      await editorReady(page);
    };

    // The first visit: the program starts, and its worker keeps its files.
    await page.goto(PAGE);
    await editorReady(page);
    expect(await workerReady(page)).toHaveLength(1);

    // A presentation, saved as a file (Chromium: the picker is asked, as
    // there is no file yet).
    await drawRectangle(page, 200, 200);
    await expect.poll(() => elementTypes(page)).toEqual(["galatsa.shape/shape"]);
    const firstFile = await save();
    if (chromium)
      expect(
        await page.evaluate(() => (window as unknown as Dev).galatsaPicks?.saves),
      ).toBe(1);

    // No network at all: the browser is offline and the server is gone.
    await context.setOffline(true);
    await site.stop();
    const served = site.requests.length;

    await startAgain(1);
    expect(await elementTypes(page)).toEqual([]);
    await expect(page).toHaveTitle("Galatsa");

    // Open the presentation from its file.
    await open(firstFile);
    expect(await elementTypes(page)).toEqual(["galatsa.shape/shape"]);

    // Change it and save. Chromium: to the same file, without asking where.
    await drawRectangle(page, 420, 260);
    await expect
      .poll(() => elementTypes(page))
      .toEqual(["galatsa.shape/shape", "galatsa.shape/shape"]);
    if (chromium)
      await expect(saveButton).toHaveAttribute("title", /Save to “.*\.galatsa”/);
    else await expect(saveButton).toHaveAttribute("title", "Save as a file…");
    const secondFile = await save();
    if (chromium)
      expect(
        await page.evaluate(() => (window as unknown as Dev).galatsaPicks?.saves),
      ).toBe(0);

    // The file has both: start again (still offline) and open it.
    await startAgain(2);
    await open(secondFile);
    expect(await elementTypes(page)).toEqual([
      "galatsa.shape/shape",
      "galatsa.shape/shape",
    ]);

    // Nothing reached the server after it stopped, and nothing ever went
    // anywhere but the site.
    expect(site.requests.length).toBe(served);
    expect(
      requests.filter(
        (url) => !url.startsWith(`${ORIGIN}/`) && !/^(data|blob):/.test(url),
      ),
    ).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });

  test("the manifest is valid and the page can be installed", async ({
    browser,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "Chromium tells whether a page can be installed",
    );
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(PAGE);
    await editorReady(page);
    await workerReady(page);
    // The page links the manifest of its language.
    await expect(page.locator("link[rel=manifest]")).toHaveAttribute(
      "href",
      "./manifest.en.webmanifest",
    );
    const cdp = await context.newCDPSession(page);
    const manifest = (await cdp.send("Page.getAppManifest")) as {
      url: string;
      errors: { message: string; critical: number }[];
      parsed?: { name?: string; start_url?: string; scope?: string; icons?: unknown[] };
    };
    expect(manifest.url).toBe(`${BASE}manifest.en.webmanifest`);
    expect(manifest.errors).toEqual([]);
    const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as {
      installabilityErrors: { errorId: string }[];
    };
    expect(installabilityErrors).toEqual([]);

    // The manifest of each language, with its icons.
    for (const [lang, name] of [
      ["en", "Galatsa"],
      ["nb", "Galatsa"],
    ] as const) {
      const response = await page.request.get(`${BASE}manifest.${lang}.webmanifest`);
      expect(response.ok()).toBe(true);
      const json = (await response.json()) as {
        name: string;
        lang: string;
        start_url: string;
        scope: string;
        display: string;
        icons: { src: string; sizes: string; type: string; purpose: string }[];
      };
      expect(json).toMatchObject({
        name,
        lang,
        start_url: "./",
        scope: "./",
        display: "standalone",
      });
      for (const icon of json.icons) {
        const image = await page.request.get(new URL(icon.src, BASE).href);
        expect(image.ok(), icon.src).toBe(true);
        expect(image.headers()["content-type"]).toBe(icon.type);
      }
      expect(
        json.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable"),
      ).toBe(true);
    }

    // In Norwegian, the page links the Norwegian manifest.
    await page.goto(`${BASE}?lang=nb`);
    await editorReady(page);
    await expect(page.locator("link[rel=manifest]")).toHaveAttribute(
      "href",
      "./manifest.nb.webmanifest",
    );
    await context.close();
  });

  test("a new version is announced, and taken into use only when the user says so", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(PAGE);
    await editorReady(page);
    const before = await workerReady(page);
    expect(before).toHaveLength(1);

    // Work that is stored in the browser, not saved to a file.
    await drawRectangle(page, 200, 200);
    await expect.poll(() => elementTypes(page)).toEqual(["galatsa.shape/shape"]);
    await expect(page.locator(".galatsa-save-status")).toHaveText(/Saved/);

    // A new version is published, and the page finds it.
    site.root = next;
    await page.evaluate(() => {
      (window as unknown as Dev).galatsaMark = "the first page";
    });
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration!.update();
    });
    const notice = page.locator(".galatsa-update");
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice).toContainText("A new version of Galatsa is ready.");

    // Nothing changes by itself: the same page, the old version.
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as Dev).galatsaMark)).toBe(
      "the first page",
    );
    await expect(page.locator('meta[name="galatsa-e2e-version"]')).toHaveCount(0);

    // "Update now": the work is stored, the new version takes over, the page
    // starts again.
    await notice.getByRole("button", { name: "Update now" }).click();
    await page.waitForFunction(
      () => (window as unknown as Dev).galatsaMark === undefined,
      null,
      {
        timeout: 30_000,
      },
    );
    await editorReady(page);
    await expect(page.locator('meta[name="galatsa-e2e-version"]')).toHaveAttribute(
      "content",
      "next",
    );
    // The presentation that was open is open again, with its work, and
    // nothing is offered for recovery.
    expect(await elementTypes(page)).toEqual(["galatsa.shape/shape"]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".galatsa-update")).toBeHidden();

    // The new version's files are kept, and the old version's too, for
    // pages that still run it.
    const after = await workerReady(page);
    expect(after).toHaveLength(2);
    expect(after).toEqual(expect.arrayContaining(before));
    expect(errors).toEqual([]);
    await context.close();
  });
});
