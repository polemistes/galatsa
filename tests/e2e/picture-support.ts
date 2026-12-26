// SPDX-License-Identifier: GPL-3.0-or-later

// Comparing two pictures of the same thing drawn along different ways (a PNG
// and an SVG, two browser engines): how much of them looks different.

import type { Page } from "@playwright/test";

export interface Picture {
  readonly bytes: Buffer;
  readonly mediaType: string;
}

/**
 * The share of pixels that differ by more than `threshold` in pixelmatch's YIQ
 * distance (as export-images.spec.ts), of two pictures as the page draws them
 * at `size`. Worked out in the page: millions of numbers would take far longer
 * to bring out of it than to compare.
 */
export async function differingShare(
  page: Page,
  pictures: readonly [Picture, Picture],
  size: { readonly width: number; readonly height: number },
  threshold: number,
): Promise<number> {
  return page.evaluate(
    async ([sources, { width, height }, limit]) => {
      const pixels = async (source: string): Promise<Uint8ClampedArray> => {
        const image = new Image();
        image.src = source;
        await image.decode();
        // Fonts in an SVG load with it; one frame more for them to be drawn.
        await new Promise((done) => requestAnimationFrame(() => done(null)));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height).data;
      };
      const [a, b] = [await pixels(sources[0]!), await pixels(sources[1]!)];
      const most = 35215 * limit * limit;
      let count = 0;
      for (let i = 0; i < a.length; i += 4) {
        const r = a[i]! - b[i]!;
        const g = a[i + 1]! - b[i + 1]!;
        const bl = a[i + 2]! - b[i + 2]!;
        const y = r * 0.29889531 + g * 0.58662247 + bl * 0.11448223;
        const u = r * 0.59597799 - g * 0.2741761 - bl * 0.32180189;
        const v = r * 0.21147017 - g * 0.52261711 + bl * 0.31114694;
        if (0.5053 * y * y + 0.299 * u * u + 0.1957 * v * v > most) count++;
      }
      return count / (width * height);
    },
    [
      pictures.map(
        ({ bytes, mediaType }) => `data:${mediaType};base64,${bytes.toString("base64")}`,
      ),
      size,
      threshold,
    ] as const,
  );
}
