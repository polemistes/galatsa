// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The symbols a place can have (docs/adr/0082-places-and-pins.md). Their names are
// part of the file format: a name never changes its meaning, and one this version
// does not know is drawn as a dot.

import type { Label, Path } from "@galatsa/extension-api";
import { messageKey } from "@galatsa/extension-api";
import { mapMessages } from "./messages/index.ts";

/** A symbol, in a square from -1 to 1. */
export interface PlaceSymbol {
  readonly name: string;
  readonly label: Label;
  /** What is filled with the symbol's colour. A line in its other colour goes round it. */
  shape(path: Path, at: (x: number, y: number) => readonly [number, number]): void;
  /** What is filled with its other colour, over that. */
  inside?(path: Path, at: (x: number, y: number) => readonly [number, number]): void;
}

/** How far from the middle a quarter circle's handles stand, for a radius of 1. */
const ROUND = 0.5523;

/** A circle as four curves: it follows the box, which need not be square. */
function circle(
  path: Path,
  at: (x: number, y: number) => readonly [number, number],
  r: number,
): void {
  const k = ROUND * r;
  path.moveTo(...at(r, 0));
  path.bezierCurveTo(...at(r, k), ...at(k, r), ...at(0, r));
  path.bezierCurveTo(...at(-k, r), ...at(-r, k), ...at(-r, 0));
  path.bezierCurveTo(...at(-r, -k), ...at(-k, -r), ...at(0, -r));
  path.bezierCurveTo(...at(k, -r), ...at(r, -k), ...at(r, 0));
  path.closePath();
}

/** The points of a star of five, the first one up. */
const STAR = Array.from({ length: 10 }, (_, i) => {
  const angle = (i * Math.PI) / 5;
  const r = i % 2 === 0 ? 1 : 0.4;
  // A star's middle is above that of the square round it.
  return [r * Math.sin(angle), 0.05 - r * Math.cos(angle)] as const;
});

const DOT: PlaceSymbol = {
  name: "dot",
  label: messageKey(mapMessages, "symbol.dot"),
  shape: (path, at) => circle(path, at, 1),
};

export const SYMBOLS: readonly PlaceSymbol[] = [
  DOT,
  {
    name: "ring",
    label: messageKey(mapMessages, "symbol.ring"),
    shape: (path, at) => circle(path, at, 1),
    inside: (path, at) => circle(path, at, 0.55),
  },
  {
    name: "star",
    label: messageKey(mapMessages, "symbol.star"),
    shape(path, at) {
      STAR.forEach(([x, y], i) =>
        i === 0 ? path.moveTo(...at(x, y)) : path.lineTo(...at(x, y)),
      );
      path.closePath();
    },
  },
];

export const DEFAULT_SYMBOL = DOT.name;

const byName = new Map(SYMBOLS.map((symbol) => [symbol.name, symbol]));
export const symbolOf = (name: string): PlaceSymbol => byName.get(name) ?? DOT;
