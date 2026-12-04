// SPDX-License-Identifier: GPL-3.0-or-later

// Charts on the development page (docs/adr/0050-charts.md): the chart tool
// from the Insert menu draws a chart of sample numbers and selects it; its
// data sheet stands under the properties, where a value, a label and a name
// are typed, one undo step each (Enter goes on to the field under it, text
// that is not a number is refused and said so); categories and series are
// added and removed with the sheet's buttons and moved with Alt and the
// arrow keys; cells copied in a spreadsheet are pasted into a field and the
// chart grows; a CSV file's numbers take the chart's place; and "Make a
// chart of the table" copies a table's numbers into a chart beside it. Runs
// in the "chromium" and "editor-firefox" projects (and "editor-webkit"
// where Playwright's WebKit runs).

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const CHART = "galatsa.chart/chart";

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  selection: readonly string[];
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    selection: { set(ids: readonly string[]): void };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
  undo: { undoStack: unknown[]; undo(): void };
  screen: { width: number; height: number };
  doc: unknown;
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

function collect(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function open(page: Page): Promise<{ x: number; y: number }> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL);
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

async function charts(page: Page): Promise<string[]> {
  return page.evaluate((type) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type,
    );
  }, CHART);
}

/** The chart's numbers as its data sheet shows them, read from the page's fields. */
async function sheet(page: Page): Promise<string[][]> {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-panel="galatsa.chart/sheet"] tr')];
    return rows.map((row) =>
      [...row.querySelectorAll("th, td")].map((cell) => {
        const input = cell.querySelector("input");
        return input ? input.value : (cell.textContent ?? "").trim();
      }),
    );
  });
}

async function steps(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
  );
}

const field = (page: Page, row: number, col: number) =>
  page.locator(
    `[data-panel="galatsa.chart/sheet"] input[data-row="${row}"][data-col="${col}"]`,
  );

/** Draws a chart with the tool from the Insert menu; its id. */
async function drawChart(page: Page, origin: { x: number; y: number }): Promise<string> {
  await page.locator('[data-id="editor/insert-menu"]').click();
  await page.locator(`[role="menu"] [data-id="${CHART}"]`).click();
  await page.mouse.move(origin.x + 150, origin.y + 150);
  await page.mouse.down();
  await page.mouse.move(origin.x + 550, origin.y + 400, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await charts(page)).length).toBe(1);
  return (await charts(page))[0]!;
}

test("a chart drawn from the Insert menu, its numbers typed in the data sheet, one undo step each", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const id = await drawChart(page, origin);
  expect(
    await page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.selection),
  ).toEqual([id]);
  await expect(page.locator('[data-panel="galatsa.chart/sheet"]')).toBeVisible();
  expect(await sheet(page)).toEqual([
    ["Categories", "Series 1", "Series 2"],
    ["Category 1", "4", "2.4"],
    ["Category 2", "2.5", "4.4"],
    ["Category 3", "3.5", "1.8"],
  ]);

  // A value, then Enter: saved as one step, and on to the field under it.
  const before = await steps(page);
  await field(page, 1, 1).fill("12.5");
  await field(page, 1, 1).press("Enter");
  await expect(field(page, 2, 1)).toBeFocused();
  await expect.poll(() => steps(page)).toBe(before + 1);
  // A name and a label, leaving the field with Tab.
  await field(page, 0, 2).fill("Oslo");
  await field(page, 0, 2).press("Tab");
  await field(page, 3, 0).fill("Mars");
  await field(page, 3, 0).press("Tab");
  await expect.poll(() => steps(page)).toBe(before + 3);
  await expect
    .poll(() => sheet(page))
    .toEqual([
      ["Categories", "Series 1", "Oslo"],
      ["Category 1", "12.5", "2.4"],
      ["Category 2", "2.5", "4.4"],
      ["Mars", "3.5", "1.8"],
    ]);
  // Text that is not a number: refused, said so, the value back.
  await field(page, 2, 2).fill("many");
  await field(page, 2, 2).press("Enter");
  await expect(page.getByText("“many” is not a number.")).toBeVisible();
  await expect(field(page, 2, 2)).toHaveValue("4.4");
  expect(await steps(page)).toBe(before + 3);
  // Undo takes back the label.
  await page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.undo.undo());
  await expect(field(page, 3, 0)).toHaveValue("Category 3");

  // A category and a series added, a series removed, a category moved.
  const panel = page.locator('[data-panel="galatsa.chart/sheet"]');
  await panel.getByRole("button", { name: "Add category" }).click();
  await panel.getByRole("button", { name: "Add series" }).click();
  await expect.poll(async () => (await sheet(page)).length).toBe(5);
  await panel.getByRole("button", { name: "Delete series" }).first().click();
  await field(page, 4, 0).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect
    .poll(() => sheet(page))
    .toEqual([
      ["Categories", "Oslo", "Series 3"],
      ["Category 1", "2.4", ""],
      ["Category 2", "4.4", ""],
      ["Category 4", "", ""],
      ["Category 3", "1.8", ""],
    ]);
  await expect(field(page, 3, 0)).toBeFocused();
  expect(errors).toEqual([]);
});

test("cells pasted from a spreadsheet into the data sheet go in from the field, and the chart grows", async ({
  page,
  browserName,
}) => {
  // Firefox empties the data of a paste event a page makes; the paste
  // command itself is tested in the chart extension's own tests.
  test.skip(browserName === "firefox", "Firefox empties a made paste event's data");
  const errors = collect(page);
  const origin = await open(page);
  await drawChart(page, origin);
  await field(page, 3, 1).focus();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "10\t20\t30\r\n11\t\t31\r\n");
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        cancelable: true,
        bubbles: true,
      }),
    );
  });
  await expect
    .poll(() => sheet(page))
    .toEqual([
      ["Categories", "Series 1", "Series 2", "Series 3"],
      ["Category 1", "4", "2.4", ""],
      ["Category 2", "2.5", "4.4", ""],
      ["Category 3", "10", "20", "30"],
      ["Category 4", "11", "", "31"],
    ]);
  expect(errors).toEqual([]);
});

test("a CSV file's numbers take the chart's place, and a table's numbers make a chart beside it", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  await drawChart(page, origin);
  const chooser = page.waitForEvent("filechooser");
  await page
    .locator('[data-panel="galatsa.chart/sheet"]')
    .getByRole("button", { name: "Take values from a CSV file" })
    .click();
  await (
    await chooser
  ).setFiles({
    name: "rain.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Month;Oslo;Bergen\r\nJan;49;190\r\nFeb;36;152\r\n"),
  });
  await expect
    .poll(() => sheet(page))
    .toEqual([
      ["Categories", "Oslo", "Bergen"],
      ["Jan", "49", "190"],
      ["Feb", "36", "152"],
    ]);

  // A table, selected: "Make a chart of the table" from its menu.
  const table = await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const outcome = editor.run("galatsa.table/insert", {
      x: 100,
      y: 500,
      cells: [
        ["", "2025", "2026"],
        ["Apples", "12", "14"],
      ],
    });
    editor.services.selection.set([outcome.value as string]);
    return outcome.value as string;
  });
  expect(table).toBeTruthy();
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.run("galatsa.chart/from-table"),
  );
  await expect.poll(async () => (await charts(page)).length).toBe(2);
  await expect
    .poll(() => sheet(page))
    .toEqual([
      ["Categories", "2025", "2026"],
      ["Apples", "12", "14"],
    ]);
  expect(errors).toEqual([]);
});
