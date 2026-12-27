// SPDX-License-Identifier: GPL-3.0-or-later

// Reads GPX, what a GPS writes (https://www.topografix.com/GPX/1/1/), and KML, what
// Google Earth and many others do (https://developers.google.com/kml/documentation/kmlreference).
// The tags are read one after another and no tree is made, since a track can have
// hundreds of thousands of points. Nothing the file links to is fetched, no entity is
// expanded but those XML defines, and the text of a description is never shown.

import { decodeEntities } from "@galatsa/extension-svg/xml";
import type { Position } from "../make/source.ts";
import { FileError } from "./json.ts";
import { Shapes, newContents, put, type Contents, type Line } from "./things.ts";

/** Folders in folders, and shapes in shapes. */
const DEEPEST = 64;
/** How long a text is kept of what the file says about a thing. */
const LONGEST = 1000;

interface TagReader {
  open(name: string, attribute: (key: string) => string | undefined): void;
  /** `text` is what stood in it and in nothing inside it. */
  close(name: string, text: string): void;
}

/**
 * What comes after "<" in a tag. No "<" can stand in one, so nothing that is not closed
 * is read far; and a name ends where it ends, so a long one is not tried in every length.
 */
const TAG = /(\/?)([^\s<>/"'=]+)(?=[\s/>])((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>/y;
/** A name, a sign between it and its value, or a value. */
const WORD = /([^\s<>/"'=]+)|=|"([^"]*)"|'([^']*)'/g;

function attributeOf(attributes: string, wanted: string): string | undefined {
  let name: string | undefined;
  let hasSign = false;
  for (const [word, plain, double, single] of attributes.matchAll(WORD)) {
    if (word === "=") hasSign = true;
    else if (plain !== undefined) [name, hasSign] = [plain, false];
    else {
      if (hasSign && name === wanted) return decodeEntities(double ?? single ?? "");
      name = undefined;
    }
  }
  return undefined;
}

const localName = (name: string): string => name.slice(name.indexOf(":") + 1);

/** Reads the tags of a text; false where it ends inside something. */
function readTags(
  text: string,
  reader: TagReader,
  progress: (fraction: number) => void,
): boolean {
  const names: string[] = [];
  const texts: string[] = [];
  const write = (piece: string): void => {
    const last = texts.length - 1;
    if (last >= 0) texts[last] += piece;
  };
  const close = (): void => reader.close(names.pop()!, texts.pop()!.trim());
  let told = 0;
  let at = 0;
  for (;;) {
    const start = text.indexOf("<", at);
    if (start < 0) return names.length === 0;
    if (start > at) write(decodeEntities(text.slice(at, start)));
    if (start - told > 2 ** 22) progress((told = start) / text.length);
    const past = (end: string): number => {
      const found = text.indexOf(end, start);
      return found < 0 ? text.length : found + end.length;
    };
    if (text.startsWith("<!--", start)) at = past("-->");
    else if (text.startsWith("<![CDATA[", start)) {
      at = past("]]>");
      write(text.slice(start + 9, at - 3));
    } else if (text.startsWith("<?", start)) at = past("?>");
    // A document type, with what it declares.
    else if (text.startsWith("<!", start)) {
      const end = past(">");
      at = text.slice(start, end).includes("[") ? past("]>") : end;
    } else {
      TAG.lastIndex = start + 1;
      const tag = TAG.exec(text);
      if (tag === null) {
        at = start + 1;
        continue;
      }
      at = TAG.lastIndex;
      const [, slash, whole = "", attributes = ""] = tag;
      const name = localName(whole);
      if (slash === "/") {
        // Up to the element it closes; one that is not open is passed over.
        const from = names.lastIndexOf(name);
        while (from >= 0 && names.length > from) close();
        continue;
      }
      if (names.length >= DEEPEST) throw new FileError("damaged");
      names.push(name);
      texts.push("");
      reader.open(name, (key) => attributeOf(attributes, key));
      if (attributes.endsWith("/")) close();
    }
  }
}

/** A thing while it is read. */
interface Open {
  readonly shapes: Shapes;
  readonly says: Map<string, string>;
  /** How many elements were open round it: what is right inside it is about it. */
  readonly depth: number;
}

function numberOf(text: string | undefined): number {
  return text === undefined || text.trim() === "" ? NaN : Number(text);
}

export function readXmlMap(text: string, progress: (fraction: number) => void): Contents {
  const contents = newContents();
  let depth = 0;
  let root = "";
  let open: Open | null = null;
  /** The line that is read, its places in turn. */
  let line: number[] = [];
  /** The outline and the holes of the area that is read. */
  let rings: Line[] | null = null;
  let isHole = false;
  /** What a value inside it is called. */
  let key: string | undefined;
  const begin = (): void => {
    open = { shapes: new Shapes(), says: new Map(), depth };
  };
  const end = (): void => {
    if (open !== null) put(contents, open.shapes, Object.fromEntries(open.says));
    open = null;
  };
  const endLine = (): void => {
    open?.shapes.line(Float64Array.from(line));
    line = [];
  };
  const point = (attribute: (key: string) => string | undefined): Position | null => {
    const [x, y] = [numberOf(attribute("lon")), numberOf(attribute("lat"))];
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  };
  /** The places of a text: "longitude,latitude,height" with spaces between them. */
  const places = (written: string): number[] => {
    const out: number[] = [];
    let place: number[] = [];
    let isMore = false;
    const end = (): void => {
      const [x = NaN, y = NaN] = place;
      if (Number.isFinite(x) && Number.isFinite(y)) out.push(x, y);
      place = [];
    };
    for (const [word] of written.matchAll(/,|[^\s,]+/g)) {
      if (word !== "," && !isMore) end();
      if (word !== ",") place.push(numberOf(word));
      isMore = word === ",";
    }
    end();
    return out;
  };
  const isWhole = readTags(
    text,
    {
      open(name, attribute) {
        if (depth === 0) root ||= name;
        if (name === "wpt" || name === "rtept" || name === "trkpt") {
          if (name === "wpt") begin();
          const at = point(attribute);
          if (at !== null && name === "wpt") open?.shapes.points.push(at);
          else if (at !== null) line.push(...at);
        } else if (name === "trk" || name === "rte" || name === "Placemark") begin();
        else if (name === "Polygon") rings = [];
        else if (name === "innerBoundaryIs" || name === "outerBoundaryIs")
          isHole = name === "innerBoundaryIs";
        else if (name === "Data" || name === "SimpleData") key = attribute("name");
        else if (name === "copyright") {
          const author = attribute("author");
          if (author !== undefined) contents.about.set("copyright", author);
        }
        depth++;
      },
      close(name, written) {
        depth--;
        const about = (as: string): void => {
          if (written !== "") open?.says.set(as, written.slice(0, LONGEST));
        };
        switch (name) {
          case "trkseg":
          case "Track":
            endLine();
            break;
          case "coord": {
            // Of a track in KML: "longitude latitude height".
            const [x, y] = written.split(/\s+/).map(numberOf);
            if (Number.isFinite(x) && Number.isFinite(y)) line.push(x!, y!);
            break;
          }
          case "rte":
            endLine();
            end();
            break;
          case "wpt":
          case "trk":
          case "Placemark":
            end();
            break;
          case "coordinates":
            line = places(written);
            break;
          case "Point":
            for (let i = 0; i < line.length; i += 2)
              open?.shapes.points.push([line[i]!, line[i + 1]!]);
            line = [];
            break;
          case "LineString":
            endLine();
            break;
          case "LinearRing":
            if (rings === null) endLine();
            else if (isHole) rings.push(Float64Array.from(line));
            else rings.unshift(Float64Array.from(line));
            line = [];
            break;
          case "Polygon":
            open?.shapes.polygon(rings ?? []);
            rings = null;
            isHole = false;
            break;
          case "value":
          case "SimpleData":
            if (key !== undefined) about(key);
            break;
          case "begin":
          case "end":
            about(name);
            break;
          case "when":
            about("year");
            break;
          default:
            if (open !== null && depth === open.depth + 1) about(name);
        }
      },
    },
    progress,
  );
  if (root !== "gpx" && root !== "kml" && contents.things.length === 0)
    throw new FileError("not-map");
  contents.isCut = !isWhole;
  return contents;
}
