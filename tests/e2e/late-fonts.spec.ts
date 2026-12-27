// SPDX-License-Identifier: GPL-3.0-or-later

// Fonts that come late: several texts in a face whose file is still on its way
// are laid out again when it is there, and stand where the browser has them in
// that font (docs/adr/0032-same-text-everywhere.md). WebKit says of such a face
// that it has failed. The texts are Greek and Cyrillic, which the renderer does
// not load ahead. On a system with Noto Sans of its own the fallback may be that
// very font, and the test then says little; GitHub's machines have none. Runs in
// the "chromium", "editor-firefox" and "editor-webkit" projects.

import { expect, test } from "@playwright/test";
import { EMPTY } from "./text-support.ts";

const TEXTS = ["Οι δρόμοι", "της θάλασσας", "Μακρινές πόλεις", "Горные реки", "Дороги"];

interface Program {
  readonly editor: {
    run(command: string, args?: unknown): { ok: boolean; value?: unknown };
    readonly renderer: {
      drawnText(id: string): {
        lines: {
          fragments: { text: string; x: number; width: number; fontSize: number }[];
        }[];
      } | null;
    };
  };
}

test("texts whose font comes late stand where they do in that font", async ({ page }) => {
  test.setTimeout(120_000);
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let holding = 0;
  await page.route(/noto-sans-(greek|cyrillic)[^/]*\.woff2?/, async (route) => {
    holding++;
    await held;
    await route.continue();
  });
  await page.goto(EMPTY);
  await page.waitForFunction(
    () =>
      Boolean(
        (window as never as { galatsaDev?: { editor(): unknown } }).galatsaDev?.editor(),
      ),
    null,
    { timeout: 90_000 },
  );
  const ids = await page.evaluate((texts) => {
    const editor = (
      window as never as { galatsaDev: { editor(): Program["editor"] } }
    ).galatsaDev.editor();
    return texts.map((text, i) => {
      const made = editor.run("galatsa.text/insert", {
        x: 0,
        y: i * 120,
        w: 900,
        text,
        scale: 1,
        fontFamily: "sans",
      });
      if (!made.ok) throw new Error(`insert ${text}`);
      return made.value as string;
    });
  }, TEXTS);
  await expect.poll(() => holding).toBeGreaterThan(0);
  // Frames with the fonts on their way: what is laid out now must not be kept.
  await page.waitForTimeout(500);
  release();
  await page.evaluate(() => document.fonts.ready);

  const wrong = () =>
    page.evaluate(
      ([list, texts]) => {
        const { renderer } = (
          window as never as { galatsaDev: { editor(): Program["editor"] } }
        ).galatsaDev.editor();
        const ctx = document.createElement("canvas").getContext("2d")!;
        return list.flatMap((id, i) => {
          const fragment = renderer.drawnText(id)?.lines[0]?.fragments[0];
          if (fragment === undefined) return [`${texts[i]}: not drawn`];
          ctx.font = `400 1000px "Noto Sans"`;
          const width = (ctx.measureText(fragment.text).width / 1000) * fragment.fontSize;
          return fragment.text === texts[i] &&
            Math.abs(fragment.width - width) < 0.01 * width
            ? []
            : [
                `${fragment.text}: ${fragment.width.toFixed(1)}, and in the font ${width.toFixed(1)}`,
              ];
        });
      },
      [ids, TEXTS] as const,
    );
  await expect.poll(wrong, { timeout: 10_000 }).toEqual([]);
});
