// SPDX-License-Identifier: GPL-3.0-or-later

// Areas of one's own on a map (docs/adr/0084-areas-on-a-map.md), as a user makes them,
// in Norwegian and English: of a country that is clicked, from the panel; of the one
// under a right click, from the menu; of several, from the command search; drawn with
// clicks; with a name written in the middle; another area of the world chosen, with
// all of it following; an undo of each. Then Russia and Antarctica where a map of the
// world is cut through them, and three areas shown one at a time in a presentation.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string; size?: { w: number; h: number } } | undefined;
    parentOf(id: string): string | null;
    children(id: string): readonly string[];
    localPosition(id: string): { x: number; y: number };
  };
  readonly doc: {
    getMap(name: string): {
      get(id: string): {
        get(key: string): { get(key: string): unknown } & string;
      };
    };
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { readonly undoStack: unknown[]; undo(): void };
  readonly selection: readonly string[];
  readonly derived: { readonly running: number };
  readonly tools: { readonly current: string; select(id: string): void };
  readonly textEdit: { readonly id: string | null };
  readonly services: {
    readonly imports: { running(): boolean };
    readonly parts: { get(): { parts?: readonly string[] } | null };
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

/** What a map shows, in the numbers the program keeps it in. */
const VIEW = { auto: true, turn: 0, parallels: null, offset: [0, 0] } as const;
/** The Nordic countries, about 2 200 km across. */
const NORDIC = { ...VIEW, projection: "equal-area", center: [16, 61], width: 0.35 };
/** The size of the map, which is drawn at this in the canvas's middle. */
const MAP = { w: 800, h: 450 };

/** Waits until the map has its data for what it shows, and nothing is being made. */
async function settled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        withEditor(
          page,
          ({ live, scene, derived, services }) => {
            const id = [...live.ids()].find(
              (one) => live.get(one)?.type === "galatsa.map/map",
            );
            if (id === undefined || derived.running > 0 || services.imports.running())
              return false;
            const { cut, view } = scene.stored(id).data as {
              cut: { for: string } | null;
              view: { id: string };
            };
            return cut?.for === view.id;
          },
          null,
        ),
      { timeout: 120_000 },
    )
    .toBe(true);
}

async function insertMap(page: Page, view: object): Promise<string> {
  const frame = await withEditor(
    page,
    (editor, { view, w, h }) => {
      const made = editor.run("galatsa.map/new", {
        view: { ...view, id: "first" },
        rect: { x: 0, y: 0, w, h },
      });
      if (!made.ok) throw new Error("no map");
      editor.services.camera.set({ space: null, cx: w / 2, cy: h / 2, zoom: 1 });
      return (made.value as { frame: string }).frame;
    },
    { view, ...MAP },
  );
  await settled(page);
  return frame;
}

let views = 0;
async function setView(page: Page, view: object): Promise<void> {
  await withEditor(
    page,
    (editor, view) => {
      const { live } = editor;
      const id = [...live.ids()].find(
        (one) => live.get(one)?.type === "galatsa.map/map",
      )!;
      if (!editor.run("galatsa.map/set-view", { id, view }).ok)
        throw new Error("no view");
    },
    { ...view, id: `view-${views++}` },
  );
  await settled(page);
}

interface Area {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly pin: unknown;
  /** The box, in the map's frame. */
  readonly box: Rect;
  /** How many runs the shape has, and points in all. */
  readonly runs: number;
  readonly points: number;
  readonly fill: { readonly kind?: string };
  readonly stroke: string;
}

/** The areas there are, in the order they lie. */
const areas = (page: Page): Promise<Area[]> =>
  withEditor(
    page,
    ({ live, scene, doc }) => {
      const all = [...live.ids()].filter(
        (id) => !live.isGone(id) && live.get(id)?.type === "galatsa.shape/shape",
      );
      const order = (id: string): number =>
        live.children(live.parentOf(id) ?? "").indexOf(id);
      return all
        .sort((a, b) => order(a) - order(b))
        .map((id) => {
          const data = scene.stored(id).data as {
            nodes: { points: (number | object)[] }[];
            text?: { delta: { insert: string }[] };
            fill: { kind?: string };
            stroke: string;
          };
          const element = doc.getMap("elements").get(id);
          return {
            id,
            name: element.get("name"),
            pin: JSON.parse(
              JSON.stringify(element.get("ext").get("galatsa.map.pin") ?? null),
            ) as unknown,
            text: (data.text?.delta ?? [])
              .map(({ insert }) => insert)
              .join("")
              .trim(),
            box: { ...live.localPosition(id), ...live.get(id)!.size! },
            runs: data.nodes.length,
            points: data.nodes.reduce(
              (sum, { points }) =>
                sum + (typeof points[0] === "number" ? points.length / 2 : points.length),
              0,
            ),
            fill: data.fill,
            stroke: data.stroke,
          };
        });
    },
    null,
  );

const steps = (page: Page): Promise<number> =>
  withEditor(page, ({ undo }) => undo.undoStack.length, null);

/** Where a point of the map is on the page: the map is in the canvas's middle, as large as it is. */
async function onPage(page: Page, x: number, y: number): Promise<[number, number]> {
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  return [
    canvas.x + canvas.width / 2 + x - MAP.w / 2,
    canvas.y + canvas.height / 2 + y - MAP.h / 2,
  ];
}

const WORDS = {
  nb: {
    map: "Kart",
    make: "Lag område av",
    chosen: "Lag område av det valgte",
    of: ["Finland", "Sverige", "Norge og Danmark"],
    draw: "Tegn område",
    write: "Skriv navn i området",
    size: "Størrelse på navnet",
    name: "Riket",
  },
  en: {
    map: "Map",
    make: "Make a shape of",
    chosen: "Make a shape of what is chosen",
    of: ["Finland", "Sweden", "Norway and Denmark"],
    draw: "Draw a territory",
    write: "Write a name in it",
    size: "Size of the name",
    name: "The realm",
  },
} as const;

/** Places on the map that no name is written on: in Finland, Sweden, Norway and Denmark. */
const FINLAND = [555, 205] as const;
const SWEDEN = [385, 230] as const;

for (const [language, words] of Object.entries(WORDS))
  test(`countries become areas, and others are drawn, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1500, height: 800 });
    const errors = await open(page, language);
    const frame = await insertMap(page, NORDIC);
    const select = (): Promise<void> =>
      withEditor(page, ({ services }, id) => services.selection.set([id]), frame);
    await select();
    let made = await steps(page);
    const oneMore = async (): Promise<Area[]> => {
      await expect.poll(() => steps(page), { timeout: 30_000 }).toBe(++made);
      return areas(page);
    };

    // A click on a country, and the button in the map's panel.
    const map = page.getByRole("region", { name: words.map, exact: true });
    await page.mouse.click(...(await onPage(page, ...FINLAND)));
    await map.getByRole("button", { name: `${words.make} ${words.of[0]}` }).click();
    let [finland] = await oneMore();
    expect(finland).toMatchObject({ name: words.of[0], fill: { kind: "pattern" } });
    expect(finland!.points).toBeGreaterThan(1000);
    expect(await withEditor(page, ({ selection }) => selection, null)).toEqual([
      finland!.id,
    ]);

    // A right click on another: the menu is for that one.
    await select();
    await page.mouse.click(...(await onPage(page, ...SWEDEN)), { button: "right" });
    await page
      .getByRole("menuitem", { name: `${words.make} ${words.of[1]}`, exact: true })
      .click();
    const both = await oneMore();
    expect(both.map(({ name }) => name)).toEqual([words.of[0], words.of[1]]);
    // Beside each other, in colours that differ.
    expect(both[1]!.stroke).not.toBe(both[0]!.stroke);

    // Two, from the list in the panel and with Shift, by the command search.
    await select();
    await withEditor(
      page,
      (editor, frame) => {
        const id = editor.live
          .children(frame)
          .find((one) => editor.live.get(one)?.type === "galatsa.map/map")!;
        const parts = ["c:NOR", "c:DNK"];
        const { set } = editor.services.parts as unknown as { set(parts: object): void };
        set({ id, frame, anchor: parts[0], focus: parts[1], parts });
      },
      frame,
    );
    await page.locator(".galatsa-canvas").focus();
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type(words.chosen);
    const search = page.locator("dialog.galatsa-command-search");
    await expect(search.getByRole("option").first()).toContainText(words.chosen);
    await page.keyboard.press("Enter");
    const three = await oneMore();
    expect(three[2]!.name).toBe(words.of[2]);

    // One drawn with clicks, and closed with Enter.
    await select();
    await map.getByRole("button", { name: words.draw }).click();
    for (const [x, y] of [
      [60, 60],
      [230, 70],
      [220, 190],
      [70, 200],
    ] as const)
      await page.mouse.click(...(await onPage(page, x, y)));
    await page.keyboard.press("Enter");
    const four = await oneMore();
    const drawn = four[3]!;
    expect(drawn).toMatchObject({ runs: 1, points: 4, fill: { kind: "pattern" } });
    expect(new Set(four.map(({ stroke }) => stroke)).size).toBe(4);
    expect(drawn.pin).toMatchObject({ closed: true });

    // Its name, written at once with Enter, stands in its middle.
    await page.getByRole("button", { name: words.write }).click();
    await expect
      .poll(() => withEditor(page, ({ textEdit }) => textEdit.id, null))
      .toBe(drawn.id);
    await page.keyboard.type(words.name);
    const editing = page.locator(".galatsa-text-edit");
    await expect(editing).toHaveText(words.name);
    const at = (await editing.boundingBox())!;
    const [x, y] = await onPage(page, 145, 130);
    expect(Math.abs(at.x + at.width / 2 - x)).toBeLessThan(20);
    expect(Math.abs(at.y + at.height / 2 - y)).toBeLessThan(20);
    await page.keyboard.press("Escape");
    await expect(editing).toHaveCount(0);
    expect((await areas(page))[3]!.text).toBe(words.name);
    await expect(page.getByLabel(words.size)).toBeVisible();
    made = await steps(page);

    // Another part of the world: all are where they belong, by the pins they had.
    const before = await areas(page);
    await setView(page, { ...NORDIC, center: [18, 62], width: 0.25 });
    const after = await oneMore();
    expect(after.map(({ pin }) => pin)).toEqual(before.map(({ pin }) => pin));
    [finland] = after;
    const factor = finland!.box.w / before[0]!.box.w;
    expect(factor).toBeGreaterThan(1.35);
    expect(factor).toBeLessThan(1.45);
    // Finland and Sweden still share their border.
    const right = (area: Area): number => area.box.x + area.box.w;
    expect(right(after[1]!)).toBeGreaterThan(finland!.box.x);

    // All of it back, step by step.
    await withEditor(page, ({ undo }) => undo.undo(), null);
    expect(await areas(page)).toEqual(before);
    for (let i = 0; i < made && (await areas(page)).length > 0; i++)
      await withEditor(page, ({ undo }) => undo.undo(), null);
    expect(await areas(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

/** Makes areas of what has these ids on the map, one after another. */
async function make(page: Page, frame: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    const before = (await areas(page)).length;
    await expect
      .poll(() =>
        withEditor(
          page,
          (editor, [frame, id]) => {
            const { live, services } = editor;
            const map = live
              .children(frame!)
              .find((one) => live.get(one)?.type === "galatsa.map/map")!;
            services.selection.set([frame!]);
            const { set } = services.parts as unknown as { set(parts: object): void };
            set({ id: map, frame, anchor: id, focus: id, parts: [id] });
            return editor.run("galatsa.map/make-area", { ids: [frame] }).ok;
          },
          [frame, id] as const,
        ),
      )
      .toBe(true);
    await expect
      .poll(async () => (await areas(page)).length, { timeout: 30_000 })
      .toBe(before + 1);
  }
}

test("Russia and Antarctica are whole where the world is cut through them", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = await open(page, "en");
  const frame = await insertMap(page, {
    ...VIEW,
    projection: "equal-area",
    center: [100, 65],
    width: 1.4,
  });
  await make(page, frame, ["c:RUS", "c:ATA"]);
  const [russia, antarctica] = await areas(page);
  const box = MAP;
  // Russia is all there, with the part over the date line on its right side.
  expect(russia!.box.w).toBeLessThan(box.w);
  await setView(page, { ...VIEW, projection: "world", center: [0, 0], width: 5.6 });
  const world = await areas(page);
  // It goes from the one side of the world to the other, in one piece more.
  expect(world[0]!.box.w).toBeGreaterThan(0.6 * box.w);
  expect(world[0]!.runs).toBeGreaterThan(russia!.runs);
  // Antarctica goes along the lower edge, and covers nothing else.
  expect(world[1]!.box.y).toBeGreaterThan(0.7 * box.h);
  expect(world[1]!.box.y + world[1]!.box.h).toBeLessThan(box.h);
  await setView(page, {
    ...VIEW,
    projection: "equal-area",
    center: [0, -90],
    width: 1.2,
  });
  const south = await areas(page);
  expect(south[1]!.runs).toBe(antarctica!.runs);
  expect(south[1]!.box.w).toBeLessThan(box.w);
  expect(south.map(({ pin }) => pin)).toEqual([russia!.pin, antarctica!.pin]);
  expect(errors).toEqual([]);
});

test("three areas are shown one at a time in a presentation", async ({ page }) => {
  test.setTimeout(150_000);
  const errors = await open(page, "en");
  const frame = await insertMap(page, NORDIC);
  await make(page, frame, ["c:NOR", "c:SWE", "c:FIN"]);
  const colours = ["#ff00ff", "#00ffff", "#ffff00"];
  await withEditor(
    page,
    (editor, [frame, colours]) => {
      const { live } = editor;
      const ids = live
        .children(frame)
        .filter((id) => live.get(id)?.type === "galatsa.shape/shape" && !live.isGone(id));
      ids.forEach((id, i) =>
        editor.run("galatsa.shape/set-style", {
          ids: [id],
          key: "fill",
          value: colours[i],
        }),
      );
      editor.run("galatsa.routes/add-stops-from-elements", { ids: [frame] });
      if (!editor.run("galatsa.routes/show-one-at-a-time", { ids }).ok)
        throw new Error("show-one-at-a-time did not run");
    },
    [frame, colours] as const,
  );
  /** Which of the colours are seen, on more than a few pixels. */
  const seen = (): Promise<boolean[]> =>
    page.evaluate(async () => {
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-player canvas")!;
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
      const counts = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        if (r > 250 && g < 5 && b > 250) counts[0]!++;
        if (r < 5 && g > 250 && b > 250) counts[1]!++;
        if (r > 250 && g > 250 && b < 5) counts[2]!++;
      }
      return counts.map((count) => count > 500);
    });
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const player = page.locator(".galatsa-player");
  await expect(player).toHaveAttribute("data-phase", "stop");
  for (let shown = 0; shown <= 3; shown++) {
    await expect(player).toHaveAttribute("data-built", String(shown));
    await expect
      .poll(seen, { message: `${shown} areas` })
      .toEqual([shown > 0, shown > 1, shown > 2]);
    if (shown < 3) await page.keyboard.press("PageDown");
  }
  expect(errors).toEqual([]);
});
