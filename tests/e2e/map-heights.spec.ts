// SPDX-License-Identifier: GPL-3.0-or-later

// Finer heights for a map (docs/adr/0088-finer-heights.md), as a user gets them: the
// panel says what is fetched, from whom and what they get to see, and nothing leaves the
// page before "Get" is pressed; the mountains get sharper as one undo step; somebody who
// is given the presentation sees the same without a network; whatever goes wrong on the
// way leaves the map as it was and is told in words; another view is not fetched by
// itself; and what is kept on the machine is shown in the settings and can be removed.
//
// No test asks the real service for anything: each answers itself, with tiles of ridges
// made up here (tiles/test-tiles.ts in the map extension), and stops the test if a
// request goes anywhere else.

import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { EMPTY, frames, openEmpty } from "./text-support.ts";

const HOST = "tiles.mapterhorn.com";
const CORS = { "Access-Control-Allow-Origin": "*" };

interface Made {
  readonly asset: string;
  readonly for: string;
  readonly cell?: number;
  readonly sources?: { credit: string; required?: true }[];
}
interface MapData {
  readonly view: { readonly id: string; readonly center: [number, number] };
  readonly relief: Made | null;
  readonly heightsFrom?: { readonly service: string; readonly id: string } | null;
}
interface Editor {
  run(command: string, args?: unknown): { ok: boolean };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string } | undefined;
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { undo(): void; redo(): void; readonly undoStack: unknown[] };
  readonly derived: { readonly running: number };
  readonly services: {
    readonly imports: { running(): boolean };
    readonly camera: { set(view: object): void };
  };
  readonly renderer: {
    readonly stats: { readonly imagesIncomplete: boolean };
    screenBounds(id: string): { corners: { x: number; y: number }[] } | null;
  };
}
interface App {
  readonly state: {
    readonly document: {
      readonly session: { readonly slot: string; checkpoint(): Promise<unknown> };
    } | null;
  };
  readonly storage: {
    exportFile(slot: string): Promise<Uint8Array | null>;
    importFile(
      bytes: Uint8Array,
      about: { name: string },
    ): Promise<
      | { ok: true; session: { readonly slot: string; close(): Promise<void> } }
      | { ok: false }
    >;
  };
  restore(slot: string): Promise<unknown>;
}
interface PageWindow {
  readonly galatsaDev: { editor(): Editor; readonly ready: Promise<App> };
}

async function withEditor<A, T>(
  page: Page,
  act: (editor: Editor, arg: A) => T,
  arg: A,
): Promise<T> {
  return page.evaluate(
    ([source, a]) =>
      (new Function(`return (${source as string})`)() as typeof act)(
        (window as unknown as PageWindow).galatsaDev.editor(),
        a as A,
      ),
    [act.toString(), arg] as const,
  );
}

/** The one map in the presentation, as it is stored. */
function mapData(page: Page): Promise<MapData & { id: string; undoSteps: number }> {
  return withEditor(
    page,
    (editor) => {
      const id = [...editor.live.ids()].find(
        (one) =>
          !editor.live.isGone(one) && editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { view, relief, heightsFrom } = editor.scene.stored(id).data as MapData;
      return {
        id,
        view,
        relief: relief ?? null,
        heightsFrom: heightsFrom ?? null,
        undoSteps: editor.undo.undoStack.length,
      };
    },
    null,
  );
}

/** Waits until nothing is fetched, made or read any more, and gives the map. */
async function settled(page: Page) {
  await expect
    .poll(
      () =>
        withEditor(
          page,
          (editor) =>
            editor.services.imports.running() ||
            editor.derived.running > 0 ||
            editor.renderer.stats.imagesIncomplete,
          null,
        ),
      { timeout: 90_000 },
    )
    .toBe(false);
  await frames(page);
  return mapData(page);
}

/** The map on the canvas: how light each point of a grid of 160 by 90 is. */
async function lights(page: Page): Promise<number[]> {
  await frames(page);
  return withEditor(
    page,
    (editor) => {
      const id = [...editor.live.ids()].find(
        (one) =>
          !editor.live.isGone(one) && editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { corners } = editor.renderer.screenBounds(id)!;
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const [from, to] = [corners[0]!, corners[2]!];
      const [w, h] = [(to.x - from.x) * ratio, (to.y - from.y) * ratio];
      const { data, width } = canvas
        .getContext("2d")!
        .getImageData(from.x * ratio, from.y * ratio, w, h);
      return Array.from({ length: 160 * 90 }, (_, i) => {
        const x = Math.floor((((i % 160) + 0.5) / 160) * w);
        const y = Math.floor(((Math.floor(i / 160) + 0.5) / 90) * h);
        const at = 4 * (y * width + x);
        return Math.round((data[at]! + data[at + 1]! + data[at + 2]!) / 3);
      });
    },
    null,
  );
}
/** How many points are much lighter or darker than the one beside them: ridges that can be told apart. */
const ridges = (points: readonly number[]): number =>
  points.filter((light, i) => i % 160 > 0 && Math.abs(light - points[i - 1]!) > 25)
    .length;

/** How many points of the map are not as light as they were. */
const differing = async (page: Page, before: readonly number[]): Promise<number> =>
  (await lights(page)).filter((light, i) => light !== before[i]).length;

/** The maker of tiles for tests, as the development server gives it to the page. */
const TILES = `/@fs${join(import.meta.dirname, "../../packages/extensions/map/src/tiles/test-tiles.ts")}`;

/** Ridges some forty pixels of a tile apart, the same in every tile. Made in the first page there is. */
let ridgeTile = Buffer.alloc(0);
async function makeTile(page: Page): Promise<void> {
  if (ridgeTile.length > 0) return;
  const bytes = await page.evaluate(async (path) => {
    const { heightTile } = (await import(/* @vite-ignore */ path)) as {
      heightTile(height: (x: number, y: number) => number): Uint8Array;
    };
    const wave = (2 * Math.PI * 12) / 512;
    return [...heightTile((x, y) => 900 + 260 * Math.sin((x + y / 2) * wave))];
  }, TILES);
  ridgeTile = Buffer.from(bytes);
}
const tile = (route: Route): Promise<void> =>
  route.fulfill({
    status: 200,
    contentType: "image/webp",
    headers: CORS,
    body: ridgeTile,
  });

/** Answers for the service, and notes what it is asked for. Anything else that leaves the page is an error. */
async function serve(
  page: Page,
  answer: (route: Route, count: number) => Promise<void> = tile,
): Promise<{ readonly asked: string[]; readonly elsewhere: string[] }> {
  const asked: string[] = [];
  const elsewhere: string[] = [];
  await page.route(
    ({ hostname, protocol }) => protocol.startsWith("http") && hostname !== "localhost",
    async (route) => {
      const { hostname, pathname } = new URL(route.request().url());
      if (hostname !== HOST) {
        elsewhere.push(route.request().url());
        await route.abort();
        return;
      }
      asked.push(pathname);
      expect(pathname).toMatch(/^\/\d+\/\d+\/\d+\.webp$/);
      // It is not told which page asks.
      expect(route.request().headers()["referer"]).toBeUndefined();
      await answer(route, asked.length);
    },
  );
  return { asked, elsewhere };
}

/** A map of a stretch of mountains, 40 km wide, with the relief of the program's own heights. */
async function insertMap(page: Page, center: [number, number] = [9.7, 61.55]) {
  await makeTile(page);
  const isIn = await withEditor(
    page,
    (editor, at) =>
      editor.run("galatsa.map/new", {
        view: {
          id: "first",
          projection: "equal-area",
          auto: true,
          center: at,
          turn: 0,
          parallels: null,
          width: 40 / 6371,
          offset: [0, 0],
        },
        rect: { x: -320, y: -180, w: 640, h: 360 },
      }).ok,
    center,
  );
  expect(isIn).toBe(true);
  await lookAtMap(page);
  return settled(page);
}

/** The camera where the whole map is seen, the same in every window. */
const lookAtMap = (page: Page): Promise<void> =>
  withEditor(
    page,
    (editor) => editor.services.camera.set({ space: null, cx: 0, cy: 0, zoom: 1 }),
    null,
  );

const panel = (page: Page) => page.locator('[data-part="fine-heights"]');
const opener = (page: Page) => page.locator('[data-part="heights-open"]');
const get = (page: Page) => panel(page).getByRole("button", { name: "Get", exact: true });
const notice = (page: Page) => page.locator(".galatsa-editor-notice");

test("finer heights come when the user says so, are one undo step, and are there for others without a network", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { asked, elsewhere } = await serve(page);
  const errors = await openEmpty(page);
  const before = await insertMap(page);
  const smooth = await lights(page);
  expect(before.relief!.sources![0]!.required).toBeUndefined();

  // With the keyboard: what is fetched, from whom, and what they see.
  await opener(page).focus();
  await page.keyboard.press("Enter");
  await expect(opener(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel(page)).toContainText(`Mapterhorn (${HOST}), about 2\u00a0MB`);
  await expect(panel(page)).toContainText("IP address");
  await expect(panel(page).getByRole("link")).toHaveAttribute(
    "href",
    "https://mapterhorn.com/privacy-policy/",
  );
  await panel(page).getByRole("button", { name: "Not now" }).click();
  await expect(panel(page)).toHaveCount(0);
  await opener(page).click();
  await expect(get(page)).toBeVisible();
  expect(asked).toEqual([]);

  await get(page).click();
  await expect(panel(page)).toContainText("The heights on this map are from Mapterhorn", {
    timeout: 90_000,
  });
  const map = await settled(page);
  // Each once, of the level that a map this wide has use for.
  expect(new Set(asked).size).toBe(asked.length);
  expect(asked.length).toBeGreaterThan(8);
  expect(asked.length).toBeLessThan(40);
  expect(asked.every((path) => path.startsWith("/11/"))).toBe(true);
  expect(map.undoSteps).toBe(before.undoSteps + 1);
  expect(map.view).toEqual(before.view);
  expect(map.relief!.cell).toBeLessThan(1 / 3000);
  expect(map.relief!.sources!.map(({ credit }) => credit)).toEqual([
    "© Kartverket",
    "Mapterhorn, mapterhorn.com/attribution",
  ]);
  const sharp = await lights(page);
  // Names, roads and the edges of woods are there in both.
  expect(ridges(sharp)).toBeGreaterThan(3 * ridges(smooth));
  // The source is on the map by itself.
  await expect(page.getByRole("checkbox", { name: "Source", exact: true })).toBeChecked();

  await withEditor(page, (editor) => editor.undo.undo(), null);
  expect((await settled(page)).relief).toEqual(before.relief);
  await expect.poll(() => differing(page, smooth)).toBe(0);
  await withEditor(page, (editor) => editor.undo.redo(), null);
  expect((await settled(page)).relief).toEqual(map.relief);
  await expect.poll(() => differing(page, sharp)).toBe(0);
  const count = asked.length;

  // Somebody else: another browser profile, where nothing can be fetched.
  const file = await page.evaluate(async () => {
    const app = await (window as unknown as PageWindow).galatsaDev.ready;
    const { session } = app.state.document!;
    await session.checkpoint();
    return [...(await app.storage.exportFile(session.slot))!];
  });
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    const theirs = await serve(other, (route) => route.abort());
    const theirErrors = await openEmpty(other);
    await other.evaluate(async (bytes) => {
      const app = await (window as unknown as PageWindow).galatsaDev.ready;
      const opened = await app.storage.importFile(new Uint8Array(bytes), {
        name: "map.galatsa",
      });
      if (!opened.ok) throw new Error("not opened");
      const { slot } = opened.session;
      await opened.session.close();
      await app.restore(slot);
    }, file);
    await other.waitForFunction(() =>
      Boolean((window as unknown as PageWindow).galatsaDev.editor()),
    );
    const got = await settled(other);
    expect(got.relief).toEqual(map.relief);
    await lookAtMap(other);
    // All but the frame of what is selected, at the map's edge.
    await expect.poll(() => differing(other, sharp)).toBeLessThan(40);
    expect([theirs.asked, theirs.elsewhere, theirErrors]).toEqual([[], [], []]);
  } finally {
    await context.close();
  }
  expect(asked).toHaveLength(count);
  expect(elsewhere).toEqual([]);
  expect(errors).toEqual([]);
});

test("what goes wrong on the way leaves the map as it was, and is told in words", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const wrong: {
    readonly name: string;
    readonly says: string;
    readonly give: (route: Route) => Promise<void>;
  }[] = [
    {
      name: "the network goes",
      says: "Either you are offline, or Mapterhorn does not answer",
      give: (route) => route.abort("internetdisconnected"),
    },
    {
      name: "too many ask",
      says: "Mapterhorn is too busy right now",
      give: (route) =>
        route.fulfill({
          status: 429,
          headers: {
            ...CORS,
            "Access-Control-Expose-Headers": "Retry-After",
            "Retry-After": "900",
          },
          body: "Too many requests",
        }),
    },
    {
      name: "it says no",
      says: "Mapterhorn would not give them out",
      give: (route) => route.fulfill({ status: 403, headers: CORS, body: "Forbidden" }),
    },
    {
      name: "a tile is damaged",
      says: "some of what Mapterhorn sent could not be read",
      give: (route) =>
        route.fulfill({
          status: 200,
          contentType: "image/webp",
          headers: CORS,
          body: ridgeTile.subarray(0, 9_000),
        }),
    },
  ];
  let now: (route: Route, count: number) => Promise<void> = tile;
  const { asked, elsewhere } = await serve(page, (route, count) => now(route, count));
  await openEmpty(page);
  const before = await insertMap(page);
  const smooth = await lights(page);
  await opener(page).click();

  for (const { name, says, give } of wrong)
    await test.step(name, async () => {
      // Two come, and then it goes wrong.
      const from = asked.length;
      now = (route, count) => (count - from <= 2 ? tile(route) : give(route));
      await get(page).click();
      await expect(notice(page)).toContainText(says, { timeout: 60_000 });
      expect(await settled(page)).toEqual(before);
      await expect.poll(() => differing(page, smooth)).toBe(0);
      await notice(page).getByRole("button").first().click();
    });

  await test.step("the user cancels", async () => {
    const from = asked.length;
    const held: Route[] = [];
    now = async (route, count) => {
      if (count - from <= 1) await tile(route);
      else held.push(route);
    };
    await get(page).click();
    const card = page.locator('[data-id="import-progress"]');
    await expect(card).toBeVisible();
    await expect.poll(() => held.length).toBeGreaterThan(0);
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card).toHaveCount(0);
    for (const route of held) await route.abort().catch(() => {});
    expect(await settled(page)).toEqual(before);
    await expect(notice(page)).toHaveCount(0);
  });

  await test.step("the next try goes on from there, and a tile that is not there is the sea", async () => {
    // What came before is not asked for again.
    const from = asked.length;
    now = (route, count) =>
      count - from === 1
        ? route.fulfill({ status: 404, headers: CORS, body: "Tile not found" })
        : tile(route);
    await get(page).click();
    await expect(panel(page)).toContainText("The heights on this map are from", {
      timeout: 60_000,
    });
    const map = await settled(page);
    expect(map.relief!.cell).toBeDefined();
    expect(map.undoSteps).toBe(before.undoSteps + 1);
    expect(ridges(await lights(page))).toBeGreaterThan(1_500);
    expect(new Set(asked).size).toBe(asked.length - repeated(asked));
    expect(asked.length - from).toBeLessThan(new Set(asked).size);
  });
  expect(elsewhere).toEqual([]);
});

/** How many of the requests were for a tile that had been asked for before. */
const repeated = (asked: readonly string[]): number =>
  asked.filter((path, i) => asked.indexOf(path) < i).length;

test("another view is not fetched by itself, and what is kept is in the settings", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { asked, elsewhere } = await serve(page);
  await page.goto(EMPTY.replace("lang=en", "lang=nb"));
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<PageWindow>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await insertMap(page, [44.5, 42.7]);
  await page.getByRole("button", { name: "Hent finere høyder …" }).click();
  await panel(page).getByRole("button", { name: "Hent", exact: true }).click();
  await expect(panel(page)).toContainText("Høydene på dette kartet er hentet fra", {
    timeout: 90_000,
  });
  const { id, relief, undoSteps } = await settled(page);
  // Nobody has measured this land but the satellites, whose words are the licence's own.
  expect(relief!.sources![0]!.credit).toContain(
    "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018",
  );
  const count = asked.length;

  // Another place: the mountains are blurred again, and it is said.
  const move = (view: string, center: [number, number]) =>
    withEditor(
      page,
      (editor, [map, name, at]) => {
        const { view: from } = editor.scene.stored(map).data as MapData;
        editor.run("galatsa.map/set-view", {
          id: map,
          view: { ...from, id: name, center: at },
        });
      },
      [id, view, center] as const,
    );
  await move("second", [46.5, 42.2]);
  expect((await settled(page)).relief!.cell).toBeUndefined();
  await expect(notice(page)).toContainText("det er ikke hentet finere høyder for alt");
  await expect(page.locator('[data-part="heights-gone"]')).toBeVisible();
  expect(asked).toHaveLength(count);
  // Back where it was, also as a new view, they are here.
  await move("third", [44.5, 42.7]);
  expect((await settled(page)).relief!.cell).toBe(relief!.cell);
  await expect(page.locator('[data-part="heights-gone"]')).toHaveCount(0);
  expect(asked).toHaveLength(count);

  // The program's own, and then those that are kept: nobody is asked.
  await panel(page)
    .getByRole("button", { name: "Bruk høydene som følger med Galatsa" })
    .click();
  expect((await settled(page)).heightsFrom).toBeNull();
  await expect(panel(page)).toContainText("Ingenting blir lastet ned");
  await panel(page).getByRole("button", { name: "Bruk dem" }).click();
  expect((await settled(page)).relief!.cell).toBe(relief!.cell);
  expect((await mapData(page)).undoSteps).toBe(undoSteps + 4);
  expect(asked).toHaveLength(count);

  // How much there is, and away with it. The map keeps its mountains.
  await page.getByRole("button", { name: "Innstillinger" }).click();
  const kept = page.locator('[data-setting="fetched-data"]');
  await expect(kept).toContainText("Hentet fra Mapterhorn");
  await expect(kept).toContainText(/\d\u00a0MB/);
  await kept.getByRole("button", { name: "Fjern" }).click();
  await expect(kept).toHaveCount(0);
  await page.getByRole("button", { name: "Lukk", exact: true }).click();
  expect((await settled(page)).relief!.cell).toBe(relief!.cell);
  await move("fourth", [44.51, 42.7]);
  expect((await settled(page)).relief!.cell).toBeUndefined();
  expect(asked).toHaveLength(count);
  expect(elsewhere).toEqual([]);
});

test("the panel says why there is nothing to fetch", async ({ page }) => {
  test.setTimeout(180_000);
  const { asked } = await serve(page);
  await openEmpty(page);
  const { id } = await insertMap(page);
  await opener(page).click();
  await page.getByRole("checkbox", { name: "Shaded relief", exact: true }).uncheck();
  await expect(panel(page)).toContainText("neither shaded relief nor height colours");
  await page.getByRole("checkbox", { name: "Shaded relief", exact: true }).check();
  await expect(get(page)).toBeVisible();
  const show = (projection: string, center: [number, number], km: number) =>
    withEditor(
      page,
      (editor, [map, name, at, width]) => {
        const { view } = editor.scene.stored(map).data as MapData;
        const next = { ...view, id: `v${width}`, projection: name, center: at };
        editor.run("galatsa.map/set-view", {
          id: map,
          view: { ...next, width: width / 6371 },
        });
      },
      [id, projection, center, km] as const,
    );
  // The whole world, and a globe.
  await show("world", [11, 0], 35_000);
  await expect(panel(page)).toContainText("less than about 2,000\u00a0km");
  await expect(get(page)).toHaveCount(0);
  await show("globe", [10, 50], 12_000);
  await expect(panel(page)).toContainText("less than about 2,000\u00a0km");
  // A small part of a globe is a map like others.
  await show("globe", [10, 47], 300);
  await expect(get(page)).toBeVisible();
  await show("equal-area", [0, -90], 500);
  await expect(panel(page)).toContainText("no heights this close to the poles");
  expect(asked).toEqual([]);
});
