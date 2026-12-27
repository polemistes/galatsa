// SPDX-License-Identifier: GPL-3.0-or-later

// Details for a map of a small area (docs/adr/0089-details-for-a-map.md), as a user gets
// them: the panel says what is fetched, from whom and what they get to see, and nothing
// leaves the page before "Get" is pressed; roads, water and names come with the heights as
// one undo step; somebody who is given the presentation sees the same without a network;
// whatever goes wrong on the way leaves the map as it was and is told in words; another
// view is not fetched by itself; and what is drawn on the map follows its own lines.
//
// No test asks the real services for anything: each answers itself, with tiles of a small
// country made up in the map extension (tiles/test-vector.ts) and hills (test-tiles.ts),
// and stops if a request goes anywhere else.

import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import {
  CORS,
  answerFor,
  differing,
  fileOf,
  get,
  insertMap,
  lights,
  lookAtMap,
  mapData,
  notice,
  openFile,
  opener,
  panel,
  settled,
  withEditor,
  type MapData,
  type PageWindow,
} from "./finer-support.ts";
import { EMPTY, openEmpty } from "./text-support.ts";

const DETAILS = "tiles.openfreemap.org";
const HEIGHTS = "tiles.mapterhorn.com";
const EDITION = "20261220_080001_pt";
/** By a real fjord, so that the small country is seen to be another. */
const HERE: [number, number] = [10.4, 63.42];

const FOLDER = join(import.meta.dirname, "../../packages/extensions/map/src/tiles");

/** The tiles, made in a page of the development server, each once. */
const made = new Map<string, Promise<Buffer>>();
function tileFrom(page: Page, path: string, center: [number, number]): Promise<Buffer> {
  const name = `${center.join()} ${path}`;
  let bytes = made.get(name);
  if (bytes === undefined) {
    const numbers = page.evaluate(
      async ([folder, [z, x, y], at]) => {
        if (z === null) {
          const { heightTile } = (await import(
            /* @vite-ignore */ `/@fs${folder}/test-tiles.ts`
          )) as { heightTile(height: (x: number, y: number) => number): Uint8Array };
          const wave = (2 * Math.PI * 12) / 512;
          return [...heightTile((px, py) => 900 + 260 * Math.sin((px + py / 2) * wave))];
        }
        const { smallCountry, tileOf } = (await import(
          /* @vite-ignore */ `/@fs${folder}/test-vector.ts`
        )) as {
          smallCountry(center: readonly number[]): unknown[];
          tileOf(tile: object, things: unknown[]): Uint8Array;
        };
        return [...tileOf({ z, x, y }, smallCountry(at))];
      },
      [
        FOLDER,
        path.endsWith(".pbf")
          ? path.match(/\d+/g)!.slice(-3).map(Number)
          : [null, null, null],
        center,
      ] as const,
    );
    bytes = numbers.then((all) => Buffer.from(all));
    made.set(name, bytes);
  }
  return bytes;
}

interface Service {
  /** What it does with a tile, in place of giving it. */
  tile: ((route: Route, count: number) => Promise<void>) | null;
  /** How many tiles it has been asked for at the same time, at the most. */
  most: number;
}

/** Answers for both services. */
async function serve(page: Page, center = HERE) {
  const service: Service = { tile: null, most: 0 };
  let running = 0;
  const give = async (route: Route): Promise<void> => {
    const { pathname } = new URL(route.request().url());
    const body = await tileFrom(page, pathname, center);
    await route.fulfill({ status: 200, headers: CORS, body });
  };
  const { asked, elsewhere } = await answerFor(page, {
    async [DETAILS](route, count) {
      const { pathname } = new URL(route.request().url());
      // Its terms ask to be told which site it is; not which page.
      expect(route.request().headers()["referer"]).toBe(`${new URL(EMPTY).origin}/`);
      if (pathname === "/planet") {
        await route.fulfill({
          status: 200,
          headers: CORS,
          json: { tiles: [`https://${DETAILS}/planet/${EDITION}/{z}/{x}/{y}.pbf`] },
        });
        return;
      }
      expect(pathname).toMatch(new RegExp(`^/planet/${EDITION}/\\d+/\\d+/\\d+\\.pbf$`));
      service.most = Math.max(service.most, ++running);
      try {
        await (service.tile ?? give)(route, count);
      } finally {
        running--;
      }
    },
    [HEIGHTS]: give,
  });
  return { service, give, details: asked[DETAILS]!, heights: asked[HEIGHTS]!, elsewhere };
}

/** The colour of the map at a place, so many kilometres east and north of its middle. */
async function colourAt(page: Page, east: number, north: number): Promise<string> {
  return withEditor(
    page,
    (editor, [dx, dy]) => {
      const id = [...editor.live.ids()].find(
        (one) => editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { corners } = editor.renderer.screenBounds(id)!;
      const [from, to] = [corners[0]!, corners[2]!];
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const scale = (to.x - from.x) / 40;
      const x = ((from.x + to.x) / 2 + dx * scale) * ratio;
      const y = ((from.y + to.y) / 2 - dy * scale) * ratio;
      const [r, g, b] = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
      return b! > r! + 15 ? "water" : g! > r! + 6 ? "forest" : "land";
    },
    [east, north] as const,
  );
}

test("details come when the user says so, are one undo step, and are there for others without a network", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { service, details, heights, elsewhere } = await serve(page);
  const errors = await openEmpty(page);
  const before = await insertMap(page, HERE);
  const coarse = await lights(page);

  // With the keyboard: what is fetched, from whom, and what they see.
  await expect(opener(page)).toHaveText("Get details for this map …");
  await opener(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toContainText(
    `About 1\u00a0MB from OpenFreeMap (${DETAILS})`,
  );
  await expect(panel(page)).toContainText(`About 2\u00a0MB from Mapterhorn (${HEIGHTS})`);
  await expect(panel(page)).toContainText("OpenFreeMap and Mapterhorn will see");
  await expect(panel(page)).toContainText("IP address");
  await expect(panel(page)).toContainText("ODbL");
  await expect(
    panel(page).getByRole("link", { name: "What OpenFreeMap keeps" }),
  ).toHaveAttribute("href", "https://openfreemap.org/privacy/");
  // Nothing to fetch is nothing to press.
  for (const name of ["details", "heights"])
    await panel(page).locator(`input[name="${name}"]`).uncheck();
  await expect(get(page)).toBeDisabled();
  for (const name of ["details", "heights"])
    await panel(page).locator(`input[name="${name}"]`).check();
  expect([details, heights]).toEqual([[], []]);

  await get(page).click();
  await expect(panel(page)).toContainText(
    "The details on this map are from OpenStreetMap as it was on December 20, 2026",
    { timeout: 90_000 },
  );
  const map = await settled(page);
  // Which edition there is, and then each tile once, no more than four at a time.
  expect(details[0]).toBe("/planet");
  expect(new Set(details).size).toBe(details.length);
  expect(details.length).toBeGreaterThan(10);
  expect(details.length).toBeLessThan(40);
  expect(service.most).toBeLessThanOrEqual(4);
  expect(heights.length).toBeGreaterThan(8);
  expect(map.undoSteps).toBe(before.undoSteps + 1);
  expect(map.view).toEqual(before.view);
  expect(map.cut).toMatchObject({ level: 11, fetch: map.detailsFrom!.id });
  expect(map.relief!.cell).toBeLessThan(1 / 3000);
  // The small country is there: its sea, its lake, its land and its wood.
  await lookAtMap(page);
  expect(await colourAt(page, -15, -6)).toBe("water");
  expect(await colourAt(page, 6.3, 4.6)).toBe("water");
  expect(await colourAt(page, 16, -3)).toBe("land");
  expect(await colourAt(page, 8, -10)).toBe("forest");
  await expect(page.getByRole("checkbox", { name: "Source", exact: true })).toBeChecked();
  const fine = await lights(page);

  await withEditor(page, (editor) => editor.undo.undo(), null);
  expect((await settled(page)).cut).toEqual(before.cut);
  await expect.poll(() => differing(page, coarse)).toBe(0);
  await withEditor(page, (editor) => editor.undo.redo(), null);
  expect((await settled(page)).cut).toEqual(map.cut);
  await expect.poll(() => differing(page, fine)).toBe(0);

  // Somebody else: another browser profile, where nothing can be fetched.
  const file = await fileOf(page);
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    const refuse = (route: Route): Promise<void> => route.abort();
    const theirs = await answerFor(other, { [DETAILS]: refuse, [HEIGHTS]: refuse });
    const theirErrors = await openEmpty(other);
    await openFile(other, file);
    const got = await settled(other);
    expect([got.cut, got.relief]).toEqual([map.cut, map.relief]);
    await lookAtMap(other);
    // All but the frame of what is selected, at the map's edge.
    await expect.poll(() => differing(other, fine)).toBeLessThan(40);
    // Moved by mistake, and taken back.
    await withEditor(
      other,
      (editor, id) => {
        const { view } = editor.scene.stored(id).data as MapData;
        const next = { ...view, id: "moved", center: [10.9, 63.5] };
        editor.run("galatsa.map/set-view", { id, view: next });
      },
      got.id,
    );
    expect((await settled(other)).cut!.level).toBeUndefined();
    await expect(notice(other)).toContainText("details have not been fetched for all");
    await withEditor(other, (editor) => editor.undo.undo(), null);
    expect((await settled(other)).cut).toEqual(map.cut);
    await expect.poll(() => differing(other, fine)).toBeLessThan(40);
    expect([theirs.asked[DETAILS], theirs.elsewhere, theirErrors]).toEqual([[], [], []]);
  } finally {
    await context.close();
  }
  expect(elsewhere).toEqual([]);
  expect(errors).toEqual([]);
});

test("what goes wrong on the way leaves the map as it was, and is told in words", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { service, give, details, elsewhere } = await serve(page);
  await openEmpty(page);
  const before = await insertMap(page, HERE);
  const coarse = await lights(page);
  await opener(page).click();
  const status = (code: number) => (route: Route) =>
    route.fulfill({
      status: code,
      headers: {
        ...CORS,
        "Access-Control-Expose-Headers": "Retry-After",
        "Retry-After": "900",
      },
      body: "No",
    });
  const wrong: readonly (readonly [
    name: string,
    says: string,
    what: (route: Route) => Promise<void>,
  ])[] = [
    [
      "the network goes",
      "An ad blocker can be in the way of tiles.openfreemap.org too",
      (route) => route.abort("internetdisconnected"),
    ],
    ["too many ask", "OpenFreeMap has too much to do now", status(429)],
    ["it has broken down", "OpenFreeMap has too much to do now", status(500)],
    ["it says no", "OpenFreeMap said no to giving it out", status(403)],
    [
      "a tile is missing",
      "OpenFreeMap does not have all that the map shows",
      status(404),
    ],
    [
      "a tile is damaged",
      "some of what OpenFreeMap sent could not be read",
      (route) => route.fulfill({ status: 200, headers: CORS, body: "<html></html>" }),
    ],
    [
      "there is far too much",
      "some of what OpenFreeMap sent could not be read",
      (route) =>
        route.fulfill({ status: 200, headers: CORS, body: Buffer.alloc(11_000_000) }),
    ],
  ];
  for (const [name, says, what] of wrong)
    await test.step(name, async () => {
      // One comes, and then it goes wrong.
      let count = 0;
      service.tile = (route) => (++count === 1 ? give(route) : what(route));
      await get(page).click();
      await expect(notice(page)).toContainText(says, { timeout: 60_000 });
      expect(await settled(page)).toEqual(before);
      await expect.poll(() => differing(page, coarse)).toBe(0);
      await notice(page).getByRole("button").first().click();
    });

  await test.step("the user cancels", async () => {
    const held: Route[] = [];
    service.tile = async (route) => void held.push(route);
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

  await test.step("the next try goes on from there", async () => {
    service.tile = null;
    const from = details.length;
    await get(page).click();
    await expect(panel(page)).toContainText("The details on this map are from", {
      timeout: 60_000,
    });
    const map = await settled(page);
    expect(map.cut!.level).toBe(11);
    expect(map.undoSteps).toBe(before.undoSteps + 1);
    // What came before it went wrong is not asked for again.
    expect(details.length - from).toBeLessThan(new Set(details).size);
  });
  expect(elsewhere).toEqual([]);
});

test("another view is not fetched by itself, and what is disputed in view is said", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const golan: [number, number] = [35.72, 33];
  const { details, heights, elsewhere } = await serve(page, golan);
  await page.goto(EMPTY.replace("lang=en", "lang=nb"));
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<PageWindow>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await insertMap(page, golan);
  await page.getByRole("button", { name: "Hent detaljer for dette kartet …" }).click();
  const start = panel(page).getByRole("button", { name: "Hent", exact: true });
  await start.click();
  await expect(panel(page)).toContainText("slik det var 20. desember 2026", {
    timeout: 90_000,
  });
  const first = await settled(page);
  await expect(notice(page)).toContainText("Det er omstridt hvem Golanhøydene hører til");
  const undecided = page.locator('[data-part="borders-undecided"]');
  await expect(undecided).toContainText("Golanhøydene");
  // A map with details has no countries to give colours.
  await expect(page.getByRole("button", { name: "Fargelegg" })).toHaveCount(0);
  const count = details.length + heights.length;

  const show = (view: string, center: [number, number], km: number) =>
    withEditor(
      page,
      (editor, [id, name, at, wide]) => {
        const { view: from } = editor.scene.stored(id).data as MapData;
        const next = { ...from, id: name, center: at, width: wide / 6371 };
        editor.run("galatsa.map/set-view", { id, view: next });
      },
      [first.id, view, center, km] as const,
    );
  // Another place.
  await show("second", [36.6, 33.4], 40);
  expect((await settled(page)).cut!.level).toBeUndefined();
  await expect(notice(page)).toContainText("det er ikke hentet detaljer for alt");
  await expect(page.locator('[data-part="finer-gone"]')).toBeVisible();
  await expect(undecided).toHaveCount(0);
  // A part of what was fetched has what there is of it, and can have more.
  await show("third", golan, 12);
  expect((await settled(page)).cut!.level).toBe(11);
  await expect(panel(page)).toContainText("Detaljene ble hentet for et større område");
  await expect(start).toBeEnabled();
  // A map of a country does without, and is offered the heights only.
  await show("fourth", golan, 600);
  expect((await settled(page)).cut!.level).toBeUndefined();
  await expect(opener(page)).toHaveText("Hent finere høyder …");
  await expect(panel(page)).toContainText("Kart som viser mindre enn omtrent 290 km");
  // Back where it was, all of it is here.
  await show("fifth", golan, 40);
  expect((await settled(page)).cut!.level).toBe(11);
  expect(details.length + heights.length).toBe(count);

  // In another language, of the same data.
  const { cut } = await mapData(page);
  await withEditor(
    page,
    (editor, id) =>
      editor.run("galatsa.map/set-language", { ids: [id], language: "de" }).ok,
    first.id,
  );
  expect((await settled(page)).cut).toEqual(cut);

  // How much there is of each, and away with it. The map keeps what it has.
  await page.getByRole("button", { name: "Innstillinger" }).click();
  const kept = page.locator('[data-setting="fetched-data"]');
  await expect(kept).toContainText("Hentet fra OpenFreeMap");
  await expect(kept).toContainText("Hentet fra Mapterhorn");
  for (const _ of ["OpenFreeMap", "Mapterhorn"])
    await kept.getByRole("button", { name: "Fjern" }).first().click();
  await expect(kept).toHaveCount(0);
  await page.getByRole("button", { name: "Lukk", exact: true }).click();
  expect((await settled(page)).cut).toEqual(cut);
  await show("sixth", [35.73, 33], 40);
  expect((await settled(page)).cut!.level).toBeUndefined();
  expect(details.length + heights.length).toBe(count);
  expect(elsewhere).toEqual([]);
});

test("what is drawn on a map with details follows its own coast", async ({ page }) => {
  test.setTimeout(180_000);
  await serve(page);
  await openEmpty(page);
  const { id } = await insertMap(page, HERE);
  await opener(page).click();
  await panel(page).locator('input[name="heights"]').uncheck();
  await get(page).click();
  await expect(panel(page)).toContainText("The details on this map are from", {
    timeout: 90_000,
  });
  await settled(page);
  await lookAtMap(page);
  await page.getByRole("button", { name: "Draw a territory" }).first().click();
  const follow = page.locator(".follow-panel [role=status]");
  await expect(follow).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  /** Where the coast of the small country is, so many kilometres north of the middle. */
  const coast = (north: number) =>
    withEditor(
      page,
      (editor, [map, east, up]) => {
        const { corners } = editor.renderer.screenBounds(map)!;
        const canvas = document.querySelector(".galatsa-canvas canvas")!;
        const { x, y } = canvas.getBoundingClientRect();
        const [from, to] = [corners[0]!, corners[2]!];
        const scale = (to.x - from.x) / 40;
        return {
          x: x + (from.x + to.x) / 2 + east * scale,
          y: y + (from.y + to.y) / 2 - up * scale,
        };
      },
      [id, -8 + 1.5 * Math.sin(north / 2), north] as const,
    );
  const [south, north] = [await coast(-8), await coast(8)];
  await page.mouse.move(south.x, south.y);
  await page.mouse.click(south.x, south.y);
  await page.mouse.move(north.x + 1, north.y, { steps: 5 });
  await expect(follow).toHaveAttribute("data-state", "along");
  await page.mouse.click(north.x, north.y);
  await page.mouse.move(north.x + 120, north.y + 40, { steps: 3 });
  await page.mouse.click(north.x + 120, north.y + 40);
  await page.keyboard.press("Enter");
  // Every bend of the coast between the two clicks is in it.
  await expect
    .poll(() =>
      withEditor(
        page,
        (editor) => {
          const areas = [...editor.live.ids()].filter(
            (one) =>
              !editor.live.isGone(one) &&
              editor.live.get(one)?.type === "galatsa.shape/shape",
          );
          return areas.map((one) => JSON.stringify(editor.scene.stored(one).data).length);
        },
        null,
      ),
    )
    .toEqual([expect.any(Number)]);
  const [size] = await withEditor(
    page,
    (editor) =>
      [...editor.live.ids()]
        .filter((one) => editor.live.get(one)?.type === "galatsa.shape/shape")
        .map((one) => JSON.stringify(editor.scene.stored(one).data).length),
    null,
  );
  expect(size).toBeGreaterThan(1_000);
});
