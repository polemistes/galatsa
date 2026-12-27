// SPDX-License-Identifier: GPL-3.0-or-later

// Whose borders a map with details follows (docs/adr/0090-fine-borders.md), as a user
// sees it: the ones chosen for it, like any other map; another choice is one undo step
// and needs no network, also for somebody who was given the presentation; a country and a
// disputed area can be picked, coloured and made into a shape; and where there are no
// good lines the map says so.
//
// The tiles are made up here (tiles/test-vector.ts) and have a road and a border. The
// outlines of the disputed areas are the program's own. No test asks a service for
// anything.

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
  notice,
  openFile,
  opener,
  panel,
  settled,
  withEditor,
} from "./finer-support.ts";
import { openEmpty } from "./text-support.ts";

const DETAILS = "tiles.openfreemap.org";
const EDITION = "20261220_080001_pt";
const FOLDER = join(import.meta.dirname, "../../packages/extensions/map/src/tiles");
type Place = readonly [longitude: number, latitude: number];
const GOLAN: [number, number] = [35.7, 33.05];
const JUNAGADH: [number, number] = [70.5, 21.5];
/** Within the disputed area, and in the two countries beside it. */
const HEIGHTS: Place = [35.76, 33.11];
const WEST: Place = [35.55, 33.11];
const EAST: Place = [35.89, 33.11];

const line = (...places: Place[]) => places.flat();
/** What is in the tiles: a road, and a border that says what is on its sides. */
const THINGS = [
  {
    layer: "transportation",
    type: "line",
    tags: { class: "motorway" },
    parts: [line([34, 32.97], [37, 32.97]), line([69, 21.4], [72, 21.4])],
  },
  {
    layer: "boundary",
    type: "line",
    tags: { admin_level: 2, maritime: 0, disputed: 0, adm0_l: "LBN", adm0_r: "ISR" },
    parts: [line([34, 33.09], [35.53, 33.09], [35.53, 34])],
  },
];

/** Answers for the service, for as long as it is there. */
async function serve(page: Page) {
  const service = { isThere: true };
  const { asked, elsewhere } = await answerFor(page, {
    async [DETAILS](route: Route) {
      const { pathname } = new URL(route.request().url());
      if (!service.isThere) {
        await route.abort();
        return;
      }
      if (pathname === "/planet") {
        const tiles = [`https://${DETAILS}/planet/${EDITION}/{z}/{x}/{y}.pbf`];
        await route.fulfill({ status: 200, headers: CORS, json: { tiles } });
        return;
      }
      const [z, x, y] = pathname.match(/\d+/g)!.slice(-3).map(Number);
      const bytes = await page.evaluate(
        async ([folder, tile, things]) => {
          const { tileOf } = (await import(
            /* @vite-ignore */ `/@fs${folder}/test-vector.ts`
          )) as { tileOf(tile: object, things: readonly unknown[]): Uint8Array };
          return [...tileOf(tile, things)];
        },
        [FOLDER, { z, x, y }, THINGS] as const,
      );
      await route.fulfill({ status: 200, headers: CORS, body: Buffer.from(bytes) });
    },
  });
  return { service, asked: asked[DETAILS]!, elsewhere };
}

/** A map 40 km wide with details, each country in its own colour. */
async function detailed(page: Page, center: [number, number]) {
  const { id } = await insertMap(page, center);
  await withEditor(
    page,
    (editor, map) => {
      editor.run("galatsa.map/set-theme", { ids: [map], theme: "political" });
    },
    id,
  );
  await opener(page).click();
  const heights = panel(page).locator('input[name="heights"]');
  if ((await heights.count()) > 0) await heights.uncheck();
  await get(page).click();
  await expect(panel(page)).toContainText("The details on this map are from", {
    timeout: 90_000,
  });
  const map = await settled(page);
  expect(map.cut!.level).toBe(11);
  await lookAtMap(page);
  return map;
}

/** Where a place is on the page. */
const onPage = (page: Page, center: Place, place: Place) =>
  withEditor(
    page,
    (editor, [[x0, y0], [x1, y1]]) => {
      const id = [...editor.live.ids()].find(
        (one) => editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { corners } = editor.renderer.screenBounds(id)!;
      const [from, to] = [corners[0]!, corners[2]!];
      const { x, y } = document
        .querySelector(".galatsa-canvas canvas")!
        .getBoundingClientRect();
      const scale = (to.x - from.x) / 40;
      const east = (x1 - x0) * 111.2 * Math.cos((y0 * Math.PI) / 180);
      return {
        x: x + (from.x + to.x) / 2 + east * scale,
        y: y + (from.y + to.y) / 2 - (y1 - y0) * 111.2 * scale,
      };
    },
    [center, place] as const,
  );

/** The colour that most of the map has about a place. */
async function colourAt(page: Page, center: Place, place: Place): Promise<string> {
  const at = await onPage(page, center, place);
  return page.evaluate(({ x, y }) => {
    const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
    const box = canvas.getBoundingClientRect();
    const ratio = canvas.width / box.width;
    const { data } = canvas
      .getContext("2d")!
      .getImageData((x - box.x) * ratio - 8, (y - box.y) * ratio - 8, 16, 16);
    const counts = new Map<string, number>();
    for (let i = 0; i < data.length; i += 4) {
      const word = [data[i], data[i + 1], data[i + 2]].join();
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]![0];
  }, at);
}
const colours = async (page: Page, center: Place, ...places: Place[]) => {
  const all: string[] = [];
  for (const place of places) all.push(await colourAt(page, center, place));
  return all;
};
const sets = (page: Page) => page.getByLabel("Borders as recognized by");

test("a map with details follows the borders that are chosen, for others and without a network too", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { service, asked, elsewhere } = await serve(page);
  const errors = await openEmpty(page);
  const map = await detailed(page, GOLAN);
  service.isThere = false;
  const count = asked.length;
  // Nothing is said of borders that are otherwise than chosen: they are as chosen.
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator('[data-part="borders-undecided"]')).toHaveCount(0);

  // As the United Nations have it, from the start.
  await expect(sets(page)).toHaveValue("un");
  const un = await lights(page);
  const [heights, west, east] = await colours(page, GOLAN, HEIGHTS, WEST, EAST);
  expect(west).not.toBe(east);
  expect(heights).toBe(east);

  await sets(page).selectOption({ label: "United States" });
  let now = await settled(page);
  expect(now.undoSteps).toBe(map.undoSteps + 1);
  expect(now.cut).toEqual(map.cut);
  await expect
    .poll(() => colours(page, GOLAN, HEIGHTS, WEST, EAST))
    .toEqual([west, west, east]);
  const usa = await lights(page);

  // Marked as disputed it is hatched, in a colour of its own.
  await page
    .getByRole("checkbox", { name: "Show every disputed territory hatched" })
    .check();
  now = await settled(page);
  expect(now.undoSteps).toBe(map.undoSteps + 2);
  const [marked] = await colours(page, GOLAN, HEIGHTS);
  expect([west, east]).not.toContain(marked);
  await withEditor(page, (editor) => editor.undo.undo(), null);
  await expect.poll(() => differing(page, usa)).toBe(0);
  await withEditor(page, (editor) => editor.undo.undo(), null);
  await expect.poll(() => differing(page, un)).toBe(0);

  // Somebody else, who has neither the tiles nor a network.
  const file = await fileOf(page);
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    const refuse = (route: Route): Promise<void> => route.abort();
    const theirs = await answerFor(other, { [DETAILS]: refuse });
    await openEmpty(other);
    await openFile(other, file);
    const got = await settled(other);
    expect(got.cut).toEqual(map.cut);
    await lookAtMap(other);
    await withEditor(
      other,
      (editor, id) =>
        editor.run("galatsa.map/set-recognition", { ids: [id], recognition: "c:USA" }),
      got.id,
    );
    await settled(other);
    // All but the frame of what is selected, at the map's edge.
    await expect.poll(() => differing(other, usa)).toBeLessThan(40);
    expect([theirs.asked[DETAILS], theirs.elsewhere]).toEqual([[], []]);
  } finally {
    await context.close();
  }
  expect(asked).toHaveLength(count);
  expect(elsewhere).toEqual([]);
  expect(errors).toEqual([]);
});

test("a disputed area on it is picked, coloured and made into a shape with its fine border", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await serve(page);
  await openEmpty(page);
  const { id } = await detailed(page, GOLAN);
  await page.getByRole("button", { name: "Colour countries" }).first().click();
  const at = await onPage(page, GOLAN, HEIGHTS);
  await page.mouse.click(at.x, at.y);
  const areas = page.locator('[data-part="areas"]');
  await expect(areas.getByRole("combobox")).toHaveValue("d:golan-heights");
  await expect(page.locator(".map-panel")).toContainText("Held by Israel.");
  await expect(page.locator(".map-panel")).toContainText("Claimed by Syria and Israel.");
  // The countries about it are there to be found as well, as on any map.
  for (const country of ["c:ISR", "c:SYR", "c:LBN"])
    await expect(areas.locator(`option[value="${country}"]`)).toHaveCount(1);

  const [before, east] = await colours(page, GOLAN, HEIGHTS, EAST);
  await withEditor(
    page,
    (editor, map) =>
      editor.run("galatsa.map/colour-areas", {
        id: map,
        parts: ["d:golan-heights"],
        fill: "#204080",
      }),
    id,
  );
  await settled(page);
  await expect
    .poll(() => colours(page, GOLAN, HEIGHTS, EAST))
    .toEqual(["32,64,128", east]);
  expect(before).toBe(east);

  const box = await onPage(page, GOLAN, HEIGHTS);
  await page.mouse.click(box.x, box.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Make a shape of Golan Heights" }).click();
  await expect(notice(page)).toContainText("The shape was made of what the map shows");
  await settled(page);
  const size = await withEditor(
    page,
    (editor) => {
      const shape = [...editor.live.ids()].find(
        (one) => editor.live.get(one)?.type === "galatsa.shape/shape",
      )!;
      return JSON.stringify(editor.scene.stored(shape).data).length;
    },
    null,
  );
  // Many more points than the world's own data has of all of it.
  expect(size).toBeGreaterThan(5_000);
});

test("where there are no good lines, the map says so, and only when it matters", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await serve(page);
  await openEmpty(page);
  const { id } = await detailed(page, JUNAGADH);
  // As the United Nations have it, it is India, and there is nothing to say.
  await expect(notice(page)).toHaveCount(0);
  const undecided = page.locator('[data-part="borders-undecided"]');
  await expect(undecided).toHaveCount(0);
  const options = page.locator('[data-part="areas"] option');
  await expect(options.filter({ hasText: "India" })).toHaveCount(1);
  await withEditor(
    page,
    (editor, map) =>
      editor.run("galatsa.map/set-recognition", { ids: [map], recognition: "c:PAK" }),
    id,
  );
  await settled(page);
  await expect(undecided).toContainText(
    "We do not have exact enough lines for the borders of Junagadh",
  );
});
