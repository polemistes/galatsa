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
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { OFFLINE_PORT } from "./playwright.config.ts";
import { presentationReady } from "./start-page";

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
/** The map data that the new version has otherwise. */
const CHANGED = "ferries-50m.0123456789ab.gmd";

/** The site's server: serves `root` under /galatsa/, as GitHub Pages does. */
class Site {
  root = first;
  requests: string[] = [];
  /**
   * GitHub Pages lets browsers keep files for ten minutes. The test without a
   * network sends "no-store", so that nothing can come from the browser's
   * HTTP cache: what the page gets offline, the worker gave it.
   */
  cacheControl = "max-age=600";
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
      res.writeHead(200, {
        "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        "Cache-Control": this.cacheControl,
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
  // One file of the map data has changed, and so has its name.
  const [old] = readdirSync(join(next, "maps")).filter((name) =>
    name.startsWith("ferries-50m."),
  );
  renameSync(join(next, "maps", old!), join(next, "maps", CHANGED));
  for (const file of [
    worker,
    ...readdirSync(join(next, "assets"))
      .filter((name) => name.endsWith(".js"))
      .map((name) => join(next, "assets", name)),
  ]) {
    const text = readFileSync(file, "utf8");
    if (text.includes(old!)) writeFileSync(file, text.replaceAll(old!, CHANGED));
  }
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

interface DevApp {
  galatsaDev: {
    ready: Promise<{
      state: {
        document: {
          session: { slot: string };
          close(): Promise<string>;
        } | null;
      };
    }>;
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

/**
 * Waits until the editor shows a presentation; from the start page (the
 * store has presentations), a new one.
 */
async function editorReady(page: Page): Promise<void> {
  await presentationReady(page);
  await expect(page.locator(".galatsa-canvas")).toBeVisible();
}

/**
 * Waits until the site's service worker (sw.js) is active and has kept the
 * program's files; returns the names of the site's version caches. Fails if
 * there is no worker.
 */
async function workerReady(page: Page): Promise<string[]> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return registration?.active?.scriptURL ?? null;
        }),
      { timeout: 30_000 },
    )
    .toBe(`${BASE}sw.js`);
  const prefix = `galatsa:${BASE}:v-`;
  return page.evaluate(
    async (start) => (await caches.keys()).filter((name) => name.startsWith(start)),
    prefix,
  );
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

type Box = { x: number; y: number; width: number; height: number } | null;

/** True if two boxes on the page overlap. */
function overlap(a: Box, b: Box): boolean {
  if (a === null || b === null) return false;
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** The open presentation's stored slot, or null while none is open. */
async function openSlot(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const app = await (window as unknown as DevApp).galatsaDev.ready;
    return app.state.document?.session.slot ?? null;
  });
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

  /** The map data the page and its worker asked the server for: the files' names, without their checksums. */
  const mapData = (): string[] =>
    site.requests
      .filter((path) => path.endsWith(".gmd"))
      .map((path) => path.replace(/^.*\/([^/.]+)\.[^/]+$/, "$1"));
  const isFine = (name: string): boolean => /-(10m|60s)\b/.test(name);
  const isCoarser = "The map is drawn with coarser lines";

  /** Whether every map has what is made for the view it shows, and how many are made of coarse data. */
  const mapsOf = (page: Page): Promise<{ done: boolean; coarse: number }> =>
    page.evaluate(() => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      type Made = { for: string; coarse?: true } | undefined;
      const maps = [...editor.live.ids()]
        .filter((id) => !editor.live.isGone(id))
        .map((id) => editor.scene.element(id) as { type: string; data?: unknown })
        .filter(({ type }) => type === "galatsa.map/map")
        .map(
          ({ data }) => data as Record<"cut" | "relief", Made> & { view: { id: string } },
        );
      return {
        done:
          maps.length > 0 &&
          maps.every(
            ({ cut, relief, view }) => cut?.for === view.id && relief?.for === view.id,
          ),
        coarse: maps.filter(({ cut, relief }) => cut?.coarse || relief?.coarse).length,
      };
    });

  /** Insert, Map, the name of a place, Enter; `before` looks at the panel first. */
  const makeMap = async (
    page: Page,
    place: string,
    before?: (panel: Locator) => Promise<void>,
  ): Promise<void> => {
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Map" }).click();
    const panel = page.getByRole("region", { name: "What the map shows" });
    await expect(panel).toBeVisible();
    await before?.(panel);
    await page.keyboard.type(place);
    await page.keyboard.press("Enter");
    await expect(panel).toBeHidden();
    await expect
      .poll(async () => (await mapsOf(page)).done, { timeout: 60_000 })
      .toBe(true);
  };

  test("after one visit, a map is made with the network off, of the coarser data that came with it", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const context = await browser.newContext();
    const requests = collectRequests(context);
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(PAGE);
    await editorReady(page);
    await workerReady(page);
    // The finer map data and heights did not come with the visit, the coarse did.
    expect(mapData()).toEqual(
      expect.arrayContaining(["land-50m", "names-50m", "forest-50m", "heights-240s"]),
    );
    expect(mapData().filter(isFine)).toEqual([]);

    await context.setOffline(true);
    await site.stop();
    await page.reload();
    await editorReady(page);
    // The user is told why the lines will be coarse before a place is chosen,
    // and when the map is there.
    await makeMap(page, "Caucasus", (panel) =>
      expect(panel.getByText(/drawn with coarser lines\. You are offline/)).toBeVisible(),
    );
    await expect(page.getByText(isCoarser)).toBeVisible();
    expect((await mapsOf(page)).coarse).toBe(1);

    // With the network back, the map gets the finer data when the user asks, of
    // its own part of the world and not of the rest.
    await site.start();
    await context.setOffline(false);
    site.requests.length = 0;
    await page.getByRole("button", { name: "Get finer map data" }).click();
    await expect
      .poll(() => mapsOf(page), { timeout: 60_000 })
      .toEqual({
        done: true,
        coarse: 0,
      });
    await expect(page.getByRole("button", { name: "Get finer map data" })).toBeHidden();
    expect(mapData()).toContain("land-10m");
    expect(mapData().filter((name) => name.startsWith("forest-10m")).length).toBeLessThan(
      5,
    );
    // Nothing that came with the first visit is fetched again.
    expect(mapData().every(isFine)).toBe(true);

    // What a map has used is kept for the next time without.
    await context.setOffline(true);
    await site.stop();
    await page.reload();
    // What was made is not saved as a file, and is offered first.
    const offer = page.getByRole("dialog", { name: "Unsaved work" });
    await expect(offer).toBeVisible({ timeout: 90_000 });
    await offer.getByRole("button", { name: "Not now" }).click();
    await editorReady(page);
    await makeMap(page, "Caucasus");
    expect((await mapsOf(page)).coarse).toBe(0);
    await expect(page.getByText(isCoarser)).toBeHidden();
    // The other side of the globe has not been seen.
    await makeMap(page, "New Zealand");
    await expect(page.getByText(isCoarser)).toBeVisible();
    expect((await mapsOf(page)).coarse).toBe(1);
    // The page's own pictures, the relief among them, have addresses of its own.
    const outside = requests.filter(
      (url) => !url.replace("blob:", "").startsWith(ORIGIN),
    );
    expect(outside).toEqual([]);
    // The browser tells of the files that could not be fetched.
    expect(errors.filter((error) => !/Failed to load|fetch|ERR_/i.test(error))).toEqual(
      [],
    );
    await context.close();
  });

  test("all of the map data is kept when the user asks, and any map is then made with the network off", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(PAGE);
    await editorReady(page);
    await workerReady(page);
    await page.getByRole("button", { name: "Settings" }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    const maps = settings.getByRole("group", { name: "Map data" });
    await expect(maps).toContainText("you can fetch all of it now");
    await expect(maps).not.toContainText("here already");
    // Who made the map data is told from here too.
    await settings.getByRole("button", { name: "About Galatsa" }).click();
    const about = page.getByRole("dialog", { name: "About Galatsa" });
    for (const source of ["Natural Earth", "Wikidata", "MODIS", "ETOPO 2022"])
      await expect(about.getByRole("link", { name: source })).toBeVisible();
    await about.getByRole("button", { name: "Close" }).click();
    await expect(settings).toBeVisible();

    site.requests.length = 0;
    await maps.getByRole("button", { name: "Keep all map data on this machine" }).click();
    await expect(maps).toContainText("All map data is on this machine", {
      timeout: 120_000,
    });
    // Each file once, and nothing that was here.
    expect(new Set(mapData()).size).toBe(mapData().length);
    expect(mapData().every(isFine)).toBe(true);
    await settings.getByRole("button", { name: "Close" }).click();

    await context.setOffline(true);
    await site.stop();
    await page.reload();
    await editorReady(page);
    await makeMap(page, "New Zealand");
    await makeMap(page, "Norway");
    expect((await mapsOf(page)).coarse).toBe(0);
    await expect(page.getByText(isCoarser)).toBeHidden();

    // Taken away, as when the browser needs the room: a map is coarser again,
    // and fine again with the network, with no word of an error.
    await page.getByRole("button", { name: "Settings" }).click();
    await maps.getByRole("button", { name: "Remove" }).click();
    await expect(maps.getByRole("button", { name: "Remove" })).toBeHidden();
    await expect(maps).not.toContainText("here already");
    await settings.getByRole("button", { name: "Close" }).click();
    await page.reload();
    const offer = page.getByRole("dialog", { name: "Unsaved work" });
    await expect(offer).toBeVisible({ timeout: 90_000 });
    await offer.getByRole("button", { name: "Not now" }).click();
    await editorReady(page);
    await makeMap(page, "Norway");
    expect((await mapsOf(page)).coarse).toBe(1);
    await site.start();
    await context.setOffline(false);
    await page.getByRole("button", { name: "Get finer map data" }).click();
    await expect
      .poll(async () => (await mapsOf(page)).coarse, { timeout: 60_000 })
      .toBe(0);
    await context.close();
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

    // Nothing from the browser's HTTP cache (see Site.cacheControl).
    await site.stop();
    site.cacheControl = "no-store";
    await site.start();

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

    // The browser is offline; the server stays and counts what reaches it.
    await context.setOffline(true);
    const served = site.requests.length;
    const responses: { url: string; fromWorker: boolean }[] = [];
    page.on("response", (response) =>
      responses.push({ url: response.url(), fromWorker: response.fromServiceWorker() }),
    );

    await startAgain(1);
    expect(await elementTypes(page)).toEqual([]);
    await expect(page).toHaveTitle("Galatsa");
    // The page is in the worker's hands, and (Chromium tells) everything it
    // loaded came from the worker.
    expect(
      await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null),
    ).toBe(`${BASE}sw.js`);
    if (chromium) {
      const own = responses.filter((r) => r.url.startsWith(BASE));
      expect(own.length).toBeGreaterThan(5);
      expect(own.filter((r) => !r.fromWorker)).toEqual([]);
    }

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
    else await expect(saveButton).toHaveAttribute("title", /^Save as a file…/);
    const secondFile = await save();
    if (chromium)
      expect(
        await page.evaluate(() => (window as unknown as Dev).galatsaPicks?.saves),
      ).toBe(0);

    // Nothing the page asked for reached the server while the browser was
    // offline. (Playwright's offline switch in Firefox lets through the
    // browser's own check for a new worker, sw.js, which the browser makes
    // past every worker; it is not the program's.)
    expect(
      site.requests.slice(served).filter((path) => path !== "/galatsa/sw.js"),
    ).toEqual([]);

    // The file has both: start again, now with the server gone too, and open it.
    await site.stop();
    await startAgain(2);
    await open(secondFile);
    expect(await elementTypes(page)).toEqual([
      "galatsa.shape/shape",
      "galatsa.shape/shape",
    ]);

    // Nothing ever went anywhere but the site.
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
    site.requests.length = 0;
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
    // It covers neither the zoom controls nor the navigation switch.
    expect(
      overlap(
        await notice.boundingBox(),
        await page.locator(".galatsa-zoom").boundingBox(),
      ),
    ).toBe(false);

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
    // It was opened again, so it is no longer noted.
    expect(await page.evaluate(() => localStorage.getItem("galatsa.reopen"))).toBeNull();

    // The new version's files are kept, and the old version's too, for
    // pages that still run it.
    const after = await workerReady(page);
    expect(after).toHaveLength(2);
    expect(after).toEqual(expect.arrayContaining(before));
    // Of the map data only what had changed was fetched, though all of the
    // program was.
    expect(site.requests.filter((path) => path.endsWith(".js")).length).toBeGreaterThan(
      1,
    );
    expect(site.requests.filter((path) => path.endsWith(".gmd"))).toEqual([
      `/galatsa/maps/${CHANGED}`,
    ]);
    expect(errors).toEqual([]);
    await context.close();
  });

  test("a presentation noted before an update opens at the next start, also in a new tab, or is offered", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const context = await browser.newContext();
    const first = await context.newPage();
    await first.goto(PAGE);
    await editorReady(first);
    await workerReady(first);

    // Two presentations, each with a rectangle: one closed as an update
    // closes it and noted, the other left by a tab that stopped (it is
    // offered for recovery).
    await drawRectangle(first, 200, 200);
    await expect(first.locator(".galatsa-save-status")).toHaveText(/Saved/);
    const noted = await openSlot(first);
    await first.evaluate(async () => {
      const app = await (window as unknown as DevApp).galatsaDev.ready;
      const slot = app.state.document!.session.slot;
      localStorage.setItem("galatsa.reopen", JSON.stringify([slot]));
      await app.state.document!.close();
    });
    // The tab goes before the new version takes over.
    await first.close({ runBeforeUnload: false });

    // A new tab opens it, and the note is gone.
    const second = await context.newPage();
    const errors = collectErrors(second);
    await second.goto(PAGE);
    await editorReady(second);
    expect(await openSlot(second)).toBe(noted);
    expect(await elementTypes(second)).toEqual(["galatsa.shape/shape"]);
    expect(
      await second.evaluate(() => localStorage.getItem("galatsa.reopen")),
    ).toBeNull();

    // Now work that stopped (offered for recovery) and a noted presentation:
    // the start offers the recovery first; the noted one is offered after.
    await second.evaluate(async () => {
      const app = await (window as unknown as DevApp).galatsaDev.ready;
      await app.state.document!.close();
    });
    const third = await context.newPage();
    await third.goto(PAGE);
    await editorReady(third);
    await drawRectangle(third, 300, 300);
    await expect(third.locator(".galatsa-save-status")).toHaveText(/Saved/);
    const stopped = await openSlot(third);
    expect(stopped).not.toBe(noted);
    await third.evaluate(
      (slot) => localStorage.setItem("galatsa.reopen", JSON.stringify([slot])),
      noted,
    );
    await third.close({ runBeforeUnload: false });
    await second.close({ runBeforeUnload: false });

    const fourth = await context.newPage();
    await fourth.goto(PAGE);
    const offer = fourth.getByRole("dialog", { name: "Unsaved work" });
    await expect(offer).toBeVisible({ timeout: 90_000 });
    await offer.getByRole("button", { name: "Restore" }).click();
    await editorReady(fourth);
    expect(await openSlot(fourth)).toBe(stopped);
    const reopen = fourth.locator(".galatsa-reopen");
    await expect(reopen).toContainText("was open when Galatsa was updated");
    await reopen.getByRole("button", { name: "Open it" }).click();
    await expect.poll(() => openSlot(fourth)).toBe(noted);
    await expect(reopen).toBeHidden();
    expect(
      await fourth.evaluate(() => localStorage.getItem("galatsa.reopen")),
    ).toBeNull();

    // A noted presentation that cannot be opened is said, not passed over.
    await fourth.evaluate(() =>
      localStorage.setItem("galatsa.reopen", JSON.stringify(["no-such-presentation"])),
    );
    await fourth.reload();
    await editorReady(fourth);
    await expect(reopen).toContainText(
      "The presentation that was open before the update could not be opened again.",
    );
    expect(
      await fourth.evaluate(() => localStorage.getItem("galatsa.reopen")),
    ).toBeNull();
    expect(errors).toEqual([]);
    await context.close();
  });

  test("saving to the same file asks first when another window has saved to it", async ({
    browser,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "Chromium saves to the same file (File System Access API)",
    );
    test.setTimeout(180_000);
    const context = await browser.newContext();
    await context.addInitScript(pickersOverPrivateFiles);
    const a = await context.newPage();
    const b = await context.newPage();
    const save = (page: Page) =>
      page
        .getByRole("toolbar", { name: "Toolbar" })
        .locator('button[data-id="editor/save-file"]');
    /** When the file in the private file system last changed. */
    const fileTime = () =>
      a.evaluate(async () => {
        const root =
          (await navigator.storage.getDirectory()) as FileSystemDirectoryHandle & {
            values(): AsyncIterable<FileSystemHandle>;
          };
        for await (const handle of root.values())
          if (handle.kind === "file" && handle.name.endsWith(".galatsa"))
            return (await (handle as FileSystemFileHandle).getFile()).lastModified;
        return null;
      });

    // A saves a presentation as a file; B opens it.
    await a.goto(PAGE);
    await editorReady(a);
    await drawRectangle(a, 200, 200);
    await save(a).click();
    await expect(a.locator(".galatsa-save-status")).toHaveText(/Saved/);
    await b.goto(PAGE);
    await editorReady(b);
    await b.evaluate(() => {
      const dev = window as unknown as Dev;
      dev.galatsaMark = dev.galatsaDev.editor()!.doc;
    });
    await b
      .getByRole("toolbar", { name: "Toolbar" })
      .locator('button[data-id="editor/open-file"]')
      .click();
    await b.waitForFunction(() => {
      const dev = window as unknown as Dev;
      const editor = dev.galatsaDev.editor();
      return editor !== null && editor.doc !== dev.galatsaMark;
    });
    expect(await elementTypes(b)).toEqual(["galatsa.shape/shape"]);

    // A changes it and saves again: its own last save, no question.
    await a.bringToFront();
    await drawRectangle(a, 420, 260);
    await save(a).click();
    await expect(a.locator(".galatsa-save-status")).toHaveText(/Saved/);
    await expect(a.getByRole("dialog")).toHaveCount(0);
    const afterA = await fileTime();

    // B changes it and saves: the file changed since B opened it, so B asks.
    await b.bringToFront();
    await drawRectangle(b, 300, 120);
    await save(b).click();
    const dialog = b.getByRole("dialog", { name: "The file has changed elsewhere" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Don’t save now" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await fileTime()).toBe(afterA);

    // Asked again; this time B overwrites it, knowingly.
    await save(b).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Overwrite the file" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(b.locator(".galatsa-save-status")).toHaveText(/Saved/);
    await expect.poll(fileTime).not.toBe(afterA);
    // B's own last save: the next one asks nothing.
    await drawRectangle(b, 500, 300);
    await save(b).click();
    await expect(b.locator(".galatsa-save-status")).toHaveText(/Saved/);
    await expect(dialog).toHaveCount(0);
    await context.close();
  });
});
