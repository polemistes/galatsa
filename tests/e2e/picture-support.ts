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
 * to bring out of it than to compare. With `square`, squares of so many pixels
 * across are compared by their mean colour instead: each engine smooths the edges
 * of letters its own way, and what is in the wrong place or colour is still seen.
 */
export async function differingShare(
  page: Page,
  pictures: readonly [Picture, Picture],
  size: { readonly width: number; readonly height: number },
  threshold: number,
  square = 1,
): Promise<number> {
  return page.evaluate(
    async ([sources, { width, height }, limit, across]) => {
      const pixels = async (source: string): Promise<ArrayLike<number>> => {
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
        const { data } = ctx.getImageData(0, 0, width, height);
        if (across === 1) return data;
        const columns = Math.floor(width / across);
        const mean = new Float64Array(4 * columns * Math.floor(height / across));
        for (let i = 0; i < mean.length; i++) {
          const x = across * ((i >> 2) % columns);
          const y = across * Math.floor((i >> 2) / columns);
          for (let j = 0; j < across * across; j++) {
            const at = (y + Math.floor(j / across)) * width + x + (j % across);
            mean[i]! += data[4 * at + (i & 3)]! / (across * across);
          }
        }
        return mean;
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
      return (4 * count) / a.length;
    },
    [
      pictures.map(
        ({ bytes, mediaType }) => `data:${mediaType};base64,${bytes.toString("base64")}`,
      ),
      size,
      threshold,
      square,
    ] as const,
  );
}

/** How near the nearest pixel of a picture is to a colour ("#rrggbb"): the largest difference in red, green and blue. */
export async function nearestTo(
  page: Page,
  bytes: Buffer,
  colour: string,
): Promise<number> {
  return page.evaluate(
    async ([base64, wanted]) => {
      const packed = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([packed]));
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(wanted.slice(i, i + 2), 16));
      let nearest = 255;
      for (let i = 0; i < data.length; i += 4)
        nearest = Math.min(
          nearest,
          Math.max(
            Math.abs(data[i]! - r!),
            Math.abs(data[i + 1]! - g!),
            Math.abs(data[i + 2]! - b!),
          ),
        );
      return nearest;
    },
    [bytes.toString("base64"), colour] as const,
  );
}
