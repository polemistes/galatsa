// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The presentation a page carries for the standalone player: the document
// for sharing (docs/adr/0001, section 5.8) as JSON, the image files and the
// fonts, all inside the page, so that a page opened from disk needs nothing
// else. What the page holds:
//
//   <script type="application/json" id="galatsa-presentation">{…}</script>
//   <script type="application/octet-stream" id="galatsa-part-0">base64…</script>
//   <script type="application/octet-stream" id="galatsa-part-1">base64…</script>
//
// The JSON (`PlayerDataJson`) has the document and says which part holds
// which version of an image and which font face, and which parts hold a
// video or a sound, or which file beside the page does (docs/adr/0035). Script elements of these
// types are not run and not shown; their text is data. How text is written
// into them so that nothing in a document can end the element is in
// embed.ts. Reading is total: what does not fit is left out (an image is
// then drawn as missing, a font falls back), and only a page without a
// readable document is refused. See docs/adr/0030-the-standalone-player.md.

import {
  ASSET_ID_PATTERN,
  SCHEMA_VERSION,
  readSnapshot,
  type AssetId,
  type DocumentSnapshot,
} from "@galatsa/core";

/** The id of the script element with the JSON. */
export const DATA_ELEMENT_ID = "galatsa-presentation";
/** The ids of the script elements with the parts: this and the part's number. */
export const PART_ELEMENT_PREFIX = "galatsa-part-";
export const DATA_FORMAT = "galatsa-player";
/** The layout of the JSON this player reads. */
export const DATA_VERSION = 1;

/** The media types of image files the player draws. */
export const IMAGE_MEDIA_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/svg+xml",
];

/** One stored version of an image, in a part. */
export interface EmbeddedImageLevel {
  readonly part: number;
  readonly mediaType: string;
  /** Its size in pixels (for SVG, its natural size). */
  readonly width: number;
  readonly height: number;
}

/** One font face, in a part (a WOFF2 or other file the browser reads). */
export interface EmbeddedFont {
  readonly part: number;
  /** The family, as the renderer names it ("Noto Sans"). */
  readonly family: string;
  /** "400", "700"; as CSS's font-weight. */
  readonly weight: string;
  /** "normal" or "italic". */
  readonly style: string;
  /** The characters the face has, as CSS's unicode-range; none for all. */
  readonly unicodeRange?: string;
}

/**
 * A video or a sound: in parts of the page, one after another (each a piece
 * of the file, so that no part's text comes near an engine's longest
 * string), or in a file beside the page, by its name alone.
 */
export type EmbeddedMedia =
  | { readonly mediaType: string; readonly parts: readonly number[] }
  | { readonly mediaType: string; readonly file: string };

/** The name of a media file beside the page: the asset's id and an extension, never a path. */
export const MEDIA_FILE_NAME = /^sha256-[0-9a-f]{64}\.[a-z0-9]{1,10}$/;
const MEDIA_TYPE = /^(?:video|audio)\/[a-z0-9][a-z0-9.+-]{0,63}$/;

/** The JSON in the page, as an exporter writes it. */
export interface PlayerDataJson {
  readonly format: typeof DATA_FORMAT;
  readonly version: typeof DATA_VERSION;
  /** The document for sharing, in its JSON form (docs/adr/0001, section 9.3). */
  readonly document: DocumentSnapshot;
  /** Per image asset, the versions in the page, smallest first. */
  readonly images?: { readonly [asset: string]: readonly EmbeddedImageLevel[] };
  readonly fonts?: readonly EmbeddedFont[];
  /**
   * Files carried as they are, per asset the part that holds it: those of the
   * presentation's own fonts (docs/adr/0058-own-fonts.md), and those element
   * types read themselves, a map's data (docs/adr/0073-the-map-element.md).
   */
  readonly files?: { readonly [asset: string]: number };
  /** Per video or sound asset, where its file is (docs/adr/0035). */
  readonly media?: { readonly [asset: string]: EmbeddedMedia };
}

/** What the player has read from a page. */
export interface PlayerData {
  readonly document: DocumentSnapshot;
  readonly images: ReadonlyMap<AssetId, readonly EmbeddedImageLevel[]>;
  readonly fonts: readonly EmbeddedFont[];
  /** The part of each file carried as it is (own fonts, maps' data). */
  readonly files: ReadonlyMap<AssetId, number>;
  /** The videos and sounds the page has, in parts or beside it. */
  readonly media: ReadonlyMap<AssetId, EmbeddedMedia>;
  /** How many things did not fit and were left out or read as defaults (for developers). */
  readonly problems: number;
}

export type PlayerDataProblem = "missing" | "damaged" | "newer-version";

/** The page has no presentation the player can show. */
export class PlayerDataError extends Error {
  readonly code: PlayerDataProblem;
  constructor(code: PlayerDataProblem, message: string) {
    super(message);
    this.name = "PlayerDataError";
    this.code = code;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPart(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isSize(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1;
}

const FAMILY = /^[A-Za-z0-9 ._-]{1,64}$/;
const WEIGHT = /^(?:[1-9]00|normal|bold)$/;
const STYLE = /^(?:normal|italic)$/;
const UNICODE_RANGE =
  /^[Uu]\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?(?:\s*,\s*[Uu]\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?)*$/;

function readLevels(value: unknown): EmbeddedImageLevel[] {
  if (!Array.isArray(value)) return [];
  const out: EmbeddedImageLevel[] = [];
  for (const level of value) {
    if (
      !isObject(level) ||
      !isPart(level["part"]) ||
      typeof level["mediaType"] !== "string" ||
      !IMAGE_MEDIA_TYPES.includes(level["mediaType"]) ||
      !isSize(level["width"]) ||
      !isSize(level["height"])
    )
      continue;
    out.push({
      part: level["part"],
      mediaType: level["mediaType"],
      width: level["width"],
      height: level["height"],
    });
  }
  // Smallest first, as the renderer takes them; the last stands for the original.
  return out.sort((a, b) => a.width - b.width);
}

function readFont(value: unknown): EmbeddedFont | null {
  if (!isObject(value) || !isPart(value["part"])) return null;
  const { family, weight, style, unicodeRange } = value;
  if (typeof family !== "string" || !FAMILY.test(family)) return null;
  if (typeof weight !== "string" || !WEIGHT.test(weight)) return null;
  if (typeof style !== "string" || !STYLE.test(style)) return null;
  if (
    unicodeRange !== undefined &&
    (typeof unicodeRange !== "string" ||
      unicodeRange.length > 4000 ||
      !UNICODE_RANGE.test(unicodeRange.trim()))
  )
    return null;
  return {
    part: value["part"],
    family,
    weight,
    style,
    ...(typeof unicodeRange === "string" ? { unicodeRange: unicodeRange.trim() } : {}),
  };
}

function readMedia(asset: string, value: unknown): EmbeddedMedia | null {
  if (!isObject(value)) return null;
  const { mediaType, parts, file } = value;
  if (typeof mediaType !== "string" || !MEDIA_TYPE.test(mediaType)) return null;
  if (parts !== undefined && file === undefined) {
    if (!Array.isArray(parts) || parts.length === 0 || !parts.every(isPart)) return null;
    return { mediaType, parts: [...parts] };
  }
  // A file only by the name the asset's id gives, so that the page can
  // reach nothing but its own neighbours.
  if (
    file !== undefined &&
    parts === undefined &&
    typeof file === "string" &&
    MEDIA_FILE_NAME.test(file) &&
    file.startsWith(`${asset}.`)
  )
    return { mediaType, file };
  return null;
}

/**
 * Reads the JSON a page carries (the text of its `galatsa-presentation`
 * element; null when there is none). The document goes through the format's
 * grammar, as a file's does, so that anything in it that does not fit is read
 * as a default or left out and never reaches the player as it was.
 */
export function readPlayerData(text: string | null): PlayerData {
  if (text === null || text.trim() === "")
    throw new PlayerDataError("missing", "The page carries no presentation.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new PlayerDataError("damaged", "The presentation in the page is not JSON.");
  }
  if (!isObject(raw) || raw["format"] !== DATA_FORMAT)
    throw new PlayerDataError("damaged", "The page carries no Galatsa presentation.");
  const version = raw["version"];
  if (!Number.isSafeInteger(version) || (version as number) < 1)
    throw new PlayerDataError("damaged", "The presentation's version is invalid.");
  if ((version as number) > DATA_VERSION)
    throw new PlayerDataError(
      "newer-version",
      "The presentation was made by a newer version of Galatsa.",
    );
  const read = readSnapshot(raw["document"]);
  const document = read.snapshot;
  if (document === null)
    throw new PlayerDataError("damaged", "The presentation's document cannot be read.");
  if (document.minReaderVersion > SCHEMA_VERSION)
    throw new PlayerDataError(
      "newer-version",
      "The presentation was made by a newer version of Galatsa.",
    );
  let problems = read.problemCount;
  const images = new Map<AssetId, EmbeddedImageLevel[]>();
  const rawImages = raw["images"];
  if (isObject(rawImages)) {
    for (const [asset, value] of Object.entries(rawImages)) {
      const levels = readLevels(value);
      if (!ASSET_ID_PATTERN.test(asset) || levels.length === 0) {
        problems += 1;
        continue;
      }
      if (Array.isArray(value) && levels.length < value.length)
        problems += value.length - levels.length;
      images.set(asset as AssetId, levels);
    }
  } else if (rawImages !== undefined) problems += 1;
  const fonts: EmbeddedFont[] = [];
  const rawFonts = raw["fonts"];
  if (Array.isArray(rawFonts)) {
    for (const value of rawFonts) {
      const font = readFont(value);
      if (font === null) problems += 1;
      else fonts.push(font);
    }
  } else if (rawFonts !== undefined) problems += 1;
  const files = new Map<AssetId, number>();
  const rawFiles = raw["files"];
  if (isObject(rawFiles)) {
    for (const [asset, part] of Object.entries(rawFiles)) {
      if (!ASSET_ID_PATTERN.test(asset) || !isPart(part)) problems += 1;
      else files.set(asset as AssetId, part);
    }
  } else if (rawFiles !== undefined) problems += 1;
  const media = new Map<AssetId, EmbeddedMedia>();
  const rawMedia = raw["media"];
  if (isObject(rawMedia)) {
    for (const [asset, value] of Object.entries(rawMedia)) {
      const read = ASSET_ID_PATTERN.test(asset) ? readMedia(asset, value) : null;
      if (read === null) problems += 1;
      else media.set(asset as AssetId, read);
    }
  } else if (rawMedia !== undefined) problems += 1;
  return { document, images, fonts, files, media, problems };
}

/**
 * The bytes of a part from its text: base64, with any white space in it
 * ignored. Null when the text is not base64.
 */
export function partBytes(text: string): Uint8Array | null {
  const clean = text.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) return null;
  try {
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** The parts of a page, read when they are asked for (each image when it is drawn). */
export type Parts = (part: number) => Uint8Array | null;

/** The parts of a page in a document. */
export function documentParts(doc: Document): Parts {
  return (part) => {
    const text = doc.getElementById(`${PART_ELEMENT_PREFIX}${part}`)?.textContent;
    return typeof text === "string" ? partBytes(text) : null;
  };
}
