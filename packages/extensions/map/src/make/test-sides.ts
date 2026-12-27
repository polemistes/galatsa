// SPDX-License-Identifier: GPL-3.0-or-later

// For the tests that ask how far one line is from another. Not exported from the package.

/** Where a line starts and ends. */
export type Side = readonly [ax: number, ay: number, bx: number, by: number];

/** The sides, by the squares of 8 pixels they pass, and how far a point is from the nearest within one. */
export function nearest(sides: readonly Side[]): (x: number, y: number) => number {
  const CELL = 8;
  const cells = new Map<string, Side[]>();
  const cell = (v: number): number => Math.floor(v / CELL);
  for (const side of sides) {
    const [ax, ay, bx, by] = side;
    for (let x = cell(Math.min(ax, bx)); x <= cell(Math.max(ax, bx)); x++)
      for (let y = cell(Math.min(ay, by)); y <= cell(Math.max(ay, by)); y++) {
        const list = cells.get(`${x} ${y}`);
        if (list === undefined) cells.set(`${x} ${y}`, [side]);
        else list.push(side);
      }
  }
  return (px, py) => {
    let best = Infinity;
    for (let x = cell(px) - 1; x <= cell(px) + 1; x++)
      for (let y = cell(py) - 1; y <= cell(py) + 1; y++)
        for (const [ax, ay, bx, by] of cells.get(`${x} ${y}`) ?? []) {
          const [dx, dy] = [bx - ax, by - ay];
          const long = dx * dx + dy * dy;
          const along = long === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / long;
          const t = Math.max(0, Math.min(1, along));
          best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
        }
    return best;
  };
}
