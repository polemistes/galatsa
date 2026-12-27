// SPDX-License-Identifier: GPL-3.0-or-later

// How a new area on a map looks (docs/adr/0084-areas-on-a-map.md): thin lines over a
// faint colour, so that what is under it is seen, in the first of these colours that no
// area beside it has. Each colour has its lines another way, so that two areas can be
// told apart without the colours. They are only what an area is made with: it keeps
// them in its own data, and they can be changed here without changing any map.

import type { Rect } from "@galatsa/core";
import { fillColor, type ColorValue, type Fill } from "@galatsa/extension-api";
import type { AreaLook, AreaThere } from "@galatsa/extension-api/editing";
import { layersOf, lineUnit } from "./draw.ts";
import type { MapModel } from "./model.ts";
import { contrast, themeOf } from "./theme.ts";

/** On the light sets, dark enough to be followed on every colour of theirs; and on the dark one. */
export const AREA_COLOURS = {
  light: ["#a81e1e", "#1a44a0", "#94651a", "#8a2fb8", "#0c5a40", "#4f1233"],
  dark: ["#ff9484", "#a6d3ff", "#f8e27c", "#b687f5", "#3fc985", "#f6e6f2"],
} as const;
/** The way the lines of each go, in degrees. The hatching of disputed areas is at 45 (draw.ts). */
const ANGLES = [135, 20, 90, 160, 0, 70];

/**
 * In line units (`lineUnit`): from one line to the next, the outline, as wide as a
 * border, and the letters of a name, about as large as a country's.
 */
const APART = 14;
const OUTLINE = 2;
const LETTERS = 36;
/** How much is seen of the lines, and of the colour between them, in two hexadecimal digits. */
const LINES = "b3";
const GROUND = "2e";
/** And of the colour where there are no lines. */
const PLAIN = "59";

export const PAPER = "#ffffff";
export const NIGHT = "#101418";

/** The colours for areas on a map, by how light its names are: they are to be read on its land. */
export function coloursOn(model: Pick<MapModel, "theme" | "layers">): {
  readonly colours: readonly string[];
  readonly text: ColorValue;
  readonly under: ColorValue;
} {
  const { color } = layersOf(model, themeOf(model.theme)).placeNames;
  const isDark = !color.startsWith("#") || contrast(color, PAPER) >= 4.5;
  return {
    colours: isDark ? AREA_COLOURS.light : AREA_COLOURS.dark,
    text: color,
    under: isDark ? PAPER : NIGHT,
  };
}

/** A length in a field of the properties: 1.11, and not 1.1111111. */
const short = (length: number): number => Number(length.toPrecision(3));

const meet = (a: Rect, b: Rect): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

/** Whether an area is in a colour, however much of it is seen. */
const isIn = (fill: Fill | null, colour: string): boolean =>
  fill !== null && fillColor(fill).slice(0, 7).toLowerCase() === colour;

/** How an area looks in one of the colours, by its number; `isPlain`: without lines over it, for many beside each other. */
export function lookIn(
  model: Pick<MapModel, "theme" | "layers">,
  box: Rect,
  at: number,
  isPlain = false,
): AreaLook {
  const { colours, text, under } = coloursOn(model);
  const colour = colours[at % colours.length]!;
  const unit = lineUnit(box);
  return {
    fill: isPlain
      ? `${colour}${PLAIN}`
      : {
          kind: "pattern",
          pattern: "hatch",
          color: `${colour}${LINES}`,
          background: `${colour}${GROUND}`,
          scale: short(APART * unit),
          angle: ANGLES[at % ANGLES.length]!,
        },
    outline: colour,
    outlineWidth: short(OUTLINE * unit),
    textSize: LETTERS * unit,
    textColor: text,
    textOutline: under,
  };
}

export function areaLook(
  model: MapModel,
  box: Rect,
  area: Rect,
  others: readonly AreaThere[],
): AreaLook {
  const { colours } = coloursOn(model);
  // The one fewest have of those beside it, and then of all there are.
  const uses = colours.map((colour) => {
    const same = others.filter(({ fill }) => isIn(fill, colour));
    const beside = same.filter((other) => meet(other.box, area)).length;
    return beside * (others.length + 1) + same.length;
  });
  return lookIn(model, box, uses.indexOf(Math.min(...uses)));
}
