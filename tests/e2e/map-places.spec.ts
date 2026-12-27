// SPDX-License-Identifier: GPL-3.0-or-later

// Places on a map (docs/adr/0082-places-and-pins.md), as a user makes them, in
// Norwegian and English: towns looked up by their names, which are put where they are;
// a click and a name; the name dragged to another side, and the symbol made larger; the
// area changed, with all of it following; a title loosened from the map that does not;
// an undo of each. Then ten places shown one at a time in a presentation.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string; size?: { w: number; h: number } } | undefined;
    parentOf(id: string): string | null;
    localPosition(id: string): { x: number; y: number };
  };
  readonly doc: {
    getMap(name: string): {
      get(id: string): { get(key: string): { get(key: string): unknown } };
    };
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { readonly undoStack: unknown[]; undo(): void };
  readonly selection: readonly string[];
  readonly derived: { readonly running: number };
  readonly tools: { readonly current: string; select(id: string): void };
  readonly textEdit: { readonly id: string | null };
  readonly renderer: {
    screenBounds(id: string): { corners: { x: number; y: number }[] } | null;
  };
  readonly services: {
    camera: { get(): { zoom: number }; set(view: object): void };
    selection: { set(ids: string[]): void };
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

async function open(page: Page, language: string): Promise<string[]> {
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
  return errors;
}

/** Inserts a map of a country, and waits for its data. */
async function insertMap(page: Page, country: string): Promise<void> {
  await withEditor(page, (editor) => editor.tools.select("galatsa.map/new-map"), null);
  await page.keyboard.type(country);
  await page.keyboard.press("Enter");
  await expect
    .poll(
      () =>
        withEditor(
          page,
          ({ live, scene, derived }) => {
            const id = [...live.ids()].find(
              (one) => live.get(one)?.type === "galatsa.map/map",
            );
            if (id === undefined || derived.running > 0) return false;
            const { cut, view } = scene.stored(id).data as {
              cut: { for: string } | null;
              view: { id: string };
            };
            return cut?.for === view.id;
          },
          null,
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
}

interface Place {
  readonly id: string;
  readonly name: string;
  readonly side: string;
  readonly pin: { readonly at: [number, number] } | { readonly off: true };
  /** Its middle in the map's frame, and on the page. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly on: { readonly x: number; readonly y: number };
}

/** The places there are, by the names they have. */
async function places(page: Page): Promise<Record<string, Place>> {
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  const found = await withEditor(
    page,
    ({ live, scene, doc, renderer }) =>
      [...live.ids()]
        .filter((id) => !live.isGone(id) && live.get(id)?.type === "galatsa.map/place")
        .map((id) => {
          const { x, y } = live.localPosition(id);
          const { w, h } = live.get(id)!.size!;
          const [from, , to] = renderer.screenBounds(id)!.corners;
          const { side, text } = scene.stored(id).data as {
            side: string;
            text: { delta: { insert: string }[] };
          };
          return {
            id,
            side,
            name: text.delta
              .map(({ insert }) => insert)
              .join("")
              .trim(),
            pin: doc.getMap("elements").get(id).get("ext").get("galatsa.map.pin"),
            x: x + w / 2,
            y: y + h / 2,
            w,
            on: { x: (from!.x + to!.x) / 2, y: (from!.y + to!.y) / 2 },
          };
        }),
    null,
  );
  return Object.fromEntries(
    (found as Place[]).map((place) => [
      place.name,
      { ...place, on: { x: canvas.x + place.on.x, y: canvas.y + place.on.y } },
    ]),
  );
}

const steps = (page: Page): Promise<number> =>
  withEditor(page, ({ undo }) => undo.undoStack.length, null);

const WORDS = {
  nb: {
    country: "Norge",
    map: "Kart",
    add: "Legg til sted …",
    panel: "Nytt sted",
    find: "Finn en by",
    added: "Bergen er lagt til.",
    away: "Paris",
    outside: "Paris ligger utenfor det kartet viser. Endre utsnittet først.",
    done: "Ferdig",
    change: "Endre utsnitt",
    names: "Velg et navn på kartet",
    own: "Gjør om til eget sted",
    loosen: "Løsne fra kartet",
    fasten: "Fest til kartet",
    symbol: "Symbol",
    star: "Stjerne",
  },
  en: {
    country: "Norway",
    map: "Map",
    add: "Add a place …",
    panel: "New place",
    find: "Find a town",
    added: "Bergen was added.",
    away: "Paris",
    outside: "Paris is outside what the map shows. Change the area first.",
    done: "Done",
    change: "Change the area",
    names: "Choose a name on the map",
    own: "Make it a place of its own",
    loosen: "Loosen from the map",
    fasten: "Fasten to the map",
    symbol: "Symbol",
    star: "Star",
  },
} as const;

for (const [language, words] of Object.entries(WORDS))
  test(`places are put on a map, named, and follow it, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const errors = await open(page, language);
    await insertMap(page, words.country);
    // As large as there is room for beside the panels.
    await withEditor(
      page,
      ({ services: { camera } }) => {
        const view = camera.get();
        camera.set({ ...view, zoom: 1.6 * view.zoom });
      },
      null,
    );

    // Towns by their names, one after another, from the map's panel.
    const map = page.getByRole("region", { name: words.map, exact: true });
    await map.getByRole("button", { name: words.add }).click();
    const panel = page.getByRole("region", { name: words.panel });
    const field = panel.getByRole("combobox", { name: words.find });
    await expect(field).toBeFocused();
    await page.keyboard.type("Bergen");
    await expect(panel.getByRole("option").first()).toContainText("Bergen");
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("status")).toHaveText(words.added);
    await expect(field).toHaveValue("");
    await page.keyboard.type("Trondheim");
    // Before the list has it.
    await page.keyboard.press("Enter");
    await expect.poll(async () => Object.keys(await places(page))).toHaveLength(2);
    await page.keyboard.type(words.away);
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("status")).toHaveText(words.outside);
    await panel.getByRole("button", { name: words.done }).click();
    await expect(panel).toBeHidden();
    const first = await places(page);
    const at = (place: Place): [number, number] =>
      "at" in place.pin ? place.pin.at : [NaN, NaN];
    expect(at(first["Bergen"]!)[0]).toBeCloseTo(5.32, 0);
    expect(at(first["Bergen"]!)[1]).toBeCloseTo(60.39, 0);
    expect(at(first["Trondheim"]!)[1]).toBeCloseTo(63.43, 0);

    // The key, a click, and a name.
    await page.keyboard.press("Escape");
    await page.keyboard.press("s");
    await expect(panel).toBeVisible();
    const bergen = first["Bergen"]!.on;
    const click = { x: bergen.x - 50, y: bergen.y - 50 };
    await page.mouse.click(click.x, click.y);
    await expect
      .poll(() => withEditor(page, ({ textEdit }) => textEdit.id !== null, null))
      .toBe(true);
    await expect(panel).toBeHidden();
    await page.keyboard.type("Slaget");
    await page.keyboard.press("Escape");
    const slag = (await places(page))["Slaget"]!;
    expect(Math.hypot(slag.on.x - click.x, slag.on.y - click.y)).toBeLessThan(1);
    expect(slag.side).toBe("e");
    let made = await steps(page);

    // The handle at the end of its name takes the name to the other side.
    const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 3 });
      await page.mouse.move(to.x, to.y, { steps: 3 });
      await page.mouse.up();
      await expect.poll(() => steps(page)).toBe(++made);
    };
    const handles = await withEditor(
      page,
      ({ live, scene, services }, id) => {
        const { scale } = scene.stored(id).data as { scale: number };
        const { zoom } = services.camera.get();
        // The size of the letters and of the symbol, on the screen.
        return { letters: 24 * scale * zoom, symbol: live.get(id)!.size!.w * zoom };
      },
      slag.id,
    );
    const { letters, symbol } = handles;
    // "Slaget" is about 3.4 of its letters' size long.
    const end = { x: slag.on.x + symbol / 2 + 3.7 * letters, y: slag.on.y };
    await drag(end, { x: slag.on.x - symbol / 2 - 0.4 * letters, y: slag.on.y });
    expect((await places(page))["Slaget"]!).toMatchObject({ side: "w", pin: slag.pin });
    // The one under the symbol makes it larger, about its middle.
    const under = { x: slag.on.x, y: slag.on.y + symbol / 2 + letters };
    await drag(under, { x: under.x, y: slag.on.y + 2 * (under.y - slag.on.y) });
    const larger = (await places(page))["Slaget"]!;
    // The mouse goes to whole pixels in some browsers.
    expect(larger.w / slag.w).toBeGreaterThan(1.8);
    expect(larger.w / slag.w).toBeLessThan(2.2);
    expect(larger.pin).toEqual(slag.pin);
    const symbols = page.getByRole("region", { name: words.symbol, exact: true });
    await symbols.getByRole("button", { name: `${words.symbol}: ` }).click();
    await symbols.getByRole("button", { name: words.star, exact: true }).click();
    await expect.poll(() => steps(page)).toBe(++made);

    // One is loosened from the map, from the menu of a right click.
    const trondheim = (await places(page))["Trondheim"]!;
    await page.mouse.click(trondheim.on.x, trondheim.on.y, { button: "right" });
    await page.getByRole("menuitem", { name: words.loosen }).click();
    await expect.poll(() => steps(page)).toBe(++made);
    expect((await places(page))["Trondheim"]!.pin).toEqual({ off: true });

    // A town of the map, picked in its list of names, becomes a place of its own.
    await withEditor(
      page,
      ({ live, services }, id) => services.selection.set([live.parentOf(id)!]),
      slag.id,
    );
    const names = map.getByRole("combobox", { name: words.names });
    await names.selectOption({ label: "Oslo" });
    await map.getByRole("button", { name: words.own }).click();
    await expect.poll(() => steps(page)).toBe(++made);
    const oslo = (await places(page))["Oslo"]!;
    expect(at(oslo)[0]).toBeCloseTo(10.75, 0);
    expect(at(oslo)[1]).toBeCloseTo(59.9, 0);
    // There is one Oslo on the map.
    await withEditor(
      page,
      ({ live, services }, id) => services.selection.set([live.parentOf(id)!]),
      slag.id,
    );
    await expect(names.locator("option", { hasText: "Trondheim" })).toHaveCount(0);
    await expect(names.locator("option", { hasText: "Oslo" })).toHaveCount(0);

    // Another area: what is pinned follows, as it is chosen and when it is done.
    const before = await places(page);
    await withEditor(
      page,
      ({ live, services }, id) => services.selection.set([live.parentOf(id)!]),
      slag.id,
    );
    await map.getByRole("button", { name: words.change }).click();
    const canvas = page.locator(".galatsa-canvas");
    await canvas.focus();
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowUp");
    const drawn = await places(page);
    await page.keyboard.press("Enter");
    await expect.poll(() => steps(page)).toBe(++made);
    const after = await places(page);
    for (const name of ["Bergen", "Slaget", "Oslo"]) {
      expect(after[name]!.pin).toEqual(before[name]!.pin);
      const [was, is] = [before[name]!, after[name]!];
      expect(Math.hypot(is.x - was.x, is.y - was.y)).toBeGreaterThan(20);
      // Drawn there already while the area was chosen.
      expect(
        Math.hypot(is.on.x - drawn[name]!.on.x, is.on.y - drawn[name]!.on.y),
      ).toBeLessThan(1);
    }
    // Nearer: farther from each other, by as much as the map is.
    const apart = (all: Record<string, Place>): number =>
      Math.hypot(
        all["Bergen"]!.x - all["Slaget"]!.x,
        all["Bergen"]!.y - all["Slaget"]!.y,
      );
    expect(apart(after) / apart(before)).toBeGreaterThan(1.2);
    expect(apart(after) / apart(before)).toBeLessThan(1.3);
    const { x, y } = before["Trondheim"]!;
    expect(after["Trondheim"]).toMatchObject({ x, y });

    // Fastened, it belongs where it now stands. Then all of it back, step by step.
    await page.mouse.click(after["Trondheim"]!.on.x, after["Trondheim"]!.on.y, {
      button: "right",
    });
    await page.getByRole("menuitem", { name: words.fasten }).click();
    await expect.poll(() => steps(page)).toBe(++made);
    expect(at((await places(page))["Trondheim"]!)[1]).not.toBeCloseTo(
      at(trondheim)[1],
      1,
    );
    await withEditor(page, ({ undo }) => undo.undo(), null);
    await withEditor(page, ({ undo }) => undo.undo(), null);
    expect(await places(page)).toEqual(before);
    while ((await steps(page)) > 0)
      await withEditor(page, ({ undo }) => undo.undo(), null);
    expect(await places(page)).toEqual({});
    expect(errors).toEqual([]);
  });

test("ten places are shown one at a time in a presentation", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, "en");
  await insertMap(page, "Norway");
  const made = await withEditor(
    page,
    (editor) => {
      const { live } = editor;
      const map = [...live.ids()].find((id) => live.get(id)?.type === "galatsa.map/map")!;
      const frame = live.parentOf(map)!;
      const ids: string[] = [];
      for (let i = 0; i < 10; i++) {
        const outcome = editor.run("galatsa.map/add-place", {
          frame,
          at: [8 + 0.7 * i, 59 + 1.1 * i],
          name: `${i + 1}`,
        });
        if (!outcome.ok) throw new Error(`add-place ${i}: ${JSON.stringify(outcome)}`);
        ids.push(outcome.value as string);
      }
      editor.run("galatsa.map/set-place", { ids, key: "color", value: "#ff00ff" });
      editor.run("galatsa.routes/add-stops-from-elements", { ids: [frame] });
      const slide = editor.run("galatsa.routes/show-one-at-a-time", { ids });
      if (!slide.ok) throw new Error("show-one-at-a-time did not run");
      return ids;
    },
    null,
  );
  expect(made).toHaveLength(10);
  /** How many symbols of the places' own colour are seen, by the rows they are on. */
  const seen = (): Promise<number> =>
    page.evaluate(async () => {
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-player canvas")!;
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
      let count = 0;
      let isIn = false;
      for (let y = 0; y < height; y++) {
        let has = false;
        for (let x = 0; x < width && !has; x++) {
          const i = 4 * (y * width + x);
          has = data[i]! > 200 && data[i + 1]! < 60 && data[i + 2]! > 200;
        }
        if (has && !isIn) count++;
        isIn = has;
      }
      return count;
    });
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const player = page.locator(".galatsa-player");
  await expect(player).toHaveAttribute("data-phase", "stop");
  for (let shown = 0; shown <= 10; shown++) {
    await expect(player).toHaveAttribute("data-built", String(shown));
    await expect.poll(seen, { message: `${shown} places` }).toBe(shown);
    if (shown < 10) await page.keyboard.press("PageDown");
  }
  expect(errors).toEqual([]);
});
