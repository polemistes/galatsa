// SPDX-License-Identifier: GPL-3.0-or-later

// The picture of a presentation that the start page shows (docs/adr/XXXX-library.md):
// all the content of the canvas, drawn by the editor's renderer with
// `renderRegion` into a small JPEG and kept in the store with the presentation
// (`StorageSession.putThumbnail`), so that the start page lists presentations
// without opening them. Drawn a while after the document was opened, when
// editing pauses, and before the document is closed.

import { contentBounds, type Region } from "@galatsa/core";
import type { StorageSession } from "@galatsa/storage";
import type { Editor } from "./editor.ts";

/** The picture's size in pixels: twice the size the start page shows it at, for sharp screens. */
export const THUMBNAIL_SIZE = { width: 400, height: 250 } as const;

/** How long editing must pause before the picture is drawn again. */
export const THUMBNAIL_PAUSE_MS = 2000;

/** The region the picture shows: all the content, with a little air; null for an empty canvas. */
export function thumbnailRegion(editor: Pick<Editor, "live">): Region | null {
  const box = contentBounds(editor.live);
  if (box === null) return null;
  const air = Math.max(box.w, box.h, 1) * 0.04;
  return {
    space: null,
    rect: { x: box.x - air, y: box.y - air, w: box.w + 2 * air, h: box.h + 2 * air },
  };
}

/** Draws the picture of the document; an empty array for an empty canvas. */
export async function drawThumbnail(editor: Editor): Promise<Uint8Array> {
  const region = thumbnailRegion(editor);
  if (region === null) return new Uint8Array();
  return editor.renderer.renderRegion(region, {
    ...THUMBNAIL_SIZE,
    mediaType: "image/jpeg",
  });
}

export interface ThumbnailKeeper {
  /** Draws and stores the picture now, if the document changed since the last one. */
  now(): Promise<void>;
  dispose(): void;
}

/**
 * Keeps the stored picture of an open document up to date: draws it once
 * after opening, and again when editing has paused for THUMBNAIL_PAUSE_MS
 * after a change. A picture that cannot be drawn or stored is skipped.
 */
export function keepThumbnail(
  editor: Editor,
  session: StorageSession,
  options: { draw?: (editor: Editor) => Promise<Uint8Array>; pause?: number } = {},
): ThumbnailKeeper {
  const draw = options.draw ?? drawThumbnail;
  const pause = options.pause ?? THUMBNAIL_PAUSE_MS;
  let dirty = true;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> = Promise.resolve();

  const run = (): Promise<void> => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    running = running.then(async () => {
      if (!dirty || disposed) return;
      dirty = false;
      try {
        await session.putThumbnail(await draw(editor));
      } catch (error) {
        console.error(error);
      }
    });
    return running;
  };
  const arm = (): void => {
    if (disposed) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => void run(), pause);
  };
  const changed = (): void => {
    dirty = true;
    arm();
  };
  session.doc.on("update", changed);
  arm();

  return {
    now: run,
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      session.doc.off("update", changed);
    },
  };
}
