// SPDX-License-Identifier: GPL-3.0-or-later

// The names on a map (docs/adr/0080-names-on-a-map.md). First: on Europe, the
// Caucasus and the Nordic countries the same names are at the same places in every
// browser, as they were when fixtures/maps/names.json was made (their pictures are
// compared by map-visual.spec.ts). Then a user at work with them in the program, in
// Norwegian and English: a name is picked with a click, dragged away, moved with a
// key, rewritten, hidden and shown again; the towns made fewer; the language changed.
// Each is one undo step, and all of it is undone.
//
// To make the stored names again, look at the difference, and check it in:
//   GALATSA_DRAW_MAPS=1 pnpm --filter @galatsa/e2e exec playwright test map-names --project chromium

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const STORED = join(import.meta.dirname, "fixtures", "maps", "names.json");
const MAPS = ["europe", "caucasus", "nordic"] as const;

/** A name's id, what is written, its size, where its lines are held and their baselines, in tenths of a line unit. */
type Written = readonly [id: string, text: string, size: number, ...at: number[]];

interface NamePlan {
  readonly names: readonly {
    readonly id: string;
    readonly size: number;
    readonly text: string;
    readonly lines: readonly { readonly x: number; readonly y: number }[];
  }[];
  readonly towns: readonly { readonly id: string }[];
}

test("the same names are at the same places in every browser", async ({ page }) => {
  test.setTimeout(180_000);
  const found: Record<string, Written[]> = {};
  for (const map of MAPS) {
    await page.goto(`http://localhost:${WEB_PORT}/map.html?map=${map}`);
    await page.waitForFunction(() => "galatsaMap" in window, null, { timeout: 60_000 });
    const { names, towns } = await page.evaluate(() =>
      (
        window as unknown as { galatsaMap: { names(): Promise<NamePlan> } }
      ).galatsaMap.names(),
    );
    const tenth = (value: number): number => Math.round(value * 10) / 10;
    found[map] = names.map(({ id, text, size, lines }) => [
      id,
      text,
      size,
      ...lines.flatMap(({ x, y }) => [tenth(x), tenth(y)]),
    ]);
    // Every town that is shown has its name.
    const named = new Set(names.map(({ id }) => id));
    expect(towns.filter(({ id }) => !named.has(id))).toEqual([]);
  }
  if (process.env["GALATSA_DRAW_MAPS"] === "1")
    writeFileSync(
      STORED,
      `{\n${Object.entries(found)
        .map(
          ([map, names]) =>
            `  ${JSON.stringify(map)}: [\n${names.map((name) => `    ${JSON.stringify(name)}`).join(",\n")}\n  ]`,
        )
        .join(",\n")}\n}\n`,
    );
  const stored = JSON.parse(readFileSync(STORED, "utf8")) as Record<string, Written[]>;
  for (const map of MAPS) {
    const words = (names: readonly Written[]) => names.map((name) => name.slice(0, 3));
    expect(words(found[map]!), map).toEqual(words(stored[map]!));
    // Projected by each browser's own sines: a tenth of a line unit is not to be seen.
    for (const [i, name] of found[map]!.entries())
      for (const [j, at] of name.slice(3).entries())
        expect(
          Math.abs((at as number) - (stored[map]![i]!.slice(3)[j] as number)),
          `${map}: ${name[1]}`,
        ).toBeLessThan(0.25);
  }
});

// ---------------------------------------------------------------------------
// In the program
// ---------------------------------------------------------------------------

interface MapLook {
  readonly language: string;
  readonly cut: {
    readonly asset: string;
    readonly for: string;
    readonly language?: string;
  } | null;
  readonly view: { readonly id: string };
  readonly layers: { readonly entries: Record<string, unknown> };
  readonly names: { readonly entries: Record<string, unknown> };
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
  readonly tools: { select(id: string): void };
  readonly renderer: {
    screenBounds(id: string): { corners: { x: number; y: number }[] } | null;
  };
  readonly services: {
    parts: { get(): { parts?: string[] } | null };
    camera: { get(): { zoom: number }; set(view: object): void };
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

const WORDS = {
  nb: {
    place: "Norge",
    map: "Kart",
    seas: "Hav",
    towns: "Hvor mange byer",
    field: "Navn på kartet",
    hide: "Skjul",
    hidden: "1 navn er skjult.",
    show: "Vis alle igjen",
    find: "Velg et navn på kartet",
    language: "Språk",
    nynorsk: "Nynorsk",
    german: "Tysk",
    advanced: "Avansert",
    norway: "Norge",
    sea: "Norskehavet",
    back: "Tilbake til kartets navn og plass",
  },
  en: {
    place: "Norway",
    map: "Map",
    seas: "Seas",
    towns: "How many towns",
    field: "Name on the map",
    hide: "Hide",
    hidden: "1 name is hidden.",
    show: "Show all again",
    find: "Choose a name on the map",
    language: "Language",
    nynorsk: "Norwegian (Nynorsk)",
    german: "German",
    advanced: "Advanced",
    norway: "Norway",
    sea: "Norwegian Sea",
    back: "Back to the map’s name and place",
  },
} as const;

for (const [language, words] of Object.entries(WORDS))
  test(`names are moved, rewritten and hidden, and change language, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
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
    await withEditor(page, (editor) => editor.tools.select("galatsa.map/new-map"), null);
    await page.keyboard.type(words.place);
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
    // As large as there is room for beside the panels: the names can be read.
    await withEditor(
      page,
      ({ services: { camera } }) => {
        const view = camera.get();
        camera.set({ ...view, zoom: 1.6 * view.zoom });
      },
      null,
    );
    const first = (await look(page))!;
    expect(first.language).toBe(language);
    const panel = page.getByRole("region", { name: words.map, exact: true });
    let made = await steps(page);
    const expectLook = async (wanted: Record<string, unknown>): Promise<void> => {
      // As long as it takes to make a map's data on a busy machine.
      await expect
        .poll(async () => ((await look(page)) ?? {}) as object, { timeout: 60_000 })
        .toMatchObject(wanted);
      made++;
      expect(await steps(page)).toBe(made);
    };

    // What there is can be chosen from a list, in the program's language, and with the keyboard.
    const find = panel.getByRole("combobox", { name: words.find });
    await expect(find.locator("option", { hasText: words.sea })).toHaveCount(1);
    await find.selectOption({ label: words.norway });
    expect(await picked(page)).toEqual(["name/c:NOR"]);
    const field = panel.getByRole("textbox", { name: words.field });
    await expect(field).toHaveValue(words.norway);

    // Where it is on the page: the frame that shows it is picked is the only thing so blue.
    const middleOf = (): Promise<{ x: number; y: number }> =>
      page.evaluate(async () => {
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        const { galatsaDev } = window as unknown as { galatsaDev: { editor(): Editor } };
        const editor = galatsaDev.editor();
        const box = document.querySelector(".galatsa-canvas")!.getBoundingClientRect();
        const [from, , to] = editor.renderer.screenBounds(editor.selection[0]!)!.corners;
        let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const canvas of document.querySelectorAll<HTMLCanvasElement>(
          ".galatsa-canvas canvas",
        )) {
          const k = canvas.width / box.width;
          // Inside the frame round the map, whose own line is as blue.
          const [left, top] = [from!.x + 8, from!.y + 8].map((n) => Math.round(n * k));
          const [w, h] = [to!.x - from!.x - 16, to!.y - from!.y - 16].map((n) =>
            Math.round(n * k),
          );
          const { data } = canvas.getContext("2d")!.getImageData(left!, top!, w!, h!);
          for (let i = 0; i < data.length; i += 4)
            if (data[i]! < 60 && data[i + 1]! < 115 && data[i + 2]! > 220) {
              const x = (left! + ((i / 4) % w!)) / k;
              const y = (top! + Math.floor(i / 4 / w!)) / k;
              [x0, x1, y0, y1] = [
                Math.min(x0, x),
                Math.max(x1, x),
                Math.min(y0, y),
                Math.max(y1, y),
              ];
            }
        }
        return { x: box.x + (x0 + x1) / 2, y: box.y + (y0 + y1) / 2 };
      });
    const at = await middleOf();
    await page.keyboard.press("Escape");
    expect(await picked(page)).toBeNull();
    await page.mouse.click(at.x, at.y);
    expect(await picked(page)).toEqual(["name/c:NOR"]);
    // Dragged into the sea; the map stays where it is.
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x - 20, at.y - 10, { steps: 3 });
    await page.mouse.move(at.x - 90, at.y - 40, { steps: 5 });
    expect((await look(page))!.names.entries).toEqual({});
    await page.mouse.up();
    await expectLook({
      names: { entries: { "c:NOR/move": expect.any(Array) as unknown } },
    });
    const moved = await middleOf();
    expect(Math.abs(moved.x - (at.x - 90))).toBeLessThan(2);
    expect(Math.abs(moved.y - (at.y - 40))).toBeLessThan(2);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => steps(page)).toBe(++made);
    expect((await middleOf()).x).toBeLessThan(moved.x);

    await field.fill("Kongeriket");
    await field.press("Enter");
    await expectLook({ names: { entries: { "c:NOR/text": "Kongeriket" } } });
    await panel.getByRole("button", { name: words.back }).click();
    await expectLook({ names: { entries: {} } });
    await expect(field).toHaveValue(words.norway);
    await panel.getByRole("button", { name: words.hide, exact: true }).click();
    await expectLook({ names: { entries: { "c:NOR/hide": true } } });
    expect(await picked(page)).toBeNull();
    await expect(find.locator("option", { hasText: words.norway })).toHaveCount(0);
    await expect(panel).toContainText(words.hidden);
    await panel.getByRole("button", { name: words.show }).click();
    await expectLook({ names: { entries: {} } });

    const count = (): Promise<number> => find.locator("option").count();
    const all = await count();
    await panel.getByRole("slider", { name: words.towns }).fill("-2");
    await expectLook({ layers: { entries: { "places/rank": -2 } } });
    await expect.poll(count).toBeLessThan(all - 10);
    // The seas' names; the sea itself is a layer without a box.
    await panel.getByRole("checkbox", { name: words.seas, exact: true }).uncheck();
    await expectLook({ layers: { entries: { "seaNames/on": false } } });

    // Norwegian and English are in the map's own data; another language is fetched.
    const languages = panel.getByRole("combobox", { name: words.language });
    await languages.selectOption({ label: words.nynorsk });
    await expectLook({ language: "nn", cut: first.cut! });
    await expect(find.locator("option", { hasText: /^Noreg$/ })).toHaveCount(1);
    await page.getByRole("button", { name: words.advanced }).click();
    await languages.selectOption({ label: words.german });
    await expectLook({ language: "de", cut: { for: first.view.id, language: "de" } });
    await expect(find.locator("option", { hasText: /^Norwegen$/ })).toHaveCount(1);

    for (; made > 1; made--) await withEditor(page, (editor) => editor.undo.undo(), null);
    expect(await look(page)).toMatchObject({
      language,
      view: first.view,
      layers: { entries: {} },
      names: { entries: {} },
    });
    expect(errors).toEqual([]);
  });
