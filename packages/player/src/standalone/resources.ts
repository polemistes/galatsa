// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The image files and fonts a page carries (data.ts), handed to the renderer:
// the images as an `ImageSource` whose files are read from the page when the
// renderer asks for them, and the fonts added to the page's font set, so that
// the renderer's font waiter (docs/adr/0004, "Bundled fonts") finds them as
// it finds the program's own; and the videos and sounds, from parts of the
// page or as files beside it, which only a media element loads (a page
// opened from disk can fetch nothing). See docs/adr/0030-the-standalone-player.md
// and docs/adr/0035-html-export.md.

import type { AssetId } from "@galatsa/core";
import {
  MediaUrls,
  SVG_TYPE,
  type ImageLevel,
  type ImageSource,
} from "@galatsa/renderer";
import type { EmbeddedFont, EmbeddedImageLevel, EmbeddedMedia, Parts } from "./data.ts";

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

/**
 * The videos and sounds of a page, for the player's media elements: one in
 * parts is read piece by piece into a Blob when it is first played (and let
 * go of with its element); one beside the page is played from its name,
 * which the page's address resolves next to itself. Undefined for a page
 * without any.
 */
export function embeddedMedia(
  media: ReadonlyMap<AssetId, EmbeddedMedia>,
  parts: Parts,
): MediaUrls | undefined {
  if (media.size === 0) return undefined;
  return new MediaUrls(async (asset, { address }) => {
    const found = media.get(asset as AssetId);
    if (found === undefined) return undefined;
    // A file beside a page opened from disk cannot answer CORS (Chromium
    // refuses such a load): asked for without it.
    if ("file" in found)
      return address ? { url: found.file, cors: false, release() {} } : undefined;
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    for (const part of found.parts) {
      // An empty piece is one the exporter could not read: missing.
      const bytes = parts(part);
      if (bytes === null || bytes.length === 0) return undefined;
      pieces.push(bytes as Uint8Array<ArrayBuffer>);
    }
    return new Blob(pieces, { type: found.mediaType });
  });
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
