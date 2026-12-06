// SPDX-License-Identifier: GPL-3.0-or-later

// Screenshot test of every shape kind: the shape gallery (apps/web/shapes.html)
// draws each kind in the same set of cases with the real renderer, and each
// kind's canvas is compared with its stored picture,
// shapes-visual.spec.ts-snapshots/<kind>-<project>-<platform>.png. The
// pixels come from the canvas itself (toDataURL), not from a screenshot of the
// page, so the compositor, scroll bars and the screen's pixel ratio play no
// part.
//
// A new kind is picked up from the gallery. Its pictures are made by running
//
//   pnpm --filter @galatsa/e2e exec playwright test shapes-visual.spec.ts \
//     --project=chromium --project=editor-firefox --update-snapshots=missing
//
// which writes the pictures that are missing and passes; they are looked at
// and checked in. Until they are, `pnpm check` fails
// (scripts/lib/shape-pictures.test.ts checks that every listed kind has its
// pictures), and a run of this test without the option fails on them.
//
// Pictures are made per browser and platform; only Chromium and Firefox on
// Linux are stored so far.

import { expect, test } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/shapes.html?lang=en`;

test("every shape kind looks as stored", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(URL);
  const kinds = await page.evaluate(
    () =>
      (window as unknown as { galatsaShapeGallery: { ready: Promise<string[]> } })
        .galatsaShapeGallery.ready,
  );
  expect(kinds.length).toBeGreaterThanOrEqual(3);
  for (const kind of kinds) {
    const png = await page.evaluate((k) => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        `canvas[data-kind="${k}"]`,
      )!;
      return canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
    }, kind);
    // Rendering is deterministic in one browser build (the same pictures in
    // runs after each other). The allowance is small on purpose: a colour
    // channel may differ by about 1 % in a few pixels, which covers rounding
    // on another machine with the same build, while a changed cap, join,
    // colour, opacity or a half-unit change of the outline width fails.
    expect.soft(Buffer.from(png, "base64")).toMatchSnapshot(`${kind}.png`, {
      threshold: 0.01,
      maxDiffPixels: 8,
    });
  }
  expect(errors).toEqual([]);
});

// "Convert to free shape" keeps how every kind looks (docs/adr/0053): each
// kind's cases, made free shapes, are drawn beside the originals and compared
// pixel by pixel. Arcs become cubic curves (an error of 3/10 000 of the
// radius) and the anti-aliasing at the edges may differ, so a pixel counts as
// different only where a colour channel differs by more than 64 of 255, and
// at most 1 in 2 000 pixels may.
test("every shape kind looks the same made a free shape", async ({ page }) => {
  await page.goto(`${URL}&converted=1`);
  const kinds = await page.evaluate(
    () =>
      (window as unknown as { galatsaShapeGallery: { ready: Promise<string[]> } })
        .galatsaShapeGallery.ready,
  );
  for (const kind of kinds.filter((k) => k !== "path")) {
    const { differ, total } = await page.evaluate((k) => {
      const pixels = (selector: string) => {
        const canvas = document.querySelector<HTMLCanvasElement>(selector)!;
        return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height)
          .data;
      };
      const a = pixels(`canvas[data-kind="${k}"]`);
      const b = pixels(`canvas[data-converted="${k}"]`);
      let differ = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(
          Math.abs(a[i]! - b[i]!),
          Math.abs(a[i + 1]! - b[i + 1]!),
          Math.abs(a[i + 2]! - b[i + 2]!),
          Math.abs(a[i + 3]! - b[i + 3]!),
        );
        if (d > 64) differ += 1;
      }
      return { differ, total: a.length / 4 };
    }, kind);
    expect
      .soft(differ, `${kind}: ${differ} of ${total} pixels differ`)
      .toBeLessThanOrEqual(total / 2000);
  }
});
