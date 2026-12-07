// SPDX-License-Identifier: GPL-3.0-or-later

// How large the texts of a path are on the screen (docs/adr/0061): for each
// slide of the path, the texts it shows and the size each of their styles
// gets there, as the points it would be in PowerPoint; which texts of a style
// are not as large as the rest; and the change that makes them so. Plain
// rules, worked out from the document (R1): no guessing.
//
// A slide shows its region fitted to a screen of the presentation's format
// (`fitToAspect`), so a text of font size f in a slide whose screen is h
// high (both in the region's space: spaces differ by an offset only) takes
// f / h of the screen's height. PowerPoint's slides are 7.5 inches high, in
// 16:9 and in 4:3: 540 points. f / h × 540 is the size it would have there.

import {
  fitToAspect,
  hiddenAt,
  isHiddenBy,
  rotatedBounds,
  routeSteps,
  stopRegion,
  type ElementId,
  type Point,
  type Rect,
  type Resolver,
  type RouteEntryId,
  type RouteId,
  type StopId,
} from "@galatsa/core";
import { documentSettings, readData } from "@galatsa/extension-api/editing";
import {
  MAX_SCALE,
  MAX_SIZE,
  MIN_SCALE,
  TEXT_TYPE,
  isStyleName,
  readText,
  styleIdOf,
  type StyleId,
  type TextModel,
} from "@galatsa/extension-text/view";
import type * as Y from "yjs";
import type { StopsAndRoutes } from "./model.ts";

/** The height of a PowerPoint slide in points: 7.5 inches, in 16:9 and 4:3. */
export const SLIDE_POINTS = 540;

/**
 * How far apart two sizes may be and still be the same: 5 %. A tripwire,
 * not a measured limit (the plan's choice, to be set by what the users
 * say): a size typed in the properties is a whole number of points, and
 * 5 % is a step of one point at 20.
 */
export const SAME_SIZE = 1.05;

/** One slide of the path that shows a text, and the size a style of it gets there. */
export interface TextAppearance {
  /** The slide's place in the path, 0 for the first. */
  readonly step: number;
  readonly entry: RouteEntryId;
  readonly stop: StopId;
  /** As many points as it would be in PowerPoint. */
  readonly points: number;
}

/** A style in one text, and where in the path it is seen. */
export interface TextOccurrence {
  readonly id: ElementId;
  readonly style: StyleId;
  /** In the path's order. */
  readonly appearances: readonly TextAppearance[];
  /** Where it is seen largest: the slide made for it (an overview shows it smaller). */
  readonly largest: TextAppearance;
  /** Its largest is not the style's usual size. */
  readonly differs: boolean;
}

/** A style, the size it usually gets, and the texts of the path that use it. */
export interface StyleSizes {
  readonly style: StyleId;
  /** Points: the size most of its texts are seen at, where each is largest. */
  readonly usual: number;
  /** In the order they are first seen. */
  readonly occurrences: readonly TextOccurrence[];
}

export interface TextSizes {
  /** The styles in the order they are first seen in the path. */
  readonly styles: readonly StyleSizes[];
  /** Each text's styles, by the text. */
  readonly byText: ReadonlyMap<ElementId, readonly TextOccurrence[]>;
}

/** Two sizes within `SAME_SIZE` of each other. */
export function sameSize(a: number, b: number): boolean {
  if (!(a > 0) || !(b > 0)) return a === b;
  return Math.max(a, b) / Math.min(a, b) <= SAME_SIZE;
}

/**
 * The styles of a text that show characters, with the font size each gets
 * (world units): a paragraph's own style (docs/adr/0057) where it names one,
 * the box's elsewhere. Paragraphs without characters show nothing and are
 * left out. A style the document does not have is body text, as drawn.
 */
export function textStyleSizes(
  model: TextModel,
  settings: Parameters<typeof styleIdOf>[1],
): Map<StyleId, number> {
  const out = new Map<StyleId, number>();
  const add = (name: string | null): void => {
    const size =
      name === null
        ? model.fontSize
        : (model.paragraphStyles[name]?.fontSize ?? model.fontSize);
    const style = name === null ? model.styleId : styleIdOf({ style: name }, settings);
    if (!(size > 0)) return;
    out.set(style, Math.max(out.get(style) ?? 0, size));
  };
  let chars = false;
  for (const op of model.text.delta as readonly unknown[]) {
    if (op === null || typeof op !== "object") continue;
    const { insert, attributes } = op as { insert?: unknown; attributes?: unknown };
    if (typeof insert !== "string") {
      chars = true;
      continue;
    }
    const pieces = insert.split("\n");
    for (let i = 0; i < pieces.length - 1; i++) {
      if (pieces[i] !== "" || chars) {
        const style =
          attributes !== null && typeof attributes === "object"
            ? (attributes as { style?: unknown }).style
            : undefined;
        add(isStyleName(style) ? style : null);
      }
      chars = false;
    }
    if (pieces[pieces.length - 1] !== "") chars = true;
  }
  // Text after the last line break is a paragraph of the box's style.
  if (chars) add(null);
  return out;
}

const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The sizes of the texts of a route on a screen of `aspect` (width over
 * height). A slide shows a text when the text's box overlaps what the slide
 * shows and the route has not hidden it there (with every element it shows
 * one at a time shown). Reads only: nothing is written.
 */
export function textSizes(
  doc: Y.Doc,
  sr: StopsAndRoutes,
  route: RouteId | null,
  aspect: number,
  resolver: Resolver,
): TextSizes {
  const settings = documentSettings({ doc });
  // Each text's styles and their sizes, read once.
  const texts: { id: ElementId; sizes: Map<StyleId, number> }[] = [];
  for (const id of resolver.drawOrder()) {
    if (resolver.get(id)?.type !== TEXT_TYPE) continue;
    const model = readText(readData({ doc }, id), () => {}, settings);
    const sizes = textStyleSizes(model, settings);
    if (sizes.size > 0) texts.push({ id, sizes });
  }
  const found = new Map<
    string,
    { id: ElementId; style: StyleId; seen: TextAppearance[] }
  >();
  const order: string[] = [];
  const steps = route === null ? [] : routeSteps(sr, route);
  steps.forEach((step, index) => {
    const region = stopRegion(sr, resolver, step.stop);
    if (region === null) return;
    const shown = fitToAspect(region.rect, aspect);
    if (!(shown.h > 0) || !Number.isFinite(shown.h)) return;
    const hidden = hiddenAt(sr, route!, index);
    // The offset from each parent's space to the region's, once per slide:
    // through their common ancestor, so it is exact far from the root.
    const offsets = new Map<ElementId | null, Point>();
    for (const { id, sizes } of texts) {
      if (isHiddenBy(resolver, hidden, id)) continue;
      const element = resolver.get(id);
      if (!element?.size) continue;
      const parent = resolver.parentOf(id);
      let offset = offsets.get(parent);
      if (offset === undefined) {
        offset = resolver.offset(parent, region.space);
        offsets.set(parent, offset);
      }
      const local = resolver.localPosition(id);
      const box = rotatedBounds(
        {
          x: local.x + offset.x,
          y: local.y + offset.y,
          w: element.size.w,
          h: element.size.h,
        },
        element.rot ?? 0,
      );
      if (!overlaps(box, shown)) continue;
      for (const [style, fontSize] of sizes) {
        const key = `${id}\n${style}`;
        let entry = found.get(key);
        if (entry === undefined) {
          entry = { id, style, seen: [] };
          found.set(key, entry);
          order.push(key);
        }
        entry.seen.push({
          step: index,
          entry: step.entry,
          stop: step.stop,
          points: (fontSize / shown.h) * SLIDE_POINTS,
        });
      }
    }
  });
  // By style, in the order first seen; the usual size of each.
  const byStyle = new Map<StyleId, { id: ElementId; seen: TextAppearance[] }[]>();
  for (const key of order) {
    const entry = found.get(key)!;
    let list = byStyle.get(entry.style);
    if (list === undefined) {
      list = [];
      byStyle.set(entry.style, list);
    }
    list.push(entry);
  }
  const styles: StyleSizes[] = [];
  const byText = new Map<ElementId, TextOccurrence[]>();
  for (const [style, list] of byStyle) {
    const largest = list.map((entry) =>
      entry.seen.reduce((a, b) => (b.points > a.points ? b : a)),
    );
    const usual = usualSize(largest.map((a) => a.points));
    const occurrences = list.map((entry, i): TextOccurrence => ({
      id: entry.id,
      style,
      appearances: entry.seen,
      largest: largest[i]!,
      differs: !sameSize(largest[i]!.points, usual),
    }));
    styles.push({ style, usual, occurrences });
    for (const occurrence of occurrences) {
      const own = byText.get(occurrence.id);
      if (own === undefined) byText.set(occurrence.id, [occurrence]);
      else own.push(occurrence);
    }
  }
  return { styles, byText };
}

/**
 * The size most of the sizes are the same as (`sameSize`): of the sizes
 * themselves, the one the most others are within reach of; on a tie the
 * first. 0 for none.
 */
export function usualSize(sizes: readonly number[]): number {
  let best = 0;
  let bestCount = 0;
  for (const candidate of sizes) {
    let count = 0;
    for (const size of sizes) if (sameSize(size, candidate)) count++;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/** What "Make equal" does to one text: its sizes multiplied by `factor`. */
export interface SizeChange {
  readonly id: ElementId;
  readonly factor: number;
}

/**
 * What "Make equal" changes: each text with a style that differs, by the
 * factor that brings it to the usual size where it is seen largest. A text
 * is changed only when one factor serves all its styles (each that differs,
 * and 1 for each that does not); otherwise it is left as it is.
 */
export function equalizing(sizes: TextSizes): {
  changes: SizeChange[];
  left: ElementId[];
} {
  const usual = new Map(sizes.styles.map((s) => [s.style, s.usual]));
  const changes: SizeChange[] = [];
  const left: ElementId[] = [];
  for (const [id, occurrences] of sizes.byText) {
    if (!occurrences.some((o) => o.differs)) continue;
    const needed = occurrences.map((o) =>
      o.differs ? usual.get(o.style)! / o.largest.points : 1,
    );
    const low = Math.min(...needed);
    const high = Math.max(...needed);
    if (!(low > 0) || high / low > SAME_SIZE) {
      left.push(id);
      continue;
    }
    // The geometric mean of what the styles that differ need.
    const differing = needed.filter((_, i) => occurrences[i]!.differs);
    const factor = Math.exp(
      differing.reduce((sum, f) => sum + Math.log(f), 0) / differing.length,
    );
    changes.push({ id, factor });
  }
  return { changes, left };
}

/**
 * The data a text gets to be `factor` times as large: its own font size
 * where it sets one, otherwise its scale, so it goes on following its
 * styles' sizes. Null where that would leave the range.
 */
export function scaledTextData(
  model: TextModel,
  factor: number,
): { fontSize: number } | { scale: number } | null {
  if (!(factor > 0) || !Number.isFinite(factor)) return null;
  if (model.own.fontSize !== undefined) {
    const fontSize = model.own.fontSize * factor;
    return fontSize > 0 && fontSize <= MAX_SIZE ? { fontSize } : null;
  }
  const scale = model.scale * factor;
  return scale >= MIN_SCALE && scale <= MAX_SCALE ? { scale } : null;
}
