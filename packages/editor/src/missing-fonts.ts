// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's own fonts that are missing (docs/adr/0058-own-fonts.md):
// a text names one the presentation does not have (it was removed, or the
// text came from another presentation), or one whose file is missing or
// could not be read. Such text is drawn in the program's sans serif; the
// editor says so and marks it, so that a font is never changed without the
// user seeing it.

import type { ElementId } from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import {
  FONT_REF_PREFIX,
  fontIdOf,
  settingValue,
  type DocumentSettings,
  type ViewHost,
} from "@galatsa/extension-api";
import { familiesByElement } from "@galatsa/player/embed";
import type { SceneElement } from "@galatsa/renderer";
import type * as Y from "yjs";

/** What of the live document is read here. */
interface Live {
  ids(): Iterable<ElementId>;
  isGone(id: ElementId): boolean;
}

/** What is missing: the fonts, by id, and the elements whose text is in one. */
export interface MissingFonts {
  readonly fonts: readonly string[];
  readonly elements: ReadonlySet<ElementId>;
}

export const NO_MISSING_FONTS: MissingFonts = { fonts: [], elements: new Set() };

/** Whether any setting, or any element's own font, names a font of the presentation's own. */
function namesOwnFont(
  doc: Y.Doc,
  live: Live,
  element: (id: ElementId) => SceneElement | undefined,
): boolean {
  for (const value of roots(doc).settings.values())
    if (typeof value === "string" && value.startsWith(FONT_REF_PREFIX)) return true;
  for (const id of live.ids()) {
    if (live.isGone(id)) continue;
    const family = element(id)?.data["fontFamily"];
    if (typeof family === "string" && family.startsWith(FONT_REF_PREFIX)) return true;
  }
  return false;
}

/**
 * The fonts the visible elements' text is in that are missing: where
 * `state` says "missing". A font whose files are still being read is not.
 */
export function missingFonts(options: {
  readonly doc: Y.Doc;
  readonly live: Live;
  readonly host: ViewHost;
  readonly element: (id: ElementId) => SceneElement | undefined;
  readonly state: (font: string) => "loading" | "ready" | "missing";
}): MissingFonts {
  const { doc, live, host, element, state } = options;
  if (!namesOwnFont(doc, live, element)) return NO_MISSING_FONTS;
  const settings = roots(doc).settings;
  const read: DocumentSettings = (key) => settingValue(settings.get(key));
  function* visible(): Generator<readonly [ElementId, SceneElement]> {
    for (const id of live.ids()) {
      if (live.isGone(id)) continue;
      const found = element(id);
      if (found !== undefined) yield [id, found];
    }
  }
  const fonts: string[] = [];
  const elements = new Set<ElementId>();
  for (const [family, ids] of familiesByElement(visible(), read, host)) {
    const id = fontIdOf(family);
    if (id === null || state(id) !== "missing") continue;
    fonts.push(id);
    for (const element of ids) elements.add(element);
  }
  return fonts.length === 0 ? NO_MISSING_FONTS : { fonts: fonts.sort(), elements };
}
