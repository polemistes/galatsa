// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The two notes in the corners of a map (docs/adr/0087-drawing-fine-maps.md): where
// its data comes from, which some sources ask to be told wherever the map is shown,
// and its scale, a line that is a round number of kilometres long. In line units
// (`lineUnit` in draw.ts), and measured with the table of letters as the names are,
// so they are at the same place in every browser.

import type { DrawContext, ElementBox, TextStyle } from "@galatsa/extension-api";
import { GRID, type MapCut } from "./cut.ts";
import { layersOf, lineUnit } from "./draw.ts";
import { ASCENT, FACE_STYLES, LEADING, broken, lineWidth } from "./letters.ts";
import { MAX_NAME, type Corner, type DataSource, type MapModel } from "./model.ts";
import type { NameBox } from "./place-names.ts";
import { contrast, themeOf } from "./theme.ts";

/** How large the notes are written, in line units. */
const SIZE = 15;
/** How far they are from the edges of the map, and from each other in the same corner. */
const INSET = 14;
const APART = 9;
/**
 * The credit is broken over more lines where it would take more than this share of the
 * map's width: the other half of it, at the left, is where the source of a map file is
 * written (files/insert.ts).
 */
const WIDEST = 0.45;
const MOST_LINES = 12;

/** The scale is as long as the longest round number that is no longer than this. */
const LONGEST = 230;
/** The ends of the scale's line, and how thick it is. */
const TICK = 6;
const THICK = 1.6;
/** From the line up to the baseline of its number. */
const OVER_LINE = 6;
/**
 * The scale is true to this share at the most, in every place and direction on the
 * map; where it would be further off, there is none.
 */
export const SCALE_ERROR = 0.05;

/**
 * On a map that is a small part of what is seen, the notes are larger beside it: no
 * smaller than this share of the picture's height (14 pixels of 1 080), or a credit
 * could not be read on a slide with several maps. But no more than so many times
 * as large, nor larger than there is room for.
 */
const LEGIBLE = 0.013;
const MOST_TIMES = 3;
/** Notes that would be smaller than this many device pixels are not drawn: nobody could read them. */
const SMALLEST_PX = 5;
/** The line round the letters, in their size, and round the scale. */
const OUTLINE = 0.24;
/** The size the letters are laid out in, and from the top of a line to its baseline (draw-names.ts). */
const LAID_OUT = 100;
const BASELINE = 0.988;

// ---------------------------------------------------------------------------
// The credit
// ---------------------------------------------------------------------------

/** Where the data that a map shows comes from: its own, and that of its relief and height colours. */
export function sourcesOf(
  model: MapModel,
  cut: Pick<MapCut, "sources">,
): readonly DataSource[] {
  const look = layersOf(model, themeOf(model.theme));
  return [
    ...cut.sources,
    ...(look.relief.on ? (model.relief?.sources ?? []) : []),
    ...(look.heights.on ? (model.heights?.sources ?? []) : []),
  ];
}

/**
 * What is written as the credit: those who ask to be named; or everybody, where
 * nobody asks for it and the user wants it all the same. "" for no sources, and no
 * longer than a name can be.
 */
export function creditText(sources: readonly DataSource[]): string {
  const asking = sources.filter(({ required }) => required);
  const credits = (asking.length > 0 ? asking : sources).map(({ credit }) =>
    credit.trim().replace(/\s+/g, " "),
  );
  return [...new Set(credits)]
    .filter((credit) => credit !== "")
    .reduce(
      (all, one) => all + (all === "" ? "" : one.startsWith("©") ? " " : " · ") + one,
      "",
    )
    .slice(0, MAX_NAME);
}

/** Whether a map names its sources: as the user has said, else where one of them asks for it. */
export function isCreditOn(model: MapModel, cut: Pick<MapCut, "sources">): boolean {
  return (
    model.layers.credit?.on ?? sourcesOf(model, cut).some(({ required }) => required)
  );
}

// ---------------------------------------------------------------------------
// The scale
// ---------------------------------------------------------------------------

/**
 * How many kilometres there are across the data of a map, where that is the same
 * all over it but for `SCALE_ERROR`; null where it is not, or not known.
 */
export function evenScale({ kilometres }: Pick<MapCut, "kilometres">): number | null {
  if (kilometres === undefined) return null;
  const [least, most] = kilometres;
  // As much too long in one place as it is too short in another.
  const middle = Math.sqrt(least * most);
  return most / middle - 1 <= SCALE_ERROR ? middle : null;
}

/** The longest of 1, 2, 5, 10, 20 … kilometres (or metres) that is no more than `most` kilometres. */
export function roundStretch(most: number): { kilometres: number; text: string } {
  const power = 10 ** Math.floor(Math.log10(most) + 1e-9);
  const times = [5, 2, 1].find((n) => n * power <= most * (1 + 1e-9)) ?? 1;
  const kilometres = times * power;
  // i18n-ignore: the symbols of the units are the same in every language
  const unit = kilometres >= 1 ? "km" : "m";
  const count = kilometres >= 1 ? kilometres : 1000 * kilometres;
  return { kilometres, text: `${Number(count.toPrecision(1))} ${unit}` };
}

// ---------------------------------------------------------------------------
// Where they are
// ---------------------------------------------------------------------------

interface NoteLine {
  readonly text: string;
  readonly x: number;
  /** The baseline. */
  readonly y: number;
}

/** A note in line units. */
export interface MapNote {
  readonly kind: "credit" | "scale";
  readonly size: number;
  readonly align: "left" | "center" | "right";
  readonly lines: readonly NoteLine[];
  readonly box: NameBox;
  /** The line of the scale: from one end to the other, and down along it. */
  readonly bar: {
    readonly x0: number;
    readonly x1: number;
    readonly y: number;
    readonly tick: number;
    readonly thick: number;
  } | null;
}

/** What is to stand in a corner, before it is known where: its size, and itself with its own corner at 0, 0. */
interface Block {
  readonly kind: MapNote["kind"];
  readonly corner: Corner;
  readonly w: number;
  readonly h: number;
  readonly note: Omit<MapNote, "kind" | "box" | "align"> & {
    readonly align?: "center";
  };
}

function creditBlock(text: string, corner: Corner, size: number, wide: number): Block {
  let lines = broken(text, "sans", 1);
  for (let most = 2; most <= MOST_LINES && lines.width * size > wide; most++)
    lines = broken(text, "sans", most);
  const w = lines.width * size;
  const x = corner.endsWith("e") ? w : 0;
  return {
    kind: "credit",
    corner,
    w,
    h: ((lines.lines.length - 1) * LEADING + 1) * size,
    note: {
      size,
      bar: null,
      lines: lines.lines.map((line, i) => ({
        text: line,
        x,
        y: (ASCENT + i * LEADING) * size,
      })),
    },
  };
}

function scaleBlock(perUnit: number, corner: Corner, times: number, wide: number): Block {
  const { kilometres, text } = roundStretch(Math.min(LONGEST * times, wide) * perUnit);
  const long = kilometres / perUnit;
  const size = SIZE * times;
  const w = Math.max(long, lineWidth(text, "sans") * size);
  const y = (0.75 * SIZE + OVER_LINE) * times;
  const x0 = corner.endsWith("e") ? w - long : 0;
  return {
    kind: "scale",
    corner,
    w,
    h: y + THICK * times,
    note: {
      size,
      align: "center",
      lines: [{ text, x: x0 + long / 2, y: 0.75 * size }],
      bar: { x0, x1: x0 + long, y, tick: TICK * times, thick: THICK * times },
    },
  };
}

/**
 * The notes on a map whose data is `at.k` line units a step, on a sheet `w` by `h`
 * line units, `times` as large as they are by themselves. The scale stands over the
 * credit where both are in one corner.
 */
export function notesOn(
  model: MapModel,
  cut: MapCut,
  k: number,
  { w, h }: { readonly w: number; readonly h: number },
  times = 1,
): readonly MapNote[] {
  // A map without a size has no room for a word.
  if (!(w > 0 && h > 0 && k > 0)) return [];
  const look = layersOf(model, themeOf(model.theme));
  const blocks: Block[] = [];
  if (isCreditOn(model, cut)) {
    const text = creditText(sourcesOf(model, cut));
    if (text !== "")
      blocks.push(creditBlock(text, look.credit.corner, SIZE * times, WIDEST * w));
  }
  const across = look.scale.on ? evenScale(cut) : null;
  if (across !== null)
    blocks.push(scaleBlock(across / (GRID * k), look.scale.corner, times, 0.4 * w));
  const used = new Map<Corner, number>();
  return blocks.map(({ kind, corner, w: wide, h: tall, note }): MapNote => {
    const from = used.get(corner) ?? INSET * times;
    used.set(corner, from + tall + APART * times);
    const isEast = corner.endsWith("e");
    const x = isEast ? w - INSET * times - wide : INSET * times;
    const y = corner.startsWith("s") ? h - from - tall : from;
    const { bar, lines } = note;
    return {
      kind,
      size: note.size,
      align: note.align ?? (isEast ? "right" : "left"),
      lines: lines.map((line) => ({ text: line.text, x: x + line.x, y: y + line.y })),
      box: [x, y, x + wide, y + tall],
      bar: bar && { ...bar, x0: x + bar.x0, x1: x + bar.x1, y: y + bar.y },
    };
  });
}

/** Whether the notes are inside the map, and take little of it. */
const fits = (notes: readonly MapNote[], w: number, h: number): boolean =>
  notes.every(
    ({ box: [x0, y0, x1, y1] }) =>
      x0 >= 0 && y0 >= 0 && x1 <= w && y1 <= h && y1 - y0 <= 0.2 * h,
  );

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** The style a line of a note is laid out in: as wide as no browser makes it, held at one end or its middle. */
export function noteLayout(
  { align }: Pick<MapNote, "align">,
  text: string,
  color: string,
): { readonly style: TextStyle; readonly width: number } {
  return {
    style: { ...FACE_STYLES.sans, fontSize: LAID_OUT, color, align },
    width: Math.ceil(1.3 * lineWidth(text, "sans") + 2) * LAID_OUT,
  };
}

/** What parts the letters from what is under them: the land's own colour, or white or black where that does not. */
function haloOf(color: string, land: unknown): string {
  const colours = [land, "#ffffff", "#101418"].filter(
    (one): one is string => typeof one === "string" && one.startsWith("#"),
  );
  return colours.find((one) => contrast(color, one) >= 4.5) ?? "#ffffff";
}

/** Draws the notes of a map over all else on it. `k` is what a step of the data is in the box. */
export function drawNotes(
  model: MapModel,
  ctx: DrawContext,
  box: ElementBox,
  cut: MapCut,
  k: number,
): void {
  if (ctx.detail !== "full") return;
  const unit = lineUnit(box);
  const [w, h] = [box.w / unit, box.h / unit];
  let times = Math.min(MOST_TIMES, Math.max(1, (LEGIBLE * ctx.view.h) / (SIZE * unit)));
  if (!Number.isFinite(times)) times = 1;
  if (times * SIZE * unit * ctx.scale < SMALLEST_PX) return;
  let notes = notesOn(model, cut, k / unit, { w, h }, times);
  while (times > 1 && !fits(notes, w, h)) {
    times = Math.max(1, 0.85 * times);
    notes = notesOn(model, cut, k / unit, { w, h }, times);
  }
  const look = layersOf(model, themeOf(model.theme));
  for (const note of notes) {
    const { kind, size, align, bar } = note;
    const { color } = look[kind];
    const halo = haloOf(color, look.land.fill);
    if (bar !== null) {
      const path = ctx.createPath();
      const [x0, x1, y] = [bar.x0 * unit, bar.x1 * unit, bar.y * unit];
      const top = y - bar.tick * unit;
      path.moveTo(x0, top);
      path.lineTo(x0, y);
      path.lineTo(x1, y);
      path.lineTo(x1, top);
      const width = bar.thick * unit;
      const around = width + OUTLINE * size * unit;
      ctx.stroke(path, { color: halo, width: around, join: "round", cap: "round" });
      ctx.stroke(path, { color, width, join: "miter", cap: "butt" });
    }
    const share = (size * unit) / LAID_OUT;
    for (const [i, { text, x, y }] of note.lines.entries()) {
      const { style, width } = noteLayout(note, text, color);
      const held = align === "left" ? 0 : align === "center" ? width / 2 : width;
      ctx.drawText(
        ctx.layoutText(text, style, width, { part: `${kind}/${i}` }),
        x * unit - held * share,
        y * unit - BASELINE * size * unit,
        { scale: share, outline: { color: halo, width: OUTLINE * size * unit } },
      );
    }
  }
}
