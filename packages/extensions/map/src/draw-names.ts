// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Draws the names on a map, and its towns (docs/adr/0080-names-on-a-map.md), where
// names-on-map.ts has them. Each name has a thin line round it in the colour it
// stands on: it is not seen there, but it parts the letters from the borders, roads,
// woods and shaded hills under them.

import type {
  DrawContext,
  DrawnText,
  ElementBox,
  Fill,
  TextAbout,
  TextStyle,
} from "@galatsa/extension-api";
import { cutDecoder, type MapCut } from "./cut.ts";
import { landFill, layersOf, lineUnit, shownAs } from "./draw.ts";
import { FACE_STYLES, lineWidth } from "./letters.ts";
import type { MapModel } from "./model.ts";
import { namesOn } from "./names-on-map.ts";
import type { MapName, NameBox } from "./place-names.ts";
import { contrast, themeOf } from "./theme.ts";

/** Names smaller than this many device pixels are not drawn: nobody could read them. */
const SMALLEST_PX = 5;
/** Symbols smaller than this across, in device pixels, neither. */
const SMALLEST_SYMBOL_PX = 1.5;
/** The line round the letters: how wide all of it is, in the size of the name. */
const OUTLINE = 0.24;
/** The size names are laid out in, once for all sizes they are drawn in. */
const LAID_OUT = 100;
/** From the top of a line that is laid out to its baseline, in the size of the font: Noto's ascent, with a line height of 1.2. */
const BASELINE = 0.988;
/**
 * The least contrast a name may have to the line round it, as to what it stands on
 * (theme.test.ts); where the user has coloured a country otherwise, the line has
 * another colour, and the name can be read all the same.
 */
const LEAST_CONTRAST = 4.5;

/** The colour of the line round a name: what it stands on, where that sets it off. */
function haloOf(color: string, under: readonly (Fill | undefined)[]): string {
  const colours = [...under, "#ffffff", "#101418"].filter(
    (one): one is string => typeof one === "string" && one.startsWith("#"),
  );
  return colours.find((one) => contrast(color, one) >= LEAST_CONTRAST) ?? "#ffffff";
}

/** How a line of a name is laid out, and how wide it is laid out: no browser makes it so wide that it is broken. */
export function lineLayout(
  name: Pick<MapName, "face" | "align">,
  text: string,
  color: string,
): { readonly style: TextStyle; readonly width: number } {
  return {
    style: { ...FACE_STYLES[name.face], fontSize: LAID_OUT, color, align: name.align },
    width: Math.ceil(1.3 * lineWidth(text, name.face) + 2) * LAID_OUT,
  };
}

/** Whether a map's data has names to draw: a draft has none. */
export const hasNames = ({ languages }: Pick<MapCut, "languages">): boolean =>
  languages.length > 0;

/** Every name that is written on a map, whatever its size: the letters an exported page must have. */
export function nameTexts(
  model: MapModel,
  box: ElementBox,
  { decoded }: Pick<TextAbout, "decoded">,
): readonly DrawnText[] {
  if (model.cut === null) return [];
  const read = decoded(model.cut.asset, cutDecoder);
  if (read.state !== "ready" || !hasNames(read.value)) return [];
  return namesOn(model, read.value, box).names.flatMap((name) =>
    name.lines.map(({ text }) => ({
      content: text,
      style: lineLayout(name, text, "#000000").style,
    })),
  );
}

/** Draws the towns and the names of a map. */
export function drawNames(
  model: MapModel,
  ctx: DrawContext,
  box: ElementBox,
  cut: MapCut,
): void {
  if (ctx.detail !== "full" || !hasNames(cut)) return;
  const plan = namesOn(model, cut, box);
  const { names, towns } = plan;
  if (names.length === 0 && towns.length === 0) return;
  const theme = themeOf(model.theme);
  const look = layersOf(model, theme);
  const unit = lineUnit(box);
  const { view, scale } = ctx;
  const sees = (x0: number, y0: number, x1: number, y1: number): boolean =>
    x0 * unit <= view.x + view.w &&
    x1 * unit >= view.x &&
    y0 * unit <= view.y + view.h &&
    y1 * unit >= view.y;
  const byId = new Map((cut.layers.get("land") ?? []).map((item) => [item.id, item]));
  /** What a name stands on, as it is coloured. */
  const groundOf = (at: NameBox): readonly (Fill | undefined)[] => {
    const under = plan.under(at);
    if (under === "sea") return [look.sea.fill, theme.layers.sea.fill];
    if (under === "lake") return [look.lakes.fill, theme.layers.lakes.fill];
    if (under === "ice") return [look.ice.fill, theme.layers.ice.fill];
    if (under === null) return [];
    const { as } = shownAs(model, under);
    return [landFill(model, under, as, byId.get(as)).fill, theme.layers.land.fill];
  };

  const ink = look.placeNames.color;
  const named = new Map(names.map(({ id, size }) => [id, size]));
  for (const { id, x, y, radius, symbol } of towns) {
    // A town whose name is too small to read is a speck without a meaning.
    const size = named.get(id);
    if (size !== undefined && size * unit * scale < SMALLEST_PX) continue;
    if (2 * radius * unit * scale < SMALLEST_SYMBOL_PX) continue;
    if (!sees(x - 2 * radius, y - 2 * radius, x + 2 * radius, y + 2 * radius)) continue;
    const paper = haloOf(ink, groundOf([x, y, x, y]));
    const disc = (r: number, color: string): void => {
      const path = ctx.createPath();
      path.arc(x * unit, y * unit, r * unit, 0, 2 * Math.PI);
      path.closePath();
      ctx.fill(path, color);
    };
    disc(radius + 1.1, paper);
    disc(radius, ink);
    if (symbol === "capital") {
      disc(0.66 * radius, paper);
      disc(0.36 * radius, ink);
    }
  }

  for (const name of names) {
    const size = name.size * unit;
    if (size * scale < SMALLEST_PX || !sees(...name.box)) continue;
    const { color } = look[name.layer];
    const outline = { color: haloOf(color, groundOf(name.box)), width: OUTLINE * size };
    for (const [i, { text, x, y }] of name.lines.entries()) {
      const { style, width } = lineLayout(name, text, color);
      const layout = ctx.layoutText(text, style, width, { part: `${name.id}/${i}` });
      const times = size / LAID_OUT;
      const left =
        name.align === "left" ? 0 : name.align === "center" ? width / 2 : width;
      ctx.drawText(layout, x * unit - left * times, y * unit - BASELINE * size, {
        scale: times,
        outline,
      });
    }
  }
}
