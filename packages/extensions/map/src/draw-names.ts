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
  Path,
  TextAbout,
  TextStyle,
} from "@galatsa/extension-api";
import { cutDecoder, type MapCut } from "./cut.ts";
import { landFill, layersOf, lineUnit, placeCut, shownAs } from "./draw.ts";
import { FACE_STYLES, lineWidth } from "./letters.ts";
import type { MapModel } from "./model.ts";
import { namesOn, type NamesOnMap } from "./names-on-map.ts";
import { noteLayout, notesOn } from "./notes.ts";
import type { MapName, MapTown, NameBox } from "./place-names.ts";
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
 * Letters this large, in line units, are read whatever goes under them, and a line
 * round them takes a browser the longest to make.
 */
const LARGE = 26;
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

/** Every name and note that is written on a map, whatever its size: the letters an exported page must have. */
export function nameTexts(
  model: MapModel,
  box: ElementBox,
  { decoded }: Pick<TextAbout, "decoded">,
): readonly DrawnText[] {
  if (model.cut === null) return [];
  const read = decoded(model.cut.asset, cutDecoder);
  if (read.state !== "ready") return [];
  const cut = read.value;
  const { k } = placeCut(model.view, cut, box);
  const unit = lineUnit(box);
  const sheet = { w: box.w / unit, h: box.h / unit };
  return [
    ...(hasNames(cut) ? namesOn(model, cut, box).names : []).flatMap((name) =>
      name.lines.map(({ text }) => ({
        content: text,
        style: lineLayout(name, text, "#000000").style,
      })),
    ),
    ...notesOn(model, cut, k / unit, sheet).flatMap((note) =>
      note.lines.map(({ text }) => ({
        content: text,
        style: noteLayout(note, text, "#000000").style,
      })),
    ),
  ];
}

// ---------------------------------------------------------------------------
// Worked out once
// ---------------------------------------------------------------------------

/** A line of a name, ready to be laid out and drawn; its place in line units. */
interface Line {
  readonly text: string;
  /** Which of the map's texts it is, for the renderer's store of layouts. */
  readonly part: string;
  readonly style: TextStyle;
  readonly width: number;
  /** How far into the layout it is held. */
  readonly held: number;
  readonly x: number;
  readonly y: number;
}

interface Painted {
  readonly names: readonly {
    readonly box: NameBox;
    readonly size: number;
    /** The colour of the line round its letters; null where there is nothing to part them from. */
    readonly halo: string | null;
    readonly lines: readonly Line[];
  }[];
  readonly towns: readonly {
    readonly town: MapTown;
    /** How large its name is; 0 for one without. */
    readonly size: number;
    readonly ink: string;
    readonly halo: string;
  }[];
}

/** The names of a map in their colours, by the names they are of: the same until something of the map changes. */
const painted = new WeakMap<NamesOnMap, Painted>();

function paintedOf(model: MapModel, cut: MapCut, plan: NamesOnMap): Painted {
  const known = painted.get(plan);
  if (known !== undefined) return known;
  const theme = themeOf(model.theme);
  const look = layersOf(model, theme);
  const byId = new Map((cut.layers.get("land") ?? []).map((item) => [item.id, item]));
  /** The colours there may be under a box, the first the one it stands on. */
  const groundOf = (at: NameBox): readonly (Fill | undefined)[] => {
    const under = plan.under(at);
    if (under === "sea" || under === "open sea")
      return [look.sea.fill, theme.layers.sea.fill];
    if (under === "lake") return [look.lakes.fill, theme.layers.lakes.fill];
    if (under === "ice") return [look.ice.fill, theme.layers.ice.fill];
    if (under === null) return [];
    const { as } = shownAs(model, under);
    return [landFill(model, under, as, byId.get(as)).fill, theme.layers.land.fill];
  };
  /** Whether a name can be read as well without a line round its letters. */
  const isClear = ({ layer, box, size }: MapName): boolean => {
    if (plan.under(box) === "open sea" && !look.grid.on && !look.ferries.on) return true;
    const { color } = look[layer];
    const [ground] = groundOf(box);
    return size >= LARGE && haloOf(color, [ground]) === ground;
  };
  const names = plan.names.map((name) => {
    const { id, layer, align, box, size } = name;
    const { color } = look[layer];
    return {
      box,
      size,
      face: name.face,
      halo: isClear(name) ? null : haloOf(color, groundOf(box)),
      lines: name.lines.map(({ text, x, y }, i): Line => {
        const { style, width } = lineLayout(name, text, color);
        const held = align === "left" ? 0 : align === "center" ? width / 2 : width;
        return { text, part: `${id}/${i}`, style, width, held, x, y };
      }),
    };
  });
  // Those in the same letters after each other: a change of font takes a browser
  // longer than a name, and none is over another.
  names.sort((a, b) => (a.face === b.face ? a.size - b.size : a.face < b.face ? -1 : 1));
  const sizes = new Map(plan.names.map(({ id, size }) => [id, size]));
  const ink = look.placeNames.color;
  const towns = plan.towns.map((town) => {
    const { id, x, y } = town;
    return {
      town,
      size: sizes.get(id) ?? 0,
      ink,
      halo: haloOf(ink, groundOf([x, y, x, y])),
    };
  });
  const all: Painted = { names, towns };
  painted.set(plan, all);
  return all;
}

// ---------------------------------------------------------------------------
// Drawn
// ---------------------------------------------------------------------------

/** Discs in one path for each colour: a map has a hundred towns, and each is a few discs. */
class Discs {
  readonly #ctx: DrawContext;
  readonly #unit: number;
  readonly #paths = new Map<string, Path>();

  constructor(ctx: DrawContext, unit: number) {
    this.#ctx = ctx;
    this.#unit = unit;
  }

  add({ x, y }: MapTown, radius: number, color: string): void {
    let path = this.#paths.get(color);
    if (path === undefined) this.#paths.set(color, (path = this.#ctx.createPath()));
    const unit = this.#unit;
    path.moveTo((x + radius) * unit, y * unit);
    path.arc(x * unit, y * unit, radius * unit, 0, 2 * Math.PI);
    path.closePath();
  }

  fill(): void {
    for (const [color, path] of this.#paths) this.#ctx.fill(path, color);
  }
}

/** Draws the towns and the names of a map. */
export function drawNames(
  model: MapModel,
  ctx: DrawContext,
  box: ElementBox,
  cut: MapCut,
): void {
  if (ctx.detail !== "full" || !hasNames(cut)) return;
  const { names, towns } = paintedOf(model, cut, namesOn(model, cut, box));
  const unit = lineUnit(box);
  const { view, scale } = ctx;
  const sees = (x0: number, y0: number, x1: number, y1: number): boolean =>
    x0 * unit <= view.x + view.w &&
    x1 * unit >= view.x &&
    y0 * unit <= view.y + view.h &&
    y1 * unit >= view.y;

  const discs = Array.from({ length: 4 }, () => new Discs(ctx, unit));
  const [rims, dots, rings, hearts] = discs;
  for (const { town, size, ink, halo } of towns) {
    const { x, y, radius, symbol } = town;
    // A town whose name is too small to read is a speck without a meaning.
    if (size > 0 && size * unit * scale < SMALLEST_PX) continue;
    if (2 * radius * unit * scale < SMALLEST_SYMBOL_PX) continue;
    if (!sees(x - 2 * radius, y - 2 * radius, x + 2 * radius, y + 2 * radius)) continue;
    rims!.add(town, radius + 1.1, halo);
    dots!.add(town, radius, ink);
    if (symbol === "capital") {
      rings!.add(town, 0.66 * radius, halo);
      hearts!.add(town, 0.36 * radius, ink);
    }
  }
  for (const layer of discs) layer.fill();

  for (const { box: at, size: units, halo, lines } of names) {
    const size = units * unit;
    if (size * scale < SMALLEST_PX || !sees(...at)) continue;
    const times = size / LAID_OUT;
    const options = {
      scale: times,
      ...(halo !== null && { outline: { color: halo, width: OUTLINE * size } }),
    };
    for (const { text, part, style, width, held, x, y } of lines)
      ctx.drawText(
        ctx.layoutText(text, style, width, { part }),
        x * unit - held * times,
        y * unit - BASELINE * size,
        options,
      );
  }
}
