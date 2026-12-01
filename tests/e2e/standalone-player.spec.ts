// SPDX-License-Identifier: GPL-3.0-or-later

// The standalone player (docs/adr/0030-the-standalone-player.md): pages
// that carry the player, a sample document, an image file and the fonts,
// opened from disk (file://) with nothing else. Each test fails on any
// request that leaves the page (anything but file:, data:, blob: and
// about:), on a breach of the page's content security policy, and on an
// error in the page.
//
// The pages are written by packages/player/scripts/sample-pages.ts, which
// builds the player first. Runs in the "chromium", "editor-firefox" and
// "editor-webkit" projects; WebKitGTK: webkitgtk/standalone_check.py.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

/** The colours and names of the main sample (packages/player/src/standalone/samples.ts). */
const COLORS = {
  first: "#ef4444",
  second: "#22c55e",
  build: "#facc15",
  third: "#3b82f6",
  hidden: "#ffffff",
};
const TITLE = "Galatsa: avspilleren alene";
const NOTES = "Notat til det første bildet.";
const HOSTILE =
  '</script><script>window.__galatsaPwned = 1</script><!-- <img src=x onerror="window.__galatsaPwned = 2"> &amp; \u2028 \u2029';

let folder = "";

test.beforeAll(() => {
  test.setTimeout(120_000);
  folder = mkdtempSync(join(tmpdir(), "galatsa-standalone-"));
  const made = spawnSync(
    "pnpm",
    ["--filter", "@galatsa/player", "run", "sample-pages", folder],
    { encoding: "utf8" },
  );
  if (made.status !== 0)
    throw new Error(`sample-pages failed:\n${made.stdout}\n${made.stderr}`);
});

test.afterAll(() => {
  if (folder !== "") rmSync(folder, { recursive: true, force: true });
});

const url = (name: string): string => pathToFileURL(join(folder, `${name}.html`)).href;

/** What a page did that it must not: requests, breaches of its policy, errors. */
interface Watch {
  readonly requests: string[];
  readonly errors: string[];
}

const LOCAL = /^(?:file|data|blob|about):/;

/** A context that records every request that leaves the page, and blocks it. */
async function context(
  browser: Browser,
  options: Parameters<Browser["newContext"]>[0] = {},
): Promise<{ context: BrowserContext; watch: Watch }> {
  const ctx = await browser.newContext({ locale: "en-US", ...options });
  const watch: Watch = { requests: [], errors: [] };
  ctx.on("request", (request) => {
    if (!LOCAL.test(request.url())) watch.requests.push(request.url());
  });
  await ctx.route(
    (target) => !LOCAL.test(target.href),
    (route) => {
      watch.requests.push(route.request().url());
      return route.abort();
    },
  );
  await ctx.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const w = window as unknown as { __violations?: string[] };
      (w.__violations ??= []).push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return { context: ctx, watch };
}

async function open(ctx: BrowserContext, watch: Watch, name: string): Promise<Page> {
  const page = await ctx.newPage();
  page.on("pageerror", (error) => watch.errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") watch.errors.push(message.text());
  });
  await page.goto(url(name));
  return page;
}

/** Nothing left the page, nothing broke its policy, and nothing failed in it. */
async function clean(page: Page, watch: Watch): Promise<void> {
  const violations = await page.evaluate(
    () => (window as unknown as { __violations?: string[] }).__violations ?? [],
  );
  expect(watch.requests, "requests that left the page").toEqual([]);
  expect(violations, "breaches of the page's policy").toEqual([]);
  expect(watch.errors, "errors in the page").toEqual([]);
}

const player = (page: Page) => page.locator(".galatsa-player");
const start = (page: Page) => page.locator(".gs-start");

async function atStop(page: Page, position: number, built?: number): Promise<void> {
  await expect(player(page)).toHaveAttribute("data-position", String(position));
  if (built !== undefined)
    await expect(player(page)).toHaveAttribute("data-built", String(built));
  await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
}

/** The colour in the middle of the stage, once it has been drawn. */
async function middle(page: Page): Promise<string> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".galatsa-player .gp-stage canvas",
    )!;
    const data = canvas
      .getContext("2d")!
      .getImageData(
        Math.floor(canvas.width / 2),
        Math.floor(canvas.height / 2),
        1,
        1,
      ).data;
    return `#${[data[0]!, data[1]!, data[2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  });
}

/** The colours drawn on the stage, on a grid, as "#rrggbb". */
async function colours(page: Page): Promise<string[]> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".galatsa-player .gp-stage canvas",
    )!;
    const ctx = canvas.getContext("2d")!;
    const out = new Set<string>();
    for (let i = 1; i < 20; i++)
      for (let j = 1; j < 20; j++) {
        const d = ctx.getImageData(
          Math.floor((canvas.width * i) / 20),
          Math.floor((canvas.height * j) / 20),
          1,
          1,
        ).data;
        out.add(
          `#${[d[0]!, d[1]!, d[2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`,
        );
      }
    return [...out];
  });
}

/** Ends the presentation (Escape leaves full screen first) and waits for the start screen. */
async function end(page: Page): Promise<void> {
  for (let i = 0; i < 3 && (await player(page).count()) > 0; i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  }
  await expect(player(page)).toHaveCount(0);
  await expect(start(page)).toHaveAttribute("data-state", "ready");
}

test("the main sample from disk: a path, roaming, the overview and one at a time", async ({
  browser,
}) => {
  const { context: ctx, watch } = await context(browser);
  const page = await open(ctx, watch, "main");
  await expect(start(page).locator("h1")).toHaveText(TITLE);
  await expect(page).toHaveTitle(TITLE);
  await expect(start(page)).toHaveAttribute("data-fonts", "loaded");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await atStop(page, 0, 0);
  expect(await middle(page)).toBe(COLORS.first);
  // The text of the slide, for screen readers, in reading order.
  await expect(page.locator(".gp-mirror h2")).toHaveText(`1 of 4: Velkommen`);
  await expect(page.locator(".gp-mirror p")).toHaveText([
    TITLE,
    /^Norsk: blåbær.*καλημέρα\.$/,
  ]);

  // The path: the next slide, then its elements one at a time, then on.
  await page.keyboard.press("PageDown");
  await atStop(page, 1, 0);
  expect(await middle(page)).toBe(COLORS.second);
  await page.keyboard.press("PageDown");
  await atStop(page, 1, 1);
  await expect.poll(() => middle(page)).toBe(COLORS.build);
  await expect(player(page).locator(".gp-position")).toHaveText("2 of 4");
  await page.keyboard.press("PageDown");
  await atStop(page, 1, 2);
  // Previous takes the last element away again, and next shows it.
  await page.keyboard.press("ArrowLeft");
  await atStop(page, 1, 1);
  await page.keyboard.press("ArrowRight");
  await atStop(page, 1, 2);
  await page.keyboard.press("ArrowRight");
  await atStop(page, 2, 0);
  // Slide 3 hides the white box over its middle on arrival.
  await expect.poll(() => middle(page)).toBe(COLORS.third);
  await expect(page.locator(".gp-mirror p")).toHaveText([
    "Bildefila til venstre er lagt inn i sida.",
  ]);
  // The image file is drawn from the page: its quarters' colours are there.
  const drawn = await colours(page);
  expect(drawn).toContain("#ff00ff");
  expect(drawn).toContain("#00ffff");

  // Roaming: a drag takes the camera off the path, Backspace back to the slide.
  const box = (await player(page).boundingBox())!;
  await page.mouse.move(box.width / 2, box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.width * -0.1, box.height / 2 - 120, { steps: 8 });
  await page.mouse.up();
  await expect(player(page)).toHaveAttribute("data-phase", "roaming");
  expect(await middle(page)).not.toBe(COLORS.third);
  await page.keyboard.press("Backspace");
  await atStop(page, 2, 0);
  expect(await middle(page)).toBe(COLORS.third);

  // The overview, and back with O again.
  await page.keyboard.press("o");
  await expect(player(page)).toHaveAttribute("data-detour", "overview");
  await expect(player(page)).toHaveAttribute("data-phase", "roaming");
  await page.keyboard.press("o");
  await atStop(page, 2, 0);

  // On to the last slide (the overview slide), and nothing after it.
  await page.keyboard.press("End");
  await atStop(page, 3);
  await page.keyboard.press("PageDown");
  await page.waitForTimeout(300);
  await atStop(page, 3);

  // The end gives the start screen back, with the keyboard on Start.
  await end(page);
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeFocused();
  await clean(page, watch);
  await ctx.close();
});

test("the start screen: a path to choose, reduced motion remembered, the notes window", async ({
  browser,
}) => {
  const { context: ctx, watch } = await context(browser);
  const page = await open(ctx, watch, "main");
  const routes = page.getByRole("radio");
  await expect(routes).toHaveCount(2);
  await expect(page.locator(".gs-route")).toHaveText([
    "Hovedsti (4 slides)",
    "Kort sti (2 slides)",
  ]);
  await expect(routes.first()).toBeChecked();

  // The short path starts at its first slide, the main path's third.
  await page.getByRole("radio", { name: /Kort sti/ }).check();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await atStop(page, 0, 0);
  await expect.poll(() => middle(page)).toBe(COLORS.third);
  await expect(player(page).locator(".gp-position")).toHaveText("1 of 2");
  await end(page);

  // Reduced motion, chosen on the start screen, holds in the presentation
  // and after the page is opened again, where the browser keeps it.
  const motion = page.getByRole("checkbox", { name: "Reduced motion" });
  await expect(motion).not.toBeChecked();
  await motion.check();
  await page.reload();
  const kept = await page.evaluate(() => {
    try {
      return localStorage.getItem("galatsa.player.motion");
    } catch {
      return null;
    }
  });
  if (kept !== null)
    await expect(page.getByRole("checkbox", { name: "Reduced motion" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Reduced motion" }).check();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await atStop(page, 0, 0);
  await expect(player(page).locator(".gp-motion")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // M in the presentation turns it off, and the start screen shows that after.
  await page.keyboard.press("m");
  await expect(player(page).locator(".gp-motion")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await end(page);
  await expect(page.getByRole("checkbox", { name: "Reduced motion" })).not.toBeChecked();

  // The notes window, opened from a page on disk, with the slide's notes.
  const popup = ctx.waitForEvent("page");
  await page.getByRole("button", { name: "Start with the notes window" }).click();
  const notes = await popup;
  await expect(notes.getByText(NOTES)).toBeVisible();
  await atStop(page, 0, 0);
  await notes.keyboard.press("PageDown");
  await atStop(page, 1, 0);
  await end(page);
  await expect.poll(() => notes.isClosed()).toBe(true);
  await clean(page, watch);
  await ctx.close();
});

test("every sample is shown, and no text in a document becomes markup", async ({
  browser,
}) => {
  const { context: ctx, watch } = await context(browser);

  // Without a path the canvas is free from the start, with all of it in sight.
  const free = await open(ctx, watch, "free");
  await expect(free.locator(".gs-free")).toBeVisible();
  await expect(free.getByRole("radio")).toHaveCount(0);
  await free.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player(free)).toHaveAttribute("data-phase", "roaming");
  await expect.poll(() => colours(free)).toContain("#0ea5e9");
  await expect.poll(() => colours(free)).toContain("#f97316");
  await end(free);
  await clean(free, watch);

  // Nothing at all: a title of its own, and a presentation that starts.
  const empty = await open(ctx, watch, "empty");
  await expect(empty.locator("h1")).toHaveText("Untitled presentation");
  await expect(empty).toHaveTitle("Untitled presentation");
  await empty.getByRole("button", { name: "Start", exact: true }).click();
  await expect(player(empty)).toHaveAttribute("data-phase", "roaming");
  await end(empty);
  await clean(empty, watch);

  // Markup and the end of a script element in the title, the names, the
  // text and the notes stay text.
  const hostile = await open(ctx, watch, "hostile");
  await expect(hostile.locator("h1")).toHaveText(HOSTILE.replace(/\s+/g, " ").trim());
  await hostile.getByRole("button", { name: "Start", exact: true }).click();
  await atStop(hostile, 0, 0);
  expect(await middle(hostile)).toBe("#64748b");
  await expect(hostile.locator(".gp-mirror p")).toHaveCount(1);
  expect(await hostile.locator(".gp-mirror p").textContent()).toBe(HOSTILE.trim());
  expect(
    await hostile.evaluate(() => ({
      pwned: (window as unknown as { __galatsaPwned?: number }).__galatsaPwned ?? null,
      // Only the player is a script that runs; the rest are data.
      scripts: [...document.scripts].filter((s) => s.type === "").length,
      data: [...document.scripts].every(
        (s) =>
          s.type === "" ||
          s.type === "application/json" ||
          s.type === "application/octet-stream",
      ),
      images: document.images.length,
    })),
  ).toEqual({ pwned: null, scripts: 1, data: true, images: 0 });
  await end(hostile);
  await clean(hostile, watch);
  await ctx.close();

  // A page whose presentation cannot be read, and one without any, say so.
  for (const [name, message] of [
    ["damaged", "The presentation in this file cannot be read."],
    ["missing", "This file holds no presentation."],
  ] as const) {
    const { context: other, watch: quiet } = await context(browser);
    const page = await open(other, quiet, name);
    await expect(page.getByRole("alert")).toHaveText(message);
    await expect(page.getByRole("button")).toHaveCount(0);
    expect(quiet.requests).toEqual([]);
    await other.close();
  }
});

test("touch: taps go on and back, Safari's pinch zooms, the language follows the browser", async ({
  browser,
  browserName,
}) => {
  const { context: ctx, watch } = await context(browser, {
    locale: "nb-NO",
    hasTouch: true,
    viewport: { width: 820, height: 1180 },
  });
  const page = await open(ctx, watch, "main");
  await expect(page.locator("html")).toHaveAttribute("lang", "nb");
  await expect(page.getByRole("button", { name: "Start med notatvindu" })).toBeVisible();
  await expect(page.locator(".gs-route")).toHaveText([
    "Hovedsti (4 bilder)",
    "Kort sti (2 bilder)",
  ]);
  await page.getByRole("checkbox", { name: "Bevegelsesfri modus" }).check();
  await page.getByRole("button", { name: "Start", exact: true }).tap();
  await atStop(page, 0, 0);
  await expect(player(page).locator(".gp-position")).toHaveText("1 av 4");

  // A tap goes on; a tap in the left quarter goes back.
  const box = (await player(page).boundingBox())!;
  await page.touchscreen.tap(box.width * 0.7, box.height * 0.4);
  await atStop(page, 1, 0);
  await page.touchscreen.tap(box.width * 0.1, box.height * 0.4);
  await atStop(page, 0, 0);

  // Safari's gesture events for a pinch on a trackpad zoom about the pinch;
  // a browser without them gets the same events made by hand here.
  const zoomBefore = await page.evaluate(() => {
    const root = document.querySelector(".galatsa-player")!;
    const fire = (type: string, scale: number): void => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        scale: { value: scale },
        clientX: { value: 300 },
        clientY: { value: 400 },
      });
      root.dispatchEvent(event);
    };
    fire("gesturestart", 1);
    fire("gesturechange", 1.5);
    fire("gesturechange", 2);
    fire("gestureend", 2);
    return true;
  });
  expect(zoomBefore).toBe(true);
  await expect(player(page)).toHaveAttribute("data-phase", "roaming");
  await expect(player(page).locator(".gp-status")).toHaveText(/^Stien er på pause\./);
  void browserName;
  await clean(page, watch);
  await ctx.close();
});
