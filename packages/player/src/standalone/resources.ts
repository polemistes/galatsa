// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The image files and fonts a page carries (data.ts), handed to the renderer:
// the images as an `ImageSource` whose files are read from the page when the
// renderer asks for them, and the fonts added to the page's font set, so that
// the renderer's font waiter (docs/adr/0004, "Bundled fonts") finds them as
// it finds the program's own. Nothing is fetched: a page opened from disk can
// reach no file beside it. See docs/adr/0030-the-standalone-player.md.

import type { AssetId } from "@galatsa/core";
import { SVG_TYPE, type ImageLevel, type ImageSource } from "@galatsa/renderer";
import type { EmbeddedFont, EmbeddedImageLevel, Parts } from "./data.ts";

/**
 * The images of a page. A version is read from the page each time the
 * renderer asks for it, and not kept: the renderer keeps what it decoded.
 */
export function embeddedImages(
  images: ReadonlyMap<AssetId, readonly EmbeddedImageLevel[]>,
  parts: Parts,
): ImageSource {
  const levels = new Map<string, ImageLevel[]>();
  for (const [asset, list] of images)
    levels.set(
      asset,
      list.map((level) => ({
        width: level.width,
        height: level.height,
        ...(level.mediaType === SVG_TYPE ? { scalable: true } : {}),
      })),
    );
  return {
    levels: (asset) => levels.get(asset),
    blob(asset, level) {
      const stored = images.get(asset as AssetId)?.[level];
      const bytes = stored === undefined ? null : parts(stored.part);
      if (stored === undefined || bytes === null)
        throw new Error(`The page does not hold version ${level} of ${asset}.`);
      return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: stored.mediaType });
    },
  };
}

/** The parts of the font set the player uses (`document.fonts`). */
export interface FontSetLike {
  add(face: FontFace): unknown;
}

/**
 * Adds the fonts of a page to its font set and loads them. Resolves when
 * every face has loaded or failed; a face that fails leaves its characters
 * to the next face or the browser's fallback.
 */
export async function addEmbeddedFonts(
  fonts: readonly EmbeddedFont[],
  parts: Parts,
  set: FontSetLike | undefined,
  make: (
    family: string,
    source: BufferSource,
    descriptors: FontFaceDescriptors,
  ) => FontFace = (family, source, descriptors) =>
    new FontFace(family, source, descriptors),
): Promise<number> {
  if (set === undefined) return 0;
  const loads: Promise<unknown>[] = [];
  for (const font of fonts) {
    const bytes = parts(font.part);
    if (bytes === null) continue;
    try {
      const face = make(font.family, bytes as Uint8Array<ArrayBuffer>, {
        weight: font.weight,
        style: font.style,
        ...(font.unicodeRange !== undefined ? { unicodeRange: font.unicodeRange } : {}),
      });
      set.add(face);
      loads.push(face.load().catch(() => null));
    } catch {
      // A face the browser does not take: its characters fall back.
    }
  }
  const loaded = await Promise.all(loads);
  return loaded.filter((face) => face !== null).length;
}
