// SPDX-License-Identifier: GPL-3.0-or-later

// A map in the program (docs/adr/0073-the-map-element.md): drawn on the canvas
// from the data it carries, also deep in a zoom and after an undo and a redo;
// in the presentation, and in the picture of its slide; named in the list of
// the presentation's files; and drawn as a sea with a word where its data is
// missing or damaged, with everything else still there; and made by the program
// itself, from the map data that comes with it. No requests leave the page.

import { expect, test, type Page } from "@playwright/test";
import { MAP_COLOURS, insertMap } from "./map-support.ts";
import { openEmpty } from "./text-support.ts";

const MAP = { x: 0, y: 0, w: 1600, h: 900, name: "Kaukasus" };

interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  readonly screen: { width: number; height: number };
  readonly undo: { undo(): void; redo(): void };
  readonly renderer: {
    readonly stats: { imagesIncomplete: boolean };
    imagesChanged(assets: string[]): void;
  };
  readonly importing: boolean;
  cancelImport(): void;
  readonly live: { ids(): Iterable<string>; isGone(id: string): boolean };
  readonly services: {
    camera: { set(view: object): void };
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
      const { galatsaDev } = window as unknown as {
        galatsaDev: { editor(): Editor };
      };
      return (new Function(`return (${source as string})`)() as typeof act)(
        galatsaDev.editor(),
        a as A,
      );
    },
    [act.toString(), arg] as const,
  );
}

/**
 * Puts a point of the map (parts of its width and height) in the middle,
 * `zoom` times as large as it fits; `space` is the frame the map is in.
 */
async function look(
  page: Page,
  at: readonly [number, number],
  zoom = 1,
  space: string | null = null,
): Promise<void> {
  await withEditor(
    page,
    (editor, [map, [x, y], z, frame]) => {
      editor.services.selection.set([]);
      const { width, height } = editor.screen;
      editor.services.camera.set({
        space: frame,
        cx: map.x + x * map.w,
        cy: map.y + y * map.h,
        zoom: z * Math.min(width / map.w, height / map.h),
      });
    },
    [MAP, at, zoom, space] as const,
  );
}

/** The colour in the middle of a canvas. */
async function middle(page: Page, canvas = ".galatsa-canvas canvas"): Promise<string> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate((selector) => {
    const element = document.querySelector<HTMLCanvasElement>(selector)!;
    const [x, y] = [Math.floor(element.width / 2), Math.floor(element.height / 2)];
    const [r, g, b] = element.getContext("2d")!.getImageData(x, y, 1, 1).data;
    return `#${[r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("")}`;
  }, canvas);
}

const { sea, land } = MAP_COLOURS;

test("a map is drawn from the data it carries, close up and far off, undone and redone", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const requests: string[] = [];
  page.on("request", (request) => {
    const { hostname, protocol } = new URL(request.url());
    if (protocol.startsWith("http") && hostname !== "localhost")
      requests.push(request.url());
  });
  const errors = await openEmpty(page);
  await insertMap(page, MAP);
  for (const zoom of [1, 40, 2 ** 20, 0.2]) {
    await look(page, land.at, zoom);
    await expect
      .poll(() => middle(page), { message: `land at ${zoom}` })
      .toBe(land.colour);
    await look(page, sea.at, zoom);
    await expect.poll(() => middle(page), { message: `sea at ${zoom}` }).toBe(sea.colour);
  }
  // In a frame far from the middle of the canvas, where coordinates are large.
  const frame = await withEditor(
    page,
    (editor) =>
      editor.run("galatsa.basics/frame", {
        rect: { x: 1e9, y: -1e9, w: 1600, h: 900 },
        style: "rect",
      }).value as string,
    null,
  );
  await insertMap(page, { ...MAP, parent: frame });
  for (const zoom of [1, 2 ** 20]) {
    await look(page, land.at, zoom, frame);
    await expect.poll(() => middle(page), { message: `far, ${zoom}` }).toBe(land.colour);
    await look(page, sea.at, zoom, frame);
    await expect.poll(() => middle(page), { message: `far, ${zoom}` }).toBe(sea.colour);
  }
  await look(page, land.at, 1, frame);
  await withEditor(page, (editor) => editor.undo.undo(), null);
  await expect.poll(() => middle(page)).not.toBe(land.colour);
  await withEditor(page, (editor) => editor.undo.redo(), null);
  await expect.poll(() => middle(page)).toBe(land.colour);
  expect(errors).toEqual([]);
  expect(requests).toEqual([]);
});

test("a map is there in the presentation and in the picture of its slide, and named among the files", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = await openEmpty(page);
  const map = await insertMap(page, MAP);
  await withEditor(
    page,
    (editor, id) => editor.run("galatsa.routes/add-stops-from-elements", { ids: [id] }),
    map,
  );
  // The picture of the slide in the path panel, drawn by a renderer of its own.
  await expect(page.getByRole("list", { name: "Slides in the path" })).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(async (wanted) => {
          for (const image of document.querySelectorAll<HTMLImageElement>(
            'img[src^="blob:"]',
          )) {
            await image.decode().catch(() => {});
            if (!(image.naturalWidth > 0)) continue;
            const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(image, 0, 0);
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            let count = 0;
            for (let i = 0; i < data.length; i += 4) {
              const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
              const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
              if (hex === wanted) count++;
            }
            if (count > data.length / 4 / 10) return true;
          }
          return false;
        }, land.colour),
      { timeout: 30_000 },
    )
    .toBe(true);

  // The list of the presentation's files.
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Files in the presentation …" }).click();
  const files = page.getByRole("dialog", { name: "Files in the presentation" });
  await expect(files).toContainText("Map data for Kaukasus");
  await files.getByRole("button", { name: "Close" }).click();
  await expect(files).toBeHidden();
  // The canvas, whose key F5 is, has the keyboard again a moment after.
  await expect(page.locator(".galatsa-canvas")).toBeFocused();

  await page.keyboard.press("F5");
  const player = page.locator(".galatsa-player");
  await expect(player).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
  await expect
    .poll(() =>
      page.evaluate(
        ([x, y]) => {
          const canvas = document.querySelector<HTMLCanvasElement>(
            ".galatsa-player .gp-stage canvas",
          )!;
          const scale = Math.min(canvas.width / 1600, canvas.height / 900);
          const left = (canvas.width - 1600 * scale) / 2;
          const top = (canvas.height - 900 * scale) / 2;
          const d = canvas
            .getContext("2d")!
            .getImageData(
              Math.floor(left + x * 1600 * scale),
              Math.floor(top + y * 900 * scale),
              1,
              1,
            ).data;
          return `#${[d[0]!, d[1]!, d[2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
        },
        [...land.at] as [number, number],
      ),
    )
    .toBe(land.colour);
  expect(errors).toEqual([]);
});

test("a map is made from the map data that comes with the program, or stopped on the way", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const outside: string[] = [];
  page.on("request", (request) => {
    const { hostname, protocol } = new URL(request.url());
    if (protocol.startsWith("http") && hostname !== "localhost")
      outside.push(request.url());
  });
  const errors = await openEmpty(page);
  const make = (center: readonly [number, number], width: number): Promise<boolean> =>
    withEditor(
      page,
      (editor, [map, at, radii]) =>
        editor.run("galatsa.map/make", {
          ...map,
          view: {
            id: "made",
            projection: "equal-area",
            auto: true,
            center: at,
            turn: 0,
            parallels: null,
            width: radii,
            offset: [0, 0],
          },
          // The land's own colour is looked for.
          layers: { "relief/on": false, "forest/on": false },
        }).ok,
      [MAP, center, width] as const,
    );
  const elements = (): Promise<number> =>
    withEditor(
      page,
      ({ live }) => [...live.ids()].filter((id) => !live.isGone(id)).length,
      null,
    );
  const idle = (): Promise<void> =>
    expect.poll(() => withEditor(page, (editor) => editor.importing, null)).toBe(false);

  // All of Asia takes seconds; it is stopped at once.
  expect(await make([90, 40], 1)).toBe(true);
  await withEditor(page, (editor) => editor.cancelImport(), null);
  await idle();
  expect(await elements()).toBe(0);

  // The south of Norway, 900 km across: land in the middle, sea in the west.
  expect(await make([10, 61], 900 / 6371)).toBe(true);
  await expect.poll(elements, { timeout: 60_000 }).toBe(1);
  await look(page, [0.5, 0.5], 60);
  await expect.poll(() => middle(page)).toBe(land.colour);
  await look(page, [0.05, 0.5], 60);
  await expect.poll(() => middle(page)).toBe(sea.colour);
  await idle();
  await withEditor(page, (editor) => editor.undo.undo(), null);
  expect(await elements()).toBe(0);
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

test("a map whose data is missing or damaged is a sea, and what lies on it is there", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = await openEmpty(page);
  for (const [i, damaged] of [false, true].entries()) {
    const y = i * 1000;
    const result = await withEditor(
      page,
      (editor, [top, broken]) =>
        editor.run("galatsa.map/insert", {
          x: 0,
          y: top,
          w: 1600,
          h: 900,
          view: {
            id: `v${top}`,
            projection: "world",
            auto: true,
            center: [0, 0],
            turn: 0,
            parallels: null,
            width: 5.6,
            offset: [0, 0],
          },
          cut: {
            asset: `sha256-${(broken ? "b" : "a").repeat(64)}`,
            info: { mediaType: "application/vnd.galatsa.map-cut", byteLength: 4 },
          },
        }).ok,
      [y, damaged] as const,
    );
    expect(result).toBe(true);
    await withEditor(
      page,
      (editor, top) =>
        editor.run("galatsa.shape/insert", {
          kind: "rect",
          x: 700,
          y: top + 100,
          w: 200,
          h: 200,
          style: { fill: "#dc2626", stroke: null },
        }),
      y,
    );
    await withEditor(
      page,
      (editor, top) =>
        editor.services.camera.set({ space: null, cx: 800, cy: top + 200, zoom: 0.5 }),
      y,
    );
    await expect.poll(() => middle(page)).toBe("#dc2626");
    await withEditor(
      page,
      (editor, top) =>
        editor.services.camera.set({ space: null, cx: 200, cy: top + 200, zoom: 0.5 }),
      y,
    );
    await expect.poll(() => middle(page)).toBe(sea.colour);
  }
  expect(errors).toEqual([]);
});
