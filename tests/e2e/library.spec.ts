// SPDX-License-Identifier: GPL-3.0-or-later

// The start page, "My presentations" (docs/adr/0033-library.md), on the
// development page as a user meets it: the stored presentations with their
// pictures, names and whether they are saved as files; going there from an
// open presentation and back; a new presentation that is left unused is
// tidied away; rename, duplicate (an independent copy), search, delete with
// a question first; a presentation open in another tab cannot be deleted;
// and 200 stored presentations listed from their descriptions and pictures,
// with the time it took.
//
// Runs in the "chromium", "editor-firefox" and "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en`;

interface StoredDoc {
  slot: string;
  title: string;
  documentId: string;
  open: boolean;
  thumbnail: boolean;
}

interface DevSession {
  slot: string;
  doc: { getMap(name: string): { get(key: string): unknown } };
  putThumbnail(bytes: Uint8Array): Promise<boolean>;
  close(): Promise<unknown>;
}

interface DevApp {
  state: { phase: string; document: { session: DevSession } | null };
  storage: { create(init: { title?: string }): Promise<DevSession> };
  library: {
    list(): Promise<StoredDoc[]>;
    thumbnail(slot: string): Promise<Uint8Array | null>;
    deleteDocument(slot: string): Promise<boolean>;
  };
}

interface Dev {
  galatsaDev: {
    ready: Promise<DevApp>;
    editor(): { run(command: string, args?: unknown): { ok: boolean } } | null;
    app(): DevApp | null;
  };
}

function collect(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function editorReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
}

/** Puts a shape on the canvas and waits until it is stored. */
async function addShape(page: Page, x = 300): Promise<void> {
  await page.evaluate((x) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const outcome = editor.run("galatsa.shape/insert", {
      kind: "rect",
      x,
      y: 200,
      w: 240,
      h: 140,
    });
    if (!outcome.ok) throw new Error("refused");
  }, x);
  await expect(page.locator(".galatsa-save-status")).toHaveText(/Saved/, {
    timeout: 30_000,
  });
}

async function stored(page: Page): Promise<StoredDoc[]> {
  return page.evaluate(async () =>
    (await (window as unknown as Dev).galatsaDev.ready).library.list(),
  );
}

function startPage(page: Page) {
  return page.getByRole("main", { name: "My presentations" });
}

function cards(page: Page) {
  return startPage(page)
    .getByRole("list", { name: "My presentations" })
    .locator(":scope > li");
}

function card(page: Page, name: string) {
  return cards(page).filter({ has: page.getByRole("heading", { name, exact: true }) });
}

test("the start page: from a presentation and back, new, rename, duplicate, search and delete", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collect(page);

  // A first visit starts in a new presentation, as before.
  await page.goto(URL);
  await editorReady(page);
  // Nothing to tell of yet, and no empty box for it.
  const bar = page.locator(".bar", { has: page.locator(".galatsa-save-status") });
  await expect(bar).toHaveCSS("opacity", "0");
  await addShape(page);
  await expect(bar).toHaveCSS("opacity", "1");

  // To the start page: the presentation is there, with its picture.
  await page.getByRole("button", { name: "My presentations" }).click();
  await expect(startPage(page)).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
  const first = card(page, "Untitled presentation");
  await expect(first).toContainText("Only in the browser – not saved as a file");
  await expect(first).toContainText(/Changed /);
  await expect(first.locator("img")).toBeVisible();
  await expect
    .poll(() =>
      first.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(400);

  // A new presentation, left unused, is tidied away when the start page shows again.
  await startPage(page).getByRole("button", { name: "New presentation" }).click();
  await editorReady(page);
  await expect(startPage(page)).toHaveCount(0);
  await page.getByRole("button", { name: "My presentations" }).click();
  await expect(cards(page)).toHaveCount(1);

  // Rename.
  await first.getByRole("button", { name: "Rename" }).click();
  const field = startPage(page).getByRole("textbox", {
    name: "New name for “Untitled presentation”",
  });
  await expect(field).toBeFocused();
  await field.fill("Budget 2027");
  await field.press("Enter");
  const budget = card(page, "Budget 2027");
  await expect(budget).toHaveCount(1);

  // Duplicate: a copy of its own, with a new document id.
  await budget.getByRole("button", { name: "Duplicate" }).click();
  const copy = card(page, "Budget 2027 (copy)");
  await expect(copy).toHaveCount(1);
  await expect(cards(page)).toHaveCount(2);
  await expect(copy.locator("img")).toBeVisible();
  const docs = await stored(page);
  const original = docs.find((d) => d.title === "Budget 2027")!;
  const copied = docs.find((d) => d.title === "Budget 2027 (copy)")!;
  expect(copied.documentId).not.toBe(original.documentId);

  // Search by name.
  const search = startPage(page).getByRole("searchbox", { name: "Search by name" });
  await search.fill("COPY");
  await expect(cards(page)).toHaveCount(1);
  await expect(copy).toHaveCount(1);
  await search.fill("nothing like it");
  await expect(cards(page)).toHaveCount(0);
  await expect(startPage(page)).toContainText(
    "No presentation matches “nothing like it”.",
  );
  await search.fill("");
  await expect(cards(page)).toHaveCount(2);

  // Open the copy: its content, and changes there stay there.
  await copy.getByRole("button", { name: "Open “Budget 2027 (copy)”" }).click();
  await editorReady(page);
  await addShape(page, 700);
  await page.getByRole("button", { name: "My presentations" }).click();
  await expect(cards(page)).toHaveCount(2);

  // Delete, after a question.
  await copy.getByRole("button", { name: "Delete" }).click();
  const ask = page.getByRole("dialog", { name: "Delete “Budget 2027 (copy)”?" });
  await expect(ask).toContainText("This cannot be undone.");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(cards(page)).toHaveCount(2);
  await copy.getByRole("button", { name: "Delete" }).click();
  await ask.getByRole("button", { name: "Delete" }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(budget).toHaveCount(1);

  // The next start shows the start page.
  await page.reload();
  await expect(startPage(page)).toBeVisible({ timeout: 90_000 });
  await expect(card(page, "Budget 2027")).toHaveCount(1);
  // The original was not changed by the copy's change.
  await card(page, "Budget 2027")
    .getByRole("button", { name: "Open “Budget 2027”" })
    .click();
  await editorReady(page);
  const shapes = await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as unknown as {
      live: { ids(): Iterable<string>; isGone(id: string): boolean };
    };
    return [...editor.live.ids()].filter((id) => !editor.live.isGone(id)).length;
  });
  expect(shapes).toBe(1);
  // All of it is in view, between the panels that came with it.
  await expect
    .poll(() =>
      page.evaluate(() => {
        interface Box {
          readonly x: number;
          readonly y: number;
          readonly w: number;
          readonly h: number;
        }
        const editor = (window as unknown as Dev).galatsaDev.editor() as unknown as {
          live: {
            ids(): Iterable<string>;
            isGone(id: string): boolean;
            bounds(id: string): Box | null;
          };
          services: { camera: { viewport(): Box } };
        };
        const [id] = [...editor.live.ids()].filter((id) => !editor.live.isGone(id));
        const [box, seen] = [editor.live.bounds(id!)!, editor.services.camera.viewport()];
        return (
          box.x >= seen.x &&
          box.y >= seen.y &&
          box.x + box.w <= seen.x + seen.w &&
          box.y + box.h <= seen.y + seen.h
        );
      }),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test("what is drawn at once in an empty presentation from the start page is not gone to", async ({
  page,
}) => {
  const errors = collect(page);
  await page.goto(URL);
  await editorReady(page);
  await addShape(page);
  await page.getByRole("button", { name: "My presentations" }).click();
  await expect(startPage(page)).toBeVisible();
  const camera = await page.evaluate(async () => {
    interface Opener {
      readonly storage: {
        create(init: {
          title: string;
        }): Promise<{ slot: string; close(): Promise<void> }>;
      };
      openStored(slot: string): Promise<{ ok: boolean }>;
    }
    const dev = (window as unknown as Dev).galatsaDev;
    const app = (await dev.ready) as unknown as Opener;
    const session = await app.storage.create({ title: "Empty" });
    await session.close();
    if (!(await app.openStored(session.slot)).ok) throw new Error("not opened");
    // Before the panels have taken their room beside the canvas.
    const editor = dev.editor()!;
    const box = { kind: "rect", x: 0, y: 0, w: 50, h: 40 };
    if (!editor.run("galatsa.shape/insert", box).ok) throw new Error("refused");
    for (let i = 0; i < 10; i++) await new Promise((done) => requestAnimationFrame(done));
    const { services } = editor as unknown as {
      services: { camera: { get(): object } };
    };
    return services.camera.get();
  });
  expect(camera).toEqual({ space: null, cx: 0, cy: 0, zoom: 1 });
  expect(errors).toEqual([]);
});

test("a presentation open in another tab cannot be deleted", async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const other = await context.newPage();
  const otherErrors = collect(other);
  await other.goto(`${URL}&scene=empty`);
  await editorReady(other);
  await addShape(other);

  const page = await context.newPage();
  const errors = collect(page);
  await page.goto(URL);
  await expect(startPage(page)).toBeVisible({ timeout: 90_000 });
  const busy = card(page, "Untitled presentation");
  await expect(busy).toContainText("Open in another tab");
  await expect(busy.getByRole("button", { name: "Delete" })).toBeDisabled();
  // Nor through the library itself.
  const slot = (await stored(page))[0]!.slot;
  expect(
    await page.evaluate(
      async (slot) =>
        (await (window as unknown as Dev).galatsaDev.ready).library.deleteDocument(slot),
      slot,
    ),
  ).toBe(false);
  expect(await stored(page)).toHaveLength(1);

  // Once that tab is closed, it can.
  await other.close();
  await expect(busy).not.toContainText("Open in another tab", { timeout: 15_000 });
  await busy.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete “Untitled presentation”?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(cards(page)).toHaveCount(0);
  await expect(startPage(page)).toContainText("There are no stored presentations yet.");
  expect(errors).toEqual([]);
  expect(otherErrors).toEqual([]);
  await context.close();
});

test("200 stored presentations are listed from their descriptions and pictures", async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  const errors = collect(page);
  await page.goto(`${URL}&scene=empty`);
  await editorReady(page);
  // 200 presentations, each with a shape and a picture, made through the
  // storage layer as the editor makes them.
  await page.evaluate(async () => {
    const app = await (window as unknown as Dev).galatsaDev.ready;
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 250;
    const ctx = canvas.getContext("2d")!;
    for (let i = 0; i < 200; i++) {
      ctx.fillStyle = `hsl(${(i * 37) % 360} 60% 60%)`;
      ctx.fillRect(0, 0, 400, 250);
      ctx.fillStyle = "#fff";
      ctx.fillRect(40 + (i % 20) * 10, 60, 120, 80);
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!), "image/jpeg"),
      );
      const session = await app.storage.create({ title: `Talk ${i + 1}` });
      await session.putThumbnail(new Uint8Array(await blob.arrayBuffer()));
      await session.close();
    }
  });

  // The start page, from a fresh start of the program.
  await page.goto(URL);
  await expect(cards(page)).toHaveCount(200, { timeout: 90_000 });
  await page.waitForFunction(
    () => {
      const images = [
        // Theirs: the program's examples have pictures of their own under them.
        ...document.querySelectorAll<HTMLImageElement>(
          ".galatsa-library li[data-slot] img",
        ),
      ];
      return (
        images.length === 200 &&
        images.every((img) => img.complete && img.naturalWidth > 0)
      );
    },
    null,
    { timeout: 90_000 },
  );
  const shownAt = await page.evaluate(() => performance.now());

  // The listing alone, as the start page does it: descriptions, then pictures.
  const timing = await page.evaluate(async () => {
    const app = await (window as unknown as Dev).galatsaDev.ready;
    const runs: { list: number; pictures: number }[] = [];
    for (let run = 0; run < 5; run++) {
      const t0 = performance.now();
      const listed = await app.library.list();
      const t1 = performance.now();
      await Promise.all(listed.map((d) => app.library.thumbnail(d.slot)));
      const t2 = performance.now();
      runs.push({ list: t1 - t0, pictures: t2 - t1 });
    }
    return runs;
  });
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[2]!;
  const result = {
    browser: testInfo.project.name,
    startPageShownMs: Math.round(shownAt),
    listMs: Math.round(median(timing.map((r) => r.list))),
    picturesMs: Math.round(median(timing.map((r) => r.pictures))),
  };
  console.log(`library timing ${JSON.stringify(result)}`);
  testInfo.annotations.push({
    type: "library timing",
    description: JSON.stringify(result),
  });
  // A tripwire, not a measured limit: the listing itself is a few dozen
  // reads, far below this.
  expect(result.listMs + result.picturesMs).toBeLessThan(5000);

  // Searching narrows the 200 at once.
  await startPage(page)
    .getByRole("searchbox", { name: "Search by name" })
    .fill("talk 200");
  await expect(cards(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});
