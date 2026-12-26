// SPDX-License-Identifier: GPL-3.0-or-later

// From areas on the globe to a grid that says which cells they cover.

/** Longitude and latitude in degrees. */
type Position = readonly [longitude: number, latitude: number];

/**
 * One for each cell whose middle lies inside the lines, else zero; `perDegree` cells to
 * a degree, row by row from 180° west and the north pole. The lines are the edges of the
 * areas and nothing else, and no area holds the north pole. Going south along each
 * meridian, every line crossed is a way in or out.
 */
export function cellsInside(
  lines: Iterable<readonly Position[]>,
  perDegree: number,
): Uint8Array {
  const width = 360 * perDegree;
  const height = 180 * perDegree;
  const crossings: number[][] = Array.from({ length: width }, () => []);
  for (const line of lines) {
    // In cells from the date line and the pole, to the middles of columns and rows.
    const places = line.map(([longitude, latitude]) => {
      const x = (longitude + 180) * perDegree - 0.5;
      return { x, y: (90 - latitude) * perDegree - 0.5, column: Math.ceil(x) };
    });
    for (let i = 1; i < places.length; i++) {
      const a = places[i - 1]!;
      const b = places[i]!;
      const turn = b.x - a.x > width / 2 ? -width : b.x - a.x < -width / 2 ? width : 0;
      const [dx, dy] = [b.x + turn - a.x, b.y - a.y];
      // From the columns of the two points, and not from the way between them: a line
      // that ends in the middle of a column is then crossed there once with the next.
      const from = Math.min(a.column, b.column + turn);
      const to = Math.max(a.column, b.column + turn);
      for (let column = from; column < to; column++) {
        const at = ((column % width) + width) % width;
        crossings[at]!.push(a.y + (dy * (column - a.x)) / dx);
      }
    }
  }
  const cells = new Uint8Array(width * height);
  for (const [column, list] of crossings.entries()) {
    list.sort((a, b) => a - b);
    for (let i = 0; i < list.length; i += 2) {
      // What is still open at the end is Antarctica, down to the pole.
      const end = Math.min(height, Math.ceil(list[i + 1] ?? height));
      for (let row = Math.max(0, Math.ceil(list[i]!)); row < end; row++) {
        cells[row * width + column] = 1;
      }
    }
  }
  return cells;
}

/** The cells within `reach` rows and columns of those that are not zero, with them. */
export function widened(cells: Uint8Array, width: number, reach: number): Uint8Array {
  const height = cells.length / width;
  const across = new Uint8Array(cells.length);
  const result = new Uint8Array(cells.length);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      if (cells[row * width + column] === 0) continue;
      for (let i = column - reach; i <= column + reach; i++) {
        across[row * width + ((i + width) % width)] = 1;
      }
    }
  }
  for (let row = 0; row < height; row++) {
    const from = Math.max(0, row - reach);
    const to = Math.min(height - 1, row + reach);
    for (let column = 0; column < width; column++) {
      if (across[row * width + column] === 0) continue;
      for (let i = from; i <= to; i++) result[i * width + column] = 1;
    }
  }
  return result;
}
