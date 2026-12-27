// SPDX-License-Identifier: GPL-3.0-or-later

// The language of the user interface (docs/adr/0003-translations.md), as a
// user meets it on the development page: a system in English starts in
// English and one in Norwegian in Norwegian; a choice in the settings changes
// the whole page at once, without a reload, and is kept for the next start;
// `?lang=` overrides it for one visit. The page's own language (the `lang`
// of the document) follows, so screen readers read it right.
//
// shell.spec.ts changes the language once on the sample scene; navigation.spec.ts
// covers the other settings. Runs in the "chromium", "editor-firefox" and
// "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const PAGE = `http://localhost:${WEB_PORT}/`;

interface Dev {
  galatsaDev: { editor(): unknown };
}

function collect(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
}

/** What the page shows in English or in Norwegian: the toolbar, the path panel, a button. */
async function speaks(page: Page, lang: "en" | "nb"): Promise<void> {
  const words =
    lang === "en"
      ? { toolbar: "Toolbar", paths: "Paths", slide: "Slide from the visible area" }
      : { toolbar: "Verktøylinje", paths: "Stier", slide: "Bilde fra utsnittet" };
  await expect(page.getByRole("toolbar", { name: words.toolbar })).toBeVisible();
  const panel = page.getByRole("region", { name: words.paths });
  await expect(panel.getByRole("heading", { name: words.paths })).toBeVisible();
  await expect(panel.getByRole("button", { name: words.slide })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe(lang);
}

test("the system's language first, a choice in the settings kept, ?lang= for one visit", async ({
  browser,
}) => {
  test.setTimeout(120_000);

  // A system in Norwegian, without a choice: Norwegian.
  const norwegian = await browser.newContext({ locale: "nb-NO" });
  const nbPage = await norwegian.newPage();
  const nbErrors = collect(nbPage);
  await open(nbPage, PAGE);
  await speaks(nbPage, "nb");
  expect(nbErrors).toEqual([]);
  await norwegian.close();

  // A system in English: English.
  const context = await browser.newContext({ locale: "en-GB" });
  const page = await context.newPage();
  const errors = collect(page);
  await open(page, PAGE);
  await speaks(page, "en");

  // The settings, behind the gear in the toolbar: Norwegian, at once.
  const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
  await toolbar.getByRole("button", { name: "Settings" }).click();
  await page
    .getByRole("dialog", { name: "Settings" })
    .getByRole("combobox", { name: "Language" })
    .selectOption("nb");
  const settings = page.getByRole("dialog", { name: "Innstillinger" });
  await expect(settings.getByRole("combobox", { name: "Språk" })).toHaveValue("nb");
  await settings.getByRole("button", { name: "Lukk" }).click();
  await expect(settings).toHaveCount(0);
  await speaks(page, "nb");

  // Kept for the next start.
  await open(page, PAGE);
  await speaks(page, "nb");

  // ?lang= overrides it for one visit, and does not change the choice.
  await open(page, `${PAGE}?lang=en`);
  await speaks(page, "en");
  await open(page, PAGE);
  await speaks(page, "nb");

  // Back to English in the settings.
  await page
    .getByRole("toolbar", { name: "Verktøylinje" })
    .getByRole("button", { name: "Innstillinger" })
    .click();
  await page
    .getByRole("dialog", { name: "Innstillinger" })
    .getByRole("combobox", { name: "Språk" })
    .selectOption("en");
  await page
    .getByRole("dialog", { name: "Settings" })
    .getByRole("button", { name: "Close" })
    .click();
  await speaks(page, "en");
  await open(page, PAGE);
  await speaks(page, "en");
  expect(errors).toEqual([]);
  await context.close();
});

test("the numbers in the properties have a decimal comma in Norwegian", async ({
  page,
  browserName,
}) => {
  // The other browsers write them as the system does, whatever the page is in.
  test.skip(browserName !== "firefox", "Firefox goes by the page's language");
  const errors = collect(page);
  await open(page, `${PAGE}?scene=empty&lang=nb`);
  const canvas = (await page.locator("canvas").first().boundingBox())!;
  const [x, y] = [canvas.x + 200, canvas.y + 200];
  await page.keyboard.press("r");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 150, y + 100, { steps: 4 });
  await page.mouse.up();
  const width = page.getByRole("spinbutton", { name: "Strektykkelse" });
  await width.fill("2.5");
  await width.press("Enter");
  // Chosen again: the box is made with its number.
  await page.mouse.click(x + 300, y + 300);
  await expect(width).toHaveCount(0);
  await page.mouse.click(x + 75, y + 50);
  await expect(width).toHaveValue("2.5");
  // What is seen is what is copied; the value is the same in all languages.
  await width.press("ControlOrMeta+a");
  await width.press("ControlOrMeta+c");
  await page.evaluate(() => {
    const box = document.createElement("textarea");
    box.id = "copied";
    document.body.append(box);
    box.focus();
  });
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator("#copied")).toHaveValue("2,5");
  expect(errors).toEqual([]);
});
