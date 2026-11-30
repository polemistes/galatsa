// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's screen format (docs/adr/0018): the shape of the screen
// the presentation is made for, 16:9 unless the user chose another. It is a
// setting of the document, so everyone who edits it sees the same; the
// thumbnails of the path panel have its shape and show what such a screen
// shows of each slide.

import { roots } from "@galatsa/core/ydoc";
import type * as Y from "yjs";
import { ROUTES_EXTENSION } from "./view.ts";

/** The formats offered, wide first. */
export const SCREEN_FORMATS = ["16:9", "16:10", "4:3"] as const;
export type ScreenFormat = (typeof SCREEN_FORMATS)[number];

/** The document setting that holds it ("<owner>.<name>", docs/adr/0001). */
export const SCREEN_FORMAT_SETTING = `${ROUTES_EXTENSION}.screenFormat`;

export const DEFAULT_SCREEN_FORMAT: ScreenFormat = "16:9";

export function isScreenFormat(value: unknown): value is ScreenFormat {
  return SCREEN_FORMATS.some((format) => format === value);
}

/** The document's screen format; the default when it has none (or one this program does not know). */
export function screenFormatOf(doc: Y.Doc): ScreenFormat {
  const value = roots(doc).settings.get(SCREEN_FORMAT_SETTING);
  return isScreenFormat(value) ? value : DEFAULT_SCREEN_FORMAT;
}

/** Width over height. */
export function aspectOf(format: ScreenFormat): number {
  const [w, h] = format.split(":").map(Number) as [number, number];
  return w / h;
}
