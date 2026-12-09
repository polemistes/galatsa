// SPDX-License-Identifier: GPL-3.0-or-later

// Videos and sounds in the whole program (docs/adr/0064), on the editor's
// development page with an empty document, with the small files made for the
// tests (fixtures/media/README.md):
//
// - a video file comes in with its still picture stored and plays and pauses
//   on the canvas from the properties panel, its pictures drawn into the
//   canvas; it stops when the presentation starts;
// - the presentation starts it when its slide is reached, a click on it and
//   K play and pause it without going on, and it stops when the path leaves
//   the slides that show it;
// - a file this browser cannot play is inserted with a notice and shows its
//   message on the canvas;
// - a sound comes in as a small speaker and plays to its end.
//
// Runs in the "chromium", "editor-firefox" and "editor-webkit" projects.

import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openEmpty, type Dev } from "./text-support.ts";

const VIDEO = "galatsa.media/video";
const AUDIO = "galatsa.media/audio";
const FIXTURES = new URL("./fixtures/media/", import.meta.url);

interface MediaEditor {
  readonly live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
  readonly scene: {
    element(id: string): { data: Record<string, unknown> } | undefined;
  };
  readonly importing: boolean;
  readonly media: { state(id: string): string | undefined };
  readonly presenting: {
    media: {
      state(id: string): string | undefined;
      time(id: string): { at: number } | undefined;
    };
  } | null;
  readonly renderer: {
    screenBounds(id: string): { corners: { x: number; y: number }[] } | null;
  };
  readonly services: { selection: { set(ids: string[]): void } };
  importFiles(files: File[]): Promise<boolean>;
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  fit(rect: { x: number; y: number; w: number; h: number }): void;
}

const player = (page: Page) => page.locator(".galatsa-player");

/** Ends the presentation with Escape: in full screen the first one only leaves full screen. */
async function end(page: Page): Promise<void> {
  const fullscreen = () =>
    page.evaluate(
      () => document.fullscreenElement?.classList.contains("galatsa-player") ?? false,
    );
  if (await fullscreen()) {
    await page.keyboard.press("Escape");
    await expect.poll(fullscreen).toBe(false);
    await expect(player(page)).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(player(page)).toHaveCount(0);
}

/** Imports a file of the fixtures and returns the id of the element it made. */
async function importFixture(page: Page, name: string, type: string): Promise<string> {
  const bytes = [...readFileSync(new URL(name, FIXTURES))];
  return page.evaluate(
    async ([n, b, t]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as MediaEditor;
      const before = new Set(editor.live.ids());
      const mediaType = (n as string).endsWith(".webm")
        ? "video/webm"
        : (n as string).endsWith(".mp4")
          ? "video/mp4"
          : (n as string).endsWith(".ogg")
            ? "audio/ogg"
            : "";
      await editor.importFiles([
        new File([new Uint8Array(b as number[])], n as string, { type: mediaType }),
      ]);
      for (let i = 0; i < 200 && editor.importing; i++)
        await new Promise((done) => setTimeout(done, 50));
      const made = [...editor.live.ids()].filter(
        (id) => !before.has(id) && editor.live.get(id)?.type === t,
      );
      if (made.length !== 1)
        throw new Error(`Made ${made.length} elements of ${t as string}`);
      return made[0]!;
    },
    [name, bytes, type] as const,
  );
}

const state = (page: Page, id: string) =>
  page.evaluate(
    (i) => ((window as unknown as Dev).galatsaDev.editor() as MediaEditor).media.state(i),
    id,
  );
const shownState = (page: Page, id: string) =>
  page.evaluate(
    (i) =>
      (
        (window as unknown as Dev).galatsaDev.editor() as MediaEditor
      ).presenting?.media.state(i),
    id,
  );

/** The middle of an element on the screen, in page coordinates. */
async function middleOf(
  page: Page,
  id: string,
  canvas: string,
): Promise<{ x: number; y: number }> {
  const box = (await page.locator(canvas).first().boundingBox())!;
  const at = await page.evaluate(
    ([i, presenting]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as MediaEditor & {
        presenting: { stage: { renderer: MediaEditor["renderer"] } } | null;
      };
      const renderer = presenting ? editor.presenting!.stage.renderer : editor.renderer;
      const corners = renderer.screenBounds(i as string)!.corners;
      return {
        x: corners.reduce((s, c) => s + c.x, 0) / 4,
        y: corners.reduce((s, c) => s + c.y, 0) / 4,
      };
    },
    [id, canvas.includes("gp-stage")] as const,
  );
  return { x: box.x + at.x, y: box.y + at.y };
}

/**
 * How many colours a canvas shows on a grid of 25 points inside an element:
 * the test video's pictures (and its still picture) have many, the film strip
 * that stands for a video without a picture two, and a picture that was not
 * drawn none but the background.
 */
async function coloursIn(page: Page, id: string, canvas: string): Promise<number> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate(
    ([i, selector]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as MediaEditor;
      const c = editor.renderer.screenBounds(i as string)!.corners;
      const xs = c.map((p) => p.x);
      const ys = c.map((p) => p.y);
      const x0 = Math.min(...xs);
      const y0 = Math.min(...ys);
      const w = Math.max(...xs) - x0;
      const h = Math.max(...ys) - y0;
      const el = document.querySelector<HTMLCanvasElement>(selector as string)!;
      const k = el.width / el.getBoundingClientRect().width;
      const ctx = el.getContext("2d")!;
      const out = new Set<string>();
      for (let a = 1; a <= 5; a++)
        for (let b = 1; b <= 5; b++) {
          const d = ctx.getImageData(
            Math.floor((x0 + (w * a) / 6) * k),
            Math.floor((y0 + (h * b) / 6) * k),
            1,
            1,
          ).data;
          out.add(`${d[0]},${d[1]},${d[2]},${d[3]}`);
        }
      return out.size;
    },
    [id, canvas] as const,
  );
}

/** The colours of a row of pixels across the middle of a canvas, as one string. */
async function pixels(
  page: Page,
  canvas: string,
  at: { x: number; y: number },
): Promise<string> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate(
    ([selector, p]) => {
      const c = document.querySelector<HTMLCanvasElement>(selector as string)!;
      const r = c.getBoundingClientRect();
      const scale = c.width / r.width;
      const point = p as { x: number; y: number };
      const x = Math.round((point.x - r.left) * scale);
      const y = Math.round((point.y - r.top) * scale);
      return [...c.getContext("2d")!.getImageData(x - 40, y, 80, 1).data].join(",");
    },
    [canvas, at] as const,
  );
}

test("a video comes in with its still picture, plays and pauses on the canvas, and stops when the presentation starts", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const id = await importFixture(page, "clip.webm", VIDEO);
  const facts = await page.evaluate(async (i) => {
    const dev = (
      window as unknown as {
        galatsaDev: {
          editor(): MediaEditor;
          ready: Promise<{
            state: {
              document: {
                session: { previewFacts(id: string): Promise<unknown[]> };
              } | null;
            };
          }>;
        };
      }
    ).galatsaDev;
    const editor = dev.editor();
    const asset = editor.scene.element(i)!.data["asset"] as string;
    const app = await dev.ready;
    const stills = await app.state.document!.session.previewFacts(asset);
    return { stills: stills.length };
  }, id);
  // Its still picture is stored as reduced versions of the video, and the
  // canvas shows a picture of it, not an empty box (WebKitGTK drew none from
  // a video outside the page).
  expect(facts.stills).toBeGreaterThan(0);
  await expect
    .poll(() => coloursIn(page, id, ".galatsa-canvas canvas"))
    .toBeGreaterThanOrEqual(6);
  // Selected after the import: the panel's button plays it.
  const panel = page.locator(".galatsa-ui");
  await panel.getByRole("button", { name: "Play or pause" }).click();
  await expect.poll(() => state(page, id), { timeout: 10_000 }).toBe("playing");
  // Its pictures are drawn into the canvas as it plays.
  const where = await middleOf(page, id, ".galatsa-canvas canvas");
  const first = await pixels(page, ".galatsa-canvas canvas", where);
  await expect
    .poll(() => pixels(page, ".galatsa-canvas canvas", where), { timeout: 5_000 })
    .not.toBe(first);
  expect(await coloursIn(page, id, ".galatsa-canvas canvas")).toBeGreaterThanOrEqual(6);
  await panel.getByRole("button", { name: "Play or pause" }).click();
  await expect.poll(() => state(page, id)).toBe("paused");
  await panel.getByRole("button", { name: "Play or pause" }).click();
  await expect.poll(() => state(page, id)).toBe("playing");
  // The presentation plays its own; the canvas's stops.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(player(page)).toBeVisible();
  await expect.poll(() => state(page, id)).toBe("paused");
  await end(page);
  expect(errors).toEqual([]);
});

test("the presentation starts a video when its slide is reached, a click and K play and pause it, and it stops when the path leaves it", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const video = await importFixture(page, "clip.webm", VIDEO);
  const ids = await page.evaluate((v) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as MediaEditor;
    const shape = editor.run("galatsa.shape/insert", {
      kind: "rect",
      x: 5000,
      y: 0,
      w: 400,
      h: 300,
    });
    if (!shape.ok) throw new Error("No shape");
    const stops = editor.run("galatsa.routes/add-stops-from-elements", {
      ids: [v, shape.value],
    });
    if (!stops.ok) throw new Error("No stops");
    editor.services.selection.set([]);
    return { shape: shape.value as string };
  }, video);
  expect(ids.shape).toBeTruthy();
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
  await expect.poll(() => shownState(page, video), { timeout: 10_000 }).toBe("playing");
  // A click on it pauses it, and the presentation stays at the slide.
  const at = await middleOf(
    page,
    video,
    ".galatsa-player .gp-stage canvas:not(.gp-fade)",
  );
  await page.mouse.move(at.x, at.y);
  await expect(page.locator(".gp-stage")).toHaveClass(/\bgp-link\b/);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => shownState(page, video)).toBe("paused");
  await expect(player(page)).toHaveAttribute("data-position", "0");
  // K plays what is on the screen, and pauses it again.
  await page.keyboard.press("k");
  await expect.poll(() => shownState(page, video)).toBe("playing");
  await page.keyboard.press("k");
  await expect.poll(() => shownState(page, video)).toBe("paused");
  await page.keyboard.press("k");
  await expect.poll(() => shownState(page, video)).toBe("playing");
  // The next slide does not show it: it stops, at its still picture.
  await page.keyboard.press("ArrowRight");
  await expect(player(page)).toHaveAttribute("data-position", "1");
  await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
  await expect.poll(() => shownState(page, video)).not.toBe("playing");
  await end(page);
  expect(errors).toEqual([]);
});

test("a file this browser cannot play comes in with a notice and says so on the canvas", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const plays = await page.evaluate(
    () =>
      document
        .createElement("video")
        .canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') !== "",
  );
  const id = await importFixture(page, "clip.mp4", VIDEO);
  if (plays) {
    await expect(page.locator(".galatsa-ui")).not.toContainText("cannot play");
    await expect.poll(() => state(page, id), { timeout: 10_000 }).toBe("paused");
  } else {
    await expect(page.locator(".galatsa-ui")).toContainText("This machine cannot play");
    await expect.poll(() => state(page, id), { timeout: 10_000 }).toBe("unsupported");
  }
  expect(errors.filter((e) => !/media|video|format|decode/i.test(e))).toEqual([]);
});

test("a sound comes in as a small speaker and plays to its end", async ({ page }) => {
  const errors = await openEmpty(page);
  const id = await importFixture(page, "tone.ogg", AUDIO);
  const panel = page.locator(".galatsa-ui");
  await panel.getByRole("button", { name: "Play or pause" }).click();
  await expect.poll(() => state(page, id), { timeout: 10_000 }).toBe("playing");
  // Two seconds long: it stops by itself.
  await expect.poll(() => state(page, id), { timeout: 10_000 }).toBe("paused");
  expect(errors).toEqual([]);
});

test("a background sound plays on over the next slides, and K pauses it there", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const sound = await importFixture(page, "tone.ogg", AUDIO);
  await page.evaluate((s) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as MediaEditor;
    for (const [key, value] of [
      ["across", true],
      ["loop", true],
    ] as const) {
      const set = editor.run("galatsa.media/set", { ids: [s], key, value });
      if (!set.ok) throw new Error(`No ${key}`);
    }
    const shapes = [5000, 10000].map((x) => {
      const shape = editor.run("galatsa.shape/insert", {
        kind: "rect",
        x,
        y: 0,
        w: 400,
        h: 300,
      });
      if (!shape.ok) throw new Error("No shape");
      return shape.value as string;
    });
    const stops = editor.run("galatsa.routes/add-stops-from-elements", {
      ids: [s, ...shapes],
    });
    if (!stops.ok) throw new Error("No stops");
    editor.services.selection.set([]);
  }, sound);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
  await expect.poll(() => shownState(page, sound), { timeout: 10_000 }).toBe("playing");
  for (const position of ["1", "2"]) {
    await page.keyboard.press("ArrowRight");
    await expect(player(page)).toHaveAttribute("data-position", position);
    await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
    await expect.poll(() => shownState(page, sound)).toBe("playing");
  }
  // Off its slide, the play key pauses it.
  await page.keyboard.press("k");
  await expect.poll(() => shownState(page, sound)).toBe("paused");
  await end(page);
  expect(errors).toEqual([]);
});
