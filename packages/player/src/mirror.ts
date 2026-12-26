// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The text of the slide shown, for those who cannot see the canvas: a canvas
// is invisible to screen readers, so the player keeps the text of the slide
// in the page as well, hidden from sight, in reading order. This is the
// "hidden DOM mirror of the visible text" that docs/adr/0004
// ("Accessibility") planned. Element types say what text they show through
// `ElementTypeView.text`; the player knows no element type. See
// docs/adr/0030-the-standalone-player.md.

import {
  FRAME_TYPE,
  type ElementData,
  type ElementId,
  type Rect,
  type Region,
  type Resolver,
} from "@galatsa/core";
import type { DocumentSettings, TextAbout, ViewHost } from "@galatsa/extension-api";
import type { Hidden } from "./playback.ts";

/** What the mirror reads the document through. */
export interface MirrorSource {
  readonly resolver: Resolver;
  /** An element's record, as the renderer reads it. */
  element(
    id: ElementId,
  ):
    | { readonly type: string; readonly typeVersion: number; readonly data: ElementData }
    | undefined;
  /** The document's settings, for element types that read them (text styles). */
  readonly settings?: DocumentSettings;
  /** An element's name. */
  nameOf?(id: ElementId): string;
  /** For element types whose words are not in their data (a map). */
  readonly about?: Omit<TextAbout, "name">;
}

/**
 * Elements whose tops are closer than this share of the slide's height are
 * on one line of reading, and read from left to right (Claude's choice: two
 * text boxes side by side are rarely set exactly level).
 */
export const READING_ROW = 0.04;

/**
 * The texts a slide shows, in reading order: every element whose type shows
 * text, that is not gone or hidden at the slide (`hidden`, with what is
 * inside a hidden container), and whose middle is inside the slide's
 * region. Read from top to bottom, and from left to right on one line.
 */
export function slideTexts(
  source: MirrorSource,
  host: ViewHost,
  region: Region,
  hidden: Hidden,
): string[] {
  const { resolver } = source;
  const { rect, space } = region;
  const isHidden = (id: ElementId): boolean => {
    if (hidden.size === 0) return false;
    for (let at: ElementId | null = id; at !== null; at = resolver.parentOf(at))
      if (hidden.has(at)) return true;
    return false;
  };
  /** Its own name, else that of the nearest frame round it with one. */
  const nameOf = (id: ElementId): string => {
    for (let at: ElementId | null = id; at !== null; at = resolver.parentOf(at)) {
      const name =
        at === id || resolver.get(at)?.type === FRAME_TYPE ? source.nameOf?.(at) : "";
      if (name) return name;
    }
    return "";
  };
  const found: Array<{ text: string; box: Rect }> = [];
  for (const id of resolver.drawOrder()) {
    const element = source.element(id);
    if (element === undefined || resolver.isGone(id)) continue;
    const view = host.elementView(element.type);
    if (view?.text === undefined) continue;
    if (isHidden(id)) continue;
    const box = resolver.boundsIn(id, space);
    if (box === null) continue;
    const mx = box.x + box.w / 2;
    const my = box.y + box.h / 2;
    if (mx < rect.x || mx > rect.x + rect.w || my < rect.y || my > rect.y + rect.h)
      continue;
    let text = "";
    try {
      const read = host.read(element, source.settings);
      if (read !== undefined) {
        const about = source.about && { ...source.about, name: nameOf(id) };
        text = view.text(read.model, about).trim();
      }
    } catch {
      // An element type that cannot say what it shows shows nothing here.
    }
    if (text !== "") found.push({ text, box });
  }
  const row = Math.max(rect.h * READING_ROW, Number.MIN_VALUE);
  const line = (box: Rect): number => Math.round((box.y - rect.y) / row);
  return found
    .map((entry, index) => ({ ...entry, index, line: line(entry.box) }))
    .sort((a, b) => a.line - b.line || a.box.x - b.box.x || a.index - b.index)
    .map((entry) => entry.text);
}
