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
    for (let i = 1; i < line.length; i++) {
      // In cells from the date line and the pole, to the middles of columns and rows.
      const x = (line[i - 1]![0] + 180) * perDegree - 0.5;
      const y = (90 - line[i - 1]![1]) * perDegree - 0.5;
      let dx = (line[i]![0] - line[i - 1]![0]) * perDegree;
      if (dx > width / 2) dx -= width;
      if (dx < -width / 2) dx += width;
      if (dx === 0) continue;
      const dy = (90 - line[i]![1]) * perDegree - 0.5 - y;
      const east = Math.ceil(Math.max(x, x + dx));
      for (let column = Math.ceil(Math.min(x, x + dx)); column < east; column++) {
        const at = ((column % width) + width) % width;
        crossings[at]!.push(y + (dy * (column - x)) / dx);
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
