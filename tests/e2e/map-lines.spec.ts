// SPDX-License-Identifier: GPL-3.0-or-later

// Following the lines of a map (docs/adr/0085-following-lines-on-a-map.md), with the
// world's data: a territory between two countries along 300 km of their border, in
// four clicks, and where it is when the map shows another area; a coast, a river, the
// other way, a straight line and an island no line leads to, with what the panel says
// before each click; and a campaign of three battles, two arrows, a front and a
// territory, made in the program and shown one at a time in a presentation.

import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string; size?: { w: number; h: number } } | undefined;
    children(id: string): readonly string[];
    localPosition(id: string): { x: number; y: number };
  };
  readonly doc: {
    getMap(name: string): {
      get(id: string): { get(key: string): { get(key: string): unknown } };
    };
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { readonly undoStack: unknown[]; undo(): void };
  readonly derived: { readonly running: number };
  readonly tools: { readonly current: string };
  readonly textEdit: { readonly id: string | null };
  readonly services: {
    readonly mode: { set(mode: string): void };
    readonly camera: { set(view: object): void };
    readonly selection: { set(ids: string[]): void };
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

const VIEW = {
  projection: "equal-area",
  auto: true,
  turn: 0,
  parallels: null,
  offset: [0, 0],
} as const;
/** The middle of Norway and Sweden, 1 000 km across. */
const SCANDINAVIA = { ...VIEW, center: [12.5, 64], width: 0.16 } as const;
/** The Danube through Hungary, 640 km across. */
const HUNGARY = { ...VIEW, center: [19, 47], width: 0.1 } as const;
type View = typeof SCANDINAVIA | typeof HUNGARY;
/** The size of the map, which is drawn at this in the canvas's middle. */
const MAP = { w: 800, h: 450 };

/** Where a place is on a map: J. H. Lambert's azimuthal equal-area projection. */
function onMap(
  { center, width }: Pick<View, "center" | "width">,
  [longitude, latitude]: readonly [number, number],
): [number, number] {
  const [p0, p, turn] = [center[1], latitude, longitude - center[0]].map(
    (degrees) => (degrees * Math.PI) / 180,
  ) as [number, number, number];
  const cos = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(turn);
  const k = (Math.sqrt(2 / (1 + cos)) * MAP.w) / width;
  const y = Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(turn);
  return [MAP.w / 2 + k * Math.cos(p) * Math.sin(turn), MAP.h / 2 - k * y];
}

/** On the border between Norway and Sweden, 300 km apart. */
const SOUTH = [12.19, 63.08] as const;
const NORTH = [14.64, 65.63] as const;

/** A map in an empty presentation, in advanced mode, as large on the page as it is; its frame. */
async function open(
  page: Page,
  language: string,
  view: View,
): Promise<{ frame: string; errors: string[] }> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1500, height: 800 });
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
  const frame = await withEditor(
    page,
    (editor, { view, w, h }) => {
      editor.services.mode.set("advanced");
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
  return { frame, errors };
}

/** Waits until the map has its data for what it shows. */
async function settled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        withEditor(
          page,
          ({ live, scene, derived }) => {
            const id = [...live.ids()].find(
              (one) => live.get(one)?.type === "galatsa.map/map",
            )!;
            const { cut, view } = scene.stored(id).data as {
              cut: { for: string } | null;
              view: { id: string };
            };
            return derived.running === 0 && cut?.for === view.id;
          },
          null,
        ),
      { timeout: 120_000 },
    )
    .toBe(true);
}

/** Where a point of the map is on the page. */
async function onPage(
  page: Page,
  [x, y]: readonly [number, number],
): Promise<[number, number]> {
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  return [
    canvas.x + canvas.width / 2 + x - MAP.w / 2,
    canvas.y + canvas.height / 2 + y - MAP.h / 2,
  ];
}
async function click(page: Page, at: readonly [number, number]): Promise<void> {
  await page.mouse.click(...(await onPage(page, at)));
}
async function move(page: Page, at: readonly [number, number]): Promise<void> {
  await page.mouse.move(...(await onPage(page, at)));
}

interface Shape {
  readonly id: string;
  readonly kind: string;
  readonly closed: boolean;
  /** How many points its first run has. */
  readonly points: number;
  readonly pin: { runs: (number | number[])[][]; closed?: boolean };
  readonly from: string | null;
  readonly to: string | null;
  readonly box: { x: number; y: number; w: number; h: number };
}

/** The shapes on the map, in the order they lie. */
const shapes = (page: Page, frame: string): Promise<Shape[]> =>
  withEditor(
    page,
    ({ live, scene, doc }, frame) =>
      live
        .children(frame)
        .filter((id) => !live.isGone(id) && live.get(id)?.type === "galatsa.shape/shape")
        .map((id) => {
          const data = scene.stored(id).data as {
            kind: string;
            nodes: { closed: boolean; points: (number | object)[] }[];
            fromEl?: string;
            toEl?: string;
          };
          const { closed, points } = data.nodes[0]!;
          return {
            id,
            kind: data.kind,
            closed,
            points: typeof points[0] === "number" ? points.length / 2 : points.length,
            pin: JSON.parse(
              JSON.stringify(
                doc.getMap("elements").get(id).get("ext").get("galatsa.map.pin"),
              ),
            ) as Shape["pin"],
            from: data.fromEl ?? null,
            to: data.toEl ?? null,
            box: { ...live.localPosition(id), ...live.get(id)!.size! },
          };
        }),
    frame,
  );
const steps = (page: Page): Promise<number> =>
  withEditor(page, ({ undo }) => undo.undoStack.length, null);
const undo = (page: Page): Promise<void> =>
  withEditor(page, ({ undo }) => void undo.undo(), null);

/** What the panel says the next click does. */
const panelOf = (page: Page) => page.locator(".follow-panel [role=status]");
async function saying(page: Page, state: string): Promise<void> {
  await expect(panelOf(page)).toHaveAttribute("data-state", state, { timeout: 60_000 });
}

const WORDS = {
  nb: {
    map: "Kart",
    draw: "Tegn område",
    follow: "Følg linjene i kartet",
    along: "Følger linja. Trykk Tab for en annen vei eller en rett strek.",
  },
  en: {
    map: "Map",
    draw: "Draw a territory",
    follow: "Follow the lines on the map",
    along: "Follows the line. Press Tab for another way or a straight line.",
  },
} as const;

for (const [language, words] of Object.entries(WORDS))
  test(`a territory follows 300 km of a border in four clicks, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { frame, errors } = await open(page, language, SCANDINAVIA);
    // In quick mode too.
    await withEditor(page, ({ services }) => services.mode.set("quick"), null);
    await withEditor(page, ({ services }, id) => services.selection.set([id]), frame);
    const [south, north] = [onMap(SCANDINAVIA, SOUTH), onMap(SCANDINAVIA, NORTH)];
    const draw = async (last: "first" | "Enter"): Promise<void> => {
      await page
        .getByRole("region", { name: words.map, exact: true })
        .getByRole("button", { name: words.draw })
        .click();
      await move(page, south);
      await saying(page, "ready");
      await click(page, south);
      await move(page, north);
      await saying(page, "along");
      await expect(panelOf(page)).toHaveText(words.along);
      await click(page, north);
      await click(page, [north[0] + 80, north[1] + 10]);
      await click(page, [south[0] + 130, south[1] + 5]);
      if (last === "first") await click(page, south);
      else await page.keyboard.press("Enter");
    };
    const made = await steps(page);
    await draw("first");
    await expect(panelOf(page)).toBeHidden();
    expect(await steps(page)).toBe(made + 1);
    const [first] = await shapes(page, frame);
    expect(first).toMatchObject({ kind: "path", closed: true, pin: { closed: true } });
    // The border's own points, and the two that were put beside it.
    expect(first!.points).toBeGreaterThan(35);
    expect(first!.points).toBeLessThan(60);
    // From the south to the north, with the bend to the east that is between them.
    expect(first!.box.h).toBeGreaterThan(210);
    // The same with Enter; and the other way when it does not follow.
    await undo(page);
    await withEditor(page, ({ services }, id) => services.selection.set([id]), frame);
    await draw("Enter");
    const [again] = await shapes(page, frame);
    expect(again!.points).toBe(first!.points);
    expect(again!.pin).toEqual(first!.pin);

    // Closer to: it is where it was on Earth, and as much larger.
    await withEditor(
      page,
      (editor, view) => {
        const id = [...editor.live.ids()].find(
          (one) => editor.live.get(one)?.type === "galatsa.map/map",
        )!;
        editor.run("galatsa.map/set-view", { id, view });
      },
      { ...SCANDINAVIA, id: "closer", center: [13.5, 64.4], width: 0.08 },
    );
    await settled(page);
    const [closer] = await shapes(page, frame);
    expect(closer!.pin).toEqual(first!.pin);
    expect(closer!.box.h / first!.box.h).toBeCloseTo(2, 1);
    expect(errors).toEqual([]);
  });

test("a coast and a border are followed another way, straight, or not at all", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { frame, errors } = await open(page, "en", SCANDINAVIA);
  const [south, north] = [onMap(SCANDINAVIA, SOUTH), onMap(SCANDINAVIA, NORTH)];
  const canvas = page.locator(".galatsa-canvas");
  await canvas.focus();
  let known: string[] = [];
  /** Draws with the pen, ends it with Enter, and gives the line. */
  const line = async (steps: () => Promise<void>): Promise<Shape> => {
    await page.keyboard.press("d");
    await steps();
    await page.keyboard.press("Enter");
    const all = await shapes(page, frame);
    const made = all.find(({ id }) => !known.includes(id))!;
    known = all.map(({ id }) => id);
    return made;
  };
  // The coast of Sweden, from Sundsvall to Umeå.
  const [sundsvall, umea] = [
    [602, 354],
    [716, 219],
  ] as const;
  const coast = await line(async () => {
    await move(page, sundsvall);
    await saying(page, "ready");
    await click(page, sundsvall);
    await move(page, umea);
    await saying(page, "along");
    await click(page, umea);
  });
  expect(coast.closed).toBe(false);
  expect(coast.points).toBeGreaterThan(150);

  // The border, round by the coast in the north, straight, and along it again.
  const ways: number[] = [];
  for (const turns of [0, 1, 2, 3]) {
    const { points } = await line(async () => {
      await click(page, south);
      await move(page, north);
      await saying(page, "along");
      for (let i = 0; i < turns; i++) await page.keyboard.press("Tab");
      await saying(page, turns === 2 ? "ready" : "along");
      await click(page, north);
    });
    ways.push(points);
  }
  expect(ways[0]).toBeGreaterThan(30);
  expect(ways[1]).toBeGreaterThan(2000);
  expect(ways[2]).toBe(2);
  expect(ways[3]).toBe(ways[0]);

  // From an island to the mainland, and to a point put freely with Ctrl.
  const islands = await line(async () => {
    await click(page, [218, 287]);
    await move(page, [364, 145]);
    await saying(page, "straight");
    await click(page, [364, 145]);
    await page.keyboard.down("ControlOrMeta");
    await move(page, north);
    await saying(page, "ready");
    await click(page, north);
    await page.keyboard.up("ControlOrMeta");
  });
  expect(islands.points).toBe(3);

  // Without following anything.
  await page.keyboard.press("d");
  const follow = page.getByRole("checkbox", { name: WORDS.en.follow });
  await follow.click();
  await expect(follow).not.toBeChecked();
  await saying(page, "off");
  // The keys are the tool's again.
  await expect(canvas).toBeFocused();
  await click(page, south);
  await click(page, north);
  await page.keyboard.press("Enter");
  const all = await shapes(page, frame);
  expect(all.find(({ id }) => !known.includes(id))!.points).toBe(2);
  expect(errors).toEqual([]);
});

test("a river is followed", async ({ page }) => {
  test.setTimeout(180_000);
  const { frame, errors } = await open(page, "en", HUNGARY);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("d");
  // The Danube, from Budapest to the south of the country.
  const [budapest, baja] = [
    onMap(HUNGARY, [19.05, 47.48]),
    onMap(HUNGARY, [18.92, 46.18]),
  ];
  await move(page, budapest);
  await saying(page, "ready");
  await click(page, budapest);
  await move(page, baja);
  await saying(page, "along");
  await click(page, baja);
  await page.keyboard.press("Enter");
  const [river] = await shapes(page, frame);
  expect(river!.points).toBeGreaterThan(20);
  expect(river!.box.h).toBeGreaterThan(160);
  expect(errors).toEqual([]);
});

test("a campaign is made on a map and shown step by step", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { frame, errors } = await open(page, "en", SCANDINAVIA);
  const canvas = page.locator(".galatsa-canvas");
  const panel = page.getByRole("region", { name: "New place" });

  // Three battles, by their symbol, a click and a name.
  const battles = [
    { name: "First battle", at: [250, 330] },
    { name: "Second battle", at: [420, 390] },
    { name: "Third battle", at: [560, 300] },
  ] as const;
  for (const [i, { name, at }] of battles.entries()) {
    await canvas.focus();
    await page.keyboard.press("s");
    await expect(panel).toBeVisible();
    if (i === 0) {
      await panel.getByRole("button", { name: /^Symbol: / }).click();
      await page.getByRole("searchbox", { name: "Find a symbol" }).fill("battle");
      await page.keyboard.press("Enter");
    }
    await click(page, at);
    await expect
      .poll(() => withEditor(page, ({ textEdit }) => textEdit.id !== null, null))
      .toBe(true);
    await page.keyboard.type(name);
    await page.keyboard.press("Escape");
  }
  const places = await withEditor(
    page,
    ({ live }, frame) =>
      live
        .children(frame)
        .filter((id) => live.get(id)?.type === "galatsa.map/place" && !live.isGone(id))
        .sort((a, b) => live.localPosition(a).x - live.localPosition(b).x),
    frame,
  );
  expect(places).toHaveLength(3);

  // Two arrows, from battle to battle: a drag each.
  for (const [from, to] of [
    [battles[0], battles[1]],
    [battles[1], battles[2]],
  ] as const) {
    await canvas.focus();
    await page.keyboard.press("u");
    await move(page, from.at);
    await page.mouse.down();
    await move(page, [(from.at[0] + to.at[0]) / 2, to.at[1]]);
    await move(page, to.at);
    await page.mouse.up();
  }
  // A front along the border, and a territory behind it.
  const [south, north] = [onMap(SCANDINAVIA, SOUTH), onMap(SCANDINAVIA, NORTH)];
  await page.keyboard.press("w");
  await move(page, south);
  await saying(page, "ready");
  await click(page, south);
  await move(page, north);
  await saying(page, "along");
  await click(page, north);
  await page.keyboard.press("Enter");
  await withEditor(page, ({ services }, id) => services.selection.set([id]), frame);
  await page
    .getByRole("region", { name: "Map", exact: true })
    .getByRole("button", { name: "Draw a territory" })
    .click();
  for (const at of [
    south,
    north,
    [north[0] + 90, north[1]],
    [south[0] + 200, south[1]],
  ] as const)
    await click(page, at);
  await page.keyboard.press("Enter");

  const drawn = await shapes(page, frame);
  const kinds = drawn.map(({ kind }) => kind);
  expect(kinds.sort()).toEqual(["front", "path", "sweep", "sweep"]);
  const arrows = drawn.filter(({ kind }) => kind === "sweep");
  expect(arrows.map(({ from, to }) => [from, to])).toEqual([
    [places[0], places[1]],
    [places[1], places[2]],
  ]);
  const front = drawn.find(({ kind }) => kind === "front")!;
  const area = drawn.find(({ kind }) => kind === "path")!;
  expect(front.points).toBeGreaterThan(10);
  expect(area.points).toBeGreaterThan(35);

  // Shown one at a time, each kind in a colour of its own.
  const order = [...places, ...arrows.map(({ id }) => id), front.id, area.id];
  await withEditor(
    page,
    (editor, { frame, places, arrows, front, area, order }) => {
      const colour = (ids: readonly string[], key: string, value: string): void =>
        void editor.run("galatsa.shape/set-style", { ids, key, value });
      editor.run("galatsa.map/set-place", {
        ids: places,
        key: "color",
        value: "#ff00ff",
      });
      colour(arrows, "stroke", "#00ffff");
      colour([front], "stroke", "#ffff00");
      colour([area], "fill", "#00ff00");
      editor.run("galatsa.routes/add-stops-from-elements", { ids: [frame] });
      if (!editor.run("galatsa.routes/show-one-at-a-time", { ids: order }).ok)
        throw new Error("show-one-at-a-time did not run");
    },
    {
      frame,
      places,
      arrows: arrows.map(({ id }) => id),
      front: front.id,
      area: area.id,
      order,
    },
  );
  /** How many pixels there are of each of the four colours. */
  const seen = (): Promise<number[]> =>
    page.evaluate(async () => {
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-player canvas")!;
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
      const counts = [0, 0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]! > 250, data[i + 1]! > 250, data[i + 2]! > 250];
        const [noR, noG, noB] = [data[i]! < 5, data[i + 1]! < 5, data[i + 2]! < 5];
        if (r && noG && b) counts[0]!++;
        if (noR && g && b) counts[1]!++;
        if (r && g && noB) counts[2]!++;
        if (noR && g && noB) counts[3]!++;
      }
      return counts;
    });
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const player = page.locator(".galatsa-player");
  await expect(player).toHaveAttribute("data-phase", "stop");
  let before = [0, 0, 0, 0];
  for (let shown = 0; shown <= order.length; shown++) {
    await expect(player).toHaveAttribute("data-built", String(shown));
    // The kind that the last one is of; an arrow covers some of the places it stands on.
    const kind = shown <= 3 ? 0 : shown <= 5 ? 1 : shown - 4;
    if (shown === 0) await expect.poll(seen).toEqual(before);
    else
      await expect
        .poll(async () => (await seen())[kind]! - before[kind]!, {
          message: `${shown} shown`,
        })
        .toBeGreaterThan(20);
    before = await seen();
    if (shown < order.length) await page.keyboard.press("PageDown");
  }
  writeFileSync(testInfo.outputPath("campaign.png"), await page.screenshot());
  expect(errors).toEqual([]);
});
