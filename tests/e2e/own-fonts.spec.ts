// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's own fonts (docs/adr/0058-own-fonts.md), in the editor's
// page:
//
// - "Add a font …" in the text styles' panel (advanced mode) opens the file
//   picker; four files of one family become one font, with a report of what
//   was added and the font's own licence; the font field offers it first, and
//   a text given it is drawn in it (its faces are in the page);
// - a font that says it must not be embedded gives the warning; a WOFF2 file
//   is refused with the reason;
// - the font is in the list of the presentation's files, with its licence;
//   removed there, the text in it is marked and the editor says a font is
//   missing;
// - a file made in Chromium with text in the font has the same lines and
//   heights in Firefox and WebKit, and the font comes with the file;
// - the presentation exported as an HTML file, opened from disk without a
//   network, has the font's faces.
//
// Runs in the "chromium" and "editor-firefox" projects (and "editor-webkit"
// where Playwright's WebKit runs); the file test runs in "chromium" and
// starts the other engines itself.

import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  expect,
  firefox,
  test,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { EMPTY, frames, type Dev } from "./text-support.ts";

const WEBKIT = Boolean(process.env["CI"] || process.env["E2E_WEBKIT"]);
const FONTS = new URL("./fixtures/fonts/", import.meta.url);
const BOXES = [
  "GalatsaBoxes-Regular.ttf",
  "GalatsaBoxes-Bold.ttf",
  "GalatsaBoxes-Italic.woff",
  "GalatsaBoxes-BoldItalic.otf",
];
const fontFile = (name: string) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: readFileSync(new URL(name, FONTS)),
});

/** The parts of the page's editor these tests read. */
interface PageEditor {
  doc: {
    getMap(name: string): {
      get(id: string): { toJSON(): { size: { w: number; h: number } } } & {
        get(key: string): unknown;
      };
      keys(): Iterable<string>;
    } & { get(key: string): unknown };
    on(event: "update", fn: () => void): void;
  };
  renderer: {
    drawnText(id: string): {
      lines: { start: number; text: string }[];
      height: number;
      stored: boolean;
    } | null;
    documentFontState(id: string): string;
  };
  services: {
    mode: { set(mode: string): void };
    selection: { set(ids: string[]): void };
    camera: { set(view: object): void };
    scene: {
      placement(
        id: string,
      ): { worldX: number; worldY: number; w: number; h: number } | null;
    };
  };
  missingFonts: { fonts: readonly string[]; elements: ReadonlySet<string> };
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  invalidate(): void;
}

/** What a page's program gives these tests (apps/web/src/main.ts). */
interface Program {
  storage: {
    exportFile(slot: string): Promise<Uint8Array | null>;
    importFile(
      bytes: Uint8Array,
      from: { name?: string },
    ): Promise<{ ok: boolean; session: { slot: string; close(): Promise<unknown> } }>;
  };
  restore(slot: string): Promise<void>;
  state: { document: { session: { slot: string; checkpoint(): Promise<void> } } | null };
}

type PageWindow = {
  galatsaDev: { ready: Promise<Program>; editor(): PageEditor | null };
};

async function open(page: Page, query = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${EMPTY}${query}`);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

/** Runs a command in the page's editor and returns its value; fails if it did not run. */
async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  const result = await page.evaluate(
    ([c, a]) => {
      const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
      const r = editor.run(c as string, a);
      return { ok: r.ok, value: r.value, text: JSON.stringify(r) };
    },
    [command, args] as const,
  );
  expect(result.ok, `${command}: ${result.text}`).toBe(true);
  return result.value;
}

/** The ids of the presentation's fonts, from its settings. */
async function fontIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
    const ids = new Set<string>();
    for (const key of editor.doc.getMap("settings").keys()) {
      const m = /^galatsa\.text\.font\.([^.]+)\.face\./.exec(key);
      if (m && editor.doc.getMap("settings").get(key) !== null) ids.add(m[1]!);
    }
    return [...ids].sort();
  });
}

/** The page's faces of the presentation's own fonts that have loaded, as "weight style". */
async function loadedFaces(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter(
        (f) =>
          f.family.replace(/"/g, "").startsWith("galatsa-font-") && f.status === "loaded",
      )
      .map((f) => `${f.weight} ${f.style}`)
      .sort();
  });
}

/**
 * Imports font files the way a drop does, and waits for the import to end;
 * closes its report unless `keepReport`.
 */
async function importFonts(
  page: Page,
  names: readonly string[],
  keepReport = false,
): Promise<void> {
  const files = names.map((name) => ({
    name,
    bytes: [...readFileSync(new URL(name, FONTS))],
  }));
  await page.evaluate(async (list) => {
    const editor = (window as unknown as PageWindow).galatsaDev.editor() as unknown as {
      importFiles(files: File[]): Promise<boolean>;
    };
    await editor.importFiles(
      list.map((f) => new File([new Uint8Array(f.bytes)], f.name)),
    );
  }, files);
  const report = page.locator('[data-id="import-report"]');
  if (!keepReport && (await report.isVisible())) await report.getByRole("button").click();
}

/** A text box in a font of the presentation's, and its id. */
async function textIn(page: Page, font: string, text: string, y = 0): Promise<string> {
  const id = (await run(page, "galatsa.text/insert", {
    x: 0,
    y,
    scale: 1,
    text,
    w: 300,
  })) as string;
  await run(page, "galatsa.text/set-style", {
    ids: [id],
    key: "fontFamily",
    value: `font:${font}`,
  });
  return id;
}

/** What a text drew once its fonts are in: where its lines start, its height and its box. */
async function drawn(page: Page, id: string) {
  await page.evaluate((target) => {
    const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
    const at = editor.services.scene.placement(target)!;
    editor.services.camera.set({
      space: null,
      cx: at.worldX + at.w / 2,
      cy: at.worldY + at.h / 2,
      zoom: 1,
    });
  }, id);
  await frames(page);
  await page.evaluate(() => document.fonts.ready);
  await frames(page);
  return page.evaluate((target) => {
    const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
    const text = editor.renderer.drawnText(target)!;
    return {
      starts: text.lines.map((l) => l.start),
      height: text.height,
      stored: text.stored,
      box: editor.doc.getMap("elements").get(target).toJSON().size.h,
    };
  }, id);
}

const SAMPLE =
  "Galatsa draws this text in a font of the presentation's own, with boxes wider than Noto's.";

test("a font added from the text styles' panel is offered first and draws the text", async ({
  page,
}) => {
  const errors = await open(page, "&mode=advanced");
  const id = (await run(page, "galatsa.text/insert", {
    x: 0,
    y: 0,
    scale: 1,
    text: SAMPLE,
    w: 300,
  })) as string;
  const before = (await drawn(page, id)).starts;
  await page.evaluate(
    (target) =>
      (window as unknown as PageWindow).galatsaDev
        .editor()!
        .services.selection.set([target]),
    id,
  );
  const properties = page.locator(".galatsa-properties");
  await properties.getByRole("button", { name: "Change the style…" }).click();
  const panel = page.locator('[data-panel="galatsa.text/styles"]');
  const chooser = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "Add a font …" }).click();
  await (await chooser).setFiles(BOXES.map(fontFile));
  const report = page.locator('[data-id="import-report"]');
  await expect(report).toBeVisible({ timeout: 30_000 });
  await expect(report).toContainText(
    "The font “Galatsa Boxes” was added to the presentation (bold italic).",
  );
  await expect(report).toContainText("Made for the tests of Galatsa");
  await report.getByRole("button").click();
  expect(await fontIds(page)).toHaveLength(1);

  // Offered first in the text's font field, by its name.
  const field = properties.locator('[data-key="fontFamily"] select');
  await expect(field.locator("option").first()).toHaveText("Galatsa Boxes");
  await field.selectOption({ label: "Galatsa Boxes" });
  const [font] = await fontIds(page);
  expect(font).toBeDefined();
  await expect
    .poll(() =>
      page.evaluate((target) => {
        const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
        const data = editor.doc.getMap("elements").get(target).get("data") as {
          get(key: string): unknown;
        };
        return data.get("fontFamily");
      }, id),
    )
    .toBe(`font:${font}`);
  expect(await loadedFaces(page)).toEqual([
    "400 italic",
    "400 normal",
    "700 italic",
    "700 normal",
  ]);
  // Drawn in it: the boxes are wider, so the lines break elsewhere, and are stored.
  await expect
    .poll(async () => (await drawn(page, id)).starts.join())
    .not.toBe(before.join());
  const after = await drawn(page, id);
  expect(after.box).toBeCloseTo(after.height, 6);
  expect(errors).toEqual([]);
});

test("a font that must not be embedded is warned of, and WOFF2 is refused with the reason", async ({
  page,
}) => {
  const errors = await open(page, "&mode=advanced");
  await importFonts(page, ["GalatsaRestricted-Regular.ttf"], true);
  const report = page.locator('[data-id="import-report"]');
  await expect(report).toContainText(
    "“Galatsa Restricted” says itself that it must not be embedded in documents without its owner's permission.",
  );
  await report.getByRole("button").click();
  expect(await fontIds(page)).toHaveLength(1);
  await importFonts(page, ["not-read.woff2"]);
  await expect(page.locator(".galatsa-ui")).toContainText(
    "“not-read.woff2” is a WOFF2 file",
  );
  expect(await fontIds(page)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a font in the list of files shows its licence, and removed there, its text is marked and told", async ({
  page,
}) => {
  const errors = await open(page, "&mode=advanced");
  await importFonts(page, ["GalatsaBoxes-Regular.ttf"]);
  const [font] = await fontIds(page);
  expect(font).toBeDefined();
  const id = await textIn(page, font!, "Marked when its font goes");
  await expect.poll(() => loadedFaces(page)).toEqual(["400 normal"]);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as PageWindow).galatsaDev.editor()!.missingFonts.fonts.length,
    ),
  ).toBe(0);

  await run(page, "editor.shell/assets");
  const dialog = page.locator("dialog.assets");
  await expect(dialog).toBeVisible();
  const row = dialog.locator(`[data-font="${font}"]`);
  await expect(row).toContainText("Galatsa Boxes");
  await expect(row).toContainText("used in 1 element");
  await row.getByRole("button", { name: "Licence" }).click();
  await expect(row.locator('[data-id="font-license"]')).toContainText(
    "Made for the tests of Galatsa",
  );
  await row.getByRole("button", { name: "Remove the font" }).click();
  await expect(dialog.locator(`[data-font="${font}"]`)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();

  await expect(page.locator(".galatsa-ui")).toContainText(
    "Text in the presentation uses a font the presentation does not have.",
  );
  await expect
    .poll(() =>
      page.evaluate((target) => {
        const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
        return editor.missingFonts.elements.has(target);
      }, id),
    )
    .toBe(true);
  // Undone, the font is back and nothing is missing.
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as PageWindow).galatsaDev.editor()!.missingFonts.fonts
            .length,
      ),
    )
    .toBe(0);
  expect(errors).toEqual([]);
});

/** The open presentation as a file. */
async function save(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const app = await (window as unknown as PageWindow).galatsaDev.ready;
    const session = app.state.document!.session;
    await session.checkpoint();
    const bytes = await app.storage.exportFile(session.slot);
    if (bytes === null) throw new Error("not saved");
    return [...bytes];
  });
}

/** Opens a file in this page, and counts what is written to its document after. */
async function openFile(page: Page, bytes: number[]): Promise<void> {
  await page.evaluate(async (list) => {
    const dev = (window as unknown as PageWindow).galatsaDev;
    const app = await dev.ready;
    const before = dev.editor();
    const opened = await app.storage.importFile(new Uint8Array(list), {
      name: "fonts.galatsa",
    });
    if (!opened.ok) throw new Error("not opened");
    const slot = opened.session.slot;
    await opened.session.close();
    await app.restore(slot);
    if (dev.editor() === before) throw new Error("the file did not open");
  }, bytes);
}

test.describe("files", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "starts the other engines itself",
  );

  test("a file made in Chromium has the same lines in Firefox and WebKit, with its font", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await open(page);
    await importFonts(page, BOXES);
    const [font] = await fontIds(page);
    expect(font).toBeDefined();
    const ids = [
      await textIn(page, font!, SAMPLE, 0),
      await textIn(page, font!, `${SAMPLE} Ærlig talt: «Øl» og å.`, 400),
    ];
    // A bold text too, in its own face.
    await run(page, "galatsa.text/bold", { ids: [ids[1]] });
    const made = [];
    for (const id of ids) made.push(await drawn(page, id));
    for (const m of made) expect(m.stored).toBe(true);
    const file = await save(page);

    const engines: [string, BrowserType][] = [["firefox", firefox]];
    if (WEBKIT) engines.push(["webkit", webkit]);
    for (const [name, engine] of engines) {
      let browser: Browser | null = null;
      try {
        browser = await engine.launch();
        const other = await browser.newPage();
        await open(other);
        await openFile(other, file);
        for (const [i, id] of ids.entries()) {
          const seen = await drawn(other, id);
          expect(seen.stored, `${name}: drawn by its stored lines`).toBe(true);
          expect(seen.starts, `${name}: lines`).toEqual(made[i]!.starts);
          expect(seen.height, `${name}: height`).toBeCloseTo(made[i]!.height, 6);
          expect(seen.box, `${name}: box`).toBe(made[i]!.box);
        }
        // The font's faces came with the file, all four.
        await expect
          .poll(() => loadedFaces(other))
          .toEqual(["400 italic", "400 normal", "700 italic", "700 normal"]);
        expect(
          await other.evaluate(
            (f) =>
              (window as unknown as PageWindow).galatsaDev
                .editor()!
                .renderer.documentFontState(f),
            font!,
          ),
        ).toBe("ready");
      } finally {
        await browser?.close();
      }
    }
  });
});

/** Chromium: the save dialog gives a file of the origin private file system. */
function saveOverPrivateFiles(): void {
  const w = window as unknown as { showSaveFilePicker?: unknown };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

/** Exports the presentation as an HTML file from the menu, and returns where it was saved. */
async function exportHtml(page: Page, testInfo: TestInfo): Promise<string> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Presentation as an HTML file" }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await box.locator('[data-id="export-file-name"]').fill("Fonts");
  await box.getByRole("button", { name: "Export" }).click();
  await expect(box.locator('[data-id="export-ready"]')).toBeVisible({ timeout: 60_000 });
  const path = testInfo.outputPath("Fonts.html");
  const inPlace = await page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
  if (inPlace) {
    await box.getByRole("button", { name: "Save …" }).click();
    await expect(page.locator(".galatsa-ui")).toContainText("Exported to “Fonts.html”.", {
      timeout: 30_000,
    });
    const bytes = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle("Fonts.html")).getFile();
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

test("a presentation exported as an HTML file has its fonts, opened without a network", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(saveOverPrivateFiles);
  const errors = await open(page);
  await importFonts(page, ["GalatsaBoxes-Regular.ttf", "GalatsaBoxes-Bold.ttf"]);
  const [font] = await fontIds(page);
  expect(font).toBeDefined();
  await textIn(page, font!, SAMPLE);
  const path = await exportHtml(page, testInfo);
  const html = readFileSync(path, "utf8");
  expect(html).toContain("The presentation's own fonts (Galatsa Boxes)");

  const ctx = await browser.newContext({ locale: "en-US" });
  const requests: string[] = [];
  await ctx.route(
    (target) => !/^(?:file|data|blob|about):/.test(target.href),
    (route) => {
      requests.push(route.request().url());
      return route.abort();
    },
  );
  const shown = await ctx.newPage();
  const shownErrors: string[] = [];
  shown.on("pageerror", (error) => shownErrors.push(String(error)));
  await shown.goto(pathToFileURL(path).href);
  await shown.getByRole("button", { name: "Start", exact: true }).click();
  await expect(shown.locator(".galatsa-player")).toBeVisible();
  await expect.poll(() => loadedFaces(shown)).toEqual(["400 normal", "700 normal"]);
  expect(requests).toEqual([]);
  expect(shownErrors).toEqual([]);
  await ctx.close();
  expect(errors).toEqual([]);
});
