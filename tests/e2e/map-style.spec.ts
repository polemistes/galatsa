// SPDX-License-Identifier: GPL-3.0-or-later

// How a map looks (docs/adr/0078-layers-colours-and-disputed-areas.md), as a
// user does it on a real map: a colour set, a country coloured with a click on
// it, a disputed area shown in another way, a set of borders, layers turned on
// and off. The same in Norwegian and English, each one undo step, and the map's
// data is not made again. And the choice of borders is only there where the map
// shows a place the sets of borders do not agree on.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

interface MapLook {
  readonly theme: string;
  readonly recognition: string;
  readonly cut: { readonly asset: string; readonly for: string } | null;
  readonly view: { readonly id: string };
  readonly layers: { readonly entries: Record<string, unknown> };
  readonly areas: { readonly entries: Record<string, unknown> };
  readonly disputed: { readonly entries: Record<string, unknown> };
}
interface Editor {
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string } | undefined;
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { readonly undoStack: unknown[]; undo(): void };
  readonly selection: readonly string[];
  readonly derived: { readonly running: number };
  readonly renderer: {
    screenBounds(id: string): { corners: { x: number; y: number }[] } | null;
  };
  readonly services: { parts: { get(): { parts?: string[] } | null } };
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

const look = (page: Page): Promise<MapLook | null> =>
  withEditor(
    page,
    ({ live, scene, derived }) => {
      const id = [...live.ids()].find(
        (one) => !live.isGone(one) && live.get(one)?.type === "galatsa.map/map",
      );
      if (id === undefined || derived.running > 0) return null;
      return scene.stored(id).data as MapLook;
    },
    null,
  );
const steps = (page: Page): Promise<number> =>
  withEditor(page, ({ undo }) => undo.undoStack.length, null);
const picked = (page: Page): Promise<string[] | null> =>
  withEditor(page, ({ services }) => services.parts.get()?.parts ?? null, null);

/** A map of a place, with its data, selected. */
async function mapOf(page: Page, place: string): Promise<MapLook> {
  await withEditor(
    page,
    (editor) =>
      (editor as unknown as { tools: { select(id: string): void } }).tools.select(
        "galatsa.map/new-map",
      ),
    null,
  );
  await page.keyboard.type(place);
  await page.keyboard.press("Enter");
  await expect
    .poll(
      async () => {
        const map = await look(page);
        return map !== null && map.cut?.for === map.view.id;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  return (await look(page))!;
}

/** Clicks a point of the map, given as parts of its width and height. */
async function clickOn(page: Page, u: number, v: number): Promise<void> {
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  const [from, to] = await withEditor(
    page,
    (editor) => {
      const { corners } = editor.renderer.screenBounds(editor.selection[0]!)!;
      return [corners[0]!, corners[2]!];
    },
    null,
  );
  await page.mouse.click(
    canvas.x + from!.x + u * (to!.x - from!.x),
    canvas.y + from!.y + v * (to!.y - from!.y),
  );
}

interface Words {
  readonly place: string;
  readonly map: string;
  readonly political: string;
  readonly crimea: string;
  readonly hatched: RegExp;
  readonly whole: string;
  readonly colour: string;
  readonly set: string;
  readonly russia: string;
  readonly drop: string;
  readonly mark: string;
  readonly roads: string;
  readonly find: string;
  readonly poland: string;
}
const WORDS: { readonly [language: string]: Words } = {
  en: {
    place: "Ukraine",
    map: "Map",
    political: "Political",
    crimea: "Crimea",
    hatched: /^disputed/,
    whole: "Choose all of Ukraine",
    colour: "Colour 4 of the palette",
    set: "Borders as recognized by",
    russia: "Russia",
    drop: "Remove your changes",
    mark: "Show every disputed territory hatched",
    roads: "Roads",
    find: "Choose a country or territory on the map",
    poland: "Poland",
  },
  nb: {
    place: "Ukraina",
    map: "Kart",
    political: "Politisk",
    crimea: "Krim",
    hatched: /^omstridt/,
    whole: "Velg hele Ukraina",
    colour: "Farge 4 i paletten",
    set: "Grenser slik de anerkjennes av",
    russia: "Russland",
    drop: "Fjern egne endringer",
    mark: "Vis alle omstridte områder skravert",
    roads: "Veier",
    find: "Velg et land eller område på kartet",
    poland: "Polen",
  },
};

async function openIn(page: Page, language: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`http://localhost:${WEB_PORT}/?scene=empty&lang=${language}`);
  await page.waitForFunction(
    () =>
      Boolean(
        (
          window as unknown as { galatsaDev?: { editor(): unknown } }
        ).galatsaDev?.editor(),
      ),
    null,
    { timeout: 90_000 },
  );
  await expect(page.locator(".galatsa-canvas")).toBeVisible();
  return errors;
}

for (const [language, words] of Object.entries(WORDS))
  test(`a map is coloured, its borders and its layers chosen, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = await openIn(page, language);
    const first = await mapOf(page, words.place);
    const panel = page.getByRole("region", { name: words.map, exact: true });
    let made = await steps(page);
    /** What was done is one undo step, and gives this. */
    const expectLook = async (wanted: Record<string, unknown>, by = 1): Promise<void> => {
      await expect.poll(async () => (await look(page)) as object).toMatchObject(wanted);
      made += by;
      expect(await steps(page)).toBe(made);
    };

    await panel.getByRole("button", { name: words.political }).click();
    await expectLook({ theme: "political" });
    await expect(panel.getByRole("button", { name: words.political })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Crimea: what is said of it, and hatched.
    await expect(async () => {
      await clickOn(page, 0.61, 0.85);
      expect(await picked(page)).toEqual(["d:crimea"]);
    }).toPass();
    const find = panel.getByRole("combobox", { name: words.find });
    await expect(find.locator("option:checked")).toHaveText(words.crimea);
    await expect(panel).toContainText(words.russia);
    await panel.getByRole("radio", { name: words.hatched }).check();
    await expectLook({ disputed: { entries: { "d:crimea": "marked" } } });
    // All of Ukraine, in a colour of the palette.
    await panel.getByRole("button", { name: words.drop }).click();
    await expectLook({ disputed: { entries: {} } });
    await panel.getByRole("button", { name: words.whole }).click();
    expect(await picked(page)).toEqual(["c:UKR"]);
    await panel.getByRole("button", { name: words.colour }).click();
    await expectLook({ areas: { entries: { "c:UKR": { fill: "palette:3" } } } });

    // Another country from the list, with the keyboard; Delete is for what is picked.
    await find.focus();
    await find.selectOption({ label: words.poland });
    expect(await picked(page)).toEqual(["c:POL"]);
    await panel.getByRole("button", { name: words.colour }).press("Enter");
    await expectLook({
      areas: {
        entries: { "c:UKR": { fill: "palette:3" }, "c:POL": { fill: "palette:3" } },
      },
    });
    await page.keyboard.press("Delete");
    await expectLook({ areas: { entries: { "c:UKR": { fill: "palette:3" } } } });
    await page.keyboard.press("Escape");
    expect(await picked(page)).toBeNull();

    // Whose borders; all marked, and back to the set there was.
    await panel.getByLabel(words.set).selectOption({ label: words.russia });
    await expectLook({ recognition: "c:RUS" });
    await panel.getByLabel(words.mark).check();
    await expectLook({ recognition: "marked" });
    await panel.getByLabel(words.mark).uncheck();
    await expectLook({ recognition: "c:RUS" });

    const roads = panel.getByRole("checkbox", { name: words.roads, exact: true });
    await expect(roads).not.toBeChecked();
    await roads.check();
    await expectLook({ layers: { entries: { "roads/on": true } } });

    // The very same data all the way, and all of it undone.
    const last = (await look(page))!;
    expect(last.cut).toEqual(first.cut);
    expect({ ...last, view: null, cut: null }).toMatchObject({
      theme: "political",
      recognition: "c:RUS",
      layers: { entries: { "roads/on": true } },
      areas: { entries: { "c:UKR": { fill: "palette:3" } } },
      disputed: { entries: {} },
    });
    for (; made > 1; made--) await withEditor(page, (editor) => editor.undo.undo(), null);
    expect(await look(page)).toEqual(first);
    expect(errors).toEqual([]);
  });

test("the choice of borders is not there where nothing is disputed", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await openIn(page, "en");
  await mapOf(page, "Norway");
  const panel = page.getByRole("region", { name: "Map", exact: true });
  await expect(panel.getByRole("button", { name: "Dark" })).toBeVisible();
  await expect(
    panel.getByRole("combobox", { name: /Choose a country/ }).locator("option", {
      hasText: "Sweden",
    }),
  ).toHaveCount(1);
  await expect(panel.getByText("Borders as recognized by")).toHaveCount(0);
  await expect(panel.getByText("hatched")).toHaveCount(0);
  // What is only in advanced mode.
  await expect(panel.getByText("Provinces", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Advanced" }).click();
  // The provinces themselves: their names have a box too.
  const layers = panel.getByRole("group", { name: "Layers" });
  await layers.getByRole("checkbox", { name: "Provinces", exact: true }).check();
  await expect
    .poll(async () => (await look(page))?.layers.entries)
    .toEqual({ "provinces/on": true });
  await layers.getByRole("button", { name: "More about Provinces" }).click();
  await panel.getByLabel("Width").fill("2");
  await expect
    .poll(async () => (await look(page))?.layers.entries)
    .toEqual({ "provinces/on": true, "provinces/width": 2 });
  await panel.getByRole("button", { name: "Back to the colour set: Provinces" }).click();
  await expect.poll(async () => (await look(page))?.layers.entries).toEqual({});
  expect(errors).toEqual([]);
});

for (const [language, words] of Object.entries({
  en: {
    ...{ map: "Map", layers: "Layers", advanced: "Advanced", scale: "Scale" },
    ...{
      source: "Source",
      more: "More about Scale",
      corner: "Corner",
      place: "Top left",
    },
    ...{ colour: "Colour of Scale", uneven: /its scale is not the same everywhere/ },
  },
  nb: {
    ...{ map: "Kart", layers: "Lag", advanced: "Avansert", scale: "Målestokk" },
    ...{ source: "Kilde", more: "Mer om Målestokk", corner: "Hjørne" },
    ...{ place: "Oppe til venstre", colour: "Farge på Målestokk" },
    uneven: /målestokken ikke er den samme overalt/,
  },
}))
  test(`the scale and the source of a map are put on it, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = await openIn(page, language);
    const first = await mapOf(page, "Oslo");
    const panel = page.getByRole("region", { name: words.map, exact: true });
    const layers = panel.getByRole("group", { name: words.layers });
    const box = (name: string) => layers.getByRole("checkbox", { name, exact: true });
    const entries = async () => (await look(page))?.layers.entries;
    const made = await steps(page);
    // Nobody asks to be named on a map of Natural Earth, and none is.
    await expect(box(words.source)).not.toBeChecked();
    await box(words.source).check();
    await expect.poll(entries).toEqual({ "credit/on": true });
    await box(words.scale).check();
    await expect.poll(entries).toEqual({ "credit/on": true, "scale/on": true });
    // Its colour and its corner are in advanced mode.
    await expect(layers.getByRole("button", { name: words.colour })).toHaveCount(0);
    await page.getByRole("button", { name: words.advanced }).click();
    await expect(layers.getByRole("button", { name: words.colour })).toHaveCount(1);
    await layers.getByRole("button", { name: words.more }).click();
    await layers.getByLabel(words.corner).selectOption({ label: words.place });
    await expect
      .poll(entries)
      .toEqual({ "credit/on": true, "scale/on": true, "scale/corner": "nw" });
    expect(await steps(page)).toBe(made + 3);
    expect((await look(page))!.cut).toEqual(first.cut);
    await expect(layers.getByText(words.uneven)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
