// SPDX-License-Identifier: GPL-3.0-or-later

// Paths and slides on the development page (docs/adr/0013-routes-and-stops.md,
// docs/adr/0018-path-panel-and-side-panels.md), through the path panel at the
// left and the chosen slide in the properties column, with the mouse and the
// keyboard: the path panel is there from the start; a slide from the visible
// area makes the first path; a slide from a selected frame follows the frame
// when it is dragged, its thumbnail shows the change within a second, and a
// click on the slide flies the camera there; a slide dragged to another place
// in the list is one undo step that Ctrl+Z takes back; Alt and the arrows
// move a slide with the keyboard, and the cross takes it out of the path; a
// second path visits the same slide, and renaming it renames it in both;
// deleting it warns, in the program's own dialog, that two paths use it, and
// Cancel keeps it; deleting anyway takes it out of both paths, and Ctrl+Z
// brings it back to both; the path is drawn on the canvas while it is edited there; Shift+R folds the
// panel. A second test: the panels' widths and the folded panel are kept
// after a reload, and the edges are dragged and moved with the keyboard.
// Elements shown one at a time (docs/adr/0024): from the toolbar over the
// selection and its context menu, listed under their slide in the order
// they were selected, moved by a drag and with the keyboard, taken out with
// the cross, each one undo step.
// Runs in the "chromium" and "editor-firefox" projects (and "editor-webkit"
// where Playwright's WebKit runs).

import { expect, test, type Page } from "@playwright/test";
import { PATH_PANEL_WIDE_FONT, THUMBNAILS_STALL } from "./known-bugs.ts";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

/** A frame named "Intro" at (100, 100), 300 x 200, as a fragment the basics' paste takes. */
const FRAME_FRAGMENT = {
  elements: {
    frameIntro: {
      type: "core/frame",
      typeVersion: 1,
      parent: null,
      order: "a0",
      pos: { x: 100, y: 100, space: null },
      rebase: null,
      size: { w: 300, h: 200 },
      name: "Intro",
      locked: false,
      rev: {},
      deleted: {},
      dissolved: false,
      purged: false,
      refs: [],
      ext: {},
      data: { style: "rect", fill: "#fef3c7", stroke: "#92400e", strokeWidth: 2 },
    },
  },
  roots: ["frameIntro"],
  stops: {},
  routes: {},
  fallbackViews: {},
  assets: {},
};

interface DevEditor {
  doc: {
    getMap(name: string): {
      toJSON(): Record<string, unknown>;
    };
  };
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: { selection: { set(ids: readonly string[]): void } };
  camera: { space: string | null; cx: number; cy: number; zoom: number };
  scene: { offset(from: string | null, to: string | null): { x: number; y: number } };
  live: {
    worldOrigin(id: string): { x: number; y: number };
    get(id: string): { size?: { w: number; h: number } } | undefined;
  };
  projection(space: string | null): { scale: number; ox: number; oy: number };
  undo: { undoStack: unknown[] };
}

/** Runs `fn` with the page's editor. */
async function withEditor<T, A>(
  page: Page,
  fn: (editor: DevEditor, arg: A) => T,
  arg: A,
): Promise<T> {
  return page.evaluate(
    ([source, a]) => {
      const editor = (
        window as unknown as { galatsaDev: { editor(): DevEditor | null } }
      ).galatsaDev.editor();
      if (editor === null) throw new Error("No editor");
      return (new Function(`return (${source as string})`)() as typeof fn)(
        editor,
        a as A,
      );
    },
    [fn.toString(), arg] as const,
  );
}

interface RouteState {
  /** Live routes' visits, as stop ids in playing order (removed stops left out). */
  routes: string[][];
  names: Record<string, string>;
  notes: Record<string, string>;
  undoSteps: number;
}

/** The routes as the document holds them now. */
async function routes(page: Page): Promise<RouteState> {
  return withEditor(
    page,
    (editor) => {
      type Marks = Record<string, { seen: Record<string, string> }>;
      const stops = editor.doc.getMap("stops").toJSON() as Record<
        string,
        { name: string; notes: string; deleted: Marks }
      >;
      const all = editor.doc.getMap("routes").toJSON() as Record<
        string,
        {
          order: string;
          deleted: Marks;
          entries: Record<string, { stop: string; order: string }>;
        }
      >;
      // A record is removed while a mark lists it (fresh records here have no
      // concurrent work, so any mark that lists the id is current).
      const removed = (id: string, marks: Marks) =>
        Object.values(marks).some((mark) => Object.hasOwn(mark.seen, id));
      const byKey = (a: [string, { order: string }], b: [string, { order: string }]) =>
        a[1].order < b[1].order ? -1 : a[1].order > b[1].order ? 1 : a[0] < b[0] ? -1 : 1;
      const live = Object.entries(all)
        .filter(([id, r]) => !removed(id, r.deleted))
        .sort(byKey);
      return {
        routes: live.map(([, r]) =>
          Object.entries(r.entries)
            .sort(byKey)
            .map(([, e]) => e.stop)
            .filter((s) => stops[s] !== undefined && !removed(s, stops[s].deleted)),
        ),
        names: Object.fromEntries(Object.entries(stops).map(([id, s]) => [id, s.name])),
        notes: Object.fromEntries(Object.entries(stops).map(([id, s]) => [id, s.notes])),
        undoSteps: editor.undo.undoStack.length,
      };
    },
    null,
  );
}

/** The colour of a canvas pixel at a point in CSS pixels of the canvas, after the next frame. */
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    async ([px, py]) => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const ratio = canvas.width / canvas.clientWidth;
      const data = canvas
        .getContext("2d")!
        .getImageData(Math.round(px! * ratio), Math.round(py! * ratio), 1, 1).data;
      return [data[0]!, data[1]!, data[2]!];
    },
    [x, y],
  );
}

async function open(page: Page): Promise<void> {
  await page.goto(URL);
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
}

/** The thumbnail's picture of the slide at `index` of the list (null before it is drawn). */
function picture(page: Page, index: number): Promise<string | null> {
  return page
    .getByRole("list", { name: "Slides in the path" })
    .getByRole("listitem")
    .nth(index)
    .locator("img")
    .first()
    .getAttribute("src", { timeout: 1000 })
    .catch(() => null);
}

/**
 * The colour of a thumbnail's picture at a point of the canvas (root space),
 * for a slide showing the area from (0, 0), `w` by `h`, fitted into it and
 * centred; white while there is no picture yet.
 */
function thumbnailPixel(
  page: Page,
  index: number,
  point: { x: number; y: number },
  w: number,
  h: number,
): Promise<number[]> {
  return page.evaluate(
    async ([i, px, py, rw, rh]) => {
      const items = document.querySelectorAll('[aria-label="Slides in the path"] > li');
      const img = items[i!]?.querySelector("img");
      if (!img || !img.complete || img.naturalWidth === 0) return [255, 255, 255];
      await img.decode().catch(() => {});
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const scale = Math.min(canvas.width / rw!, canvas.height / rh!);
      const x = (canvas.width - rw! * scale) / 2 + px! * scale;
      const y = (canvas.height - rh! * scale) / 2 + py! * scale;
      const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
      return [d[0]!, d[1]!, d[2]!];
    },
    [index, point.x, point.y, w, h] as const,
  );
}

test("paths and slides through the path panel, each action one undo step", async ({
  page,
  browserName,
}) => {
  test.fail(browserName === "webkit", THUMBNAILS_STALL);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await open(page);
  const surface = page.locator(".galatsa-canvas");
  await expect(surface).toBeVisible();
  const box = (await surface.boundingBox())!;

  // A frame on the canvas, and the camera with the canvas origin at the top left.
  const pasted = await withEditor(
    page,
    (editor, fragment) => {
      const outcome = editor.run("galatsa.basics/paste", { fragment });
      return outcome.ok ? (outcome.value as { ids: string[] }).ids[0]! : null;
    },
    FRAME_FRAGMENT,
  );
  expect(pasted).not.toBeNull();
  const frame = pasted!;
  await withEditor(
    page,
    (editor, size) => {
      (
        editor as unknown as {
          services: { camera: { set(v: unknown): void } };
        }
      ).services.camera.set({ space: null, cx: size.w / 2, cy: size.h / 2, zoom: 1 });
      editor.services.selection.set([]);
    },
    { w: box.width, h: box.height },
  );

  // The path panel is there from the start, at the left of the canvas.
  const panel = page.getByRole("region", { name: "Paths" });
  await expect(panel.getByRole("heading", { name: "Paths" })).toBeVisible();
  await expect(panel.getByText("No paths yet")).toBeVisible();
  const panelBox = (await panel.boundingBox())!;
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(box.x + 1);
  const steps = panel.getByRole("list", { name: "Slides in the path" });
  const slide = page.getByRole("region", { name: /Selected slide/ });
  await expect(slide).toHaveCount(0);

  // A slide from the visible area: the first path.
  const start = await routes(page);
  await panel.getByRole("button", { name: "Slide from the visible area" }).click();
  await expect(steps.getByRole("listitem")).toHaveCount(1);
  let now = await routes(page);
  expect(now.routes).toHaveLength(1);
  expect(now.routes[0]).toHaveLength(1);
  expect(now.undoSteps).toBe(start.undoSteps + 1);
  const viewStop = now.routes[0]![0]!;
  // Its thumbnail comes in the screen format, 16:9.
  await expect.poll(() => picture(page, 0)).not.toBeNull();
  const thumb = (await steps.locator(".thumbnail").first().boundingBox())!;
  expect(thumb.width / thumb.height).toBeCloseTo(16 / 9, 1);

  // A slide from the selected frame, named after the frame.
  await withEditor(page, (editor, id) => editor.services.selection.set([id]), frame);
  // Behind "More for the path", with the other choices used less often.
  await panel.getByRole("button", { name: "More for the path" }).click();
  await panel.getByRole("button", { name: "Slides from selected elements" }).click();
  await expect(panel.getByRole("group", { name: "More for the path" })).toHaveCount(0);
  await expect(steps.getByRole("listitem")).toHaveCount(2);
  await expect(steps.getByRole("listitem").nth(1)).toContainText("Intro");
  now = await routes(page);
  const frameStop = now.routes[0]![1]!;
  expect(now.undoSteps).toBe(start.undoSteps + 2);

  // The button kept the keyboard on the canvas: Ctrl+Z takes the slide back, redo brings it.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(steps.getByRole("listitem")).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(steps.getByRole("listitem")).toHaveCount(2);

  // The path on the canvas, while it is edited there: the numbered mark of
  // the first slide, in the middle of the area it was made of. Not drawn
  // otherwise.
  const markColours = [
    [0x7c, 0x3a, 0xed],
    [0xdb, 0x27, 0x77],
  ];
  expect(markColours).not.toContainEqual(
    await pixel(page, box.width / 2 + 7, box.height / 2),
  );
  await panel.getByRole("button", { name: "Edit path" }).click();
  expect(markColours).toContainEqual(
    await pixel(page, box.width / 2 + 7, box.height / 2),
  );
  await panel.getByRole("button", { name: "Done" }).click();

  // Drag the frame with the mouse, once it is selected: the slide follows it,
  // and the thumbnail of the first slide, which shows it, shows it where it
  // went within a second. Read in the picture: a point of the canvas the
  // frame covers only after the move (the first slide shows the area of the
  // canvas from (0, 0), box.width by box.height, fitted into 16:9).
  const where = { x: 450, y: 340 };
  const thumbColor = () => thumbnailPixel(page, 0, where, box.width, box.height);
  await expect.poll(thumbColor).toEqual([255, 255, 255]);
  await withEditor(page, (editor, id) => editor.services.selection.set([id]), frame);
  await page.mouse.move(box.x + 250, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 330, box.y + 180, { steps: 8 });
  await page.mouse.up();
  const dropped = Date.now();
  // The frame's fill, #fef3c7, within a step or two of rounding.
  await expect
    .poll(
      async () => {
        const [r, g, b] = await thumbColor();
        return Math.abs(r! - 0xfe) + Math.abs(g! - 0xf3) + Math.abs(b! - 0xc7) < 12;
      },
      { timeout: 1000, intervals: [50] },
    )
    .toBe(true);
  expect(Date.now() - dropped).toBeLessThan(1000);
  const moved = await withEditor(
    page,
    (editor, id) => {
      const o = editor.live.worldOrigin(id);
      const size = editor.live.get(id)!.size!;
      return { x: o.x + size.w / 2, y: o.y + size.h / 2 };
    },
    frame,
  );
  expect(moved.x).toBeCloseTo(250 + 80, 0);
  expect(moved.y).toBeCloseTo(200 + 60, 0);

  // A click on the slide flies the camera there: it ends centred on the
  // moved frame, and the slide is shown in the properties column.
  await steps.getByRole("button", { name: /Intro/ }).click();
  await expect
    .poll(
      () =>
        withEditor(
          page,
          (editor) => {
            const c = editor.camera;
            const o = editor.scene.offset(c.space, null);
            return [Math.round(c.cx + o.x), Math.round(c.cy + o.y)];
          },
          null,
        ),
      { timeout: 10_000 },
    )
    .toEqual([Math.round(moved.x), Math.round(moved.y)]);
  await expect(slide).toBeVisible();
  await expect(slide).toContainText("Follows the frame Intro");
  const properties = page.getByRole("complementary", { name: "Properties" });
  const slideBox = (await slide.boundingBox())!;
  const propertiesBox = (await properties.boundingBox())!;
  expect(slideBox.x).toBeGreaterThanOrEqual(box.x + box.width - 1);
  expect(slideBox.y).toBeGreaterThan(propertiesBox.y);

  // Dragging the second slide above the first is one undo step, with a line
  // where it lands; Ctrl+Z puts it back.
  const order = await routes(page);
  const items = steps.getByRole("listitem");
  const second = (await items.nth(1).boundingBox())!;
  const first = (await items.nth(0).boundingBox())!;
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2, first.y + 10, { steps: 10 });
  await expect(panel.locator(".drop-line")).toBeVisible();
  await page.mouse.up();
  await expect(panel.locator(".drop-line")).toHaveCount(0);
  now = await routes(page);
  expect(now.routes).toEqual([[frameStop, viewStop]]);
  expect(now.undoSteps).toBe(order.undoSteps + 1);
  await expect(items.nth(0)).toContainText("Intro");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(items.nth(0)).not.toContainText("Intro");
  expect((await routes(page)).routes).toEqual([[viewStop, frameStop]]);

  // With the keyboard: Tab reaches the list, Alt+Up moves the slide (one
  // step) and keeps the keyboard on it, Delete takes it out of the path.
  await items.nth(1).getByRole("button", { name: /Intro/ }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect
    .poll(async () => (await routes(page)).routes)
    .toEqual([[frameStop, viewStop]]);
  await expect(items.nth(0).getByRole("button", { name: /Intro/ })).toBeFocused();
  // Ctrl+Z from the list takes the move back, and the keyboard stays on the slide.
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await routes(page)).routes)
    .toEqual([[viewStop, frameStop]]);
  await expect(items.nth(1).getByRole("button", { name: /Intro/ })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect
    .poll(async () => (await routes(page)).routes)
    .toEqual([[frameStop, viewStop]]);
  await expect(items.nth(0).getByRole("button", { name: /Intro/ })).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect
    .poll(async () => (await routes(page)).routes)
    .toEqual([[viewStop, frameStop]]);
  await page.keyboard.press("ArrowUp");
  await expect(items.nth(0).locator("button.slide")).toBeFocused();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await routes(page)).routes).toEqual([[frameStop]]);
  // The slide stays: it is listed under the slides not in the path, and the cross
  // by the pointer does the same as Delete.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(items).toHaveCount(2);
  await items.nth(0).hover();
  await items.nth(0).getByRole("button", { name: "Remove from the path" }).click();
  await expect(items).toHaveCount(1);
  await expect(panel.getByText("Slides not in the path (1)")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(items).toHaveCount(2);
  expect((await routes(page)).routes).toEqual([[viewStop, frameStop]]);

  // A second path visits the same slide.
  await panel.getByRole("button", { name: "New path" }).click();
  await expect(panel.getByText("The path has no slides yet.")).toBeVisible();
  await panel.getByText("Slides not in the path (2)").click();
  await panel.getByRole("button", { name: "Add to the path: Intro" }).click();
  await expect(steps.getByRole("listitem")).toHaveCount(1);
  now = await routes(page);
  expect(now.routes).toEqual([[viewStop, frameStop], [frameStop]]);

  // Renaming it in the second path renames it in the first.
  await steps.getByRole("button", { name: /Intro/ }).click();
  const name = slide.getByLabel("Slide name");
  await name.fill("Opening");
  await name.press("Enter");
  await expect.poll(async () => (await routes(page)).names[frameStop]).toBe("Opening");
  // Choosing a path in the list gives the keyboard back to the canvas:
  // Ctrl+Z and Ctrl+Shift+Z work at once.
  await panel.getByLabel("Path", { exact: true }).selectOption({ index: 0 });
  await expect(steps.getByRole("listitem").nth(1)).toContainText("Opening");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(steps.getByRole("listitem").nth(1)).toContainText("Intro");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(steps.getByRole("listitem").nth(1)).toContainText("Opening");

  // Deleting it warns that two paths use it. The dialog is modal for the
  // keyboard: Tab stays in it, and Escape closes it after a click on its
  // backdrop; Cancel and Escape keep the slide.
  await steps.getByRole("button", { name: /Opening/ }).click();
  await slide.getByRole("button", { name: "Delete slide" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("used in 2 paths");
  const inDialog = () =>
    page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') !== null);
  for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(await inDialog(), key).toBe(true);
  }
  await page.mouse.click(box.x + 5, box.y + 5);
  expect(await inDialog()).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await slide.getByRole("button", { name: "Delete slide" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await routes(page)).routes).toEqual([[viewStop, frameStop], [frameStop]]);

  // The speed into the chosen slide: each choice is stored in the slide's
  // transition, as one undo step; Default takes it back to the path's.
  const transitions = () =>
    withEditor(
      page,
      (editor) =>
        Object.values(
          editor.doc.getMap("stops").toJSON() as Record<string, { transition: unknown }>,
        )
          .map((stop) => stop.transition)
          .filter((transition) => transition !== null),
      null,
    );
  const speed = slide.getByLabel("Speed into the slide");
  await expect(speed).toHaveValue("default");
  expect(await transitions()).toEqual([]);
  const speedSteps = (await routes(page)).undoSteps;
  await speed.selectOption({ label: "Calm" });
  await expect
    .poll(transitions)
    .toEqual([{ type: "galatsa.transitions/fly", options: { speed: "calm" } }]);
  expect((await routes(page)).undoSteps).toBe(speedSteps + 1);
  await speed.selectOption({ label: "Fast" });
  await expect
    .poll(transitions)
    .toEqual([{ type: "galatsa.transitions/fly", options: { speed: "fast" } }]);
  await speed.selectOption({ label: "Fade (no flight)" });
  await expect
    .poll(transitions)
    .toEqual([{ type: "galatsa.transitions/fade", options: null }]);
  await expect(speed).toHaveValue("fade");
  await speed.selectOption({ label: "Default" });
  await expect.poll(transitions).toEqual([]);
  expect((await routes(page)).undoSteps).toBe(speedSteps + 4);

  // Notes typed and then, from the notes field, Delete slide and Delete anyway:
  // the notes are saved (one step), the slide leaves both paths (one step),
  // and Ctrl+Z, with no click on the canvas, brings it back to both.
  const notesBefore = (await routes(page)).undoSteps;
  const notes = slide.getByLabel("Speaker notes");
  await notes.click();
  await notes.fill("Say hello \u{1F44B}");
  await slide.getByRole("button", { name: "Delete slide" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete anyway" })
    .click();
  await expect(steps.getByRole("listitem")).toHaveCount(1);
  now = await routes(page);
  expect(now.routes).toEqual([[viewStop], []]);
  expect(now.notes[frameStop]).toBe("Say hello \u{1F44B}");
  expect(now.undoSteps).toBe(notesBefore + 2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(steps.getByRole("listitem")).toHaveCount(2);
  now = await routes(page);
  expect(now.routes).toEqual([[viewStop, frameStop], [frameStop]]);
  expect(now.notes[frameStop]).toBe("Say hello \u{1F44B}");

  // Another user's change does not overwrite a name being typed, and the
  // name typed is saved over it.
  const name2 = slide.getByLabel("Slide name");
  await name2.click();
  await name2.fill("Mine");
  await withEditor(
    page,
    (editor, id) =>
      editor.run("galatsa.routes/rename-stop", { stop: id, name: "Theirs" }),
    frameStop,
  );
  await expect.poll(async () => (await routes(page)).names[frameStop]).toBe("Theirs");
  await expect(name2).toHaveValue("Mine");
  await name2.press("Enter");
  await expect.poll(async () => (await routes(page)).names[frameStop]).toBe("Mine");
  // Notes being typed when another user deletes the slide are saved.
  await notes.click();
  await notes.fill("Not lost");
  await withEditor(
    page,
    (editor, id) => editor.run("galatsa.routes/delete-stop", { stop: id }),
    frameStop,
  );
  await expect(notes).toHaveCount(0);
  expect((await routes(page)).notes[frameStop]).toBe("Not lost");

  // The screen format: 4:3 makes the thumbnails 4:3, as one undo step.
  const formatSteps = (await routes(page)).undoSteps;
  await panel.getByRole("button", { name: "More for the path" }).click();
  await panel.getByLabel("Screen format").selectOption("4:3");
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("group", { name: "More for the path" })).toHaveCount(0);
  await expect
    .poll(async () => {
      const b = (await steps.locator(".thumbnail").first().boundingBox())!;
      return Math.round((b.width / b.height) * 100) / 100;
    })
    .toBeCloseTo(4 / 3, 1);
  expect((await routes(page)).undoSteps).toBe(formatSteps + 1);

  // Shift+R folds the panel to a narrow edge, and the canvas takes the room;
  // the edge's button unfolds it. (The field that had the focus went away
  // with the slide another user deleted, so the canvas is given it first.)
  await surface.focus();
  await page.keyboard.press("Shift+R");
  await expect(panel).toHaveCount(0);
  const unfold = page.getByRole("button", { name: "Show the panel: Paths" });
  await expect(unfold).toBeVisible();
  await expect
    .poll(async () => (await surface.boundingBox())!.x)
    .toBeLessThan(box.x - 100);
  await unfold.click();
  await expect(panel).toBeVisible();
  await expect.poll(async () => (await surface.boundingBox())!.x).toBe(box.x);

  expect(errors).toEqual([]);
});

test("the panels' widths and the folded path panel are kept after a reload", async ({
  page,
}) => {
  await open(page);
  const surface = page.locator(".galatsa-canvas");
  const panel = page.getByRole("region", { name: "Paths" });
  await expect(panel).toBeVisible();
  const start = page.getByRole("separator", { name: "Change the width: Paths" });
  const end = page.getByRole("separator", { name: "Change the width: Properties" });
  const startWidth = Number(await start.getAttribute("aria-valuenow"));
  const endWidth = Number(await end.getAttribute("aria-valuenow"));

  // The start column's edge dragged 60 pixels to the right.
  const edge = (await start.boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 60, edge.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect(start).toHaveAttribute("aria-valuenow", String(startWidth + 60));
  // The end column's edge with the keyboard: Left widens it by 16, Shift by 64.
  await end.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(end).toHaveAttribute("aria-valuenow", String(endWidth + 80));
  // The canvas has taken its new size (it follows the columns a frame later).
  const expected =
    (await page.viewportSize())!.width - (startWidth + 60) - (endWidth + 80);
  await expect
    .poll(async () => Math.abs((await surface.boundingBox())!.width - expected))
    .toBeLessThanOrEqual(2);
  const canvas = (await surface.boundingBox())!;

  // Folded with Shift+R on the canvas.
  await surface.focus();
  await page.keyboard.press("Shift+R");
  await expect(panel).toHaveCount(0);

  await page.reload();
  await page.waitForFunction(() =>
    Boolean(
      (window as unknown as { galatsaDev?: { editor(): unknown } }).galatsaDev?.editor(),
    ),
  );
  await expect(page.getByRole("button", { name: "Show the panel: Paths" })).toBeVisible();
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Show the panel: Paths" }).click();
  await expect(panel).toBeVisible();
  await expect(start).toHaveAttribute("aria-valuenow", String(startWidth + 60));
  await expect(end).toHaveAttribute("aria-valuenow", String(endWidth + 80));
  await expect.poll(async () => (await surface.boundingBox())!.width).toBe(canvas.width);
});

test("the panels' edges keep the widths the user wants: a click changes nothing, also when the columns are shown narrower", async ({
  page,
}) => {
  await open(page);
  const surface = page.locator(".galatsa-canvas");
  const start = page.getByRole("separator", { name: "Change the width: Paths" });
  const end = page.getByRole("separator", { name: "Change the width: Properties" });
  const stored = () =>
    page.evaluate(() => {
      const all = JSON.parse(localStorage.getItem("galatsa.settings") ?? "{}") as Record<
        string,
        unknown
      >;
      return [all["panels.startWidth"], all["panels.endWidth"]];
    });
  const canvasWidth = async () => Math.round((await surface.boundingBox())!.width);
  const click = async () => {
    const edge = (await start.boundingBox())!;
    await page.mouse.click(edge.x + edge.width / 2, edge.y + 200);
  };

  // Both columns as wide as they go: together they would leave the canvas
  // too little, so both are shown narrower; the widths wanted are kept.
  await start.focus();
  await page.keyboard.press("End");
  await end.focus();
  await page.keyboard.press("End");
  await expect.poll(stored).toEqual([560, 560]);
  await expect(start).toHaveAttribute("aria-valuenow", "560");
  const shown = await canvasWidth();
  expect(shown).toBeGreaterThanOrEqual(320);

  // Clicks on the edge without a move change nothing, shown or kept.
  for (let i = 0; i < 3; i++) await click();
  expect(await stored()).toEqual([560, 560]);
  expect(await canvasWidth()).toBe(shown);

  // In a narrow window too.
  // 700 pixels: each column at most 280, and the canvas at least 320, so
  // both are shown 190 wide.
  await page.setViewportSize({ width: 700, height: 720 });
  await expect.poll(canvasWidth).toBe(320);
  const narrow = await canvasWidth();
  await click();
  expect(await stored()).toEqual([560, 560]);
  expect(await canvasWidth()).toBe(narrow);

  // A drag changes the wanted width from where it is: 20 pixels narrower.
  const edge = (await start.boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 - 20, edge.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(stored).toEqual([540, 560]);
  // And the arrow keys too.
  await start.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(stored).toEqual([524, 560]);
});

test("thumbnails near the visible part of the list are drawn before they are scrolled in; far ones are not", async ({
  page,
}) => {
  await open(page);
  await withEditor(
    page,
    (editor) => {
      for (let i = 0; i < 12; i++) editor.run("galatsa.routes/add-stop-from-view");
    },
    null,
  );
  const panel = page.getByRole("region", { name: "Paths" });
  const items = panel
    .getByRole("list", { name: "Slides in the path" })
    .getByRole("listitem");
  await expect(items).toHaveCount(12);
  const places = () =>
    page.evaluate(() => {
      const scroller = document.querySelector(".scroller")!.getBoundingClientRect();
      return [...document.querySelectorAll('[aria-label="Slides in the path"] > li')].map(
        (li) => {
          const box = li.getBoundingClientRect();
          return {
            below: box.top - scroller.bottom,
            drawn: li.querySelector("img") !== null,
          };
        },
      );
    });
  // The first item that starts below the visible part, within 200 pixels: drawn.
  await expect
    .poll(async () => (await places()).find((p) => p.below > 0 && p.below < 200)?.drawn)
    .toBe(true);
  // One far below is not.
  const far = (await places()).find((p) => p.below > 600);
  expect(far?.drawn).toBe(false);
});

test("a drag in the list: Escape puts the slide back, a finger drags by the number and scrolls elsewhere", async ({
  page,
}) => {
  await open(page);
  await withEditor(
    page,
    (editor) => {
      for (let i = 0; i < 3; i++) editor.run("galatsa.routes/add-stop-from-view");
    },
    null,
  );
  const panel = page.getByRole("region", { name: "Paths" });
  const items = panel
    .getByRole("list", { name: "Slides in the path" })
    .getByRole("listitem");
  await expect(items).toHaveCount(3);
  const start = await routes(page);

  // The mouse: the third slide dragged above the first, then Escape.
  const third = (await items.nth(2).boundingBox())!;
  const first = (await items.nth(0).boundingBox())!;
  await page.mouse.move(third.x + third.width / 2, third.y + third.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2, first.y + 5, { steps: 8 });
  await expect(panel.locator(".drop-line")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.locator(".drop-line")).toHaveCount(0);
  await page.mouse.up();
  expect(await routes(page)).toEqual(start);

  // A finger (pointer events of a touch): on the thumbnail it does not drag,
  // on the number it does, as one undo step.
  const touchDrag = (from: string, toY: number) =>
    page.evaluate(
      ([selector, y]) => {
        const li = document.querySelectorAll(
          '[aria-label="Slides in the path"] > li',
        )[2]!;
        const grip = li.querySelector(selector!)!;
        const list = li.parentElement!;
        const b = grip.getBoundingClientRect();
        const at = (target: Element, type: string, cy: number) =>
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              pointerId: 7,
              pointerType: "touch",
              isPrimary: true,
              button: type === "pointermove" ? -1 : 0,
              buttons: type === "pointerup" ? 0 : 1,
              clientX: b.x + b.width / 2,
              clientY: cy,
            }),
          );
        at(grip, "pointerdown", b.y + b.height / 2);
        for (let i = 1; i <= 8; i++)
          at(
            list,
            "pointermove",
            b.y + b.height / 2 + ((y! - b.y - b.height / 2) * i) / 8,
          );
        at(list, "pointerup", y!);
      },
      [from, toY] as const,
    );
  await touchDrag(".thumbnail", first.y + 5);
  expect(await routes(page)).toEqual(start);
  await touchDrag(".number", first.y + 5);
  await expect
    .poll(async () => (await routes(page)).routes[0])
    .toEqual([start.routes[0]![2], start.routes[0]![0], start.routes[0]![1]]);
  expect((await routes(page)).undoSteps).toBe(start.undoSteps + 1);
});

test("the canvas's menu stays within the canvas, between the side columns", async ({
  page,
}) => {
  await open(page);
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  await page.mouse.click(canvas.x + canvas.width - 10, canvas.y + 40, {
    button: "right",
  });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(canvas.x);
  expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("unfolded with the keyboard, the path panel takes the keyboard", async ({
  page,
}) => {
  await open(page);
  const panel = page.getByRole("region", { name: "Paths" });
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Shift+R");
  await expect(panel).toHaveCount(0);
  const unfold = page.getByRole("button", { name: "Show the panel: Paths" });
  await unfold.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Fold the path panel (Shift+R)" }),
  ).toBeFocused();
  // Its button folds it again from the keyboard.
  await page.keyboard.press("Enter");
  await expect(panel).toHaveCount(0);
});

test("at 1280 x 720 the list has room for three thumbnails, with the path edited on the canvas too, and a selection does not move it", async ({
  page,
}) => {
  // GitHub's Ubuntu runners have a wide system font; this machine's and a
  // Mac's are narrow (see known-bugs.ts).
  test.fail(Boolean(process.env["GITHUB_ACTIONS"]), PATH_PANEL_WIDE_FONT);
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  const shape = await withEditor(
    page,
    (editor) => {
      for (let i = 0; i < 4; i++) editor.run("galatsa.routes/add-stop-from-view");
      const made = editor.run("galatsa.shape/insert", {
        kind: "rect",
        x: 10,
        y: 10,
        w: 50,
        h: 50,
      });
      editor.services.selection.set([]);
      return made.value as string;
    },
    null,
  );
  const panel = page.getByRole("region", { name: "Paths" });
  const list = panel.getByRole("list", { name: "Slides in the path" });
  await expect(list.getByRole("listitem")).toHaveCount(4);
  /** The height of the list's scrolled area, and what three slides take. */
  const room = () =>
    page.evaluate(() => {
      const items = [
        ...document.querySelectorAll('[aria-label="Slides in the path"] > li'),
      ];
      const scroller = items[0]!.parentElement!.parentElement!;
      const three =
        items[2]!.getBoundingClientRect().bottom - items[0]!.getBoundingClientRect().top;
      const style = getComputedStyle(scroller);
      return {
        shown:
          scroller.clientHeight -
          parseFloat(style.paddingTop) -
          parseFloat(style.paddingBottom),
        three,
      };
    });
  const before = await room();
  expect(before.shown).toBeGreaterThanOrEqual(before.three);
  // Something selected: the list keeps its height.
  await withEditor(page, (editor, id) => editor.services.selection.set([id]), shape);
  expect((await room()).shown).toBe(before.shown);
  await panel.getByRole("button", { name: "Edit path" }).click();
  const editing = await room();
  expect(editing.shown).toBeGreaterThanOrEqual(editing.three);
});

/** The elements each slide shows one at a time, by stop id, in order. */
async function builds(page: Page): Promise<Record<string, string[]>> {
  return withEditor(
    page,
    (editor) => {
      const stops = editor.doc.getMap("stops").toJSON() as Record<
        string,
        { builds?: Record<string, { order: string }> }
      >;
      return Object.fromEntries(
        Object.entries(stops).map(([id, stop]) => [
          id,
          Object.entries(stop.builds ?? {})
            .sort((a, b) =>
              a[1].order < b[1].order ? -1 : a[1].order > b[1].order ? 1 : 0,
            )
            .map(([element]) => element),
        ]),
      );
    },
    null,
  );
}

test("elements shown one at a time: from the selection, listed under the slide, moved and taken out, each one undo step", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await open(page);
  // The frame "Intro" with three texts in it: One, Two and Three.
  const made = await withEditor(
    page,
    (editor, fragment) => {
      const must = <R>(command: string, args?: unknown): R => {
        const outcome = editor.run(command, args);
        if (!outcome.ok) throw new Error(`${command} did not run`);
        return outcome.value as R;
      };
      const intro = must<{ ids: string[] }>("galatsa.basics/paste", { fragment }).ids[0]!;
      const text = (name: string, x: number): string =>
        must<string>("galatsa.text/insert", {
          x,
          y: 20,
          w: 70,
          text: name,
          parent: intro,
        });
      const one = text("One", 20);
      const two = text("Two", 110);
      const three = text("Three", 200);
      const stop = must<{ stop: string }[]>("galatsa.routes/add-stops-from-elements", {
        ids: [intro],
      })[0]!.stop;
      // Selected in this order: Three, then One.
      editor.services.selection.set([three, one]);
      return { intro, one, two, three, stop };
    },
    FRAME_FRAGMENT,
  );
  const surface = page.locator(".galatsa-canvas");
  await surface.focus();
  const panel = page.getByRole("region", { name: "Paths" });
  const slides = panel.getByRole("list", { name: "Slides in the path" });
  const list = slides.getByRole("list", { name: "Shown one at a time" });
  await expect(list).toHaveCount(0);
  const start = (await routes(page)).undoSteps;

  // The toolbar over the selection: "Show one at a time", for the slide the
  // elements are in, in the order they were selected. One undo step.
  const bar = page.getByRole("toolbar", { name: "Selection tools" });
  const button = bar.getByRole("button", { name: "Show one at a time" });
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect.poll(() => builds(page)).toEqual({ [made.stop]: [made.three, made.one] });
  expect((await routes(page)).undoSteps).toBe(start + 1);
  await expect(button).toHaveAttribute("aria-pressed", "true");
  // Indented under the slide, numbered, by name.
  const rows = list.getByRole("listitem");
  await expect(rows).toHaveText(["1 Three", "2 One"]);
  const slide = (await slides.locator(":scope > li").first().boundingBox())!;
  const row = (await rows.first().boundingBox())!;
  expect(row.x).toBeGreaterThan(slide.x + 16);
  // Ctrl+Z takes it back at once (the canvas kept the keyboard), redo brings it.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(list).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(rows).toHaveText(["1 Three", "2 One"]);

  // The context menu of an element has it too: Two comes last.
  const at = await withEditor(
    page,
    (editor, id) => {
      const o = editor.live.worldOrigin(id);
      const size = editor.live.get(id)!.size!;
      const p = editor.projection(null);
      return {
        x: (o.x + size.w / 2) * p.scale + p.ox,
        y: (o.y + size.h / 2) * p.scale + p.oy,
      };
    },
    made.two,
  );
  const box = (await surface.boundingBox())!;
  // (Inside the box around the selection a right click is the selection's.)
  await withEditor(page, (editor) => editor.services.selection.set([]), null);
  await page.mouse.click(box.x + at.x, box.y + at.y, { button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  // The entry says whether it is on, as the toolbar's button does.
  const showEntry = page.getByRole("menuitemcheckbox", { name: "Show one at a time" });
  await expect(showEntry).toHaveAttribute("aria-checked", "false");
  await showEntry.click();
  await expect(rows).toHaveText(["1 Three", "2 One", "3 Two"]);
  expect((await routes(page)).undoSteps).toBe(start + 2);
  await page.mouse.click(box.x + at.x, box.y + at.y, { button: "right" });
  await expect(showEntry).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // A drag in the slide's list: Two above Three, one undo step.
  const from = (await rows.nth(2).boundingBox())!;
  const to = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 2, { steps: 6 });
  await expect(panel.locator(".drop-line")).toBeVisible();
  await page.mouse.up();
  await expect(rows).toHaveText(["1 Two", "2 Three", "3 One"]);
  expect((await builds(page))[made.stop]).toEqual([made.two, made.three, made.one]);
  expect((await routes(page)).undoSteps).toBe(start + 3);
  // Escape during a drag leaves it where it was.
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height + 6, { steps: 6 });
  await expect(panel.locator(".drop-line")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.locator(".drop-line")).toHaveCount(0);
  await page.mouse.up();
  await expect(rows).toHaveText(["1 Two", "2 Three", "3 One"]);
  expect((await routes(page)).undoSteps).toBe(start + 3);

  // The keyboard: from the slide, the arrow goes down into its list; Alt and
  // an arrow moves the element and keeps the keyboard on it; Delete takes it
  // out of the list.
  await slides.getByRole("button", { name: /Intro/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(0).getByRole("button", { name: /Two/ }).first()).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(rows).toHaveText(["1 Three", "2 Two", "3 One"]);
  await expect(rows.nth(1).getByRole("button", { name: /Two/ }).first()).toBeFocused();
  expect((await routes(page)).undoSteps).toBe(start + 4);
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(2).getByRole("button", { name: /One/ }).first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(slides.getByRole("button", { name: /Intro/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Delete");
  await expect(rows).toHaveText(["1 Two", "2 One"]);
  expect((await routes(page)).undoSteps).toBe(start + 5);
  // The canvas has the keyboard: Ctrl+Z brings it back.
  await expect(surface).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rows).toHaveText(["1 Three", "2 Two", "3 One"]);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(rows).toHaveText(["1 Two", "2 One"]);

  // The cross shows the element with the slide again; a click on a row
  // selects its element on the canvas.
  await rows.nth(1).hover();
  await rows
    .nth(1)
    .getByRole("button", { name: /Show with the slide again/ })
    .click();
  await expect(rows).toHaveText(["1 Two"]);
  expect((await builds(page))[made.stop]).toEqual([made.two]);
  expect((await routes(page)).undoSteps).toBe(start + 6);
  await withEditor(page, (editor) => editor.services.selection.set([]), null);
  await rows.nth(0).getByRole("button", { name: /Two/ }).first().click();
  await expect(bar.getByRole("button", { name: "Show one at a time" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Pressed again for an element that is shown one at a time, it is shown
  // with the slide again; an element that is deleted falls out of the list.
  await withEditor(
    page,
    (editor, ids) => {
      editor.services.selection.set(ids);
      editor.run("galatsa.routes/show-one-at-a-time", { ids, on: true });
    },
    [made.one, made.three],
  );
  await expect(rows).toHaveText(["1 Two", "2 One", "3 Three"]);
  await withEditor(page, (editor, id) => editor.services.selection.set([id]), made.one);
  await surface.focus();
  await page.keyboard.press("Delete");
  await expect(rows).toHaveText(["1 Two", "2 Three"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rows).toHaveText(["1 Two", "2 One", "3 Three"]);
  expect(errors).toEqual([]);
});
