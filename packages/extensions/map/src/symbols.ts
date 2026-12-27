// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The symbols a place can have (docs/adr/0083-symbols.md), drawn for this program:
// plain shapes that are told apart twelve pixels across. Their names are part of the
// file format: a name never changes its meaning, and one this version does not know
// is drawn as a dot.

import type { Path } from "@galatsa/extension-api";

/** Where a point of a symbol, in a square from -1 to 1 with y down, is in what is drawn. */
type At = (x: number, y: number) => readonly [number, number];

/** A symbol, in a square from -1 to 1. Its parts go the same way round where they overlap. */
export interface PlaceSymbol {
  readonly name: string;
  /** What is filled with the symbol's colour. A line in its other colour goes round it. */
  shape(path: Path, at: At): void;
  /** What is filled with its other colour, over that. */
  inside?(path: Path, at: At): void;
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

/** How far from the middle a quarter circle's handles stand, for a radius of 1. */
const ROUND = 0.5523;

/** A circle as four curves: it follows what it is drawn in, turned or not. */
function circle(path: Path, at: At, r: number, cx = 0, cy = 0): void {
  const k = ROUND * r;
  const p = (x: number, y: number): readonly [number, number] => at(cx + x, cy + y);
  path.moveTo(...p(r, 0));
  path.bezierCurveTo(...p(r, k), ...p(k, r), ...p(0, r));
  path.bezierCurveTo(...p(-k, r), ...p(-r, k), ...p(-r, 0));
  path.bezierCurveTo(...p(-r, -k), ...p(-k, -r), ...p(0, -r));
  path.bezierCurveTo(...p(k, -r), ...p(r, -k), ...p(r, 0));
  path.closePath();
}

type Points = readonly (readonly [x: number, y: number])[];

function polygon(path: Path, at: At, points: Points): void {
  points.forEach(([x, y], i) =>
    i === 0 ? path.moveTo(...at(x, y)) : path.lineTo(...at(x, y)),
  );
  path.closePath();
}

/** Half of a figure that is the same on both sides, from the top down on the right, and its other half. */
const mirrored = (right: Points): Points => [
  ...right,
  ...right
    .filter(([x]) => x !== 0)
    .reverse()
    .map(([x, y]) => [-x, y] as const),
];

function box(path: Path, at: At, x0: number, y0: number, x1: number, y1: number): void {
  polygon(path, at, [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]);
}

/** A door or a window with a round top. */
function arch(
  path: Path,
  at: At,
  x: number,
  half: number,
  top: number,
  foot: number,
): void {
  const spring = top + half;
  const k = ROUND * half;
  path.moveTo(...at(x - half, foot));
  path.lineTo(...at(x - half, spring));
  path.bezierCurveTo(...at(x - half, spring - k), ...at(x - k, top), ...at(x, top));
  path.bezierCurveTo(
    ...at(x + k, top),
    ...at(x + half, spring - k),
    ...at(x + half, spring),
  );
  path.lineTo(...at(x + half, foot));
  path.closePath();
}

/** Turned about the middle, in degrees with the hands of a clock. */
function turned(at: At, degrees: number): At {
  const c = Math.cos((degrees * Math.PI) / 180);
  const s = Math.sin((degrees * Math.PI) / 180);
  return (x, y) => at(x * c - y * s, x * s + y * c);
}

/** The points of a star of five, the first one up, in a circle of radius `r`. */
const star = (r: number): Points =>
  Array.from({ length: 10 }, (_, i) => {
    const angle = (i * Math.PI) / 5;
    const out = r * (i % 2 === 0 ? 1 : 0.4);
    // A star's middle is above that of the square round it.
    return [out * Math.sin(angle), 0.05 * r - out * Math.cos(angle)] as const;
  });

// ---------------------------------------------------------------------------
// The symbols
// ---------------------------------------------------------------------------

/** An upright sword, that is then turned. */
function sword(path: Path, at: At): void {
  polygon(
    path,
    at,
    mirrored([
      [0, -1.4],
      [0.15, -1.14],
      [0.15, 0.6],
      [0.42, 0.6],
      [0.42, 0.84],
      [0.12, 0.84],
      [0.12, 1.1],
      [0.2, 1.1],
      [0.2, 1.36],
    ]),
  );
}

const DOT = {
  name: "dot",
  shape: (path, at) => circle(path, at, 1),
} as const satisfies PlaceSymbol;

const ALL = [
  DOT,
  {
    name: "ring",
    shape: (path, at) => circle(path, at, 1),
    inside: (path, at) => circle(path, at, 0.55),
  },
  {
    // Three houses of a street.
    name: "town",
    shape: (path, at) =>
      polygon(path, at, [
        [-1, 0.9],
        [-1, -0.16],
        [-0.66, -0.62],
        [-0.32, -0.16],
        [-0.32, 0.22],
        [0.02, -0.16],
        [0.3, 0.16],
        [0.3, -0.44],
        [0.65, -0.96],
        [1, -0.44],
        [1, 0.9],
      ]),
    inside(path, at) {
      box(path, at, -0.38, 0.2, -0.26, 0.9);
      box(path, at, 0.24, 0.12, 0.36, 0.9);
      box(path, at, -0.8, 0, -0.54, 0.36);
      box(path, at, 0.53, -0.28, 0.79, 0.1);
    },
  },
  {
    name: "capital",
    shape: (path, at) => circle(path, at, 1),
    inside: (path, at) => polygon(path, at, star(0.82)),
  },
  {
    name: "star",
    shape: (path, at) => polygon(path, at, star(1)),
  },
  {
    // Two swords, crossed: what a battle is on maps of any side.
    name: "battle",
    shape(path, at) {
      for (const degrees of [-45, 45]) sword(path, turned(at, degrees));
    },
  },
  {
    // A tower with battlements and a gate.
    name: "fortress",
    shape(path, at) {
      polygon(
        path,
        at,
        mirrored([
          [0, -0.95],
          [0.22, -0.95],
          [0.22, -0.6],
          [0.5, -0.6],
          [0.5, -0.95],
          [0.92, -0.95],
          [0.92, -0.2],
          [0.7, 0],
          [0.7, 0.62],
          [0.92, 0.95],
        ]),
      );
    },
    inside: (path, at) => arch(path, at, 0, 0.27, 0.12, 0.95),
  },
  {
    // A tent.
    name: "camp",
    shape(path, at) {
      polygon(
        path,
        at,
        mirrored([
          [0, -0.78],
          [0.14, -1],
          [0.32, -0.9],
          [0.15, -0.6],
          [1, 0.85],
        ]),
      );
    },
    inside: (path, at) =>
      polygon(path, at, [
        [0, -0.02],
        [0.42, 0.85],
        [-0.42, 0.85],
      ]),
  },
  {
    name: "flag",
    shape(path, at) {
      box(path, at, -0.85, -1, -0.62, 1);
      path.moveTo(...at(-0.62, -0.95));
      path.bezierCurveTo(...at(-0.1, -1.2), ...at(0.4, -0.55), ...at(0.95, -0.85));
      path.lineTo(...at(0.95, 0.12));
      path.bezierCurveTo(...at(0.4, 0.42), ...at(-0.1, -0.2), ...at(-0.62, 0.05));
      path.closePath();
    },
  },
  {
    // An anchor.
    name: "harbour",
    shape(path, at) {
      circle(path, at, 0.29, 0, -0.71);
      box(path, at, -0.13, -0.6, 0.13, 0.8);
      box(path, at, -0.52, -0.4, 0.52, -0.16);
      path.moveTo(...at(0.98, 0.02));
      path.bezierCurveTo(...at(0.98, 0.7), ...at(0.5, 1), ...at(0, 1));
      path.bezierCurveTo(...at(-0.5, 1), ...at(-0.98, 0.7), ...at(-0.98, 0.02));
      path.lineTo(...at(-0.48, 0.4));
      path.lineTo(...at(-0.64, 0.46));
      path.bezierCurveTo(...at(-0.5, 0.66), ...at(-0.25, 0.74), ...at(0, 0.74));
      path.bezierCurveTo(...at(0.25, 0.74), ...at(0.5, 0.66), ...at(0.64, 0.46));
      path.lineTo(...at(0.48, 0.4));
      path.closePath();
    },
    inside: (path, at) => circle(path, at, 0.12, 0, -0.71),
  },
  {
    // An aeroplane from above.
    name: "airport",
    shape(path, at) {
      polygon(
        path,
        at,
        mirrored([
          [0, -1],
          [0.1, -0.92],
          [0.16, -0.7],
          [0.16, -0.32],
          [1, 0.24],
          [1, 0.48],
          [0.16, 0.24],
          [0.13, 0.62],
          [0.42, 0.84],
          [0.42, 1],
          [0, 0.88],
        ]),
      );
    },
  },
  {
    // Two miners' hammers, crossed: one blunt, one with a point.
    name: "mine",
    shape(path, at) {
      const [left, right] = [turned(at, -45), turned(at, 45)];
      box(path, left, -0.12, -0.8, 0.12, 1.3);
      box(path, left, -0.5, -1.18, 0.5, -0.68);
      box(path, right, -0.12, -0.8, 0.12, 1.3);
      polygon(path, right, [
        [-0.44, -1.18],
        [0.2, -1.18],
        [0.66, -0.8],
        [0.2, -0.68],
        [-0.44, -0.68],
      ]);
    },
  },
  {
    // A church from the front, with a cross on its spire.
    name: "church",
    shape(path, at) {
      polygon(
        path,
        at,
        mirrored([
          [0, -1.02],
          [0.08, -1.02],
          [0.08, -0.86],
          [0.24, -0.86],
          [0.24, -0.7],
          [0.08, -0.7],
          [0.08, -0.52],
          [0.36, -0.12],
          [0.36, 0.06],
          [0.92, 0.42],
          [0.92, 0.95],
        ]),
      );
    },
    inside: (path, at) => arch(path, at, 0, 0.2, 0.34, 0.95),
  },
  {
    // A cloister: a wing with arches round a courtyard, and a bell over it. Without
    // the sign of any faith, since monasteries are of several.
    name: "monastery",
    shape(path, at) {
      polygon(
        path,
        at,
        mirrored([
          [0, -1],
          [0.34, -0.72],
          [0.26, -0.72],
          [0.26, -0.3],
          [0.8, -0.3],
          [1, 0.04],
          [1, 0.85],
        ]),
      );
    },
    inside(path, at) {
      arch(path, at, 0, 0.1, -0.62, -0.34);
      for (const x of [-0.62, 0, 0.62]) arch(path, at, x, 0.2, 0.14, 0.85);
    },
  },
  {
    name: "x-mark",
    shape(path, at) {
      const [x, y] = [0.24, 1.14];
      polygon(path, turned(at, 45), [
        [-x, -y],
        [x, -y],
        [x, -x],
        [y, -x],
        [y, x],
        [x, x],
        [x, y],
        [-x, y],
        [-x, x],
        [-y, x],
        [-y, -x],
        [-x, -x],
      ]);
    },
  },
] as const satisfies readonly PlaceSymbol[];

export type SymbolName = (typeof ALL)[number]["name"];

/** All of them, in the order they are shown in. */
export const SYMBOLS: readonly (PlaceSymbol & { readonly name: SymbolName })[] = ALL;

export const DEFAULT_SYMBOL: SymbolName = DOT.name;

const byName = new Map<string, PlaceSymbol>(
  SYMBOLS.map((symbol) => [symbol.name, symbol]),
);
export const isSymbolName = (name: unknown): name is SymbolName =>
  typeof name === "string" && byName.has(name);
export const symbolOf = (name: string): PlaceSymbol => byName.get(name) ?? DOT;
