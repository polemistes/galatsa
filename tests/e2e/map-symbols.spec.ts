// SPDX-License-Identifier: GPL-3.0-or-later

// The symbols of places on a map (docs/adr/0083-symbols.md): each of them drawn in
// three sizes by the program, and compared with the same stored picture in every
// browser (fixtures/symbols.png, drawn by Chromium); one chosen by its name, for the
// next places and for those that are selected, in Norwegian and English; an image of
// the user's as one, with its right colours, kept as a reusable; and one that keeps
// its size on the screen, in a flight to it and in the files that are exported.
//
// To draw the stored picture again, look at it, and check it in:
//   GALATSA_DRAW_SYMBOLS=1 pnpm --filter @galatsa/e2e exec playwright test map-symbols --project chromium

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string; size?: { w: number; h: number } } | undefined;
  };
  readonly scene: { stored(id: string): { data: Record<string, unknown> } };
  readonly selection: readonly string[];
  readonly textEdit: { readonly id: string | null };
  readonly undo: { readonly undoStack: unknown[]; undo(): void };
  renderNow(): void;
  readonly renderer: {
    readonly stats: { readonly imagesIncomplete: boolean };
    screenBounds(id: string): { x: number; y: number; w: number; h: number } | null;
  };
  readonly services: {
    selection: { set(ids: string[]): void };
    camera: { set(view: object): void };
  };
}
interface Dev {
  readonly galatsaDev: { editor(): Editor };
}

async function open(page: Page, more = "lang=en&mode=advanced"): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`http://localhost:${WEB_PORT}/?scene=empty&${more}`);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  return errors;
}

async function run<T = unknown>(page: Page, command: string, args?: unknown): Promise<T> {
  const outcome = await page.evaluate(
    ([command, args]) =>
      (window as unknown as Dev).galatsaDev.editor().run(command as string, args),
    [command, args] as const,
  );
  if (!outcome.ok) throw new Error(`${command} was refused: ${JSON.stringify(outcome)}`);
  return outcome.value as T;
}

/** The places there are, as they are stored, by the order they were made in. */
const places = (page: Page): Promise<Record<string, unknown>[]> =>
  page.evaluate(() => {
    const { live, scene } = (window as unknown as Dev).galatsaDev.editor();
    return [...live.ids()]
      .filter((id) => !live.isGone(id) && live.get(id)!.type === "galatsa.map/place")
      .map((id) => ({ id, size: live.get(id)!.size, ...scene.stored(id).data }));
  });

/** Draws until every image is there. */
const settled = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const editor = (window as unknown as Dev).galatsaDev.editor();
    for (let i = 0; i < 1000; i++) {
      editor.renderNow();
      if (!editor.renderer.stats.imagesIncomplete) return;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error("an image was not drawn");
  });

const canvasPng = async (page: Page): Promise<Buffer> =>
  Buffer.from(
    await page.evaluate(() => {
      (window as unknown as Dev).galatsaDev.editor().renderNow();
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const url = canvas.toDataURL("image/png");
      return url.slice(url.indexOf(",") + 1);
    }),
    "base64",
  );

// ---------------------------------------------------------------------------
// Every symbol
// ---------------------------------------------------------------------------

const SYMBOLS = [
  "dot",
  "ring",
  "town",
  "capital",
  "star",
  "battle",
  "fortress",
  "camp",
  "flag",
  "harbour",
  "airport",
  "mine",
  "church",
  "monastery",
  "x-mark",
];
/** The widths they are drawn in: smaller than a town's name, as a new place's, and large. */
const SIZES = [12, 20, 48];
const CELL = { w: 110, h: 64 };
const COLUMNS = 5;
const SHEET = { width: COLUMNS * CELL.w, height: 3 * CELL.h };
const STORED = join(import.meta.dirname, "fixtures", "symbols.png");
/**
 * How many of a hundred pixels round a symbol may look different (a channel by more
 * than 64 of 255). Each engine smooths edges its own way. Measured: none in Firefox,
 * at most 0.2 in WebKit; the two symbols that are most alike, a ring and a capital,
 * are 4.9 from each other.
 */
const MOST_DIFFERING = 0.5;

// A pixel of the canvas is one of the picture, also where a browser is run as on a sharper screen.
test.use({ deviceScaleFactor: 1 });

test("every symbol looks the same in every browser, in three sizes", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await open(page);
  await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: -10,
    y: -10,
    w: SHEET.width + 20,
    h: SHEET.height + 20,
    style: { fill: "#cfe3c0", stroke: null },
  });
  for (const [i, symbol] of SYMBOLS.entries()) {
    const left = (i % COLUMNS) * CELL.w;
    const y = (Math.floor(i / COLUMNS) + 0.5) * CELL.h;
    for (const [j, size] of SIZES.entries()) {
      const x = left + [11, 33, 78][j]!;
      const id = await run<string>(page, "galatsa.map/insert-place", { x, y, symbol });
      // One of the sizes in two other colours.
      const colours = j === 1 ? { color: "#7f1d1d", outline: "#fef3c7" } : {};
      for (const [key, value] of Object.entries(colours))
        await run(page, "galatsa.map/set-place", { ids: [id], key, value });
      await run(page, "galatsa.basics/resize", {
        id,
        w: size,
        h: size,
        x: x - size / 2,
        y: y - size / 2,
      });
    }
  }
  // A pixel of the canvas to a unit, with the sheet in its corner.
  await page.evaluate(({ width, height }) => {
    const { services } = (window as unknown as Dev).galatsaDev.editor();
    const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
    services.selection.set([]);
    services.camera.set({
      space: null,
      cx: Math.floor(canvas.width / 2) - (canvas.width % 2 ? -0.5 : 0),
      cy: Math.floor(canvas.height / 2) - (canvas.height % 2 ? -0.5 : 0),
      zoom: 1,
    });
    if (canvas.width < width || canvas.height < height)
      throw new Error("the canvas is too small for the sheet");
  }, SHEET);
  const drawn = await canvasPng(page);
  const sheet = Buffer.from(
    await page.evaluate(
      async ([source, { width, height }]) => {
        const image = new Image();
        image.src = `data:image/png;base64,${source}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d")!.drawImage(image, 0, 0);
        const url = canvas.toDataURL("image/png");
        return url.slice(url.indexOf(",") + 1);
      },
      [drawn.toString("base64"), SHEET] as const,
    ),
    "base64",
  );
  writeFileSync(testInfo.outputPath("symbols.png"), sheet);
  if (process.env["GALATSA_DRAW_SYMBOLS"] === "1") writeFileSync(STORED, sheet);
  expect(existsSync(STORED), `${STORED} is there`).toBe(true);
  const shares = await page.evaluate(
    async ([sources, { width, height }, { w, h }, columns, count]) => {
      const pixels = async (source: string): Promise<Uint8ClampedArray> => {
        const image = new Image();
        image.src = `data:image/png;base64,${source}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, width, height).data;
      };
      const [a, b] = [await pixels(sources[0]!), await pixels(sources[1]!)];
      return Array.from({ length: count }, (_, i) => {
        let differing = 0;
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const at =
              4 * (((i / columns) | 0) * h + y) * width + 4 * ((i % columns) * w + x);
            const most = Math.max(
              ...[0, 1, 2].map((k) => Math.abs(a[at + k]! - b[at + k]!)),
            );
            if (most > 64) differing++;
          }
        return (100 * differing) / (w * h);
      });
    },
    [
      [sheet.toString("base64"), readFileSync(STORED).toString("base64")],
      SHEET,
      CELL,
      COLUMNS,
      SYMBOLS.length,
    ] as const,
  );
  console.log(
    `${testInfo.project.name}: ${SYMBOLS.map((name, i) => `${name} ${shares[i]!.toFixed(2)}`).join(", ")}`,
  );
  for (const [i, name] of SYMBOLS.entries())
    expect.soft(shares[i], name).toBeLessThan(MOST_DIFFERING);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Choosing one
// ---------------------------------------------------------------------------

const WORDS = {
  nb: {
    panel: "Nytt sted",
    symbol: "Symbol",
    find: "Finn et symbol",
    written: "sverd",
    battle: "Slag",
    none: "Fant ikke noe symbol som heter «zzz»",
    church: "Kirke",
    file: "Fra en bildefil …",
    own: "Egne symboler",
    wrong: "«notater.txt» kan ikke brukes som symbol.",
    color: "Farge",
  },
  en: {
    panel: "New place",
    symbol: "Symbol",
    find: "Find a symbol",
    written: "swords",
    battle: "Battle",
    none: "Found no symbol called “zzz”",
    church: "Church",
    file: "From an image file …",
    own: "Own symbols",
    wrong: "“notater.txt” cannot be used as a symbol.",
    color: "Colour",
  },
} as const;

/** A red boat with a sail that is seen through, a script and an address it is not to fetch. */
const BOAT = `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30">
<script>window.__symbolRan = true</script>
<image href="https://example.com/symbol.png" width="60" height="30"/>
<path d="M0 14h60l-12 16h-36z" fill="#b91c1c"/><path d="M28 0v12h22z" fill="#1d4ed8"/></svg>`;

for (const [language, words] of Object.entries(WORDS))
  test(`a symbol is found by a word, for new places and for one that is there, in ${language}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const fetched: string[] = [];
    page.on("request", (request) => {
      if (!/^(blob|data):|localhost/.test(request.url())) fetched.push(request.url());
    });
    const errors = await open(page, `lang=${language}`);
    await page.locator(".galatsa-canvas").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("s");
    const panel = page.getByRole("region", { name: words.panel });
    const toggle = panel.getByRole("button", { name: new RegExp(`^${words.symbol}: `) });
    await toggle.click();
    const find = page.getByRole("searchbox", { name: words.find });
    await expect(find).toBeFocused();
    await page.keyboard.type("zzz");
    await expect(panel).toContainText(words.none);
    await find.fill(words.written);
    await page.keyboard.press("Enter");
    // Chosen for what comes, and the library is out of the way.
    await expect(find).toBeHidden();
    await expect(toggle).toHaveAccessibleName(`${words.symbol}: ${words.battle}`);
    const box = (await page.locator(".galatsa-canvas").boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.click(x, y);
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as Dev).galatsaDev.editor().textEdit.id !== null,
        ),
      )
      .toBe(true);
    await page.keyboard.type("Stiklestad");
    await page.keyboard.press("Escape");
    expect(await places(page)).toMatchObject([{ symbol: "battle" }]);

    // Another, for the one that is selected: the library stays, to try several.
    const side = page.getByRole("region", { name: words.symbol, exact: true });
    await side.getByRole("button", { name: `${words.symbol}: ${words.battle}` }).click();
    const all = side.getByRole("group", { name: words.symbol });
    await expect(all.getByRole("button")).toHaveCount(SYMBOLS.length);
    await all.getByRole("button", { name: words.church }).click();
    await expect.poll(() => places(page)).toMatchObject([{ symbol: "church" }]);
    await expect(all.getByRole("button", { name: words.church })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const color = page.locator(".galatsa-properties [data-key='color']");
    await expect(color).toContainText(words.color);

    // An image of the user's. One that is not is refused in words.
    const choose = async (name: string, content: string): Promise<void> => {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        side.getByRole("button", { name: words.file }).click(),
      ]);
      // What the system says the file is, is not believed.
      await chooser.setFiles({
        name,
        mimeType: "text/plain",
        buffer: Buffer.from(content),
      });
    };
    await choose("notater.txt", "Hei");
    await expect(page.locator(".galatsa-ui")).toContainText(words.wrong);
    expect(await places(page)).toMatchObject([{ symbol: "church" }]);
    await choose("boat.svg", BOAT);
    await expect.poll(async () => (await places(page))[0]!["image"]).toMatch(/^sha256-/);
    const [place] = await places(page);
    const { w, h } = place!["size"] as { w: number; h: number };
    expect(w / h).toBeCloseTo(2, 6);
    // It is offered to other places, and has the colours it has.
    const own = side.getByRole("group", { name: words.own });
    await expect(own.getByRole("button", { name: "boat.svg" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Drawn, and not only there. (Not with `toHaveJSProperty`, which makes the page of
    // Playwright's Firefox 159 crash on any element.)
    await expect
      .poll(() =>
        own.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBeGreaterThan(0);
    await expect(color).toHaveCount(0);
    await settled(page);
    expect(
      await page.evaluate(() => (window as { __symbolRan?: boolean }).__symbolRan),
    ).toBeUndefined();
    expect(fetched).toEqual([]);
    expect(errors).toEqual([]);
  });

// ---------------------------------------------------------------------------
// The user's own
// ---------------------------------------------------------------------------

test("an image as a symbol has its right colours, also where it is seen through, and is kept as a reusable", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  const id = await run<string>(page, "galatsa.map/insert-place", { x: 0, y: 0 });
  await page.evaluate(
    (id) => (window as unknown as Dev).galatsaDev.editor().services.selection.set([id]),
    id,
  );
  // Large, so that it is drawn from a smaller copy of itself too.
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 600;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "rgba(255, 0, 0, 0.5)";
    ctx.fillRect(0, 0, 600, 600);
    ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
    ctx.fillRect(600, 0, 600, 600);
    const url = canvas.toDataURL("image/png");
    return url.slice(url.indexOf(",") + 1);
  });
  await page.getByRole("button", { name: /^Symbol: / }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "From an image file …" }).click(),
  ]);
  const buffer = Buffer.from(png, "base64");
  await chooser.setFiles({ name: "faint.png", mimeType: "image/png", buffer });
  await expect.poll(async () => (await places(page))[0]!["image"]).toMatch(/^sha256-/);
  for (const across of [200, 2400]) {
    const seen = await page.evaluate(
      async ([id, across]) => {
        const editor = (window as unknown as Dev).galatsaDev.editor();
        const canvas = document.querySelector<HTMLCanvasElement>(
          ".galatsa-canvas canvas",
        )!;
        const { w } = editor.live.get(id)!.size!;
        const colours: number[][] = [];
        for (const side of [-1, 1]) {
          editor.services.camera.set({
            space: null,
            cx: (side * w) / 4,
            cy: 0,
            zoom: across / w,
          });
          for (let i = 0; ; i++) {
            editor.renderNow();
            if (!editor.renderer.stats.imagesIncomplete) break;
            if (i > 1000) throw new Error("the image was not drawn");
            await new Promise((done) => setTimeout(done, 10));
          }
          const { data } = canvas
            .getContext("2d")!
            .getImageData(canvas.width / 2, canvas.height / 2, 1, 1);
          colours.push([...data].slice(0, 3));
        }
        return colours;
      },
      [id, across] as const,
    );
    for (const [i, wanted] of [
      [255, 127, 127],
      [191, 191, 191],
    ].entries())
      for (const [k, value] of wanted.entries())
        expect(
          Math.abs(seen[i]![k]! - value),
          `${across} px across: ${JSON.stringify(seen)}`,
        ).toBeLessThanOrEqual(4);
  }

  // Kept, and put in again: the image is the same, and there once.
  const kept = page.locator("aside.reusables");
  await page.locator('[data-id="editor/reusables"]').click();
  await kept.locator('[data-id="reusable-name"]').fill("Faint");
  await kept.locator('[data-action="keep"]').click();
  await expect(kept.locator('[data-id="reusables-status"]')).toContainText("Faint");
  await kept.locator('li[data-reusable] [data-action="insert"]').click();
  await expect.poll(async () => (await places(page)).length).toBe(2);
  const [one, other] = await places(page);
  expect(other!["image"]).toBe(one!["image"]);
  await settled(page);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// A size that is kept on the screen
// ---------------------------------------------------------------------------

/** Lets the test read a saved file, instead of the system's dialog (as export-html.spec.ts). */
function saveOverPrivateFiles(): void {
  const w = window as unknown as { showSaveFilePicker?: unknown };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

/** Exports by a line of the export menu, `width` pixels wide where that is asked; the file. */
async function exported(
  page: Page,
  testInfo: TestInfo,
  line: string,
  name: string,
  width?: number,
): Promise<{ readonly path: string; readonly bytes: Buffer }> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: line }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await expect(box).toBeVisible();
  if (width !== undefined) {
    const field = box.locator('[data-option="width"] input');
    await field.fill(String(width));
    await field.press("Tab");
  }
  await box.locator('[data-id="export-file-name"]').fill(name.replace(/\.\w+$/, ""));
  const isInPlace = await page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
  // A picture is saved at once; what has a size to tell of first, waits for Save.
  const waits = width === undefined;
  if (waits) {
    await box.getByRole("button", { name: "Export" }).click();
    await expect(box.locator('[data-id="export-ready"]')).toBeVisible({
      timeout: 90_000,
    });
  }
  const save = () =>
    box.getByRole("button", { name: waits ? "Save …" : "Export" }).click();
  const path = testInfo.outputPath(name);
  if (isInPlace) {
    await save();
    await expect(page.locator(".galatsa-ui")).toContainText(`Exported to “${name}”.`, {
      timeout: 60_000,
    });
    const base64 = await page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const bytes = new Uint8Array(
        await (await (await root.getFileHandle(file)).getFile()).arrayBuffer(),
      );
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }, name);
    writeFileSync(path, Buffer.from(base64, "base64"));
  } else {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      save(),
    ]);
    await download.saveAs(path);
  }
  return { path, bytes: readFileSync(path) };
}

/** How high a colour is in a picture, as a share of the picture's height. */
type Heights = { readonly held: number; readonly growing: number };

/**
 * In the page: how many of a picture's rows have pure magenta (the symbol that keeps
 * its size) and pure green (the one that does not).
 */
function heightsIn(data: Uint8ClampedArray, width: number, height: number): Heights {
  let [held, growing] = [0, 0];
  for (let y = 0; y < height; y++) {
    let [hasHeld, hasGrowing] = [false, false];
    for (let i = 4 * y * width; i < 4 * (y + 1) * width; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r > 170 && g < 90 && b > 170) hasHeld = true;
      else if (r < 90 && g > 170 && b < 90) hasGrowing = true;
    }
    if (hasHeld) held++;
    if (hasGrowing) growing++;
  }
  return { held: held / height, growing: growing / height };
}

async function heightsOf(page: Page, bytes: Buffer, type: string): Promise<Heights> {
  return page.evaluate(
    async ([source, count]) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return (new Function(`return (${count})`)() as typeof heightsIn)(
        data,
        width,
        height,
      );
    },
    [`data:${type};base64,${bytes.toString("base64")}`, heightsIn.toString()] as const,
  );
}

/** Goes on to the next slide, looking at the stage in every frame until it is there. */
async function fly(page: Page): Promise<{ from: Heights; way: Heights[]; to: Heights }> {
  await page.evaluate((count) => {
    const look = new Function(`return (${count})`)() as typeof heightsIn;
    const player = document.querySelector<HTMLElement>(".galatsa-player")!;
    const canvas = player.querySelector<HTMLCanvasElement>(".gp-stage canvas")!;
    const seen: { phase: string; at: string; heights: Heights }[] = [];
    (window as unknown as { __seen: unknown }).__seen = seen;
    const frame = (): void => {
      // Until the presentation is closed.
      if (!player.isConnected) return;
      const { phase = "", position = "" } = player.dataset;
      const { data, width, height } = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height);
      seen.push({ phase, at: position, heights: look(data, width, height) });
      if (seen.length < 5000) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, heightsIn.toString());
  const player = page.locator(".galatsa-player");
  await expect(player).toHaveAttribute("data-phase", "stop");
  await page.waitForFunction(
    () => (window as unknown as { __seen: unknown[] }).__seen.length > 2,
  );
  await page.keyboard.press("PageDown");
  await expect(player).toHaveAttribute("data-position", "1");
  await expect(player).toHaveAttribute("data-phase", "stop", { timeout: 30_000 });
  const count = await page.evaluate(
    () => (window as unknown as { __seen: unknown[] }).__seen.length,
  );
  await page.waitForFunction(
    (count) => (window as unknown as { __seen: unknown[] }).__seen.length > count + 2,
    count,
  );
  return page.evaluate(() => {
    const seen = (
      window as unknown as { __seen: { phase: string; at: string; heights: Heights }[] }
    ).__seen;
    return {
      from: seen[0]!.heights,
      way: seen.filter(({ phase }) => phase !== "stop").map(({ heights }) => heights),
      to: seen.at(-1)!.heights,
    };
  });
}

test("a symbol keeps its size on the screen in a flight to it, and in every file", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(saveOverPrivateFiles);
  const errors = await open(page);
  const frame = await run<string>(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 1600, h: 900 },
    style: "rect",
  });
  const near = await run<string>(page, "galatsa.shape/insert", {
    kind: "rect",
    parent: frame,
    x: 740,
    y: 405,
    w: 160,
    h: 90,
    style: { fill: "#ddeeff", stroke: null },
  });
  const put = async (x: number, color: string): Promise<string> => {
    const id = await run<string>(page, "galatsa.map/insert-place", {
      parent: frame,
      x,
      y: 450,
      symbol: "fortress",
      name: "Fort",
    });
    await run(page, "galatsa.basics/resize", { id, w: 36, h: 36, x: x - 18, y: 432 });
    await run(page, "galatsa.map/set-place", { ids: [id], key: "color", value: color });
    return id;
  };
  const held = await put(800, "#ff00ff");
  await put(860, "#00ff00");
  await run(page, "galatsa.map/set-place", { ids: [held], key: "held", value: 4 });
  await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame, near] });

  await page.getByRole("button", { name: "Present", exact: true }).click();
  const check = ({ from, way, to }: Awaited<ReturnType<typeof fly>>): void => {
    // A pixel of 720 is 0.0014; the tower is 0.95 of its square.
    expect(from.held).toBeGreaterThan(0.034);
    expect(from.held).toBeLessThan(0.042);
    expect(Math.abs(from.growing - from.held)).toBeLessThan(0.004);
    expect(to.growing / from.growing).toBeGreaterThan(6);
    for (const { held } of [...way, to])
      expect(Math.abs(held - from.held)).toBeLessThan(0.004);
    // It was looked at on the way too, and not only at both ends.
    expect(
      way.some(
        ({ growing }) => growing > 1.3 * from.growing && growing < 0.8 * to.growing,
      ),
    ).toBe(true);
  };
  const flown = await fly(page);
  check(flown);
  // In full screen the first one only leaves that.
  const isFull = () => page.evaluate(() => document.fullscreenElement !== null);
  if (await isFull()) {
    await page.keyboard.press("Escape");
    await expect.poll(isFull).toBe(false);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".galatsa-player")).toHaveCount(0);

  // Pictures of the second slide: as on the screen, in any number of pixels.
  await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor();
    editor.services.selection.set([]);
    editor.services.camera.set({ space: null, cx: 820, cy: 450, zoom: 5 });
    if (editor.live.get(id) === undefined) throw new Error("no such element");
  }, held);
  for (const [line, name, type, width] of [
    ["PNG image", "small.png", "image/png", 960],
    ["PNG image", "large.png", "image/png", 3840],
    ["SVG drawing", "slide.svg", "image/svg+xml", 960],
  ] as const) {
    const { bytes } = await exported(page, testInfo, line, name, width);
    const { held, growing } = await heightsOf(page, bytes, type);
    expect(Math.abs(held - flown.to.held), name).toBeLessThan(0.004);
    expect(growing / held, name).toBeGreaterThan(6);
  }

  // The second slide's page in a PDF: one that has the other symbol grown.
  const pdf = await exported(page, testInfo, "The path as PDF", "Talk.pdf");
  const picture = testInfo.outputPath("page");
  execFileSync("pdftoppm", ["-r", "80", "-png", pdf.path, picture]);
  const pages: Heights[] = [];
  for (const file of readdirSync(testInfo.outputPath())
    .filter((name) => /^page-\d+\.png$/.test(name))
    .sort())
    pages.push(
      await heightsOf(page, readFileSync(testInfo.outputPath(file)), "image/png"),
    );
  const [slide] = pages.filter(({ held, growing }) => growing > 6 * held && held > 0);
  expect(slide, JSON.stringify(pages)).toBeDefined();
  expect(Math.abs(slide!.held - flown.to.held)).toBeLessThan(0.006);

  // The HTML file, from the disk: the same flight.
  const { path } = await exported(
    page,
    testInfo,
    "Presentation as an HTML file",
    "Talk.html",
  );
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const shown = await context.newPage();
  shown.on("pageerror", (error) => errors.push(String(error)));
  await shown.goto(pathToFileURL(path).href);
  await expect(shown.locator(".gs-start")).toHaveAttribute("data-fonts", "loaded", {
    timeout: 60_000,
  });
  await shown.getByRole("button", { name: "Start", exact: true }).click();
  check(await fly(shown));
  await context.close();
  expect(errors).toEqual([]);
});

test("an image of the user's is in the HTML file, and seen without a network", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  await page.addInitScript(saveOverPrivateFiles);
  const errors = await open(page);
  const frame = await run<string>(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 160, h: 90 },
    style: "rect",
  });
  const id = await run<string>(page, "galatsa.map/insert-place", {
    parent: frame,
    x: 80,
    y: 45,
  });
  await page.evaluate(
    (id) => (window as unknown as Dev).galatsaDev.editor().services.selection.set([id]),
    id,
  );
  await page.getByRole("button", { name: /^Symbol: / }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "From an image file …" }).click(),
  ]);
  const buffer = Buffer.from(BOAT);
  await chooser.setFiles({ name: "boat.svg", mimeType: "image/svg+xml", buffer });
  await expect.poll(async () => (await places(page))[0]!["image"]).toMatch(/^sha256-/);
  await run(page, "galatsa.basics/resize", { id, w: 120, h: 60, x: 20, y: 15 });
  await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame] });
  const { path } = await exported(
    page,
    testInfo,
    "Presentation as an HTML file",
    "Boat.html",
  );
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const asked: string[] = [];
  await context.route(/^https?:/, (route) => {
    asked.push(route.request().url());
    return route.abort();
  });
  const shown = await context.newPage();
  await shown.goto(pathToFileURL(path).href);
  await shown.getByRole("button", { name: "Start", exact: true }).click();
  await expect(shown.locator(".galatsa-player")).toHaveAttribute("data-phase", "stop", {
    timeout: 30_000,
  });
  /** The colour in the middle of the hull and in the sail. */
  const colours = (): Promise<string[]> =>
    shown.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        ".galatsa-player .gp-stage canvas",
      )!;
      const ctx = canvas.getContext("2d")!;
      return [
        [0.5, 0.6],
        [0.525, 0.344],
      ].map(([x, y]) =>
        ctx
          .getImageData(canvas.width * x!, canvas.height * y!, 1, 1)
          .data.slice(0, 3)
          .join(),
      );
    });
  await expect.poll(colours, { timeout: 30_000 }).toEqual(["185,28,28", "29,78,216"]);
  expect(
    await shown.evaluate(() => (window as { __symbolRan?: boolean }).__symbolRan),
  ).toBeUndefined();
  expect(asked).toEqual([]);
  await context.close();
  expect(errors).toEqual([]);
});
