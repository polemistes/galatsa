// SPDX-License-Identifier: GPL-3.0-or-later

// Links (docs/adr/0057) on the development page in a real browser. While a
// text is edited, Ctrl+K opens the link's panel (outside editing it is still
// the command search); an address written there makes the selected words a
// link, underlined, and one that cannot be http, https or mailto is refused
// with a notice. In a presentation, a click on a link to a slide goes there,
// a click on an element that links to an address opens it in a new window,
// a click beside goes on, and the pointer is a hand over a link. Runs in the
// "chromium" and "editor-firefox" projects.

import { expect, test, type Page } from "@playwright/test";
import { delta, openEmpty, textState, type Dev, type DevEditor } from "./text-support.ts";

const editing = (page: Page) => page.locator(".galatsa-text-edit");
const linkPanel = (page: Page) => page.locator('[data-panel="galatsa.text/link"]');
const search = (page: Page) => page.locator("dialog.galatsa-command-search");
const player = (page: Page) => page.locator(".galatsa-player");

/** Runs a command in the page's editor and returns its value; fails if it did not run. */
async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  const result = await page.evaluate(
    ([c, a]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
      const r = editor.run(c as string, a);
      return { ok: r.ok, value: r.value, text: JSON.stringify(r) };
    },
    [command, args] as const,
  );
  expect(result.ok, `${command}: ${result.text}`).toBe(true);
  return result.value;
}

test("Ctrl+K while a text is edited makes a link in the link's panel", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const surface = page.locator(".galatsa-canvas");
  const box = (await surface.boundingBox())!;
  await surface.focus();
  await page.keyboard.press("t");
  await page.mouse.click(box.x + 200, box.y + 200);
  await expect(editing(page)).toBeFocused();
  await page.keyboard.type("Go to the web");
  const id = (await textState(page)).editing!;
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(linkPanel(page)).toBeVisible();
  await expect(search(page)).toBeHidden();
  const address = linkPanel(page).getByLabel("Web address");
  // An address that cannot be a link: refused, with a notice.
  await address.fill("javascript:alert(1)");
  await address.press("Enter");
  await expect(page.locator(".galatsa-ui")).toContainText(
    "That is not an address a link can go to.",
  );
  expect(await delta(page, id)).toEqual([{ insert: "Go to the web\n" }]);
  await address.fill("example.com");
  await address.press("Enter");
  await expect
    .poll(() => delta(page, id))
    .toEqual([
      { insert: "Go to the " },
      {
        insert: "web",
        attributes: { link: { url: "https://example.com" }, underline: true },
      },
      { insert: "\n" },
    ]);
  // Still editing; the panel shows the link.
  expect((await textState(page)).editing).toBe(id);
  await expect(address).toHaveValue("https://example.com");
  // "Remove the link" takes it off.
  await linkPanel(page).getByRole("button", { name: "Remove the link" }).click();
  await expect.poll(() => delta(page, id)).toEqual([{ insert: "Go to the web\n" }]);
  // Outside editing, Ctrl+K is the command search.
  await editing(page).focus();
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await textState(page)).editing).toBeNull();
  await surface.focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(search(page)).toBeVisible();
  expect(errors).toEqual([]);
});

/** A point of the stage where the player finds a link, in the page's coordinates. */
async function linkPoint(
  page: Page,
  kind: "url" | "stop",
): Promise<{ x: number; y: number }> {
  const found = await page.evaluate((want) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as unknown as {
      presenting: {
        stage: {
          screen: { width: number; height: number };
          renderer: {
            linkAt(x: number, y: number): { element: string; link: object | null } | null;
          };
        };
        presentation: { source?: unknown };
      } | null;
      doc: { getMap(name: string): Map<string, { get(key: string): unknown }> };
    };
    const stage = editor.presenting!.stage;
    const { width, height } = stage.screen;
    for (let y = 2; y < height; y += 6)
      for (let x = 2; x < width; x += 6) {
        const hit = stage.renderer.linkAt(x, y);
        if (hit === null) continue;
        let link = hit.link as Record<string, unknown> | null;
        if (link === null) {
          const ext = editor.doc.getMap("elements").get(hit.element)?.get("ext") as
            { get(key: string): unknown } | undefined;
          link = (ext?.get("core.link") as Record<string, unknown> | undefined) ?? null;
        }
        if (link !== null && want in link) return { x, y };
      }
    return null;
  }, kind);
  expect(found, `a ${kind} link on the stage`).not.toBeNull();
  const area = (await page.locator(".galatsa-player .gp-stage").boundingBox())!;
  return { x: area.x + found!.x, y: area.y + found!.y };
}

async function atStop(page: Page, position: number): Promise<void> {
  await expect(player(page)).toHaveAttribute("data-position", String(position));
  await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
}

test("in a presentation a click on a link goes there, and one beside goes on", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const w = window as unknown as { __opened: string[]; open: (url: string) => null };
    w.__opened = [];
    w.open = (url: string) => {
      w.__opened.push(String(url));
      return null;
    };
  });
  const errors = await openEmpty(page);
  const insert = (x: number, text: string) =>
    run(page, "galatsa.text/insert", { x, y: 0, w: 900, scale: 1, fontSize: 60, text });
  const first = (await insert(0, "Go to the end, or read on\n")) as string;
  const second = (await insert(2000, "A middle\n")) as string;
  const third = (await insert(4000, "The end\n")) as string;
  const web = (await run(page, "galatsa.text/insert", {
    x: 0,
    y: 300,
    w: 900,
    scale: 1,
    fontSize: 60,
    text: "Our web site\n",
  })) as string;
  const stops = (await run(page, "galatsa.routes/add-stops-from-elements", {
    ids: [first, second, third],
  })) as { stop: string }[];
  // "Go to the end" links to the last slide; the web site's box as a whole
  // links to an address.
  await page.evaluate(
    ([id, stop]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
      editor.services.selection.set([]);
      const text = editor.doc.getMap("elements").get(id!).get("data").get("text");
      editor.doc.transact(() => text.format(0, 13, { link: { stop }, underline: true }));
    },
    [first, stops[2]!.stop] as const,
  );
  await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
    editor.services.selection.set([id]);
  }, web);
  await run(page, "galatsa.text/set-link", {
    ids: [],
    key: "url",
    value: "https://example.com/site",
  });
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
    editor.services.selection.set([]);
  });
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await atStop(page, 0);
  // The web site's box opens its address; the presentation stays.
  const site = await linkPoint(page, "url");
  await page.mouse.move(site.x, site.y);
  await expect(page.locator(".gp-stage")).toHaveClass(/\bgp-link\b/);
  await page.mouse.click(site.x, site.y);
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __opened: string[] }).__opened),
    )
    .toEqual(["https://example.com/site"]);
  await atStop(page, 0);
  // "Go to the end" goes to the last slide, without a stop on the way.
  const end = await linkPoint(page, "stop");
  await page.mouse.click(end.x, end.y);
  await atStop(page, 2);
  // A click beside a link goes on as before (here at the end: nothing).
  await page.keyboard.press("Home");
  await atStop(page, 0);
  const area = (await page.locator(".galatsa-player .gp-stage").boundingBox())!;
  await page.mouse.move(area.x + 5, area.y + area.height - 5);
  await expect(page.locator(".gp-stage")).not.toHaveClass(/\bgp-link\b/);
  await page.mouse.click(area.x + 5, area.y + area.height - 5);
  await atStop(page, 1);
  expect(errors).toEqual([]);
});
