// SPDX-License-Identifier: GPL-3.0-or-later

// From the bytes of a map file to what is in it (docs/adr/0086-importing-map-files.md).
// What kind it is, is told by how it begins and not by its name.

import { FileFormatError, openForeignZip } from "@galatsa/format";
import { FileError, inUtf8, textOf } from "./json.ts";
import { readJsonMap, type Contents } from "./things.ts";
import { readXmlMap } from "./xml.ts";

type Progress = (fraction: number) => void;

const beginsWith = (bytes: Uint8Array, ...first: readonly number[]): boolean =>
  first.every((byte, i) => bytes[i] === byte);
const isZip = (bytes: Uint8Array): boolean => beginsWith(bytes, 0x50, 0x4b, 3, 4);
const isShapefile = (bytes: Uint8Array): boolean => beginsWith(bytes, 0, 0, 0x27, 0x0a);

/** The files a zip file may have in it that are read, the likeliest first. */
const KINDS = [/\.(geo|topo)?json$/i, /\.geojsonl$/i, /\.kml$/i, /\.gpx$/i, /\.shp$/i];

function unzipped(bytes: Uint8Array): {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly isOne: boolean;
} {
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
      };
    }
  } catch (error) {
    if (error instanceof FileFormatError) throw new FileError("damaged");
    throw error;
  }
  throw new FileError("not-map");
}

export function readMapFile(file: Uint8Array, progress: Progress): Contents {
  let bytes = file;
  let layer: string | undefined;
  if (isZip(file)) {
    const inside = unzipped(file);
    bytes = inside.bytes;
    if (!inside.isOne) layer = inside.name;
  }
  if (isShapefile(bytes)) throw new FileError("shapefile");
  bytes = inUtf8(bytes);
  const first = bytes.find((byte) => byte > 32);
  let contents: Contents;
  if (first === 0x7b || first === 0x5b) contents = readJsonMap(bytes, progress);
  else if (first === 0x3c) contents = readXmlMap(textOf(bytes), progress);
  else throw new FileError("not-map");
  if (contents.things.length === 0)
    throw new FileError(contents.isCut ? "damaged" : "empty");
  if (layer !== undefined) contents.layer = layer;
  return contents;
}
