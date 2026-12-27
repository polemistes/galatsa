// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// A place on a map (docs/adr/0082-places-and-pins.md): a symbol with a name. The
// element's box is the symbol, so the point it stands for is always the box's
// middle, however large the symbol and long the name; the name is drawn outside
// the box. This is part of the file format.
//
// | Key         | Value                                                              | Missing or null |
// | ----------- | ------------------------------------------------------------------ | --------------- |
// | `symbol`    | The name of a symbol (symbols.ts); one not known is drawn as a dot | `"dot"`         |
// | `color`     | The symbol's colour                                                | Dark            |
// | `outline`   | The line round the symbol and the letters, which parts them from the map | White     |
// | `text`      | Shared rich text (Y.Text): the name, with a text box's attributes  | Empty           |
// | `side`      | Where the name stands: `e`, `ne`, `n`, `nw`, `w`, `sw`, `s`, `se`, or `none`: it is not shown | `"e"` |
// | `move`      | `[dx, dy]` from there, in the size of the name                     | `[0, 0]`        |
// | `style`, `scale` | Text style and scale, as a text box's (docs/adr/0023)         | Body text, 1    |
// | `textColor` | The name's colour                                                  | The style's     |
//
// Each line of a name is held at its start, its middle or its end, on the side the
// symbol is, and is broken only where the user breaks it: so nothing of where it
// stands follows from what a browser measures, and no line breaking is stored.

import type { DataValue, ElementData, Point, Rect, YTextValue } from "@galatsa/core";
import {
  defineElementView,
  isColorValue,
  messageKey,
  type ColorValue,
  type DataReport,
  type DocumentSettings,
  type DrawContext,
  type ElementBox,
  type TextStyle,
} from "@galatsa/extension-api";
import {
  EMPTY_TEXT,
  LINE_HEIGHT,
  STYLE_SETTING_PREFIX,
  readText,
  styleOf,
  styleSettingsOf,
} from "@galatsa/extension-text/view";
import { lineWidth, type NameFace } from "./letters.ts";
import { mapMessages } from "./messages/index.ts";
import { MAP_EXTENSION } from "./model.ts";
import { DEFAULT_SYMBOL, symbolOf } from "./symbols.ts";

export const PLACE_TYPE = `${MAP_EXTENSION}/place`;

/** Where a name can stand round its symbol, from the right and upwards. */
export const SIDES = ["e", "ne", "n", "nw", "w", "sw", "s", "se"] as const;
export type Side = (typeof SIDES)[number];

export const PLACE_COLOR: ColorValue = "#1e293b";
export const PLACE_OUTLINE: ColorValue = "#ffffff";
/** How far a name may be moved from its side, in its own size. */
export const MAX_MOVE = 1000;

export interface PlaceModel {
  /** As stored: may be a symbol of a later version. */
  readonly symbol: string;
  readonly color: ColorValue;
  readonly outline: ColorValue;
  /** Null: the text style's. */
  readonly textColor: ColorValue | null;
  readonly text: YTextValue;
  readonly side: Side | "none";
  readonly move: readonly [dx: number, dy: number];
  /** As stored: may be a style the document does not have. */
  readonly style: string;
  readonly scale: number;
  /** How the name is written, but for which way its lines are held. */
  readonly look: TextStyle;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const NAME = /^[a-z][a-z0-9-]{0,31}$/;

function own(data: ElementData, key: string): DataValue | undefined {
  return Object.hasOwn(data, key) ? data[key] : undefined;
}

export function readPlace(
  data: ElementData,
  report: DataReport,
  settings?: DocumentSettings,
): PlaceModel {
  const read = <T>(
    key: string,
    fits: (value: DataValue) => boolean,
    problem: string,
    missing: T,
  ): T => {
    const value = own(data, key);
    if (value === undefined || value === null) return missing;
    if (fits(value)) return value as T;
    report(key, problem);
    return missing;
  };
  const color = (key: string, missing: ColorValue | null): ColorValue | null =>
    read(key, isColorValue, "must be a colour, read as its default", missing);
  // The keys it has in common with a text box are read as a text box's.
  const text = readText(
    Object.fromEntries(
      ["text", "style", "scale"].flatMap((key) => {
        const value = own(data, key);
        return value === undefined ? [] : [[key, value]];
      }),
    ),
    report,
    settings,
  );
  const textColor = color("textColor", null);
  return {
    symbol: read(
      "symbol",
      (value) => typeof value === "string" && NAME.test(value),
      "must be the name of a symbol, read as a dot",
      DEFAULT_SYMBOL,
    ),
    color: color("color", PLACE_COLOR)!,
    outline: color("outline", PLACE_OUTLINE)!,
    textColor,
    text: text.text ?? EMPTY_TEXT,
    side: read<Side | "none">(
      "side",
      (value) => value === "none" || (SIDES as readonly unknown[]).includes(value),
      "must be a side of the symbol, read as the right",
      "e",
    ),
    move: read<readonly [number, number]>(
      "move",
      (value) =>
        Array.isArray(value) &&
        value.length === 2 &&
        value.every((n) => typeof n === "number" && Math.abs(n) <= MAX_MOVE),
      "must be two numbers, read as none",
      [0, 0],
    ),
    style: text.style,
    scale: text.scale,
    look: { ...styleOf(text), ...(textColor === null ? {} : { color: textColor }) },
  };
}

// ---------------------------------------------------------------------------
// Where the name is
// ---------------------------------------------------------------------------

/** The name's characters, without the line break that ends every text. */
export function nameText({ text }: Pick<PlaceModel, "text">): string {
  let out = "";
  for (const run of text.delta) if (typeof run.insert === "string") out += run.insert;
  return out.replace(/\n$/, "");
}

/** The table of letter widths nearest to the letters of a style. */
function faceOf({ fontFamily, bold, italic }: TextStyle): NameFace {
  if (bold) return "sans-bold";
  if (!italic) return "sans";
  return fontFamily === "serif" ? "serif-italic" : "sans-italic";
}

/** About how wide the widest line of a name is, in the size of its letters. */
function widest(model: PlaceModel): number {
  const face = faceOf(model.look);
  let line = 0;
  let most = 0;
  for (const { insert, attributes } of model.text.delta) {
    if (typeof insert !== "string") continue;
    const size = (attributes as { size?: unknown } | undefined)?.size;
    const times = typeof size === "number" && size > 0 ? size : 1;
    for (const [i, part] of insert.split("\n").entries()) {
      if (i > 0) line = 0;
      line += times * lineWidth(part, face);
      most = Math.max(most, line);
    }
  }
  return most;
}

/** From the symbol to the name, in the size of the name. */
const GAP = 0.32;
/** The letters' middle is this far under the middle of their line, in the size of the name. */
const LOW = 0.07;

/** Where a name is laid out, and about where its letters are, in the element's box. */
export interface NamePlace {
  readonly style: TextStyle;
  /** What it is laid out in: wide enough that no browser breaks a line. */
  readonly box: Rect;
  /** The letters, by the program's own letter widths: for finding it with the pointer. */
  readonly letters: Rect;
}

/** Where a side of the symbol has the name: which way its lines are held, and the point they are held at. */
function heldAt(
  side: Side,
  { w, h }: Pick<ElementBox, "w" | "h">,
  size: number,
  height: number,
): {
  readonly align: "left" | "center" | "right";
  readonly x: number;
  readonly y: number;
} {
  const gap = GAP * size;
  const right = side.includes("e");
  const left = side.includes("w");
  const isCorner = side.length === 2;
  // From the middle to the edge of a round symbol in the direction of a corner.
  const across = (isCorner ? 0.36 : 0.5) * w + (isCorner ? 0.4 : 1) * gap;
  const x = right ? w / 2 + across : left ? w / 2 - across : w / 2;
  const middle = h / 2 - height / 2 - LOW * size;
  const down = side.startsWith("s");
  const up = side.startsWith("n");
  const y = up
    ? h / 2 - (isCorner ? 0.2 : 0.5) * h - height + (isCorner ? 0.12 : 0) * size
    : down
      ? h / 2 + (isCorner ? 0.2 : 0.5) * h - (isCorner ? 0.18 : 0) * size
      : middle;
  return { align: right ? "left" : left ? "right" : "center", x, y };
}

export function namePlace(
  model: PlaceModel,
  box: Pick<ElementBox, "w" | "h">,
  side: Side = model.side === "none" ? "e" : model.side,
  move: readonly [number, number] = model.move,
): NamePlace {
  const size = model.look.fontSize;
  // Lines begun and left empty at the end do not move it.
  const lines = nameText(model).trimEnd().split("\n").length;
  const height = lines * LINE_HEIGHT * size;
  const { align, x, y } = heldAt(side, box, size, height);
  const letters = widest(model) * size;
  // In steps, so that it is not laid out anew in another box with every letter.
  const width = 8 * Math.ceil((1.5 * widest(model) + 4) / 8) * size;
  const from = (w: number): number =>
    x + move[0] * size - (align === "left" ? 0 : align === "center" ? w / 2 : w);
  const top = y + move[1] * size;
  return {
    style: { ...model.look, align },
    box: { x: from(width), y: top, w: width, h: height },
    letters: { x: from(letters), y: top, w: letters, h: height },
  };
}

/** The side of the symbol a name is nearest to with its letters' middle at a point, and how far it is from there. */
export function sideNear(
  model: PlaceModel,
  box: Pick<ElementBox, "w" | "h">,
  { x, y }: Point,
): { readonly side: Side; readonly move: readonly [number, number] } {
  const size = model.look.fontSize;
  const all = SIDES.map((side) => {
    const { letters } = namePlace(model, box, side, [0, 0]);
    const dx = (x - letters.x - letters.w / 2) / size;
    const dy = (y - letters.y - letters.h / 2) / size;
    return { side, move: [dx, dy] as const, far: Math.hypot(dx, dy) };
  });
  const { side, move } = all.reduce((best, one) => (one.far < best.far ? one : best));
  return { side, move };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** The line round a symbol, all of it, in widths of the symbol; and round letters, in their size. */
const RIM = 0.24;
const HALO = 0.24;

/** In device pixels: a name smaller than this is not read, and a symbol is a speck; and what is in one is not seen. */
const SMALLEST = { name: 5, symbol: 1.5, inside: 5 } as const;

/**
 * The renderer's own word for how much is seen (`DrawContext.detail`) follows the
 * box, which is the symbol: the name may be many times as large.
 */
export function drawPlace(model: PlaceModel, ctx: DrawContext, box: ElementBox): void {
  const symbol = symbolOf(model.symbol);
  const { w, h } = box;
  const across = Math.min(w, h) * ctx.scale;
  const at = (x: number, y: number): readonly [number, number] => [
    (w / 2) * (1 + x),
    (h / 2) * (1 + y),
  ];
  if (across >= SMALLEST.symbol) {
    const shape = ctx.createPath();
    symbol.shape(shape, at);
    const { outline: color } = model;
    ctx.stroke(shape, { color, width: RIM * Math.min(w, h), join: "round" });
    ctx.fill(shape, model.color);
    if (symbol.inside !== undefined && across >= SMALLEST.inside) {
      const inside = ctx.createPath();
      symbol.inside(inside, at);
      ctx.fill(inside, color);
    }
  }
  const size = model.look.fontSize;
  if (!isShown(model) || size * ctx.scale < SMALLEST.name) return;
  const { style, box: name } = namePlace(model, box);
  ctx.drawText(ctx.layoutText(model.text, style, name.w), name.x, name.y, {
    outline: { color: model.outline, width: HALO * size },
  });
}

const isShown = (model: PlaceModel): boolean =>
  model.side !== "none" && nameText(model) !== "";

function grown({ x, y, w, h }: Rect, by: number): Rect {
  return { x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by };
}

function boundsOfPlace(model: PlaceModel, box: ElementBox): Rect {
  const symbol = grown({ x: 0, y: 0, w: box.w, h: box.h }, RIM * Math.max(box.w, box.h));
  if (!isShown(model)) return symbol;
  // The user's own font may be wider than the program's.
  const { letters } = namePlace(model, box);
  const name = grown(letters, model.look.fontSize + letters.w / 4);
  const x = Math.min(symbol.x, name.x);
  const y = Math.min(symbol.y, name.y);
  return {
    x,
    y,
    w: Math.max(symbol.x + symbol.w, name.x + name.w) - x,
    h: Math.max(symbol.y + symbol.h, name.y + name.h) - y,
  };
}

export const isIn = ({ x, y, w, h }: Rect, point: Point, reach = 0): boolean =>
  point.x >= x - reach &&
  point.y >= y - reach &&
  point.x <= x + w + reach &&
  point.y <= y + h + reach;

const PALETTE_SETTINGS = "core.palette.";

export const placeView = defineElementView<PlaceModel>({
  name: "place",
  label: messageKey(mapMessages, "place"),
  typeVersion: 1,
  settings: [STYLE_SETTING_PREFIX, PALETTE_SETTINGS],
  settingsOf: (model) => [...styleSettingsOf(model.style), PALETTE_SETTINGS],
  read: (data, _typeVersion, report, settings) => readPlace(data, report, settings),
  draw: drawPlace,
  bounds: boundsOfPlace,
  hitTest: (model, point, box, tolerance) =>
    isIn({ x: 0, y: 0, w: box.w, h: box.h }, point, tolerance) ||
    (isShown(model) && isIn(namePlace(model, box).letters, point, tolerance)),
  text: nameText,
  // Also one too small to be read where it is drawn: an exported page has its letters.
  texts: (model, box) =>
    isShown(model) ? [{ content: model.text, style: namePlace(model, box).style }] : [],
});
