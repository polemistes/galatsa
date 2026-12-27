// SPDX-License-Identifier: GPL-3.0-or-later

// The path as PDF (docs/adr/0038-pdf-export.md): three slides, the second
// far from the first, a text in Norwegian and Greek, notes on the first, a
// map on the last;
// exported from the export menu with the notes, saved, and read with qpdf
// (strict check, the pages, the links) and pdftotext. The page count is the
// slides plus the overview plus one page between; the text can be found;
// the overview's numbers link to the slides' pages; a curved arrow and a
// front line are in the last slide's picture. Runs in "chromium" and
// "editor-firefox"; needs qpdf, pdftotext and pdftoppm (installed in CI).

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { MAP_COLOURS, TERRAIN_COLOURS, insertMap } from "./map-support.ts";
import { WEB_PORT } from "./playwright.config.ts";
import { sizeCharacters } from "./text-support.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: { selection: { set(ids: string[]): void } };
}

async function run(page: Page, command: string, args: unknown): Promise<unknown> {
  const result = await page.evaluate(
    ([c, a]) => {
      const editor = (
        window as unknown as { galatsaDev: { editor(): DevEditor } }
      ).galatsaDev.editor();
      const r = editor.run(c as string, a);
      return { ok: r.ok, value: r.value, text: JSON.stringify(r) };
    },
    [command, args] as const,
  );
  expect(result.ok, `${command}: ${result.text}`).toBe(true);
  return result.value;
}

function saveOverPrivateFiles(): void {
  const w = window as unknown as { showSaveFilePicker?: unknown };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

/** The pixels of a PNG, red, green and blue. */
async function colourCounts(
  page: Page,
  png: Buffer,
): Promise<[number, number, number][]> {
  return page.evaluate(
    async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      const out: [number, number, number][] = [];
      for (let i = 0; i < data.length; i += 4)
        out.push([data[i]!, data[i + 1]!, data[i + 2]!]);
      return out;
    },
    [...png],
  );
}

/** Exports the path as PDF with the notes; the saved file. */
async function exportPdf(page: Page, testInfo: TestInfo): Promise<string> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "The path as PDF" }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await expect(box).toBeVisible();
  await box.getByRole("checkbox", { name: "The notes under each slide" }).check();
  await box.locator('[data-id="export-file-name"]').fill("Talk");
  await box.getByRole("button", { name: "Export" }).click();
  await expect(box.locator('[data-id="export-ready"]')).toHaveText(
    /“Talk\.pdf” is ready/,
    {
      timeout: 120_000,
    },
  );
  const path = testInfo.outputPath("Talk.pdf");
  const inPlace = await page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
  if (inPlace) {
    await box.getByRole("button", { name: "Save …" }).click();
    await expect(page.locator(".galatsa-ui")).toContainText("Exported to “Talk.pdf”.", {
      timeout: 30_000,
    });
    const base64 = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const f = await (await root.getFileHandle("Talk.pdf")).getFile();
      const bytes = new Uint8Array(await f.arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    });
    writeFileSync(path, Buffer.from(base64, "base64"));
  } else {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      box.getByRole("button", { name: "Save …" }).click(),
    ]);
    await download.saveAs(path);
  }
  return path;
}

test("the path as PDF: overview, slides, a page between, notes, text to search, links", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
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
  // Slide 2 is far from slide 1 (a page between); slide 3 is near slide 2.
  const frames: string[] = [];
  for (const [x, fill] of [
    [0, "#dc2626"],
    [6000, "#16a34a"],
    [7700, "#2563eb"],
  ] as const) {
    const id = (await run(page, "galatsa.basics/frame", {
      rect: { x, y: 0, w: 1600, h: 900 },
      style: "rect",
    })) as string;
    await run(page, "galatsa.basics/set-frame", { ids: [id], key: "fill", value: fill });
    frames.push(id);
  }
  const greeting = (await run(page, "galatsa.text/insert", {
    x: 100,
    y: 100,
    w: 1400,
    scale: 1,
    fontSize: 64,
    parent: frames[0],
    text: "Blåbærsyltetøy og καλημέρα",
  })) as string;
  // A word half as large again (docs/adr/0070-character-sizes.md).
  await sizeCharacters(page, greeting, 18, 8, 96);
  await insertMap(page, {
    parent: frames[2]!,
    x: 0,
    y: 0,
    w: 1600,
    h: 900,
    terrain: true,
    credit: "© The makers of the map",
  });
  // Over the map, a curved arrow and a front line (docs/adr/0076).
  for (const [kind, y, stroke, strokeWidth] of [
    ["sweep", 100, "#facc15", 120],
    ["front", 600, "#111827", 24],
  ] as const)
    await run(page, "galatsa.shape/insert", {
      kind,
      x: 200,
      y,
      w: 1100,
      h: 200,
      parent: frames[2],
      style: { stroke, strokeWidth },
    });
  const added = (await run(page, "galatsa.routes/add-stops-from-elements", {
    ids: frames,
  })) as {
    stop: string;
  }[];
  await run(page, "galatsa.routes/set-stop-notes", {
    stop: added[0]!.stop,
    text: "Husk å si hei på gresk: γειά σου",
  });
  await page.evaluate(() =>
    (window as unknown as { galatsaDev: { editor(): DevEditor } }).galatsaDev
      .editor()
      .services.selection.set([]),
  );

  const path = await exportPdf(page, testInfo);
  expect(readFileSync(path).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  // A strict check of the structure (the criterion: qpdf --check).
  expect(execFileSync("qpdf", ["--check", path], { encoding: "utf8" })).toContain(
    "No syntax or stream encoding errors found",
  );
  // Overview, slide 1, the page between, slides 2 and 3.
  const pages = [
    ...execFileSync("qpdf", ["--show-pages", path], { encoding: "utf8" }).matchAll(
      /^page (\d+): (\d+) 0 R/gm,
    ),
  ].map((m) => Number(m[2]));
  expect(pages).toHaveLength(5);
  // The page's text, with each run of white space as one space.
  const text = (n: number) =>
    execFileSync("pdftotext", ["-f", String(n), "-l", String(n), path, "-"], {
      encoding: "utf8",
    })
      .replace(/\s+/g, " ")
      .trim();
  // The line with a word in its own size is found whole: the page is the
  // canvas's picture, and the text to search one run per line (0038).
  expect(text(2)).toContain("Blåbærsyltetøy og καλημέρα");
  expect(text(2)).toContain("Husk å si hei på gresk: γειά σου");
  expect(text(1)).toMatch(/1[\s\S]*2[\s\S]*3/);
  // The map is on the last page, in its colours (a picture packed as JPEG may
  // be a little off).
  const picture = testInfo.outputPath("last");
  execFileSync("pdftoppm", ["-r", "40", "-f", "5", "-l", "5", "-png", path, picture]);
  const drawn = await colourCounts(page, readFileSync(`${picture}-5.png`));
  const shown = { sea: MAP_COLOURS.sea, land: TERRAIN_COLOURS.plain };
  for (const [what, { colour }] of Object.entries(shown)) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
    const like = drawn.filter(
      ([x, y, z]) => Math.max(Math.abs(x - r!), Math.abs(y - g!), Math.abs(z - b!)) <= 6,
    );
    expect(like.length / drawn.length, what).toBeGreaterThan(0.1);
  }
  // The mountain has light and shade (docs/adr/0079): browns darker than any of its bands.
  expect(
    drawn.filter(([r, g, b]) => r! > b! + 20 && r! + g! + b! < 460).length,
  ).toBeGreaterThan(100);
  // So are the arrow and the front line over it.
  const near = (r: number, g: number, b: number) =>
    drawn.filter(([x, y, z]) => Math.abs(x - r) + Math.abs(y - g) + Math.abs(z - b) < 30)
      .length;
  expect(near(0xfa, 0xcc, 0x15)).toBeGreaterThan(200);
  expect(near(0x11, 0x18, 0x27)).toBeGreaterThan(50);
  // Where the map's data comes from, and its scale (docs/adr/0087): in colours of
  // their own, mixed with the line round the letters at this size.
  const tinted = (is: (r: number, g: number, b: number) => boolean) =>
    drawn.filter(([r, g, b]) => is(r!, g!, b!)).length;
  expect(tinted((r, g, b) => r > g + 60 && b > g + 20)).toBeGreaterThan(10);
  expect(tinted((r, g, b) => b > g + 60 && b > r + 40)).toBeGreaterThan(5);
  // The overview's three numbers link to the slides' pages (2, 4 and 5).
  const raw = readFileSync(path).toString("latin1");
  const dests = [...raw.matchAll(/\/Dest \[(\d+) 0 R/g)]
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
  expect(dests).toEqual([pages[1]!, pages[3]!, pages[4]!].sort((a, b) => a - b));
  expect(errors).toEqual([]);
});
