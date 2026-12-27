// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation as one HTML file (docs/adr/0035-html-export.md): made in
// the editor, exported from the export menu, its size shown before Save,
// then opened from the disk (file://) in the same browser with every
// request that leaves the page blocked and counted. It starts once its fonts
// are in, plays the path, roams, shows the overview with the canvas's
// background, and one at a time. A text written to break out of the page
// ("</script>", an <img> with onerror) stays text. A click on a link to a
// slide goes there, and one on a link to a web address opens it in a new
// window (docs/adr/0057). A map is drawn from its data in the file
// (docs/adr/0073). A video shows its still picture, and plays from
// the file when its slide is reached (docs/adr/0064, 0035). A video beside
// the HTML file, in a folder (or a ZIP file where the browser cannot make a
// folder), plays from the file next to the page, and the notes window's
// pictures are drawn. Runs in the "chromium"
// and "editor-firefox" projects (and "editor-webkit" where Playwright's
// WebKit runs).

import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  CREDIT_COLOUR,
  MAP_COLOURS,
  SCALE_COLOUR,
  TERRAIN_COLOURS,
  insertMap,
} from "./map-support.ts";
import { WEB_PORT } from "./playwright.config.ts";
import { sizeCharacters } from "./text-support.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

const COLORS = {
  background: "#0f172a",
  first: "#dc2626",
  second: "#16a34a",
  built: "#facc15",
  sweep: "#db2777",
  front: "#1e293b",
};

const HOSTILE =
  '</script><script>window.__galatsaPwned = 1</script><img src=x onerror="window.__galatsaPwned = 2"> &    ';

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: { selection: { set(ids: string[]): void } };
}

async function withEditor<T, A>(
  page: Page,
  fn: (editor: DevEditor, arg: A) => T,
  arg: A,
): Promise<T> {
  return page.evaluate(
    ([source, a]) => {
      const editor = (
        window as unknown as { galatsaDev: { editor(): DevEditor | null } }
      ).galatsaDev.editor();
      if (editor === null) throw new Error("No editor");
      return (new Function(`return (${source as string})`)() as typeof fn)(
        editor,
        a as A,
      );
    },
    [fn.toString(), arg] as const,
  );
}

/** Runs a command and returns its value; fails the test if it did not run. */
async function run(page: Page, command: string, args: unknown): Promise<unknown> {
  const result = await withEditor(
    page,
    (editor, [c, a]) => {
      const r = editor.run(c as string, a);
      return { ok: r.ok, value: r.value, text: JSON.stringify(r) };
    },
    [command, args] as const,
  );
  expect(result.ok, `${command}: ${result.text}`).toBe(true);
  return result.value;
}

/**
 * Chromium: the save and folder dialogs give a file, or the root, of the
 * origin private file system.
 */
function saveOverPrivateFiles(): void {
  const w = window as unknown as {
    showSaveFilePicker?: unknown;
    showDirectoryPicker?: unknown;
  };
  if (typeof w.showSaveFilePicker === "function")
    w.showSaveFilePicker = async (options: { suggestedName: string }) => {
      const root = await navigator.storage.getDirectory();
      return root.getFileHandle(options.suggestedName, { create: true });
    };
  if (typeof w.showDirectoryPicker === "function")
    w.showDirectoryPicker = async () => navigator.storage.getDirectory();
}

async function openEditor(page: Page, more = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.addInitScript(saveOverPrivateFiles);
  await page.goto(`${URL}${more}`);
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
  return errors;
}

/**
 * Two frames with a slide each, the second showing a yellow box one at a
 * time, a dark background, and texts: bold, italic, Greek, and one that tries
 * to become markup. The background and the first frame are colours of the
 * palette.
 */
async function presentation(page: Page): Promise<void> {
  // The background and the first frame in colours of the palette
  // (docs/adr/0059): the file draws them as its palette has them.
  await run(page, "editor.canvas/set-palette-color", {
    index: 7,
    color: COLORS.background,
  });
  await run(page, "editor.canvas/set-palette-color", { index: 6, color: COLORS.first });
  await run(page, "editor.canvas/set-background", { fill: "palette:7" });
  const frames: string[] = [];
  for (const [i, fill] of ["palette:6", COLORS.second].entries()) {
    const id = (await run(page, "galatsa.basics/frame", {
      rect: { x: i * 2000, y: 0, w: 1600, h: 900 },
      style: "rect",
    })) as string;
    await run(page, "galatsa.basics/set-frame", { ids: [id], key: "fill", value: fill });
    frames.push(id);
  }
  await run(page, "galatsa.text/insert", {
    x: 100,
    y: 600,
    w: 1400,
    scale: 1,
    fontSize: 48,
    bold: true,
    parent: frames[0],
    text: HOSTILE,
  });
  const greeting = (await run(page, "galatsa.text/insert", {
    x: 100,
    y: 100,
    w: 1400,
    scale: 1,
    fontSize: 64,
    italic: true,
    fontFamily: "serif",
    parent: frames[0],
    text: "Blåbærsyltetøy og καλημέρα",
  })) as string;
  // A word half as large again (docs/adr/0070-character-sizes.md).
  await sizeCharacters(page, greeting, 18, 8, 96);
  const box = (await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 500,
    y: 250,
    w: 600,
    h: 400,
    parent: frames[1],
    style: { fill: COLORS.built, stroke: null },
  })) as string;
  // A video beside the box, which the file shows by its still picture
  // and plays when the slide is reached (docs/adr/0064, 0035).
  await insertVideo(page, frames[1]!, VIDEO);
  // A map, whose data goes along in the file (docs/adr/0073), its relief and
  // height bands too (docs/adr/0079), with a name in letters nothing else is
  // written in: which fonts go along cannot be told without that data
  // (docs/adr/0080).
  const map = await insertMap(page, {
    ...MAP,
    parent: frames[1]!,
    terrain: true,
    credit: "© The makers of the map",
  });
  await run(page, "galatsa.map/rename", { id: map, part: "name/c:AAA", text: MAP_NAME });
  await run(page, "galatsa.map/set-layers", {
    ids: [map],
    entries: { "countryNames/size": 3 },
  });
  const added = (await run(page, "galatsa.routes/add-stops-from-elements", {
    ids: frames,
  })) as { stop: string }[];
  // A curved arrow and a front line, one at a time after the box (docs/adr/0076).
  const march = await run(page, "galatsa.shape/insert", {
    kind: "sweep",
    x: 100,
    y: 100,
    w: 1000,
    h: 500,
    parent: frames[1],
    style: { stroke: COLORS.sweep, strokeWidth: 160 },
  });
  const line = await run(page, "galatsa.shape/insert", {
    kind: "front",
    x: 100,
    y: 765,
    w: 1300,
    h: 0,
    parent: frames[1],
    style: { stroke: COLORS.front, strokeWidth: 30 },
    params: {
      nodes: [
        {
          closed: false,
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
          ],
        },
      ],
    },
  });
  await run(page, "galatsa.routes/show-one-at-a-time", { ids: [box, march, line] });
  // Links: to the second slide, and to a web address (docs/adr/0057).
  for (const [y, link] of [
    [LINKS.stop.y, { stop: added[1]!.stop }],
    [LINKS.web.y, { url: "https://example.com/talk" }],
  ] as const) {
    const id = (await run(page, "galatsa.text/insert", {
      x: LINKS.x,
      y,
      w: 1200,
      scale: 1,
      fontSize: LINKS.size,
      parent: frames[0],
      text: "Linked words here",
    })) as string;
    await withEditor(
      page,
      (editor, [elementId, value]) => {
        const doc = (
          editor as unknown as {
            doc: {
              transact(fn: () => void): void;
              getMap(name: string): Map<string, Map<string, unknown>>;
            };
          }
        ).doc;
        const text = (
          doc
            .getMap("elements")
            .get(elementId as string)!
            .get("data") as Map<
            string,
            { length: number; format(i: number, n: number, a: object): void }
          >
        ).get("text")!;
        doc.transact(() =>
          text.format(0, text.length - 1, { link: value, underline: true }),
        );
      },
      [id, link] as const,
    );
  }
  await withEditor(page, (editor) => editor.services.selection.set([]), null);
}

const MAP_NAME = "Країна";

/** Where the video stands in the second frame (1600 by 900). */
const VIDEO = { x: 1200, y: 80, w: 320, h: 180 };

/**
 * Imports the test video (fixtures/media) and puts it at a place in a frame:
 * the import's element, sized to the view, goes, and one of the same asset
 * is inserted where asked.
 */
async function insertVideo(
  page: Page,
  parent: string,
  rect: { x: number; y: number; w: number; h: number },
): Promise<string> {
  const bytes = [
    ...readFileSync(new globalThis.URL("./fixtures/media/clip.webm", import.meta.url)),
  ];
  return page.evaluate(
    async ([b, p, r]) => {
      const editor = (
        window as unknown as {
          galatsaDev: {
            editor(): DevEditor & {
              importing: boolean;
              importFiles(files: File[]): Promise<boolean>;
              live: {
                ids(): Iterable<string>;
                get(id: string): { type: string } | undefined;
              };
              scene: {
                element(id: string): { data: Record<string, unknown> } | undefined;
              };
              doc: { getMap(name: string): { get(key: string): unknown } };
            };
          };
        }
      ).galatsaDev.editor();
      const before = new Set(editor.live.ids());
      await editor.importFiles([
        new File([new Uint8Array(b as number[])], "clip.webm", { type: "video/webm" }),
      ]);
      for (let i = 0; i < 200 && editor.importing; i++)
        await new Promise((done) => setTimeout(done, 50));
      const imported = [...editor.live.ids()].find(
        (i) => !before.has(i) && editor.live.get(i)?.type === "galatsa.media/video",
      );
      if (imported === undefined) throw new Error("No video imported");
      const asset = editor.scene.element(imported)!.data["asset"] as string;
      const placed = editor.run("galatsa.media/insert", {
        kind: "video",
        asset,
        info: editor.doc.getMap("assets").get(asset),
        parent: p,
        ...(r as object),
      });
      if (!placed.ok) throw new Error("No video inserted");
      if (!editor.run("galatsa.basics/delete", { ids: [imported] }).ok)
        throw new Error("Not deleted");
      return placed.value as string;
    },
    [bytes, parent, rect] as const,
  );
}

/**
 * The colours of the stage on a grid of 5 by 5 inside the video of the
 * second frame, shown at rest (the frame fitted to the player's box).
 */
async function videoColours(page: Page): Promise<string[]> {
  const area = (await player(page).boundingBox())!;
  const scale = Math.min(area.width / 1600, area.height / 900);
  const left = (area.width - 1600 * scale) / 2;
  const top = (area.height - 900 * scale) / 2;
  const points: { x: number; y: number }[] = [];
  for (let i = 1; i <= 5; i++)
    for (let j = 1; j <= 5; j++)
      points.push({
        x: left + (VIDEO.x + (VIDEO.w * i) / 6) * scale,
        y: top + (VIDEO.y + (VIDEO.h * j) / 6) * scale,
      });
  return page.evaluate((at) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".galatsa-player .gp-stage canvas",
    )!;
    const k = canvas.width / canvas.getBoundingClientRect().width;
    const ctx = canvas.getContext("2d")!;
    const out = new Set<string>();
    for (const p of at) {
      const d = ctx.getImageData(Math.floor(p.x * k), Math.floor(p.y * k), 1, 1).data;
      out.add(
        `#${[d[0]!, d[1]!, d[2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`,
      );
    }
    return [...out];
  }, points);
}

/**
 * Pictures of the video's place on the screen, some time apart: they differ
 * while it plays and is drawn (its test picture moves). Taken from the
 * screen, since Chromium's stage cannot be read back once a video from a
 * file beside a page on disk is drawn into it.
 */
async function videoMoves(page: Page): Promise<boolean> {
  const area = (await player(page).boundingBox())!;
  const scale = Math.min(area.width / 1600, area.height / 900);
  const clip = {
    x: area.x + (area.width - 1600 * scale) / 2 + VIDEO.x * scale,
    y: area.y + (area.height - 900 * scale) / 2 + VIDEO.y * scale,
    width: VIDEO.w * scale,
    height: VIDEO.h * scale,
  };
  const first = await page.screenshot({ clip });
  await page.waitForTimeout(400);
  return !first.equals(await page.screenshot({ clip }));
}

/** Where the linked texts stand in the first frame (1600 by 900), and their size. */
const LINKS = { x: 100, size: 64, stop: { y: 300 }, web: { y: 420 } };

/**
 * A point of the screen on the start of a linked text of the first frame,
 * shown at rest: the frame fitted to the player's box, in its middle.
 */
async function onLink(
  page: Page,
  which: "stop" | "web",
): Promise<{ x: number; y: number }> {
  const area = (await page.locator(".galatsa-player").boundingBox())!;
  const scale = Math.min(area.width / 1600, area.height / 900);
  const left = area.x + (area.width - 1600 * scale) / 2;
  const top = area.y + (area.height - 900 * scale) / 2;
  return {
    x: left + (LINKS.x + LINKS.size) * scale,
    y: top + (LINKS[which].y + LINKS.size * 0.6) * scale,
  };
}

/** Exports from the menu, checks the size shown, saves, and returns the file. */
async function exportHtml(page: Page, testInfo: TestInfo): Promise<string> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Presentation as an HTML file" }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await expect(box).toBeVisible();
  await box.locator('[data-id="export-file-name"]').fill("Talk");
  await box.getByRole("button", { name: "Export" }).click();
  // The size before saving; the file waits for Save.
  const ready = box.locator('[data-id="export-ready"]');
  await expect(ready).toHaveText(
    /^The file “Talk\.html” is ready \(\d[\d.,]* (kB|MB)\)\.$/,
    {
      timeout: 60_000,
    },
  );
  const path = testInfo.outputPath("Talk.html");
  const inPlace = await page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
  if (inPlace) {
    await box.getByRole("button", { name: "Save …" }).click();
    await expect(page.locator(".galatsa-ui")).toContainText("Exported to “Talk.html”.", {
      timeout: 30_000,
    });
    const bytes = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle("Talk.html")).getFile();
      return [...new Uint8Array(await file.arrayBuffer())];
    });
    writeFileSync(path, Buffer.from(bytes));
  } else {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      box.getByRole("button", { name: "Save …" }).click(),
    ]);
    await download.saveAs(path);
  }
  return path;
}

const LOCAL = /^(?:file|data|blob|about):/;

/** Opens the file from disk with every request that leaves it blocked and noted. */
async function openFile(
  browser: Browser,
  path: string,
): Promise<{ page: Page; requests: string[]; errors: string[] }> {
  const ctx = await browser.newContext({ locale: "en-US" });
  const requests: string[] = [];
  const errors: string[] = [];
  await ctx.route(
    (target) => !LOCAL.test(target.href),
    (route) => {
      requests.push(route.request().url());
      return route.abort();
    },
  );
  await ctx.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const w = window as unknown as { __violations?: string[] };
      (w.__violations ??= []).push(`${event.violatedDirective} ${event.blockedURI}`);
    });
    // Media events do not bubble, but the document can catch them on their way.
    document.addEventListener(
      "timeupdate",
      ({ target }) => {
        if (
          target instanceof HTMLVideoElement &&
          !target.paused &&
          target.currentTime > 0
        )
          (window as unknown as { __played?: boolean }).__played = true;
      },
      true,
    );
  });
  const page = await ctx.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(pathToFileURL(path).href);
  return { page, requests, errors };
}

const player = (page: Page) => page.locator(".galatsa-player");

/**
 * The page's video element: where it plays from, and whether it has played on
 * since the page was opened. Remembered by the page (`openFile`): the clip is
 * two seconds long and is wound back when it has ended, so on a slow machine a
 * look at the element itself may come too late.
 */
const playing = (page: Page) =>
  page.evaluate(() => {
    const video = document.querySelector("video");
    if (video === null) return null;
    return {
      from: video.currentSrc.slice(0, video.currentSrc.indexOf(":") + 1),
      playing: (window as unknown as { __played?: boolean }).__played === true,
    };
  });

async function atStop(page: Page, position: number, built?: number): Promise<void> {
  await expect(player(page)).toHaveAttribute("data-position", String(position));
  if (built !== undefined)
    await expect(player(page)).toHaveAttribute("data-built", String(built));
  await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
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

/** Where the map is in its slide of 1 600 by 900. */
const MAP = { x: 40, y: 450, w: 440, h: 248 };

/** The colours the player shows in the map, each once. */
function mapColours(page: Page): Promise<number[][]> {
  return page.evaluate(({ x, y, w, h }) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".galatsa-player .gp-stage canvas",
    )!;
    const scale = Math.min(canvas.width / 1600, canvas.height / 900);
    const [left, top] = [
      (canvas.width - 1600 * scale) / 2,
      (canvas.height - 900 * scale) / 2,
    ];
    const { data } = canvas
      .getContext("2d")!
      .getImageData(left + x * scale, top + y * scale, w * scale, h * scale);
    const found = new Set<string>();
    for (let i = 0; i < data.length; i += 4) found.add(data.slice(i, i + 3).join());
    return [...found].map((colour) => colour.split(",").map(Number));
  }, MAP);
}
/** How many different browns there are, the colours of mountains. */
const browns = async (page: Page): Promise<number> =>
  (await mapColours(page)).filter(([r, g, b]) => r! > b! + 20 && g! > b!).length;

test("a presentation exported as one HTML file plays from disk without a network", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const editorErrors = await openEditor(page);
  await presentation(page);
  const path = await exportHtml(page, testInfo);
  expect(editorErrors).toEqual([]);

  const html = readFileSync(path, "utf8");
  // The notice, the exception and the source; the policy that forbids requests.
  expect(html).toContain("AdditionRef-Galatsa-Player-exception-1.0");
  expect(html).toContain("https://github.com/polemistes/galatsa");
  expect(html).toContain("default-src &#39;none&#39;");
  // The hostile text never appears as markup in the file.
  expect(html).not.toContain("<script>window.__galatsaPwned");
  expect(html).not.toContain("<img src=x");

  const { page: shown, requests, errors } = await openFile(browser, path);
  const start = shown.locator(".gs-start");
  await expect(start).toHaveAttribute("data-fonts", "loaded", { timeout: 30_000 });
  await shown.getByRole("button", { name: "Start", exact: true }).click();
  await atStop(shown, 0, 0);
  const first = await colours(shown);
  expect(first).toContain(COLORS.first);
  // The texts, for screen readers, as text: the hostile one too.
  await expect(shown.locator(".gp-mirror")).toContainText("Blåbærsyltetøy og καλημέρα");
  await expect(shown.locator(".gp-mirror")).toContainText(
    '</script><script>window.__galatsaPwned = 1</script><img src=x onerror="window.__galatsaPwned = 2">',
  );

  // A click on a link to a web address opens it in a new window, and the
  // presentation stays; a click on a link to the second slide goes there.
  const web = await onLink(shown, "web");
  await shown.mouse.click(web.x, web.y);
  await expect.poll(() => requests).toContain("https://example.com/talk");
  expect(requests).toHaveLength(1);
  requests.length = 0;
  await atStop(shown, 0, 0);
  const toSlide = await onLink(shown, "stop");
  await shown.mouse.click(toSlide.x, toSlide.y);
  await atStop(shown, 1, 0);
  await expect.poll(() => colours(shown)).toContain(COLORS.second);
  expect(await colours(shown)).not.toContain(COLORS.built);
  // The plain, but for what is left of a flat relief in its reduced version: a
  // browser may give nothing a number or two.
  const numbers = (colour: string) =>
    [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  const plain = numbers(TERRAIN_COLOURS.plain.colour);
  const offPlain = async () =>
    Math.min(
      ...(await colours(shown)).map((colour) =>
        Math.max(...numbers(colour).map((value, i) => Math.abs(value - plain[i]!))),
      ),
    );
  await expect.poll(offPlain).toBeLessThanOrEqual(3);
  expect(await colours(shown)).toContain(MAP_COLOURS.sea.colour);
  // The names on the map are in the program's own bold letters, Cyrillic too.
  await expect
    .poll(() =>
      shown.evaluate(() =>
        [...document.fonts].flatMap(({ family, weight, unicodeRange, status }) =>
          family.includes("Noto Sans") &&
          weight === "700" &&
          /U\+0?40/i.test(unicodeRange)
            ? [status]
            : [],
        ),
      ),
    )
    .toEqual(["loaded"]);
  // The relief: its light and shade give the mountain's five bands many colours.
  await expect.poll(() => browns(shown)).toBeGreaterThan(50);
  // Where the map's data comes from, and its scale (docs/adr/0087): in their colours.
  for (const colour of [CREDIT_COLOUR, SCALE_COLOUR]) {
    const [r, g, b] = numbers(colour);
    await expect
      .poll(async () =>
        Math.min(
          ...(await mapColours(shown)).map((one) =>
            Math.max(...[r!, g!, b!].map((value, i) => Math.abs(value - one[i]!))),
          ),
        ),
      )
      .toBeLessThan(40);
  }
  // The video, a test picture of many colours (not the film strip that
  // stands for a video without a picture), plays from the file itself.
  expect(new Set(await videoColours(shown)).size).toBeGreaterThanOrEqual(6);
  await expect
    .poll(() => playing(shown), { timeout: 15_000 })
    .toEqual({ from: "blob:", playing: true });
  await shown.keyboard.press("PageDown");
  await atStop(shown, 1, 1);
  await expect.poll(() => colours(shown)).toContain(COLORS.built);
  expect(await colours(shown)).not.toContain(COLORS.sweep);
  await shown.keyboard.press("PageDown");
  await atStop(shown, 1, 2);
  await expect.poll(() => colours(shown)).toContain(COLORS.sweep);
  expect(await colours(shown)).not.toContain(COLORS.front);
  await shown.keyboard.press("PageDown");
  await atStop(shown, 1, 3);
  await expect.poll(() => colours(shown)).toContain(COLORS.front);

  // Roaming with a drag, back with Backspace; the overview shows the
  // canvas's background around the frames.
  const area = (await player(shown).boundingBox())!;
  await shown.mouse.move(area.width / 2, area.height / 2);
  await shown.mouse.down();
  await shown.mouse.move(area.width * 0.1, area.height / 2 - 120, { steps: 8 });
  await shown.mouse.up();
  await expect(player(shown)).toHaveAttribute("data-phase", "roaming");
  await shown.keyboard.press("Backspace");
  await atStop(shown, 1);
  await shown.keyboard.press("o");
  await expect(player(shown)).toHaveAttribute("data-detour", "overview");
  await expect.poll(() => colours(shown)).toContain(COLORS.background);

  // Nothing ran that the document wrote, nothing left, nothing failed.
  expect(
    await shown.evaluate(
      () => (window as unknown as { __galatsaPwned?: number }).__galatsaPwned,
    ),
  ).toBeUndefined();
  expect(await shown.locator("img").count()).toBe(0);
  const violations = await shown.evaluate(
    () => (window as unknown as { __violations?: string[] }).__violations ?? [],
  );
  expect(requests, "requests that left the page").toEqual([]);
  expect(violations, "breaches of the page's policy").toEqual([]);
  expect(errors, "errors in the page").toEqual([]);
  await shown.context().close();
});

test("a presentation with its video beside the HTML file, in a folder, plays from disk", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  // Advanced mode, where the choice of where the media go is offered.
  const editorErrors = await openEditor(page, "&mode=advanced");
  const frame = (await run(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 1600, h: 900 },
    style: "rect",
  })) as string;
  await run(page, "galatsa.basics/set-frame", {
    ids: [frame],
    key: "fill",
    value: COLORS.second,
  });
  // Repeated, so that it still plays when it is looked at.
  const video = await insertVideo(page, frame, VIDEO);
  await run(page, "galatsa.media/set", { ids: [video], key: "loop", value: true });
  await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame] });
  await withEditor(page, (editor) => editor.services.selection.set([]), null);

  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Presentation as an HTML file" }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await box.locator('[data-option="media"] select').selectOption({
    label: "Beside the HTML file, in a folder",
  });
  await box.locator('[data-id="export-file-name"]').fill("Talk");
  await box.getByRole("button", { name: "Export" }).click();
  await expect(box.locator('[data-id="export-ready"]')).toHaveText(
    /^The 2 files of “Talk” are ready \(\d[\d.,]* (kB|MB)\)\.$/,
    { timeout: 60_000 },
  );
  // Saved as a new folder where the browser makes one (Chromium), else as
  // a ZIP file; either way laid out on the disk as the user would have it.
  const folder = testInfo.outputPath("Talk");
  mkdirSync(folder, { recursive: true });
  const inFolder = await page.evaluate(
    () =>
      typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      "function",
  );
  let names: string[];
  if (inFolder) {
    await box.getByRole("button", { name: "Save …" }).click();
    await expect(page.locator(".galatsa-ui")).toContainText(
      "Exported 2 files to the folder “Talk”.",
      { timeout: 30_000 },
    );
    const files = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle("Talk");
      const out: [string, number[]][] = [];
      for await (const [name, handle] of (
        dir as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }
      ).entries())
        out.push([
          name,
          [...new Uint8Array(await (await handle.getFile()).arrayBuffer())],
        ]);
      return out;
    });
    for (const [name, bytes] of files)
      writeFileSync(`${folder}/${name}`, Buffer.from(bytes));
    names = files.map(([name]) => name);
  } else {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      box.getByRole("button", { name: "Save …" }).click(),
    ]);
    const zip = testInfo.outputPath("Talk.zip");
    await download.saveAs(zip);
    const files = unzip(readFileSync(zip));
    for (const [name, bytes] of files) writeFileSync(`${folder}/${name}`, bytes);
    names = [...files.keys()];
  }
  expect(editorErrors).toEqual([]);
  const film = names.find((name) => name.endsWith(".webm"));
  expect(names.sort()).toEqual(["Talk.html", film].sort());
  expect(film).toMatch(/^sha256-[0-9a-f]{64}\.webm$/);
  // The page holds the video's name, not the video.
  expect(readFileSync(`${folder}/Talk.html`).length).toBeLessThan(
    readFileSync(`${folder}/${film}`).length + 4_000_000,
  );
  expect(readFileSync(`${folder}/Talk.html`, "utf8")).toContain(`"file":"${film}"`);

  const {
    page: shown,
    requests,
    errors,
  } = await openFile(browser, `${folder}/Talk.html`);
  await expect(shown.locator(".gs-start")).toHaveAttribute("data-fonts", "loaded", {
    timeout: 30_000,
  });
  // With the notes window, whose pictures are drawn apart from the stage.
  const popup = shown.context().waitForEvent("page");
  await shown.getByRole("button", { name: "Start with the notes window" }).click();
  const notes = await popup;
  await atStop(shown, 0);
  await expect
    .poll(() => playing(shown), { timeout: 15_000 })
    .toEqual({ from: "file:", playing: true });
  // Drawn on the stage (way A), seen on the screen: it moves.
  await expect.poll(() => videoMoves(shown)).toBe(true);
  await expect
    .poll(() =>
      notes
        .locator(".gn-now img")
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    )
    .toBe(true);
  const violations = await shown.evaluate(
    () => (window as unknown as { __violations?: string[] }).__violations ?? [],
  );
  expect(requests, "requests that left the page").toEqual([]);
  expect(violations, "breaches of the page's policy").toEqual([]);
  expect(errors, "errors in the page").toEqual([]);
  await shown.context().close();
});

/** The entries of a ZIP file (stored), by name. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const offset = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start =
      offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    out.set(name, zip.subarray(start, start + size));
    at += 46 + nameLength;
  }
  return out;
}
