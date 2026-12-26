// SPDX-License-Identifier: GPL-3.0-or-later

// Inserting a map and choosing what it shows
// (docs/adr/0074-inserting-a-map.md), as a user does it: the shortest way from
// an empty canvas to a finished map, Insert, Map, a name and Enter; a frame
// drawn with a drag and the world moved in it with the mouse, the wheel and the
// keys; the sides of the frame, with more of the world in it; the buttons that
// open the tool; the map in words in the presentation. An undo gives the
// picture from before each time. No request leaves the page.

import { expect, test, type Page } from "@playwright/test";
import { openEmpty } from "./text-support.ts";

interface MapData {
  readonly view: { readonly id: string; readonly center: [number, number] };
  readonly cut: { readonly for: string } | null;
}
interface Editor {
  run(command: string, args?: unknown): { ok: boolean };
  readonly doc: {
    getMap(name: string): { get(id: string): { get(key: string): unknown } };
  };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string; size?: { w: number; h: number } } | undefined;
    parentOf(id: string): string | null;
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { undo(): void; redo(): void; readonly undoStack: unknown[] };
  readonly tools: { readonly current: string };
  readonly selection: readonly string[];
  readonly camera: object;
  readonly derived: { readonly running: number };
  readonly renderer: {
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

interface FoundMap {
  readonly name: string;
  readonly view: MapData["view"];
  /** Its data is for what it shows. */
  readonly isDone: boolean;
  readonly size: { w: number; h: number };
}

/** The maps in the presentation, with the frames they fill. */
function maps(page: Page): Promise<FoundMap[]> {
  return withEditor(
    page,
    (editor) =>
      [...editor.live.ids()]
        .filter((id) => !editor.live.isGone(id))
        .filter((id) => editor.live.get(id)?.type === "galatsa.map/map")
        .map((id) => {
          const { view, cut } = editor.scene.stored(id).data as MapData;
          const frame = editor.live.parentOf(id)!;
          return {
            name: editor.doc.getMap("elements").get(frame).get("name") as string,
            view,
            isDone: cut?.for === view.id && editor.derived.running === 0,
            size: editor.live.get(id)!.size!,
          };
        }),
    null,
  );
}

/** Waits until the one map there is has its data, and gives it. */
async function doneMap(page: Page): Promise<FoundMap> {
  await expect
    .poll(async () => (await maps(page)).map(({ isDone }) => isDone), { timeout: 60_000 })
    .toEqual([true]);
  return (await maps(page))[0]!;
}

/**
 * Whether there is land or sea at points of the first frame selected, given as
 * parts of its width and height. Not the colours themselves: a road or the
 * coast may be a pixel away.
 */
async function landOrSea(
  page: Page,
  points: readonly (readonly [number, number])[],
): Promise<("land" | "sea")[]> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return withEditor(
    page,
    (editor, at) => {
      const corners = editor.renderer.screenBounds(editor.selection[0]!)!.corners;
      const [from, to] = [corners[0]!, corners[2]!];
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const ctx = canvas.getContext("2d")!;
      return at.map(([u, v]) => {
        const x = Math.round((from.x + u * (to.x - from.x)) * ratio);
        const y = Math.round((from.y + v * (to.y - from.y)) * ratio);
        const [red, , blue] = ctx.getImageData(x, y, 1, 1).data;
        return blue! > red! ? "sea" : "land";
      });
    },
    points,
  );
}

/** All of the canvas as it is two frames from now, to be compared with itself. */
function picture(page: Page): Promise<string> {
  return page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
    const { data } = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(digest)].join();
  });
}

/** Where the selected frame is on the page. */
async function frameOnPage(
  page: Page,
): Promise<{ x: number; y: number; w: number; h: number }> {
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  const [from, to] = await withEditor(
    page,
    (editor) => {
      const { corners } = editor.renderer.screenBounds(editor.selection[0]!)!;
      return [corners[0]!, corners[2]!];
    },
    null,
  );
  return {
    x: canvas.x + from!.x,
    y: canvas.y + from!.y,
    w: to!.x - from!.x,
    h: to!.y - from!.y,
  };
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
}

const panel = (page: Page) => page.getByRole("region", { name: "What the map shows" });

async function pickMap(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Map" }).click();
  await expect(panel(page).getByRole("combobox")).toBeFocused();
}

/** Every request that goes elsewhere than to the page's own server. */
function requestsElsewhere(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (request) => {
    const { hostname, protocol } = new URL(request.url());
    if (protocol.startsWith("http") && hostname !== "localhost") urls.push(request.url());
  });
  return urls;
}

test("Insert, Map, a name and Enter give a finished map, and an undo and a redo have it at once", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const elsewhere = requestsElsewhere(page);
  const errors = await openEmpty(page);
  await pickMap(page);
  // Enter right after the last letter, before any answer can have come.
  await page.keyboard.type("Caucasus");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  const map = await doneMap(page);
  expect(map.name).toBe("Caucasus Mountains");
  expect(map.size.w / map.size.h).toBeCloseTo(16 / 9, 5);
  expect(map.view.center[0]).toBeGreaterThan(42);
  expect(map.view.center[0]).toBeLessThan(46);
  expect(await withEditor(page, (editor) => editor.tools.current, null)).toBe(
    "galatsa.select/select",
  );
  // The Black Sea in the west, the steppe in the north, the Caspian Sea in the east.
  const points = [
    [0.12, 0.5],
    [0.5, 0.1],
    [0.88, 0.25],
  ] as const;
  await expect.poll(() => landOrSea(page, points)).toEqual(["sea", "land", "sea"]);
  expect(await withEditor(page, (editor) => editor.undo.undoStack.length, null)).toBe(1);
  await page.keyboard.press("Control+z");
  expect(await maps(page)).toEqual([]);
  await page.keyboard.press("Control+Shift+z");
  const [again] = await maps(page);
  expect(again).toEqual(map);

  // A word that is no place says so, and Escape leaves no map behind.
  await pickMap(page);
  await page.keyboard.type("Xyzzy");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toContainText("Could not find “Xyzzy”");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  expect(await maps(page)).toHaveLength(1);
  expect(errors).toEqual([]);
  expect(elsewhere).toEqual([]);
});

test("a frame is drawn, the world moved in it, and each step undone with the picture from before", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = await openEmpty(page);
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  await pickMap(page);
  await drag(
    page,
    [canvas.x + 60, canvas.y + 210],
    [canvas.x + canvas.width - 90, canvas.y + 560],
  );
  // The map is there, all of the world, and the field ready for a name.
  await expect(panel(page).getByRole("combobox")).toBeFocused();
  const world = await doneMap(page);
  expect(world.name).toBe("Map");
  const frame = await frameOnPage(page);
  const camera = await withEditor(page, (editor) => JSON.stringify(editor.camera), null);
  const undoSteps = () =>
    withEditor(page, (editor) => editor.undo.undoStack.length, null);

  await panel(page).getByRole("button", { name: "Africa" }).click();
  const middle: [number, number] = [frame.x + frame.w / 2, frame.y + frame.h / 2];
  await drag(page, middle, [middle[0] + 80, middle[1] + 30]);
  await page.mouse.wheel(0, -240);
  await page.keyboard.press("ArrowLeft");
  // Nothing is in the document yet, and the canvas has not moved.
  expect((await maps(page))[0]!.view).toEqual(world.view);
  expect(await undoSteps()).toBe(1);
  expect(await withEditor(page, (editor) => JSON.stringify(editor.camera), null)).toBe(
    camera,
  );
  // A click outside is the end.
  await page.mouse.click(canvas.x + 20, canvas.y + 300);
  await expect(panel(page)).toBeHidden();
  const africa = await doneMap(page);
  expect(africa.view).not.toEqual(world.view);
  expect(africa.name).toBe("Africa");
  expect(await undoSteps()).toBe(2);

  // The right side of the frame: more of the world there, and what was in it still is.
  const inside = [
    [0.2, 0.4],
    [0.4, 0.6],
    [0.6, 0.3],
    [0.8, 0.7],
  ] as const;
  const before = await landOrSea(page, inside);
  const african = await picture(page);
  const share = (frame.w + 50) / frame.w;
  await drag(page, [frame.x + frame.w, middle[1]], [frame.x + frame.w + 50, middle[1]]);
  const wide = await doneMap(page);
  expect(wide.size.w).toBeGreaterThan(africa.size.w);
  const grown = (await frameOnPage(page)).w / frame.w;
  expect(grown).toBeCloseTo(share, 1);
  expect(
    await landOrSea(
      page,
      inside.map(([u, v]) => [u / grown, v] as const),
    ),
  ).toEqual(before);

  // The very picture from before, in the next frames: nothing is made again.
  await page.keyboard.press("Control+z");
  expect(await picture(page)).toBe(african);
  expect((await maps(page))[0]).toEqual(africa);
  await page.keyboard.press("Control+z");
  expect((await maps(page))[0]).toEqual(world);

  // Escape gives back what was chosen.
  await page.getByRole("button", { name: "Change the area" }).first().click();
  await expect(panel(page)).toBeVisible();
  await panel(page).getByRole("button", { name: "Asia" }).click();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  expect((await maps(page))[0]).toEqual(world);
  expect(errors).toEqual([]);
});

test("the tool is found with the map, the projection in advanced mode, and the map is not among the backgrounds", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = await openEmpty(page);
  await pickMap(page);
  await panel(page).getByRole("button", { name: "Nordic countries" }).click();
  await expect(panel(page).getByLabel("Projection")).toBeHidden();
  await panel(page).getByRole("button", { name: "Done" }).click();
  await expect(panel(page)).toBeHidden();
  const nordic = await doneMap(page);
  expect(nordic.name).toBe("Nordic countries");

  // In the properties, after the frame's own, and in the menu of a right click.
  const properties = page.getByRole("complementary", { name: "Properties" });
  await expect(properties.locator("section").last()).toContainText("Map");
  await properties.getByRole("button", { name: "Change the area" }).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  const frame = await frameOnPage(page);
  await page.mouse.click(frame.x + 4, frame.y - 8);
  await page.mouse.click(frame.x + 4, frame.y - 8, { button: "right" });
  await page.getByRole("menuitem", { name: "Change the area" }).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Advanced" }).click();
  await page.getByRole("button", { name: "Change the area" }).first().click();
  await panel(page).getByLabel("Projection").selectOption({ label: "Conformal" });
  await expect(panel(page)).toContainText("The right shape of small areas");
  await panel(page).getByRole("slider", { name: "Turn the map" }).fill("20");
  await panel(page).getByRole("button", { name: "Done" }).click();
  const turned = await doneMap(page);
  expect(turned.view).toMatchObject({ projection: "conformal", auto: false, turn: 20 });

  await withEditor(page, (editor) => editor.run("editor.canvas/change-background"), null);
  const backgrounds = page.getByRole("dialog");
  await expect(backgrounds).toBeVisible();
  await expect(backgrounds).not.toContainText("Nordic countries");
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("a presentation has the map in words for a screen reader", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await openEmpty(page);
  await pickMap(page);
  await page.keyboard.type("Iberian Peninsula");
  await page.keyboard.press("Enter");
  await doneMap(page);
  await withEditor(
    page,
    (editor) =>
      editor.run("galatsa.routes/add-stops-from-elements", {
        ids: [...editor.selection],
      }),
    null,
  );
  await page.keyboard.press("F5");
  await expect(page.locator(".galatsa-player")).toHaveAttribute("data-phase", "stop", {
    timeout: 15_000,
  });
  const words = page.locator(".galatsa-player .gp-mirror");
  await expect(words).toContainText("Map: Iberian Peninsula. Shows ");
  for (const place of ["Spain", "Portugal", "Madrid"])
    await expect(words).toContainText(place);
  expect(errors).toEqual([]);
});
