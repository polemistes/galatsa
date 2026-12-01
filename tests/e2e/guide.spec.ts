// SPDX-License-Identifier: GPL-3.0-or-later

// The quick guide (docs/adr/0029), in a real browser, in English and in
// Norwegian: offered on an empty canvas and opened from the offer, which is
// then not made again; opened with F1, from its toolbar button and from the
// command search; its three parts with the keys of the keyboard map; the
// lines on moving the canvas following the navigation setting; Escape and
// "Close" closing it, with the canvas keeping the keyboard. Runs in the
// "chromium" project.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty`;

interface Dev {
  galatsaDev: {
    editor(): {
      run(command: string, args?: unknown): { ok: boolean };
    } | null;
  };
}

async function open(page: Page, lang: string): Promise<void> {
  await page.goto(`${URL}&lang=${lang}`);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
}

const guide = (page: Page) => page.locator("dialog.galatsa-guide");
const offer = (page: Page) => page.locator("aside.guide-offer");

test("the quick guide in English: offered on an empty canvas, its parts and keys", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open(page, "en");

  // The empty canvas offers it.
  await expect(offer(page)).toBeVisible();
  await expect(offer(page)).toContainText("New to Galatsa?");
  await offer(page).getByRole("button", { name: "Read the guide" }).click();

  const dialog = guide(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { level: 2 })).toHaveText("Quick guide");
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([
    "The canvas",
    "Paths",
    "Presenting",
  ]);
  // The default navigation is the mouse, and the guide says what that does.
  await expect(dialog).toHaveAttribute("data-navigation", "mouse");
  await expect(dialog.locator('[data-line="editor:guide.canvas.pan.mouse"]')).toHaveText(
    "Move the canvas: drag an empty place, or hold Space and drag.",
  );
  // Keys from the keyboard map, marked as on Linux.
  await expect(dialog.locator('[data-line="editor:guide.canvas.search"] kbd')).toHaveText(
    "Ctrl+K",
  );
  await expect(dialog.locator('[data-line="editor:guide.canvas.text"] kbd')).toHaveText(
    "T",
  );
  await expect(dialog.locator('[data-line="editor:guide.paths.panel"] kbd')).toHaveText(
    "Shift+R",
  );
  await expect(dialog.locator('[data-line="editor:guide.present.start"] kbd')).toHaveText(
    ["F5", "Shift+F5"],
  );
  await expect(dialog.locator('[data-line="editor:guide.present.next"] kbd')).toHaveText([
    "Right arrow",
    "Page Down",
    "Space",
    "Left arrow",
    "Page Up",
  ]);
  await expect(dialog.locator('[data-line="editor:guide.present.exit"]')).toContainText(
    "End with Esc.",
  );

  // Escape closes it, and the canvas has the keyboard again.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".galatsa-canvas")).toBeFocused();
  // Once read, it is not offered again, also after a reload.
  await expect(offer(page)).toBeHidden();
  await open(page, "en");
  await expect(page.locator(".galatsa-toolbar")).toBeVisible();
  await expect(offer(page)).toBeHidden();

  // F1 opens it from the canvas; "Close" closes it.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F1");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("the quick guide in Norwegian: from the toolbar and the command search, following the navigation setting", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page, "nb");
  await expect(offer(page)).toContainText("Ny i Galatsa?");
  // "Don't show again" takes the offer away without opening the guide.
  await offer(page).getByRole("button", { name: "Ikke vis igjen" }).click();
  await expect(offer(page)).toBeHidden();
  await expect(guide(page)).toBeHidden();

  // From its button in the toolbar, with F1 in the tooltip.
  const button = page.locator('.galatsa-toolbar button[data-id="editor.shell/guide"]');
  await expect(button).toHaveAttribute("title", /\(F1\)$/);
  await button.click();
  const dialog = guide(page);
  await expect(dialog.getByRole("heading", { level: 2 })).toHaveText("Kort veiledning");
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([
    "Lerretet",
    "Stier",
    "Presentasjon",
  ]);
  await expect(
    dialog.locator('[data-line="editor:guide.canvas.navigation.mouse"]'),
  ).toHaveText(
    "Navigering er satt til «Mus». Bruker du styreflate, velg «Styreflate» under Innstillinger eller nede til høyre på lerretet.",
  );
  await expect(dialog.locator('[data-line="editor:guide.canvas.undo"]')).toHaveText(
    "Angre med Ctrl+Z, og gjør om med Ctrl+Skift+Z.",
  );
  await expect(dialog.locator('[data-line="editor:guide.paths.order"] kbd')).toHaveText([
    "Alt+Pil opp",
    "Alt+Pil ned",
  ]);
  await expect(dialog.locator('[data-line="editor:guide.present.back"] kbd')).toHaveText([
    "Tilbaketast",
    "R",
  ]);
  await dialog.getByRole("button", { name: "Lukk" }).click();
  await expect(dialog).toBeHidden();

  // Trackpad, chosen at the canvas's corner: the guide says what it does now.
  await page.locator('button[data-navigation="trackpad"]').click();
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Control+k");
  const search = page.locator("dialog.galatsa-command-search");
  await expect(search).toBeVisible();
  await page.keyboard.type("veiledning");
  await expect(search.locator('[role="option"]').first()).toContainText(
    "Kort veiledning",
  );
  await expect(search.locator('[role="option"]').first().locator("kbd")).toHaveText("F1");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("data-navigation", "trackpad");
  await expect(
    dialog.locator('[data-line="editor:guide.canvas.pan.trackpad"]'),
  ).toHaveText(
    "Flytt lerretet: dra med to fingre på styreflaten, eller dra på et tomt sted.",
  );
  await expect(dialog.locator('[data-line="editor:guide.canvas.pan.mouse"]')).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
