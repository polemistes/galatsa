// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The name of an area (docs/adr/0084-areas-on-a-map.md): text in the middle of a
// closed shape, where there is most room for it. This is part of the file format.
//
// | Key           | Value                                                        | Missing or null      |
// | ------------- | ------------------------------------------------------------ | -------------------- |
// | `text`        | Shared rich text (Y.Text), with a text box's attributes       | The shape has no name |
// | `textStyle`   | A text style of the presentation (docs/adr/0023)              | Body text            |
// | `textScale`   | The style's size is multiplied by it                          | 1                    |
// | `textColor`   | The letters' colour                                           | The style's          |
// | `textOutline` | The line round the letters, which parts them from what is under them | None          |
//
// Its middle is worked out from the outline when it is drawn, and each line is held at
// its middle and broken only where the user breaks it: so nothing of where it stands
// is stored, and nothing follows from what a browser measures.

import {
  deepestPoint,
  type DataValue,
  type ElementData,
  type Point,
  type Rect,
  type YTextValue,
} from "@galatsa/core";
import {
  isColorValue,
  type ColorValue,
  type DataReport,
  type DocumentSettings,
  type DrawContext,
  type TextStyle,
} from "@galatsa/extension-api";
import { LINE_HEIGHT, readText, styleOf } from "@galatsa/extension-text/view";
import { flatten, type PathOp } from "./geometry.ts";

export interface AreaName {
  readonly text: YTextValue;
  /** As stored: may be a style the document does not have. */
  readonly style: string;
  readonly scale: number;
  readonly color: ColorValue | null;
  readonly outline: ColorValue | null;
  /** How it is written. */
  readonly look: TextStyle;
}

/** The data keys of a name. */
export const NAME_KEYS = [
  "text",
  "textStyle",
  "textScale",
  "textColor",
  "textOutline",
] as const;

/** A shape's name; null where it has none. Total. */
export function readName(
  data: ElementData,
  report: DataReport,
  settings?: DocumentSettings,
): AreaName | null {
  const own = (key: (typeof NAME_KEYS)[number]): DataValue | undefined => {
    const value = Object.hasOwn(data, key) ? data[key] : undefined;
    return value === null ? undefined : value;
  };
  const text = own("text");
  if (text === undefined) return null;
  const color = (key: "textColor" | "textOutline"): ColorValue | null => {
    const value = own(key);
    if (value === undefined || isColorValue(value)) return value ?? null;
    report(key, "must be a colour or null, read as null");
    return null;
  };
  // Read as a text box is, but for its keys' names.
  const [style, scale] = [own("textStyle"), own("textScale")];
  const read = readText(
    {
      text,
      ...(style === undefined ? {} : { style }),
      ...(scale === undefined ? {} : { scale }),
    },
    (key, problem) =>
      report(key === "style" || key === "scale" ? NAMES[key] : key, problem),
    settings,
  );
  const textColor = color("textColor");
  return {
    text: read.text,
    style: read.style,
    scale: read.scale,
    color: textColor,
    outline: color("textOutline"),
    look: {
      ...styleOf(read),
      align: "center",
      ...(textColor === null ? {} : { color: textColor }),
    },
  };
}
const NAMES = { style: "textStyle", scale: "textScale" } as const;

/** The letters, without the line break that ends every text. */
export function lettersOf({ text }: Pick<AreaName, "text">): string {
  let out = "";
  for (const { insert } of text.delta) if (typeof insert === "string") out += insert;
  return out.replace(/\n$/, "");
}

/** Points nearer each other than this share of the outline are one when its middle is looked for. */
const COARSE = 1 / 250;

/** The place inside an outline that is farthest from it, and how far that is; null for no area. */
export function middleOfOutline(
  ops: readonly PathOp[],
  { w, h }: { readonly w: number; readonly h: number },
): (Point & { readonly room: number }) | null {
  const step = COARSE * Math.max(Math.abs(w), Math.abs(h));
  const rings = flatten(ops, step / 4).lines.map(({ points }) => {
    const ring: number[] = [];
    for (let i = 0; i < points.length; i += 2) {
      const [x, y] = [points[i]!, points[i + 1]!];
      const n = ring.length;
      if (n > 0 && Math.hypot(x - ring[n - 2]!, y - ring[n - 1]!) < step) continue;
      ring.push(x, y);
    }
    return ring;
  });
  // In the largest of its parts: the country, and not one of its islands.
  const sized = rings
    .filter((ring) => ring.length >= 6)
    .map((ring) => ({ ring, box: extentOf(ring) }));
  const areaOf = ({ box }: (typeof sized)[number]): number => box.w * box.h;
  const largest = sized.reduce<(typeof sized)[number] | null>(
    (best, one) => (best === null || areaOf(one) > areaOf(best) ? one : best),
    null,
  );
  if (largest === null) return null;
  const { box } = largest;
  const middle = deepestPoint(
    sized
      .filter(
        ({ box: b }) =>
          b.x <= box.x + box.w &&
          b.y <= box.y + box.h &&
          b.x + b.w >= box.x &&
          b.y + b.h >= box.y,
      )
      .map(({ ring }) => ring),
  );
  // A sliver, with no room to speak of anywhere.
  return middle ?? { x: box.x + box.w / 2, y: box.y + box.h / 2, room: 0 };
}

function extentOf(ring: readonly number[]): Rect {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]!);
    x1 = Math.max(x1, ring[i]!);
    y0 = Math.min(y0, ring[i + 1]!);
    y1 = Math.max(y1, ring[i + 1]!);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The letters' middle is this far under the middle of their line, in their size. */
const LOW = 0.07;
/** About how wide a letter is, and at the most, in its size. */
const [LETTER, WIDEST] = [0.58, 1.4];

/** Where a name is laid out, wide enough that no browser breaks a line; and about where its letters are. */
export function namePlace(
  name: AreaName,
  middle: Point,
): { readonly box: Rect; readonly letters: Rect } {
  const size = name.look.fontSize;
  const lines = lettersOf(name).split("\n");
  const longest = Math.max(...lines.map(({ length }) => length));
  const height = lines.length * LINE_HEIGHT * size;
  const top = middle.y - height / 2 - LOW * size;
  const about = (w: number): Rect => ({ x: middle.x - w / 2, y: top, w, h: height });
  return {
    // In steps, so that it is not laid out anew in another box with every letter.
    box: about(8 * Math.ceil((WIDEST * longest + 4) / 8) * size),
    letters: about(Math.max(1, LETTER * longest) * size),
  };
}

/** The line round the letters, all of it, in their size. */
const HALO = 0.24;
/** In device pixels: letters smaller than this are not read. */
const SMALLEST = 5;

export function drawName(ctx: DrawContext, name: AreaName, middle: Point): void {
  const size = name.look.fontSize;
  if (size * ctx.scale < SMALLEST || lettersOf(name) === "") return;
  const { box } = namePlace(name, middle);
  ctx.drawText(
    ctx.layoutText(name.text, name.look, box.w),
    box.x,
    box.y,
    name.outline === null ? {} : { outline: { color: name.outline, width: HALO * size } },
  );
}
