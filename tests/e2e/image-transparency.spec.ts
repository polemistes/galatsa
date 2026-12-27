// SPDX-License-Identifier: GPL-3.0-or-later

// An image with transparency has the right colours on the canvas, from its
// reduced versions and from the original (docs/adr/0004-rendering-engine.md,
// "Images"). A browser's ImageDecoder may give such images colours that get
// darker the more transparent they are (found in WebKit 27.2): faint white over
// white must stay white. JPEG aside, those browsers decode images another way.

import { expect, test, type Page } from "@playwright/test";
import { openEmpty } from "./text-support.ts";

interface Editor {
  importFiles(files: File[]): Promise<boolean>;
  readonly selection: readonly string[];
  renderNow(): void;
  readonly services: {
    readonly selection: { set(ids: string[]): void };
    readonly camera: {
      set(view: { space: null; cx: number; cy: number; zoom: number }): void;
    };
    readonly scene: {
      bounds(id: string): { x: number; y: number; w: number; h: number } | null;
    };
  };
  readonly renderer: {
    readonly stats: { readonly imagesIncomplete: boolean };
    readonly images: { readonly stats: { failures: number } } | null;
  };
}

/** The bands of the test image, from the left: colour and how opaque; over white they give `seen`. */
const BANDS = [
  { fill: "rgba(255, 255, 255, 0.25)", seen: [255, 255, 255] },
  { fill: "rgba(255, 0, 0, 0.5)", seen: [255, 127, 127] },
  { fill: "rgba(0, 0, 0, 0.25)", seen: [191, 191, 191] },
  { fill: "rgba(0, 0, 255, 1)", seen: [0, 0, 255] },
];
const SIDE = 1600;

/** The colours seen in the middle of each band, with the image `across` pixels wide on the screen. */
async function seen(page: Page, across: number): Promise<number[][]> {
  return page.evaluate(
    async ([wide, count]) => {
      const { galatsaDev } = window as unknown as { galatsaDev: { editor(): Editor } };
      const editor = galatsaDev.editor();
      const [id] = editor.selection as [string];
      const box = editor.services.scene.bounds(id)!;
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const ctx = canvas.getContext("2d")!;
      const colours: number[][] = [];
      for (let band = 0; band < count; band++) {
        // The selection is drawn on top at the edges only: the middle is free of it.
        editor.services.camera.set({
          space: null,
          cx: box.x + ((band + 0.5) / count) * box.w,
          cy: box.y + box.h * 0.4,
          zoom: wide / box.w,
        });
        for (let i = 0; ; i++) {
          editor.renderNow();
          if (!editor.renderer.stats.imagesIncomplete) break;
          if (i > 600) throw new Error("the image was not drawn");
          await new Promise((done) => setTimeout(done, 10));
        }
        const { data } = ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1);
        colours.push([...data].slice(0, 3));
      }
      return colours;
    },
    [across, BANDS.length] as const,
  );
}

for (const type of ["image/png", "image/webp"])
  test(`a partly transparent image has its right colours (${type})`, async ({ page }) => {
    const errors = await openEmpty(page);
    const made = await page.evaluate(
      async ([side, fills, wanted]) => {
        const canvas = document.createElement("canvas");
        canvas.width = side;
        canvas.height = side / 2;
        const ctx = canvas.getContext("2d")!;
        const width = side / fills.length;
        for (const [i, fill] of fills.entries()) {
          ctx.fillStyle = fill;
          ctx.fillRect(i * width, 0, width, side / 2);
        }
        const blob = await new Promise<Blob>((done) =>
          canvas.toBlob((file) => done(file!), wanted, 1),
        );
        if (blob.type !== wanted) return false;
        const { galatsaDev } = window as unknown as { galatsaDev: { editor(): Editor } };
        const editor = galatsaDev.editor();
        await editor.importFiles([new File([blob], "faint", { type: wanted })]);
        return true;
      },
      [SIDE, BANDS.map(({ fill }) => fill), type] as const,
    );
    test.skip(!made, "this browser cannot write such a file");
    // From a reduced version, and from the original.
    for (const across of [500, 2 * SIDE]) {
      const colours = await seen(page, across);
      for (const [i, band] of BANDS.entries())
        for (const [channel, value] of band.seen.entries())
          expect(
            Math.abs(colours[i]![channel]! - value),
            `${band.fill}, ${across} px across: ${colours[i]!.join(", ")}`,
          ).toBeLessThanOrEqual(4);
    }
    expect(errors).toEqual([]);
  });
