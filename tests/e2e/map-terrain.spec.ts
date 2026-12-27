// SPDX-License-Identifier: GPL-3.0-or-later

// The terrain of a map (docs/adr/0079-map-topography.md), as a user sees it: a
// new map has its mountains in light and shade, made of the heights that come
// with the program; the rows in the map's list of layers turn the relief, the
// height colours and the forest on and off, each one undo step that has the
// picture from before at once; the slider makes the shade stronger without the
// relief being made again; what is turned off is out of the presentation; and
// the panel says so when so little is shown that the mountains get blurred.

import { expect, test, type Page } from "@playwright/test";
import { openEmpty } from "./text-support.ts";

interface Made {
  readonly asset: string;
  readonly for: string;
}
interface MapData {
  readonly view: { readonly id: string };
  readonly cut: Made | null;
  readonly relief: Made | null;
  readonly heights: Made | null;
}
interface Editor {
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string } | undefined;
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { undo(): void; readonly undoStack: unknown[] };
  readonly derived: { readonly running: number };
  readonly renderer: {
    readonly stats: { readonly imagesIncomplete: boolean };
    screenBounds(id: string): { corners: { x: number; y: number }[] } | null;
  };
}

async function withEditor<A, T>(
  page: Page,
  act: (editor: Editor, arg: A) => T,
  arg: A,
): Promise<T> {
  return page.evaluate(
    ([source, a]) => {
      const { galatsaDev } = window as unknown as { galatsaDev: { editor(): Editor } };
      return (new Function(`return (${source as string})`)() as typeof act)(
        galatsaDev.editor(),
        a as A,
      );
    },
    [act.toString(), arg] as const,
  );
}

/** The one map in the presentation. */
function mapData(page: Page): Promise<MapData & { undoSteps: number; busy: boolean }> {
  return withEditor(
    page,
    (editor) => {
      const id = [...editor.live.ids()].find(
        (one) =>
          !editor.live.isGone(one) && editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { view, cut, relief, heights } = editor.scene.stored(id)
        .data as Partial<MapData>;
      return {
        view: view!,
        cut: cut ?? null,
        relief: relief ?? null,
        heights: heights ?? null,
        undoSteps: editor.undo.undoStack.length,
        busy: editor.derived.running > 0 || editor.renderer.stats.imagesIncomplete,
      };
    },
    null,
  );
}

/** Waits until all that is wanted has been made and drawn, and gives the map. */
async function settled(page: Page) {
  await expect
    .poll(async () => (await mapData(page)).busy, { timeout: 60_000 })
    .toBe(false);
  return mapData(page);
}

/** The colours of the map on the canvas, on a grid of 120 by 68 points: red, green, blue. */
async function pixels(page: Page): Promise<number[][]> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return withEditor(
    page,
    (editor) => {
      const id = [...editor.live.ids()].find(
        (one) => editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { corners } = editor.renderer.screenBounds(id)!;
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const [from, to] = [corners[0]!, corners[2]!];
      const [w, h] = [(to.x - from.x) * ratio, (to.y - from.y) * ratio];
      const { data, width } = canvas
        .getContext("2d")!
        .getImageData(from.x * ratio, from.y * ratio, w, h);
      const out: number[][] = [];
      for (let j = 0; j < 68; j++)
        for (let i = 0; i < 120; i++) {
          const x = Math.floor(((i + 0.5) / 120) * w);
          const y = Math.floor(((j + 0.5) / 68) * h);
          out.push([...data.slice(4 * (y * width + x), 4 * (y * width + x) + 3)]);
        }
      return out;
    },
    null,
  );
}
/** How many of the points are dark: slopes in the shade, for a map without thick lines. */
const dark = (points: number[][]): number =>
  points.filter(([r, g, b]) => r! + g! + b! < 420).length;
/** How many are brown: the land above 1 000 m, in the colours of heights. */
const brown = (points: number[][]): number =>
  points.filter(([r, , b]) => r! - b! > 55).length;
/** How many are the green of the forest, lit or not. */
const green = (points: number[][]): number =>
  points.filter(([r, g, b]) => g! - r! > 12 && g! - b! > 25).length;

const panel = (page: Page) => page.getByRole("region", { name: "What the map shows" });

async function insertMap(page: Page, place: string): Promise<void> {
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Map" }).click();
  await expect(panel(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type(place);
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  await expect
    .poll(async () => (await mapData(page)).cut, { timeout: 60_000 })
    .not.toBeNull();
}

test("the relief, the height colours and the forest are turned on and off, and an undo has them back", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const elsewhere: string[] = [];
  const heights: string[] = [];
  page.on("request", (request) => {
    const { hostname, protocol, pathname } = new URL(request.url());
    if (protocol.startsWith("http") && hostname !== "localhost")
      elsewhere.push(request.url());
    if (pathname.includes("heights")) heights.push(pathname);
  });
  const errors = await openEmpty(page);
  await insertMap(page, "Caucasus");
  const map = await settled(page);
  expect(map.relief?.for).toBe(map.view.id);
  expect(map.heights).toBeNull();
  expect(map.undoSteps).toBe(1);
  // Only the heights of this part of the world.
  expect(heights.length).toBeGreaterThan(0);
  expect(heights.length).toBeLessThan(12);
  const first = await pixels(page);
  expect(green(first)).toBeGreaterThan(100);
  expect(brown(first)).toBeLessThan(20);
  const shade = dark(first);

  const box = (name: string) => page.getByRole("checkbox", { name, exact: true });
  // Off: the mountains are flat, and the picture is out of the presentation.
  await box("Shaded relief").uncheck();
  const flat = await settled(page);
  expect(flat.relief).toBeNull();
  expect(flat.undoSteps).toBe(2);
  expect(flat.cut).toEqual(map.cut);
  // Names are dark too, with the relief and without: the rest are slopes in the shade.
  expect(shade - dark(await pixels(page))).toBeGreaterThan(40);
  await withEditor(page, (editor) => editor.undo.undo(), null);
  expect((await mapData(page)).relief).toEqual(map.relief);
  await settled(page);
  expect(await pixels(page)).toEqual(first);

  // Stronger: darker, one step, the same picture.
  const strength = page.locator('[data-layer="relief"]').getByLabel("Strength");
  await strength.focus();
  await strength.press("End");
  const strong = await settled(page);
  expect(strong.relief).toEqual(map.relief);
  expect(strong.undoSteps).toBe(2);
  expect(dark(await pixels(page))).toBeGreaterThan(shade);

  await box("Forest").uncheck();
  expect(green(await pixels(page))).toBeLessThan(20);
  await box("Height colours").check();
  const high = await settled(page);
  expect(high.heights?.for).toBe(map.view.id);
  expect(brown(await pixels(page))).toBeGreaterThan(200);
  // How strong the height colours are is for advanced mode.
  await expect(page.locator('[data-layer="heights"]').getByLabel("Strength")).toHaveCount(
    0,
  );
  await box("Height colours").uncheck();
  expect((await settled(page)).heights).toBeNull();
  expect(errors).toEqual([]);
  expect(elsewhere).toEqual([]);
});

test("the panel says that mountains get blurred on a map of a small place", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = await openEmpty(page);
  await insertMap(page, "Liechtenstein");
  await settled(page);
  // A map this small can have details too, and the button for those gets the heights.
  const blurred = page
    .locator('[data-layer="relief"]')
    .getByText("shows so little of the globe");
  await expect(blurred).toBeVisible();
  await page.getByRole("checkbox", { name: "Shaded relief", exact: true }).uncheck();
  await expect(blurred).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Shaded relief", exact: true }).check();
  await page.getByRole("button", { name: "Change the area" }).first().click();
  await expect(panel(page)).toContainText(
    "can have roads, place names and sharp mountains",
  );
  await panel(page).getByRole("button", { name: "Europe" }).click();
  await expect(panel(page)).not.toContainText("sharp mountains");
  expect(errors).toEqual([]);
});
