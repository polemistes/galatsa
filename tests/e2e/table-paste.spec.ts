// SPDX-License-Identifier: GPL-3.0-or-later

// Pasting, importing and merging cells on the development page
// (docs/adr/0049-table-paste.md): cells copied in LibreOffice Calc pasted
// from the cell being edited, the table growing, as one undo step; a table
// pasted on empty canvas becomes a new table, and hostile HTML on the
// clipboard runs nothing; a CSV file dropped on the canvas becomes a new
// table; cells picked with a drag are merged and split from the context menu,
// and Delete empties them. Runs in the "chromium" and "editor-firefox"
// projects (and "editor-webkit" where Playwright's WebKit runs).

import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const PAGE = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const TABLE = "galatsa.table/table";
const LIBREOFFICE = readFileSync(
  new URL(
    "../../packages/extensions/table/src/fixtures/libreoffice.html",
    import.meta.url,
  ),
  "utf8",
);

interface Placement {
  worldX: number;
  worldY: number;
  w: number;
  h: number;
}

interface DevEditor {
  selection: readonly string[];
  clipboardPaste(content: {
    fragment: undefined;
    origin: null;
    problem: null;
    text: string | null;
    html: string | null;
    files: never[];
  }): boolean;
  importing: number;
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    scene: { placement(id: string): Placement | null };
    parts: { get(): { id: string; anchor: string; focus: string } | null };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
  undo: { undoStack: unknown[] };
  screen: { width: number; height: number };
  doc: unknown;
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
  pwned?: number;
}

const editing = (page: Page) => page.locator(".galatsa-text-edit");

function collect(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function open(page: Page, mode = "quick"): Promise<{ x: number; y: number }> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${PAGE}&mode=${mode}`);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const { width, height } = editor.screen;
    editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  });
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  return { x: box.x, y: box.y };
}

async function tables(page: Page): Promise<string[]> {
  return page.evaluate((type) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type,
    );
  }, TABLE);
}

interface TableData {
  rows: Record<string, { order: string }>;
  cols: Record<string, { order: string }>;
  cells: Record<string, string>;
  merges?: Record<string, { r0: string; c0: string; r1: string; c1: string }>;
}

async function data(page: Page, id: string): Promise<TableData> {
  return page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const doc = editor.doc as {
      getMap(name: string): {
        get(id: string): { get(key: string): { toJSON(): unknown } };
      };
    };
    return doc.getMap("elements").get(elementId).get("data").toJSON() as TableData;
  }, id);
}

const order = (m: Record<string, { order: string }>) =>
  Object.entries(m)
    .sort(([a, x], [b, y]) =>
      x.order < y.order ? -1 : x.order > y.order ? 1 : a < b ? -1 : 1,
    )
    .map(([id]) => id);

/** The table's cells' text, row by row. */
async function texts(page: Page, id: string): Promise<string[][]> {
  const d = await data(page, id);
  return order(d.rows).map((r) =>
    order(d.cols).map((c) => String(d.cells[`${r}:${c}`] ?? "").replace(/\n$/, "")),
  );
}

/** The table's merges, by row and column index. */
async function merges(page: Page, id: string): Promise<number[][]> {
  const d = await data(page, id);
  const rows = order(d.rows);
  const cols = order(d.cols);
  return Object.values(d.merges ?? {})
    .map((m) => [
      rows.indexOf(m.r0),
      cols.indexOf(m.c0),
      rows.indexOf(m.r1),
      cols.indexOf(m.c1),
    ])
    .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
}

async function placement(page: Page, id: string): Promise<Placement> {
  return page.evaluate(
    (elementId) =>
      (window as unknown as Dev).galatsaDev
        .editor()!
        .services.scene.placement(elementId)!,
    id,
  );
}

async function steps(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
  );
}

/**
 * A paste from another program, on what has the keyboard (a cell, or the
 * canvas). Firefox empties the data of a paste event a page makes: there a
 * cell gets the input event a paste also comes as, and the canvas gets the
 * same content from the editor directly.
 */
async function paste(
  page: Page,
  content: { html?: string; text?: string },
): Promise<void> {
  await page.evaluate(({ html, text }) => {
    const data = new DataTransfer();
    if (text !== undefined) data.setData("text/plain", text);
    if (html !== undefined) data.setData("text/html", html);
    const target = document.activeElement ?? document.body;
    const event = new ClipboardEvent("paste", {
      clipboardData: data,
      cancelable: true,
      bubbles: true,
    });
    if (event.clipboardData?.types.length) {
      target.dispatchEvent(event);
      return;
    }
    if (target.classList.contains("galatsa-text-edit")) {
      target.dispatchEvent(
        new InputEvent("beforeinput", {
          inputType: "insertFromPaste",
          dataTransfer: data,
          bubbles: true,
          cancelable: true,
        }),
      );
      return;
    }
    (window as unknown as Dev).galatsaDev.editor()!.clipboardPaste({
      fragment: undefined,
      origin: null,
      problem: null,
      text: text ?? null,
      html: html ?? null,
      files: [],
    });
  }, content);
}

/** Draws a table with the tool from the Insert menu; its id. */
async function drawTable(
  page: Page,
  origin: { x: number; y: number },
  from: [number, number],
  to: [number, number],
): Promise<string> {
  await page.locator('[data-id="editor/insert-menu"]').click();
  await page.locator(`[role="menu"] [data-id="${TABLE}"]`).click();
  await page.mouse.move(origin.x + from[0], origin.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(origin.x + to[0], origin.y + to[1], { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await tables(page)).length).toBe(1);
  return (await tables(page))[0]!;
}

test("cells from LibreOffice Calc pasted from the cell being edited, the table growing", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const id = await drawTable(page, origin, [200, 200], [800, 260]);
  await page.keyboard.type("Title");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  // In the second row's first cell.
  await expect(editing(page)).toBeFocused();
  const before = await steps(page);
  await paste(page, { html: LIBREOFFICE, text: "Fylke\tÆrlig økning\t\n" });
  await expect
    .poll(() => texts(page, id))
    .toEqual([
      ["Title", "", ""],
      ["Fylke", "Ærlig økning", ""],
      ["Østfold", "12,5", "linje 1\nlinje 2"],
      ["Åsane & <Bergen>", "3", '"sitat"; semikolon'],
      ["", "4", ""],
    ]);
  expect(await merges(page, id)).toEqual([
    [1, 1, 1, 2],
    [3, 0, 4, 0],
  ]);
  expect(await steps(page)).toBe(before + 1);
  // Plain text pastes into the cell as text.
  await paste(page, { text: "more" });
  await expect.poll(async () => (await texts(page, id))[1]![0]).toContain("more");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await texts(page, id)).length).toBe(3);
  expect(errors).toEqual([]);
});

test("a table pasted on empty canvas is a new table, and hostile HTML runs nothing", async ({
  page,
}) => {
  const errors = collect(page);
  await open(page);
  await page.locator(".galatsa-canvas").click({ position: { x: 600, y: 400 } });
  // Plain text on the canvas makes nothing.
  await paste(page, { text: "just words" });
  expect(await tables(page)).toEqual([]);
  await paste(page, {
    html: `<style>*{display:none}</style><table><tr>
      <td><img src="x" onerror="window.pwned=1">Navn</td>
      <td><script>window.pwned=2</script>Pris</td></tr>
      <tr><td onclick="window.pwned=3"><b>Blåbær</b></td><td>49</td></tr></table>`,
    text: "Navn\tPris\nBlåbær\t49",
  });
  await expect.poll(async () => (await tables(page)).length).toBe(1);
  const id = (await tables(page))[0]!;
  expect(await texts(page, id)).toEqual([
    ["Navn", "Pris"],
    ["Blåbær", "49"],
  ]);
  // The new table is selected, in the middle of the view.
  const p = await placement(page, id);
  const middle = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.screen.width / 2,
  );
  expect(Math.abs(p.worldX + p.w / 2 - middle)).toBeLessThan(2);
  expect(
    await page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.selection),
  ).toEqual([id]);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as unknown as Dev).pwned)).toBeUndefined();
  expect(errors).toEqual([]);
});

test("a CSV file dropped on the canvas is a new table", async ({ page }) => {
  const errors = collect(page);
  await open(page);
  await page.evaluate(async () => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const surface = document.querySelector<HTMLElement>(".galatsa-canvas")!;
    const rect = surface.getBoundingClientRect();
    // "Navn;Beløp\r\nBlåbær;49,5\r\n" in Windows-1252, as Excel writes it.
    const bytes = new Uint8Array([
      0x4e, 0x61, 0x76, 0x6e, 0x3b, 0x42, 0x65, 0x6c, 0xf8, 0x70, 0x0d, 0x0a, 0x42, 0x6c,
      0xe5, 0x62, 0xe6, 0x72, 0x3b, 0x34, 0x39, 0x2c, 0x35, 0x0d, 0x0a,
    ]);
    const data = new DataTransfer();
    data.items.add(new File([bytes], "priser.csv", { type: "text/csv" }));
    surface.dispatchEvent(
      new DragEvent("dragover", { dataTransfer: data, cancelable: true, bubbles: true }),
    );
    surface.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: data,
        cancelable: true,
        bubbles: true,
        clientX: rect.left + 300,
        clientY: rect.top + 300,
      }),
    );
    await new Promise((r) => setTimeout(r, 0));
    while (editor.importing) await new Promise((r) => setTimeout(r, 20));
  });
  await expect.poll(async () => (await tables(page)).length).toBe(1);
  expect(await texts(page, (await tables(page))[0]!)).toEqual([
    ["Navn", "Beløp"],
    ["Blåbær", "49,5"],
  ]);
  expect(errors).toEqual([]);
});

test("cells picked with a drag are merged and split from the menu, and Delete empties them", async ({
  page,
}) => {
  const errors = collect(page);
  // Merging and splitting are in advanced mode.
  const origin = await open(page, "advanced");
  const id = await drawTable(page, origin, [200, 200], [800, 260]);
  for (const word of ["a", "b", "c", "d", "e", "f", "g", "h", "i"]) {
    await page.keyboard.type(word);
    if (word !== "i") await page.keyboard.press("Tab");
  }
  const p = await placement(page, id);
  const rowH = p.h / 3;
  const at = (r: number, c: number) => ({
    x: origin.x + p.worldX + (c + 0.5) * (p.w / 3),
    y: origin.y + p.worldY + (r + 0.5) * rowH,
  });
  // A drag from the first cell to the middle one picks the four between.
  await page.mouse.move(at(0, 0).x, at(0, 0).y);
  await page.mouse.down();
  await page.mouse.move(at(1, 1).x, at(1, 1).y, { steps: 6 });
  await page.mouse.up();
  await expect(editing(page)).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as Dev).galatsaDev.editor()!.services.parts.get() !== null,
    ),
  ).toBe(true);
  await page.mouse.click(at(1, 1).x, at(1, 1).y, { button: "right" });
  await page.getByRole("menuitem", { name: "Merge cells" }).click();
  await expect.poll(() => merges(page, id)).toEqual([[0, 0, 1, 1]]);
  expect((await texts(page, id))[0]![0]).toBe("a\nb\nd\ne");
  // A click in the merged cell edits it; Shift+click picks from there.
  const q = await placement(page, id);
  const rows = (await texts(page, id)).length;
  const below = {
    x: origin.x + q.worldX + 2.5 * (q.w / 3),
    y: origin.y + q.worldY + q.h - q.h / rows / 2,
  };
  await page.mouse.click(at(0, 0).x, at(0, 0).y);
  await expect(editing(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.mouse.click(at(0, 0).x, at(0, 0).y);
  await page.keyboard.down("Shift");
  await page.mouse.click(below.x, below.y);
  await page.keyboard.up("Shift");
  await page.keyboard.press("Delete");
  await expect
    .poll(() => texts(page, id))
    .toEqual([
      ["", "", ""],
      ["", "", ""],
      ["", "", ""],
    ]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await texts(page, id))[2]![2]).toBe("i");
  await page.mouse.click(at(0, 0).x, at(0, 0).y, { button: "right" });
  await page.getByRole("menuitem", { name: "Split cells" }).click();
  await expect.poll(() => merges(page, id)).toEqual([]);
  expect(errors).toEqual([]);
});
