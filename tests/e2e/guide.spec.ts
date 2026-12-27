// SPDX-License-Identifier: GPL-3.0-or-later

// The quick guide (docs/adr/0029), in a real browser, in English and in
// Norwegian: offered on an empty canvas and opened from the offer, which is
// then not made again; opened with F1, from its toolbar button and from the
// command search; its three parts with the keys of the keyboard map; the
// lines on moving the canvas following the navigation setting; Escape and
// "Close" closing it, with the canvas keeping the keyboard. After the review:
// the offer stays within the canvas at 800 x 600 and gives way to the
// editor's notice; F1 never reaches the browser (in the guide, in a text
// being edited, in a presentation); closing gives the keyboard back to where
// it was. The parts on the tools, in both languages, with every line
// filled in, those on maps with their links, and the contents going to each part.
// The example it offers is in examples.spec.ts. Runs in the "chromium"
// and "editor-firefox" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty`;

interface Dev {
  galatsaDev: {
    editor(): {
      run(command: string, args?: unknown): { ok: boolean };
      services: { notices: { show(message: string): void } };
      textEdit: { id: string | null };
      presenting: unknown;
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

/** The guide's parts, in order, as the program loads every extension. */
const EN_PARTS = [
  "The canvas",
  "Paths",
  "Presenting",
  "Quick and advanced mode",
  "Tables and charts",
  "Images, shapes and drawing",
  "Maps",
  "Places and territories on the map",
  "A campaign on the map, step by step",
  "Map files, finer heights and sources",
  "Text, fonts and colours",
  "Rulers and text sizes",
  "Video and sound",
  "From other programs",
  "From Prezi",
  "Taking it along and sharing it",
  "My presentations",
  "The app",
] as const;
const NB_PARTS = [
  "Lerretet",
  "Stier",
  "Presentasjon",
  "Hurtig og avansert modus",
  "Tabeller og grafer",
  "Bildefiler, former og tegning",
  "Kart",
  "Steder og områder på kartet",
  "Et felttog på kartet, steg for steg",
  "Kartfiler, finere høyder og kilder",
  "Tekst, skrifter og farger",
  "Linjaler og tekststørrelser",
  "Video og lyd",
  "Fra andre programmer",
  "Fra Prezi",
  "Ta med og del",
  "Mine presentasjoner",
  "Appen",
] as const;
/** The parts added for the tools of phase 3, and those on maps, by their ids. */
const NEW_PARTS = [
  "advanced",
  "tables",
  "drawing",
  "maps",
  "mapPlaces",
  "campaign",
  "mapData",
  "text",
  "layout",
  "media",
  "import",
  "prezi",
];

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
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([...EN_PARTS]);
  // The new parts name the interface as it is.
  await expect(
    dialog.locator('[data-line="editor:guide.library.versions"]'),
  ).toContainText("In Version history you can look at one");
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
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([...NB_PARTS]);
  await expect(
    dialog.locator('[data-line="editor:guide.canvas.navigation.mouse"]'),
  ).toHaveText(
    "Navigering er satt til «Mus». Bruker du styreflate, velg «Styreflate» under Innstillinger eller med knappen nede til høyre på lerretet.",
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

/** Records, on the window, whether each F1 press was kept from the browser. */
async function watchF1(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { f1: boolean[] };
    w.f1 = [];
    // Seen first (capture), read after every handler had it, even one that
    // stops it from going further.
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "F1") setTimeout(() => w.f1.push(event.defaultPrevented), 0);
      },
      true,
    );
  });
}
const f1Presses = (page: Page) =>
  page.evaluate(() => (window as unknown as { f1: boolean[] }).f1);

const textEditId = (page: Page) =>
  page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.textEdit.id);

test("after the review: the offer within the canvas, F1 everywhere, the keyboard given back", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 800, height: 600 });
  await open(page, "nb");
  await watchF1(page);

  // The offer lies within the canvas, never over the side columns.
  await expect(offer(page)).toBeVisible();
  const card = (await offer(page).boundingBox())!;
  const start = (await page.locator(".column.start").boundingBox())!;
  const end = (await page.locator(".column.end").boundingBox())!;
  expect(card.x).toBeGreaterThanOrEqual(start.x + start.width);
  expect(card.x + card.width).toBeLessThanOrEqual(end.x);

  // The editor's notice takes its place while it is shown.
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev
      .editor()!
      .services.notices.show("editor:open.pickFailed"),
  );
  await expect(page.locator(".galatsa-editor-notice")).toBeVisible();
  await expect(offer(page)).toBeHidden();
  await page.locator(".galatsa-editor-notice button").click();
  await expect(offer(page)).toBeVisible();

  // F1 in the path panel: the guide opens, F1 in it keeps it open, and
  // closing gives the keyboard back to the panel's button.
  const panelButton = page.locator(".column.start button").first();
  await panelButton.focus();
  await page.keyboard.press("F1");
  const dialog = guide(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("F1");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(panelButton).toBeFocused();

  // F1 in a text being edited opens the guide; closing it goes back to the text.
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2 + 60);
  await expect.poll(() => textEditId(page)).not.toBeNull();
  await page.keyboard.type("Hei");
  await page.keyboard.press("F1");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Lukk" }).click();
  await expect(dialog).toBeHidden();
  expect(await textEditId(page)).not.toBeNull();
  await page.keyboard.press("Escape");
  await expect.poll(() => textEditId(page)).toBeNull();

  // In a presentation F1 opens nothing, and the browser does not get it.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Dev).galatsaDev.editor()!.presenting !== null,
      ),
    )
    .toBe(true);
  await page.keyboard.press("F1");
  await expect(dialog).toBeHidden();

  // Every F1 was kept from the browser. Each press is recorded in a task of
  // its own after the handlers (watchF1), which may come after this test's
  // next look at the page: the last one is waited for.
  await expect.poll(() => f1Presses(page).then((p) => p.length)).toBe(4);
  const presses = await f1Presses(page);
  expect(presses).toHaveLength(4);
  expect(presses.every(Boolean)).toBe(true);
});

for (const [lang, parts, offerButton] of [
  ["en", EN_PARTS, "Read the guide"],
  ["nb", NB_PARTS, "Les veiledningen"],
] as const)
  test(`the guide's parts on the tools in ${lang}: each there, filled in, reached from the contents`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await open(page, lang);
    await offer(page).getByRole("button", { name: offerButton }).click();
    const dialog = guide(page);
    await expect(dialog).toBeVisible();

    // The contents name every part, in order.
    await expect(dialog.locator("nav.contents button")).toHaveText([...parts]);
    // Each part on the tools has its lines; no message is missing (⟦…⟧),
    // no placeholder is left unfilled ({…}), and none is empty.
    for (const id of NEW_PARTS) {
      const section = dialog.locator(`section[data-section="${id}"]`);
      await expect(section).toHaveCount(1);
      const lines = section.locator("li");
      expect(await lines.count(), id).toBeGreaterThan(0);
      for (const text of await lines.allTextContents()) {
        expect(text, id).not.toMatch(/[⟦⟧{}]/);
        expect(text.trim().length, id).toBeGreaterThan(20);
      }
    }
    // The keys of advanced mode's tools are named in quick mode too.
    await expect(dialog.locator('[data-line="editor:guide.drawing.pen"] kbd')).toHaveText(
      "D",
    );
    await expect(
      dialog.locator('[data-line="editor:guide.drawing.freehand"] kbd'),
    ).toHaveText(["N", "H", "X"]);
    await expect(
      dialog.locator('[data-line="editor:guide.media.present"] kbd'),
    ).toHaveText("K");
    // The arrows of a campaign, with their key; and what others have on the web, as links
    // that the browser opens beside the program, and only when they are pressed.
    await expect(
      dialog.locator('[data-line="editor:guide.campaign.arrows"] kbd'),
    ).toHaveText("U");
    const links = dialog.locator('section[data-section="mapData"] a');
    await expect(links).toHaveText([
      "Cliopatria",
      "historical-basemaps",
      "Natural Earth",
    ]);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute("href", /^https:\/\//);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    // The warning for one who takes only the presentation file along.
    await expect(dialog.locator('[data-line="editor:guide.media.copy"]')).toContainText(
      lang === "en"
        ? "copy the file and the folder together"
        : "kopiere fila og mappa sammen",
    );
    await expect(dialog.locator('[data-line="editor:guide.prezi.what"]')).toContainText(
      "Download PPTX",
    );

    // A part of the contents brings its heading into view, with the keyboard.
    await dialog.locator('nav.contents button[data-goto="prezi"]').click();
    const heading = dialog.locator("#galatsa-guide-prezi");
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(errors).toEqual([]);
  });
