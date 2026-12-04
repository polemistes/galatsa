// SPDX-License-Identifier: GPL-3.0-or-later

// A chart's numbers from a grid of text (docs/adr/0050-charts.md): cells
// copied in a spreadsheet, a CSV file, a table's cells. Nothing here touches
// a document.
//
// The grid is read as a spreadsheet's chart reads its range: a first row
// with words in it names the series, and a first column with words in it
// names the categories (and an empty corner over such a column makes the
// first row the names, even of years); each other column is a series, each
// other row a category. A cell that is not a number is no value.

import { parseNumber, type DecimalSign } from "./model.ts";

/** The most categories one chart has: as many rows as one table command makes. */
export const MAX_CATEGORIES = 1000;
/** The most series one chart has. */
export const MAX_SERIES = 100;
/**
 * The most values one chart has: as many as a table's cells
 * (MAX_CELLS of the table, docs/adr/0049), since the data sheet shows each
 * in a field, as a table shows each in a cell.
 */
export const MAX_VALUES = 3000;

export interface SheetSeries {
  readonly name: string;
  readonly values: readonly (number | null)[];
}

/** A chart's numbers: the categories' labels, and each series' values for them. */
export interface Sheet {
  readonly categories: readonly string[];
  readonly series: readonly SheetSeries[];
  /** Categories or series were left out, so that the chart has at most MAX_VALUES values. */
  readonly truncated: boolean;
}

export interface SheetNames {
  /** The label of the n-th category (from 1) where the grid gives none. */
  category(n: number): string;
  /** The name of the n-th series (from 1) where the grid gives none. */
  series(n: number): string;
}

/** Whether a cell has words in it: something that is not empty and not a number. */
function isWords(cell: string | undefined, decimal: DecimalSign): boolean {
  const t = (cell ?? "").trim();
  return t !== "" && parseNumber(t, decimal) === null;
}

/** The grid without empty rows and columns at its ends, every row as long as the widest. */
export function trimGrid(grid: readonly (readonly string[])[]): string[][] {
  const rows = grid.map((row) => row.map((c) => c.trim()));
  const empty = (row: readonly string[]) => row.every((c) => c === "");
  while (rows.length > 0 && empty(rows[rows.length - 1]!)) rows.pop();
  while (rows.length > 0 && empty(rows[0]!)) rows.shift();
  let width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  for (const row of rows) while (row.length < width) row.push("");
  const emptyCol = (c: number) => rows.every((row) => row[c] === "");
  while (width > 0 && emptyCol(width - 1)) {
    width--;
    for (const row of rows) row.pop();
  }
  while (width > 0 && emptyCol(0)) {
    width--;
    for (const row of rows) row.shift();
  }
  return rows;
}

/**
 * The chart a grid of text makes. A first row with words in it (past its
 * first cell) is the series' names; a first column with words in it (under
 * the names) is the categories' labels. Where there are more values than
 * MAX_VALUES, the last categories are left out.
 */
export function sheetFromGrid(
  grid: readonly (readonly string[])[],
  decimal: DecimalSign,
  names: SheetNames,
): Sheet {
  const rows = trimGrid(grid);
  if (rows.length === 0) return { categories: [], series: [], truncated: false };
  const width = rows[0]!.length;
  // An empty corner over a column of words: the first row names the series
  // even where the names are numbers (years), as a spreadsheet reads it.
  const corner =
    rows[0]![0] === "" &&
    width > 1 &&
    rows.slice(1).some((row) => isWords(row[0], decimal));
  const header =
    rows.length > 1 &&
    (corner ||
      rows[0]!.slice(1).some((c) => isWords(c, decimal)) ||
      (width === 1 && isWords(rows[0]![0], decimal)));
  const body = header ? rows.slice(1) : rows;
  const labels = width > 1 && body.some((row) => isWords(row[0], decimal));
  const first = labels ? 1 : 0;
  const seriesCount = Math.min(MAX_SERIES, width - first);
  let truncated = width - first > seriesCount;
  if (seriesCount <= 0) return { categories: [], series: [], truncated: false };
  const room = Math.max(1, Math.floor(MAX_VALUES / seriesCount));
  const catCount = Math.min(body.length, MAX_CATEGORIES, room);
  if (catCount < body.length) truncated = true;
  const categories = body
    .slice(0, catCount)
    .map((row, i) => (labels && row[0] !== "" ? row[0]! : names.category(i + 1)));
  const series: SheetSeries[] = [];
  for (let s = 0; s < seriesCount; s++) {
    const c = first + s;
    const name = header ? (rows[0]![c] ?? "") : "";
    series.push({
      name: name !== "" ? name : names.series(s + 1),
      values: body.slice(0, catCount).map((row) => parseNumber(row[c] ?? "", decimal)),
    });
  }
  return { categories, series, truncated };
}
