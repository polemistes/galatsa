// SPDX-License-Identifier: GPL-3.0-or-later
//
// Starting without `scene` lands on the start page ("My presentations") when
// the browser stores presentations, and in a new presentation otherwise
// (docs/adr/0033-library.md). Tests that want a presentation either way use
// `presentationReady`.

import { expect, type Page } from "@playwright/test";

interface Dev {
  galatsaDev?: {
    editor(): unknown;
    app(): { state: { phase: string } } | null;
  };
}

/**
 * Waits until the program shows a presentation, or the start page; on the
 * start page, starts a new presentation. Returns where the program started.
 */
export async function presentationReady(
  page: Page,
  timeout = 90_000,
): Promise<"editor" | "library"> {
  const handle = await page.waitForFunction(
    () => {
      const dev = (window as unknown as Dev).galatsaDev;
      if (dev?.editor()) return "editor";
      if (dev?.app()?.state.phase === "library") return "library";
      return null;
    },
    null,
    { timeout },
  );
  const started = (await handle.jsonValue()) as "editor" | "library";
  if (started === "library") {
    await page
      .getByRole("main", { name: /My presentations|Mine presentasjoner/ })
      .getByRole("button", { name: /New presentation|Ny presentasjon/ })
      .click();
    await page.waitForFunction(
      () => Boolean((window as unknown as Dev).galatsaDev?.editor()),
      null,
      { timeout },
    );
  }
  return started;
}

/** Waits until the start page is shown. */
export async function startPageShown(page: Page): Promise<void> {
  await expect(
    page.getByRole("main", { name: /My presentations|Mine presentasjoner/ }),
  ).toBeVisible({ timeout: 90_000 });
}
