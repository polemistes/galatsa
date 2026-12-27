// SPDX-License-Identifier: GPL-3.0-or-later

// Map files (docs/adr/0086-importing-map-files.md), as a user has them, in Norwegian and
// English: one with a year for each land dropped on a map, asked about in the panel, and
// put in as one undo step, in colours of their own and with their names; a GPS track
// picked from the menu, which gets a map of its own; one that is stopped while it is
// read, given up, or no map at all. The files are made here. The reader runs in its
// worker, which the tests in Node do not have.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  importFiles(files: File[], at?: object): Promise<boolean>;
  cancelImport(): void;
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string; size?: { w: number; h: number } } | undefined;
    children(id: string | null): readonly string[];
    localPosition(id: string): { x: number; y: number };
  };
  readonly doc: {
    getMap(name: string): { get(id: string): { get(key: string): unknown } };
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { readonly undoStack: unknown[]; undo(): void };
  readonly selection: readonly string[];
  readonly derived: { readonly running: number };
  readonly tools: { readonly current: string };
  readonly services: {
    readonly imports: { running(): boolean };
    camera: { set(view: object): void };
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

/** The Nordic countries, on a map in the middle of the canvas. */
async function insertMap(page: Page): Promise<string> {
  const frame = await withEditor(
    page,
    (editor) => {
      const view = {
        ...{ id: "first", projection: "equal-area", auto: true, center: [16, 61] },
        ...{ turn: 0, parallels: null, width: 0.35, offset: [0, 0] },
      };
      const rect = { x: 0, y: 0, w: 800, h: 450 };
      const made = editor.run("galatsa.map/new", { view, rect });
      if (!made.ok) throw new Error("no map");
      editor.services.camera.set({ space: null, cx: 400, cy: 225, zoom: 1 });
      return (made.value as { frame: string }).frame;
    },
    null,
  );
  await settled(page);
  return frame;
}

const settled = (page: Page): Promise<void> =>
  expect
    .poll(
      () =>
        withEditor(
          page,
          ({ derived, services }) => derived.running > 0 || services.imports.running(),
          null,
        ),
      { timeout: 120_000 },
    )
    .toBe(false);

/** Drops a file in the middle of the canvas, as the browser tells of it. */
async function drop(page: Page, name: string, text: string): Promise<void> {
  await page.evaluate(
    ([name, text]) => {
      const surface = document.querySelector<HTMLElement>(".galatsa-canvas")!;
      const { left, top, width, height } = surface.getBoundingClientRect();
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([text], name));
      const at = { clientX: left + width / 2, clientY: top + height / 2 };
      const how = { dataTransfer, cancelable: true, bubbles: true, ...at };
      surface.dispatchEvent(new DragEvent("dragover", how));
      surface.dispatchEvent(new DragEvent("drop", how));
    },
    [name, text] as const,
  );
}

const box = (west: number, south: number, east: number, north: number) => [
  [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ],
];
const feature = (type: string, coordinates: unknown, properties: object) => ({
  type: "Feature",
  properties,
  geometry: { type, coordinates },
});
/** Lands that are made up, some of them at other times than others. */
const LANDS = JSON.stringify({
  type: "FeatureCollection",
  attribution: "Made up",
  features: [
    feature("Polygon", box(6, 59, 12, 63), { land: "Vestlandia", from: 1000, to: 1914 }),
    feature("Polygon", box(12, 59, 18, 63), { land: "Midlandia", from: 1814, to: 1914 }),
    feature("Polygon", box(18, 59, 25, 63), { land: "Austlandia", from: 1814, to: 2000 }),
    feature("Polygon", box(6, 59, 25, 63), { land: "(Allandia)", from: 1814, to: 1914 }),
    feature("LineString", [[7, 60], [20, 62]], { land: "Vegen", from: 1900, to: null }), // prettier-ignore
    feature("Point", [15, 61], { land: "Byen", from: 1900, to: 1950 }),
    ...[-70, -60, -50].map(
      (x) =>
      feature("Polygon", box(x, -20, x + 5, -10), { land: "Langt borte", from: -500, to: 2000 }), // prettier-ignore
    ),
  ],
});

const WORDS = {
  nb: {
    panel: "Sett inn fra kartfil",
    insert: "Sett inn",
    amounts: ["1 område, 1 linje", "3 områder, 1 linje, 1 sted", "2 områder, 1 linje, 1 sted"], // prettier-ignore
    years: "Fila går fra 500 f.Kr. til 2000.",
    which: "Velg hvilke",
    notMap: "«side.json» er ikke et kart Galatsa kan lese.",
    file: "Sett inn fra fil …",
  },
  en: {
    panel: "Insert from a map file",
    insert: "Insert",
    amounts: ["1 territory, 1 line", "3 territories, 1 line, 1 place", "2 territories, 1 line, 1 place"], // prettier-ignore
    years: "The file goes from 500 BCE to 2000.",
    which: "Choose which",
    notMap: "“side.json” is not a map that Galatsa can read.",
    file: "Insert from a file…",
  },
} as const;

interface Made {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly text: string;
  readonly stroke: string | undefined;
}
/** What lies on the map of a frame, in order. */
const onMap = (page: Page, frame: string): Promise<Made[]> =>
  withEditor(
    page,
    ({ live, scene, doc }, frame) =>
      live
        .children(frame)
        .filter((id) => !live.isGone(id) && live.get(id)!.type !== "galatsa.map/map")
        .map((id) => {
          const { text, stroke } = scene.stored(id).data as {
            text?: { delta: { insert: string }[] };
            stroke?: string;
          };
          return {
            id,
            type: live.get(id)!.type,
            name: String(doc.getMap("elements").get(id).get("name")),
            text: (text?.delta ?? [])
              .map(({ insert }) => insert)
              .join("")
              .trim(),
            stroke,
          };
        }),
    frame,
  );
const steps = (page: Page): Promise<number> =>
  withEditor(page, ({ undo }) => undo.undoStack.length, null);

for (const [language, words] of Object.entries(WORDS))
  test(`a map file dropped on a map is asked about and put on it, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1500, height: 800 });
    const errors = await open(page, language);
    const frame = await insertMap(page);
    const before = await steps(page);
    await drop(page, "lands.geojson", LANDS);
    const panel = page.getByRole("region", { name: words.panel });
    const amount = panel.locator('[data-part="amount"]');
    // Of the last year in the file, what the map shows of it.
    await expect(panel.locator(".year")).toHaveValue("2000", { timeout: 60_000 });
    await expect(panel).toContainText(words.years);
    await expect(panel.locator('[data-tick="seen"]')).toBeChecked();
    await expect(amount).toHaveText(words.amounts[0]);

    // The year has the keyboard, and is written over.
    await expect(panel.locator(".year")).toBeFocused();
    await page.keyboard.type("1914");
    await expect(amount).toHaveText(words.amounts[1]);
    // The one that is the three others together is there, but not chosen.
    await expect(panel.locator('[data-tick="wholes"]')).not.toBeChecked();
    // One is taken out by its name.
    await panel.getByText(words.which).click();
    await panel.getByRole("checkbox", { name: "Midlandia" }).uncheck();
    await expect(amount).toHaveText(words.amounts[2]);
    await panel.getByRole("checkbox", { name: "Midlandia" }).check();
    await expect(amount).toHaveText(words.amounts[1]);
    await expect(panel.locator(".credit input")).toHaveValue("Made up");
    expect(await steps(page)).toBe(before);

    await panel.getByRole("button", { name: words.insert, exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => steps(page), { timeout: 30_000 }).toBe(before + 1);
    await settled(page);
    const made = await onMap(page, frame);
    expect(made.map(({ name, type }) => [name, type.split("/")[1]])).toEqual([
      ["Austlandia", "shape"],
      ["Vestlandia", "shape"],
      ["Midlandia", "shape"],
      ["Vegen", "shape"],
      ["", "place"],
      ["", "text"],
    ]);
    expect(made.map(({ text }) => text)).toEqual([
      "Austlandia",
      "Vestlandia",
      "Midlandia",
      "",
      "Byen",
      "Made up",
    ]);
    expect(new Set(made.slice(0, 3).map(({ stroke }) => stroke)).size).toBe(3);

    // They are as other areas: coloured one by one, and shown one at a time.
    const ids = made.slice(0, 3).map(({ id }) => id);
    const outcome = await withEditor(
      page,
      (editor, [frame, ids]) => [
        editor.run("galatsa.shape/set-style", {
          ids: [ids[0]],
          key: "fill",
          value: "#ff00ff",
        }).ok,
        editor.run("galatsa.routes/add-stops-from-elements", { ids: [frame] }).ok,
        editor.run("galatsa.routes/show-one-at-a-time", { ids }).ok,
      ],
      [frame, ids] as const,
    );
    expect(outcome).toEqual([true, true, true]);

    // All of the file is taken away at once.
    for (let i = await steps(page); i > before; i--)
      await withEditor(page, ({ undo }) => undo.undo(), null);
    expect(await onMap(page, frame)).toEqual([]);
    expect(errors).toEqual([]);
  });

test("a track picked from the menu gets a map of its own", async ({ page }) => {
  test.setTimeout(150_000);
  const errors = await open(page, "en");
  await page.locator('[data-id="editor/insert-menu"]').click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator('[role="menu"] [data-id="editor/insert-file"]').click();
  const points = [[60.39, 5.32], [60.63, 6.42], [60.16, 10.25], [59.91, 10.75]]; // prettier-ignore
  const track = points.map(([lat, lon]) => `<trkpt lat="${lat}" lon="${lon}"/>`).join("");
  await (
    await chooser
  ).setFiles({
    name: "over_the_mountains.gpx",
    mimeType: "application/gpx+xml",
    buffer: Buffer.from(
      `<gpx version="1.1"><wpt lat="60.39" lon="5.32"><name>Start</name></wpt>` +
        `<trk><name>The trip</name><trkseg>${track}</trkseg></trk></gpx>`,
    ),
  });
  const panel = page.getByRole("region", { name: WORDS.en.panel });
  const amount = panel.locator('[data-part="amount"]');
  await expect(amount).toHaveText("1 line, 1 place", { timeout: 60_000 });
  // Enter, where the source is written, is the end.
  await panel.locator(".credit input").fill("My own");
  await page.keyboard.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect.poll(() => steps(page), { timeout: 30_000 }).toBe(1);
  await settled(page);
  const [frame] = await withEditor(page, ({ live }) => [...live.children(null)], null);
  const made = await onMap(page, frame!);
  expect(made.map(({ name, text }) => name || text)).toEqual([
    "The trip",
    "Start",
    "My own",
  ]);
  // The map shows all of the track, and not much more.
  const [line, map] = await withEditor(
    page,
    ({ live }, [id, frame]) => [
      { ...live.localPosition(id!), ...live.get(id!)!.size! },
      live.get(frame!)!.size!,
    ],
    [made[0]!.id, frame] as const,
  );
  expect(line!.w).toBeGreaterThan(0.6 * map!.w);
  expect((line as { x: number }).x + line!.w).toBeLessThan(map!.w);
  expect(errors).toEqual([]);
});

test("a file is stopped while it is read, given up, and told to be no map", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors = await open(page, "nb");
  const frame = await insertMap(page);
  const before = await steps(page);
  // Stopped at once: nothing comes of it.
  const isInserted = await withEditor(
    page,
    async (editor, text) => {
      const reading = editor.importFiles([new File([text], "lands.geojson")]);
      editor.cancelImport();
      return reading;
    },
    LANDS,
  );
  expect(isInserted).toBe(false);
  const panel = page.getByRole("region", { name: WORDS.nb.panel });
  await expect(panel).toHaveCount(0);

  // Given up with Escape, in the panel and on the canvas.
  for (const place of ["panel", "canvas"]) {
    await drop(page, "lands.geojson", LANDS);
    await expect(panel.locator(".year")).toBeFocused({ timeout: 60_000 });
    if (place === "canvas") await page.locator(".galatsa-canvas").focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    expect(await withEditor(page, ({ tools }) => tools.current, null)).toBe(
      "galatsa.select/select",
    );
  }

  await drop(page, "side.json", '{"name": "side", "version": "1.0.0"}');
  await expect(page.getByText(WORDS.nb.notMap)).toBeVisible({ timeout: 60_000 });
  expect(await onMap(page, frame)).toEqual([]);
  expect(await steps(page)).toBe(before);
  expect(errors).toEqual([]);
});
