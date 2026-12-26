// SPDX-License-Identifier: GPL-3.0-or-later

// The land cover of the world, one class per half kilometre, from NASA's picture
// service GIBS (docs/adr/0075-forest-and-heights.md).
//
// It comes as pictures of 512 by 512 pixels, 160 of them round the globe. The ones with
// land in a row of pictures are kept as one file of our own, so that a few checksums in
// sources/sources.json cover them all. A pixel is a colour; NASA's own table says which
// class it stands for, and a colour that is not in the table stops the build.

import {
  digest,
  type Downloads,
  fetchBytes,
  type SourceCollection,
  type SourceFile,
} from "./download.ts";
import { readIndexedPng } from "./png.ts";

/** Pixels along the side of a picture. */
export const PICTURE = 512;
/** Pictures round the globe, and from north to south. */
const COLUMNS = 160;
export const COVER_ROWS = 80;
/** Pixels round the globe. */
export const COVER_WIDTH = COLUMNS * PICTURE;

/** The classes of the International Geosphere-Biosphere Programme that matter here. */
export const WATER = 0;
export const UNKNOWN = 255;

/** A row of pictures: its columns as "12-20,33-90". */
export interface CoverRow extends SourceFile {
  readonly columns: string;
}

export type CoverCollection = SourceCollection<CoverRow>;

/** How many pictures are asked for at a time. */
const AT_ONCE = 4;

const nameOfRow = (row: number): string => `row-${String(row).padStart(2, "0")}`;
const rowOfName = (name: string): number => Number(name.slice("row-".length));

function columnsOf(list: string): number[] {
  return list.split(",").flatMap((part) => {
    const [first, last = first] = part.split("-").map(Number);
    return Array.from({ length: last! - first! + 1 }, (_, i) => first! + i);
  });
}

function listOf(columns: readonly number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < columns.length; i++) {
    const first = columns[i]!;
    while (columns[i + 1] === columns[i]! + 1) i++;
    parts.push(first === columns[i] ? `${first}` : `${first}-${columns[i]}`);
  }
  return parts.join(",");
}

/** Asks for things a few at a time, each up to four times, and keeps their order. */
async function gather<T>(
  wanted: readonly T[],
  get: (one: T) => Promise<Uint8Array>,
): Promise<Uint8Array[]> {
  const found: Uint8Array[] = [];
  let next = 0;
  const work = async (): Promise<void> => {
    while (next < wanted.length) {
      const index = next++;
      for (let time = 1; ; time++) {
        try {
          found[index] = await get(wanted[index]!);
          break;
        } catch (error) {
          if (time === 4) throw error;
          await new Promise((resolve) => setTimeout(resolve, 2000 * time));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return found;
}

/** Fetches a row: for each picture its column and length (32 bits each) and its bytes. */
export async function fetchRow(
  address: string,
  row: number,
  columns: readonly number[],
): Promise<Uint8Array> {
  const pictures = await gather(columns, (column) =>
    fetchBytes(`${address}7/${row}/${column}.png`),
  );
  const length = pictures.reduce((sum, picture) => sum + 8 + picture.length, 0);
  const file = new Uint8Array(length);
  const view = new DataView(file.buffer);
  let at = 0;
  for (const [i, picture] of pictures.entries()) {
    view.setUint32(at, columns[i]!, true);
    view.setUint32(at + 4, picture.length, true);
    file.set(picture, at + 8);
    at += 8 + picture.length;
  }
  return file;
}

export const getRow =
  (collection: CoverCollection) =>
  (file: CoverRow): Promise<Uint8Array> =>
    fetchRow(collection.address, rowOfName(file.name), columnsOf(file.columns));

/** From a colour (0xrrggbb) to its class, from the colour table NASA publishes. */
export function readColours(table: string): Map<number, number> {
  const classes = new Map<number, number>();
  for (const [entry] of table.matchAll(/<ColorMapEntry [^>]*>/g)) {
    const rgb = /rgb="(\d+),(\d+),(\d+)"/.exec(entry);
    if (!rgb) throw new Error(`A colour could not be read: ${entry}`);
    const [red, green, blue] = rgb.slice(1).map(Number) as [number, number, number];
    const value = /sourceValue="(\d+)[",]/.exec(entry);
    const isNothing = /nodata="true"/.test(entry);
    if (!value && !isNothing) throw new Error(`A class could not be read: ${entry}`);
    classes.set(
      red * 65_536 + green * 256 + blue,
      isNothing ? UNKNOWN : Number(value![1]),
    );
  }
  if (classes.size === 0) throw new Error("The table of colours is empty.");
  return classes;
}

function readPicture(file: Uint8Array, classes: ReadonlyMap<number, number>): Uint8Array {
  const { width, height, colours, pixels } = readIndexedPng(file);
  if (width !== PICTURE || height !== PICTURE) {
    throw new Error("A picture of the land cover does not have the size it should.");
  }
  const known = colours.map((colour) => classes.get(colour));
  const found = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) {
    const one = known[pixels[i]!];
    if (one === undefined) {
      const colour = colours[pixels[i]!]!.toString(16).padStart(6, "0");
      throw new Error(`The land cover has the colour #${colour}, which has no class.`);
    }
    found[i] = one;
  }
  return found;
}

/**
 * The classes of one row of pictures: COVER_WIDTH by PICTURE pixels, from the west and
 * the north. Undefined for a row without land.
 */
export async function coverRow(
  downloads: Downloads<CoverRow>,
  collection: CoverCollection,
  classes: ReadonlyMap<number, number>,
  row: number,
): Promise<Uint8Array | undefined> {
  const name = nameOfRow(row);
  if (!collection.files.some((file) => file.name === name)) return undefined;
  const file = await downloads.bytes(name);
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const cover = new Uint8Array(COVER_WIDTH * PICTURE).fill(WATER);
  for (let at = 0; at < file.length;) {
    const column = view.getUint32(at, true);
    const length = view.getUint32(at + 4, true);
    const picture = readPicture(file.subarray(at + 8, at + 8 + length), classes);
    for (let y = 0; y < PICTURE; y++) {
      cover.set(
        picture.subarray(y * PICTURE, (y + 1) * PICTURE),
        y * COVER_WIDTH + column * PICTURE,
      );
    }
    at += 8 + length;
  }
  return cover;
}

/** The rows north of 60° south. Further south there is only ice. */
const ROWS_WITH_LAND = 68;
/** Every picture of the overview covers this many of the finest level, each way. */
const OVERVIEW = 4;

/**
 * Finds out again which pictures have land, fetches them and gives their checksums, for
 * when another year is chosen. The overview has every fourth pixel each way, so what is
 * left out is islands of under two kilometres.
 */
export async function findRows(
  address: string,
  classes: ReadonlyMap<number, number>,
  keep: (file: CoverRow, bytes: Uint8Array) => Promise<void>,
): Promise<CoverRow[]> {
  const files: CoverRow[] = [];
  for (let high = 0; high < ROWS_WITH_LAND / OVERVIEW; high++) {
    const columns = [...Array(COLUMNS / OVERVIEW).keys()];
    const overview = await gather(columns, (column) =>
      fetchBytes(`${address}5/${high}/${column}.png`),
    );
    const land = Array.from({ length: OVERVIEW }, () => new Set<number>());
    for (const [column, file] of overview.entries()) {
      const picture = readPicture(file, classes);
      const part = PICTURE / OVERVIEW;
      for (const [i, found] of picture.entries()) {
        if (found === WATER || found === UNKNOWN) continue;
        const y = Math.floor(i / PICTURE / part);
        land[y]!.add(column * OVERVIEW + Math.floor((i % PICTURE) / part));
      }
    }
    for (const [low, set] of land.entries()) {
      if (set.size === 0) continue;
      const row = high * OVERVIEW + low;
      const found = [...set].sort((a, b) => a - b);
      const bytes = await fetchRow(address, row, found);
      const file: CoverRow = {
        name: nameOfRow(row),
        columns: listOf(found),
        bytes: bytes.length,
        sha256: digest(bytes),
      };
      await keep(file, bytes);
      files.push(file);
      console.log(`  ${file.name}: ${found.length} pictures, ${file.bytes} bytes`);
    }
  }
  return files;
}
