// SPDX-License-Identifier: GPL-3.0-or-later

// Tables on the development page (docs/adr/0048-tables.md): the table tool
// from the Insert menu draws a table and edits its first cell; Tab goes on
// from cell to cell and makes a new row after the last; typing in a cell is
// one undo step with the table's height; a double click edits the cell under
// the pointer and the arrow keys go on at the edge of its text; the tool's
// tabs and lines move a row, remove one and share two columns' width
// differently; each cell's lines are stored with it, so every engine draws
// them the same. Runs in the "chromium" and "editor-firefox" projects (and
// "editor-webkit" where Playwright's WebKit runs).

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const TABLE = "galatsa.table/table";

interface Placement {
  worldX: number;
  worldY: number;
  w: number;
  h: number;
}

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  selection: readonly string[];
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    scene: { placement(id: string): Placement | null };
    text: { current(): { id: string; part?: string } | null };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
  undo: { undoStack: unknown[] };
  screen: { width: number; height: number };
  doc: unknown;
  renderer: {
    drawnText(
      id: string,
      part?: string,
    ): { stored: boolean; lines: { text: string }[] } | null;
  };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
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

async function tables(page: Page): Promise<string[]> {
  return page.evaluate((type) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type,
    );
  }, TABLE);
}

/** The table's cells' text, row by row, in the order of its rows and columns. */
async function texts(page: Page, id: string): Promise<string[][]> {
  return page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const doc = editor.doc as {
      getMap(name: string): {
        get(id: string): { get(key: string): { toJSON(): unknown } };
      };
    };
    const data = doc.getMap("elements").get(elementId).get("data").toJSON() as {
      rows: Record<string, { order: string }>;
      cols: Record<string, { order: string }>;
      cells: Record<string, string>;
    };
    const order = (m: Record<string, { order: string }>) =>
      Object.entries(m)
        .sort(([a, x], [b, y]) =>
          x.order < y.order ? -1 : x.order > y.order ? 1 : a < b ? -1 : 1,
        )
        .map(([id]) => id);
    return order(data.rows).map((r) =>
      order(data.cols).map((c) =>
        String(data.cells[`${r}:${c}`] ?? "").replace(/\n$/, ""),
      ),
    );
  }, id);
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

test("a table drawn with the tool, typed into cell by cell with Tab, a new row after the last", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const id = await drawTable(page, origin, [200, 200], [800, 260]);
  expect((await placement(page, id)).w).toBeCloseTo(600, 3);
  await expect(editing(page)).toBeFocused();
  const words = ["Fruit", "Price", "Count", "Blåbær", "49", "2", "Æble", "12", "10"];
  for (const word of words) {
    await page.keyboard.type(word);
    await page.keyboard.press("Tab");
  }
  // Tab in the last cell made a fourth row, and the caret is in its first cell.
  await expect
    .poll(() => texts(page, id))
    .toEqual([
      ["Fruit", "Price", "Count"],
      ["Blåbær", "49", "2"],
      ["Æble", "12", "10"],
      ["", "", ""],
    ]);
  await page.keyboard.type("Ø");
  // Going on with Tab leaves the table outlined, not selected.
  expect(
    await page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.selection),
  ).toEqual([]);
  // Ctrl+B makes the word at the caret bold, in the cell's own text.
  await page.keyboard.press("ControlOrMeta+b");
  await expect
    .poll(() =>
      page.evaluate((elementId) => {
        const editor = (window as unknown as Dev).galatsaDev.editor()!;
        const part = (
          editor as unknown as {
            services: { text: { current(): { part?: string } | null } };
          }
        ).services.text.current()?.part;
        const doc = editor.doc as {
          getMap(name: string): {
            get(id: string): {
              get(key: string): {
                get(key: string): { get(key: string): { toDelta(): unknown } };
              };
            };
          };
        };
        return doc
          .getMap("elements")
          .get(elementId)
          .get("data")
          .get("cells")
          .get(part!)
          .toDelta();
      }, id),
    )
    .toEqual([{ insert: "Ø", attributes: { bold: true } }, { insert: "\n" }]);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("!");
  await expect.poll(async () => (await texts(page, id))[2]![2]).toBe("10!");
  expect((await texts(page, id))[3]![0]).toBe("Ø");
  await page.keyboard.press("Escape");
  await expect(editing(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("typing in a cell is one undo step with the table's height", async ({ page }) => {
  const errors = collect(page);
  const origin = await open(page);
  const id = await drawTable(page, origin, [200, 200], [500, 260]);
  const before = (await placement(page, id)).h;
  const stepsBefore = await steps(page);
  // Long enough to wrap in a column a hundred units wide.
  await page.keyboard.type("A cell with a text that wraps onto more lines than one");
  await expect.poll(async () => (await placement(page, id)).h).toBeGreaterThan(before);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await texts(page, id))[0]![0]).toBe("");
  await expect.poll(async () => (await placement(page, id)).h).toBeCloseTo(before, 6);
  expect(await steps(page)).toBe(stepsBefore);
  // The cell left empty is not removed, and nor is the table.
  await page.keyboard.press("Escape");
  expect(await tables(page)).toEqual([id]);
  expect(errors).toEqual([]);
});

test("a double click edits the cell under the pointer; the arrow keys go on at the edge", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const id = await drawTable(page, origin, [200, 200], [800, 260]);
  for (const word of ["a", "b", "c", "d"]) {
    await page.keyboard.type(word);
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const p = await placement(page, id);
  const rowH = p.h / 3;
  // The middle of the second row's third cell.
  await page.mouse.dblclick(
    origin.x + p.worldX + p.w * (5 / 6),
    origin.y + p.worldY + rowH * 1.5,
  );
  await expect(editing(page)).toBeFocused();
  await page.keyboard.type("Z");
  await expect.poll(async () => (await texts(page, id))[1]![2]).toBe("Z");
  // Left at the start of "Z"'s cell goes to the cell before it ("d"), at its end.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("!");
  await expect.poll(async () => (await texts(page, id))[1]![1]).toBe("!");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("?");
  await expect.poll(async () => (await texts(page, id))[0]![1]).toBe("b?");
  // Out of the cell, the table selected: "Edit table" over it opens it in the
  // tool, whose tab beside the first row picks it, and Delete removes it.
  await page.keyboard.press("Escape");
  await page.locator('[data-id="galatsa.table/open"]').click();
  await page.mouse.click(origin.x + p.worldX - 8, origin.y + p.worldY + rowH * 0.5);
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await texts(page, id)).length).toBe(2);
  expect((await texts(page, id))[0]![1]).toBe("!");
  expect(errors).toEqual([]);
});

test("the tool's tabs move and remove a row, and a line between columns shares their width", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const id = await drawTable(page, origin, [200, 200], [800, 260]);
  for (const word of ["a", "b", "c", "d", "e", "f", "g", "h", "i"]) {
    await page.keyboard.type(word);
    if (word !== "i") await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Escape");
  // The tool is still on, with the table open: its tabs are beside the rows.
  const p = await placement(page, id);
  const rowH = p.h / 3;
  const tabX = origin.x + p.worldX - 8;
  // Drag the first row's tab below the last row.
  await page.mouse.move(tabX, origin.y + p.worldY + rowH * 0.5);
  await page.mouse.down();
  await page.mouse.move(tabX, origin.y + p.worldY + rowH * 2.9, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => texts(page, id))
    .toEqual([
      ["d", "e", "f"],
      ["g", "h", "i"],
      ["a", "b", "c"],
    ]);
  // Click the second row's tab and delete the row.
  await page.mouse.click(tabX, origin.y + p.worldY + rowH * 1.5);
  await page.keyboard.press("Delete");
  await expect
    .poll(() => texts(page, id))
    .toEqual([
      ["d", "e", "f"],
      ["a", "b", "c"],
    ]);
  // Drag the line between the first two columns a hundred units right.
  const q = await placement(page, id);
  await page.mouse.move(origin.x + q.worldX + q.w / 3, origin.y + q.worldY + 5);
  await page.mouse.down();
  await page.mouse.move(origin.x + q.worldX + q.w / 3 + 100, origin.y + q.worldY + 5, {
    steps: 8,
  });
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate((elementId) => {
        const editor = (window as unknown as Dev).galatsaDev.editor()!;
        const doc = editor.doc as {
          getMap(name: string): {
            get(id: string): { get(key: string): { toJSON(): unknown } };
          };
        };
        const data = doc.getMap("elements").get(elementId).get("data").toJSON() as {
          cols: Record<string, { order: string; size: number }>;
        };
        const sizes = Object.values(data.cols)
          .sort((a, b) => (a.order < b.order ? -1 : 1))
          .map((c) => c.size);
        const sum = sizes.reduce((s, v) => s + v, 0);
        return sizes.map((s) => Math.round((s / sum) * 600));
      }, id),
    )
    .toEqual([300, 100, 200]);
  expect(errors).toEqual([]);
});

test("each cell's lines are stored with it and drawn by them", async ({ page }) => {
  const errors = collect(page);
  const origin = await open(page);
  const id = await drawTable(page, origin, [200, 200], [500, 260]);
  await page.keyboard.type("Lines broken here are drawn the same in every engine");
  await page.keyboard.press("Tab");
  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const part = await page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const doc = editor.doc as {
      getMap(name: string): {
        get(id: string): { get(key: string): { toJSON(): unknown } };
      };
    };
    const layout = doc.getMap("elements").get(elementId).get("data").toJSON() as {
      layout: Record<string, unknown>;
    };
    return Object.keys(layout.layout);
  }, id);
  // Every cell laid out has its lines stored (the nine of the table).
  expect(part).toHaveLength(9);
  await expect
    .poll(() =>
      page.evaluate(
        ({ elementId, keys }) => {
          const editor = (window as unknown as Dev).galatsaDev.editor()!;
          return keys.map((k) => editor.renderer.drawnText(elementId, k)?.stored ?? null);
        },
        { elementId: id, keys: part },
      ),
    )
    .toEqual(part.map(() => true));
  expect(errors).toEqual([]);
});
