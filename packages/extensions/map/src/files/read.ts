// SPDX-License-Identifier: GPL-3.0-or-later

// From the bytes of a map file to what is in it (docs/adr/0086-importing-map-files.md).
// What kind it is, is told by how it begins and not by its name.

import { FileFormatError, openForeignZip } from "@galatsa/format";
import { FileError, inUtf8, textOf } from "./json.ts";
import { readShapefile } from "./shapefile.ts";
import { readJsonMap, type Contents } from "./things.ts";
import { readXmlMap } from "./xml.ts";

type Progress = (fraction: number) => void;

const beginsWith = (bytes: Uint8Array, ...first: readonly number[]): boolean =>
  first.every((byte, i) => bytes[i] === byte);
const isZip = (bytes: Uint8Array): boolean => beginsWith(bytes, 0x50, 0x4b, 3, 4);
const isShapefile = (bytes: Uint8Array): boolean => beginsWith(bytes, 0, 0, 0x27, 0x0a);

/** The files a zip file may have in it that are read, the likeliest first. */
const KINDS = [/\.(geo|topo)?json$/i, /\.geojsonl$/i, /\.kml$/i, /\.gpx$/i, /\.shp$/i];

/** A map file in a zip file, with those that belong to it. */
interface Inside {
  readonly bytes: Uint8Array;
  readonly name: string;
  /** Whether it was the only one. */
  readonly isOne: boolean;
  /** One beside it with another ending, as the parts of a Shapefile have. */
  beside(ending: string): Uint8Array | null;
}

function unzipped(bytes: Uint8Array): Inside {
  try {
    const zip = openForeignZip(bytes);
    // What a Mac puts beside each file is no map.
    const names = zip.names.filter((name) => !/(^|\/)(__MACOSX\/|\._)/.test(name));
    for (const kind of KINDS) {
      const fitting = names.filter((name) => kind.test(name));
      const [name] = fitting;
      if (name === undefined) continue;
      const inside = zip.read(name);
      if (inside === null) throw new FileError("damaged");
      return {
        bytes: inside,
        name: name.split("/").at(-1)!,
        isOne: fitting.length === 1,
        beside(ending) {
          const wanted = name.replace(/\w+$/, ending).toLowerCase();
          const found = names.find((one) => one.toLowerCase() === wanted);
          return found === undefined ? null : zip.read(found);
        },
      };
    }
  } catch (error) {
    if (error instanceof FileFormatError) throw new FileError("damaged");
    throw error;
  }
  throw new FileError("not-map");
}

export function readMapFile(file: Uint8Array, progress: Progress): Contents {
  const inside = isZip(file) ? unzipped(file) : null;
  const contents = read(inside?.bytes ?? file, inside, progress);
  if (contents.things.length === 0)
    throw new FileError(contents.isCut ? "damaged" : "empty");
  if (inside?.isOne === false) contents.layer = inside.name;
  return contents;
}

function read(file: Uint8Array, inside: Inside | null, progress: Progress): Contents {
  if (isShapefile(file)) {
    const table = inside?.beside("dbf") ?? null;
    const system = inside?.beside("prj") ?? null;
    return readShapefile({ shapes: file, table, system }, progress);
  }
  const bytes = inUtf8(file);
  const first = bytes.find((byte) => byte > 32);
  if (first === 0x7b || first === 0x5b) return readJsonMap(bytes, progress);
  if (first === 0x3c) return readXmlMap(textOf(bytes), progress);
  throw new FileError("not-map");
}
