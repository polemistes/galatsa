// SPDX-License-Identifier: GPL-3.0-or-later

// What the panel "Text sizes" and the selected text's size on the screen
// show (docs/adr/0061), worked out from the sizes of text-sizes.ts: rows
// with the slides' numbers and names, the texts' names and the sizes in
// points, rounded as they are shown. Plain TypeScript, tested in Node; the
// panels draw it.

import type { ElementId, RouteEntryId, RouteId, StopId } from "@galatsa/core";
import type { CommandContext } from "@galatsa/extension-api/editing";
import type { StyleId } from "@galatsa/extension-text/view";
import { routeTextSizes } from "./commands.ts";
import { elementName, elementText, readRoutes } from "./model.ts";
import { slidesOf, type Translate } from "./panel-model.ts";
import { currentChoice } from "./state.ts";
import { equalizing, type TextSizes } from "./text-sizes.ts";
import { aspectOf, screenFormatOf } from "./format.ts";
import type * as Y from "yjs";

/** The sizes the panels last read, per document, and what they were read for. */
interface Cached {
  generation: number;
  read: { generation: number; key: string; sizes: TextSizes } | null;
}

const cache = new WeakMap<Y.Doc, Cached>();

/**
 * The sizes of the texts of a route (the one shown, without `route`), read
 * again only when the document, the route or the screen format changed
 * since the last read: the two panels share them, and a change of the
 * selection reads nothing. For panels only: a command reads anew.
 */
export function panelTextSizes(ctx: CommandContext, route?: RouteId | null): TextSizes {
  let slot = cache.get(ctx.doc);
  if (slot === undefined) {
    const made: Cached = { generation: 0, read: null };
    ctx.doc.on("update", () => {
      made.generation++;
    });
    cache.set(ctx.doc, made);
    slot = made;
  }
  const shown = route ?? currentChoice(ctx.doc, readRoutes(ctx.doc)).route;
  const key = `${shown ?? ""}\n${aspectOf(screenFormatOf(ctx.doc))}`;
  const read = slot.read;
  if (read !== null && read.generation === slot.generation && read.key === key)
    return read.sizes;
  const sizes = routeTextSizes(ctx, shown);
  slot.read = { generation: slot.generation, key, sizes };
  return sizes;
}

/** A size as it is shown: in points, to one decimal. */
export function shownPoints(points: number): number {
  return Math.round(points * 10) / 10;
}

/** One slide that shows a text, and the size of one of its styles there. */
export interface SizeRow {
  readonly id: ElementId;
  /** The text's name, or the beginning of its text. */
  readonly text: string;
  readonly entry: RouteEntryId;
  readonly stop: StopId;
  /** The slide's number in the path (1 for the first). */
  readonly number: number;
  readonly slide: string;
  readonly points: number;
  /** The slide shows the text largest: where it is compared. */
  readonly largest: boolean;
  /** Compared here, and not the style's usual size. */
  readonly differs: boolean;
}

export interface StyleGroup {
  readonly style: StyleId;
  readonly name: string;
  readonly usual: number;
  /** How many texts of the style are not the usual size. */
  readonly differing: number;
  /** By slide, in the path's order. */
  readonly rows: readonly SizeRow[];
}

export interface TextSizesView {
  readonly route: RouteId | null;
  readonly groups: readonly StyleGroup[];
  /** Texts "Make equal" changes. */
  readonly changes: number;
  /** Texts that differ but that "Make equal" leaves, their styles needing different changes. */
  readonly left: number;
}

/** The name a text is listed by. */
function textName(ctx: Pick<CommandContext, "doc">, id: ElementId): string {
  return elementName(ctx.doc, id) || elementText(ctx.doc, id);
}

/** The panel "Text sizes" for the path shown. */
export function textSizesView(
  ctx: CommandContext,
  t: Translate,
  styleName: (style: StyleId) => string,
  sizes?: TextSizes,
): TextSizesView {
  const sr = readRoutes(ctx.doc);
  const route = currentChoice(ctx.doc, sr).route;
  const found = sizes ?? panelTextSizes(ctx, route);
  const slides = slidesOf(ctx.doc, sr, route, t);
  const names = new Map<ElementId, string>();
  const nameOf = (id: ElementId): string => {
    let name = names.get(id);
    if (name === undefined) {
      name = textName(ctx, id);
      names.set(id, name);
    }
    return name;
  };
  const groups = found.styles.map((style): StyleGroup => {
    const rows: SizeRow[] = [];
    for (const occurrence of style.occurrences)
      for (const appearance of occurrence.appearances) {
        const largest = appearance === occurrence.largest;
        rows.push({
          id: occurrence.id,
          text: nameOf(occurrence.id),
          entry: appearance.entry,
          stop: appearance.stop,
          number: appearance.step + 1,
          slide: slides[appearance.step]?.label ?? "",
          points: shownPoints(appearance.points),
          largest,
          differs: largest && occurrence.differs,
        });
      }
    rows.sort((a, b) => a.number - b.number);
    return {
      style: style.style,
      name: styleName(style.style),
      usual: shownPoints(style.usual),
      differing: style.occurrences.filter((o) => o.differs).length,
      rows,
    };
  });
  const { changes, left } = equalizing(found);
  return { route, groups, changes: changes.length, left: left.length };
}

/** One slide that shows the selected text, and the size each of its styles gets there. */
export interface ScreenSizeRow {
  readonly entry: RouteEntryId;
  readonly stop: StopId;
  readonly number: number;
  readonly slide: string;
  readonly sizes: readonly {
    readonly style: StyleId;
    readonly name: string;
    readonly points: number;
    readonly differs: boolean;
  }[];
}

export interface ScreenSizeView {
  readonly rows: readonly ScreenSizeRow[];
  /** For each style of the text that differs: the size the style's other texts have. */
  readonly usual: readonly { readonly name: string; readonly points: number }[];
}

/** How large a text is on the screen in the slides of the path shown that show it. */
export function screenSizeView(
  ctx: CommandContext,
  id: ElementId,
  t: Translate,
  styleName: (style: StyleId) => string,
  sizes?: TextSizes,
): ScreenSizeView {
  const sr = readRoutes(ctx.doc);
  const route = currentChoice(ctx.doc, sr).route;
  const found = sizes ?? panelTextSizes(ctx, route);
  const slides = slidesOf(ctx.doc, sr, route, t);
  const occurrences = found.byText.get(id) ?? [];
  const byStep = new Map<
    number,
    ScreenSizeRow & { sizes: ScreenSizeRow["sizes"][number][] }
  >();
  for (const occurrence of occurrences)
    for (const appearance of occurrence.appearances) {
      let row = byStep.get(appearance.step);
      if (row === undefined) {
        row = {
          entry: appearance.entry,
          stop: appearance.stop,
          number: appearance.step + 1,
          slide: slides[appearance.step]?.label ?? "",
          sizes: [],
        };
        byStep.set(appearance.step, row);
      }
      row.sizes.push({
        style: occurrence.style,
        name: styleName(occurrence.style),
        points: shownPoints(appearance.points),
        differs: appearance === occurrence.largest && occurrence.differs,
      });
    }
  const usualOf = new Map(found.styles.map((s) => [s.style, s.usual]));
  return {
    rows: [...byStep.values()].sort((a, b) => a.number - b.number),
    usual: occurrences
      .filter((o) => o.differs)
      .map((o) => ({
        name: styleName(o.style),
        points: shownPoints(usualOf.get(o.style)!),
      })),
  };
}
