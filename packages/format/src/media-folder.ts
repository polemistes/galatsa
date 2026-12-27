// SPDX-License-Identifier: GPL-3.0-or-later

// Media beside the file (docs/adr/0069-media-beside-the-file.md; section 8.4
// of docs/adr/0001-document-model-and-file-format.md): a presentation may
// keep its media files in one folder next to the presentation file. The file
// names the folder in its manifest (`external`), as a plain name, never a
// path; each media file in it is named by the asset's id and an extension.
// Where an asset is, in the file or in the folder, is not the document's
// business: a reader looks for each asset in the file first, then in the
// folder, by its id.

import type { AssetId } from "@galatsa/core";
import { utf8 } from "./json.ts";

/** The manifest's field for media beside the file. */
export interface ExternalMedia {
  /** The folder's name, beside the presentation file (`isMediaFolderName`). */
  readonly folder: string;
}

/**
 * The longest name of the folder, in bytes of UTF-8: ext4 takes names of
 * at most 255 bytes (NAME_MAX), the strictest of the file systems the
 * program runs on; NTFS takes 255 UTF-16 units, never fewer characters.
 */
export const MEDIA_FOLDER_NAME_BYTES = 255;

/**
 * Names Windows keeps for devices, also with an extension (`NUL.txt` is
 * `NUL`): "Naming Files, Paths, and Namespaces", Microsoft Learn.
 */
const RESERVED = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ..."123456789¹²³".split("").flatMap((d) => [`COM${d}`, `LPT${d}`]),
]);

// The characters Windows refuses in a name, and the control characters.
const forbidden = (ch: string): boolean =>
  '<>:"/\\|?*'.includes(ch) || ch.charCodeAt(0) < 0x20 || ch === "\u007f";
const FORBIDDEN = { test: (text: string): boolean => [...text].some(forbidden) };

/** True if a string is well-formed UTF-16 (no lone surrogates). */
function wellFormed(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

/**
 * True for a name the folder may have: one plain name that every system the
 * program runs on takes, so that a presentation and its folder can move
 * between them. Not empty, at most MEDIA_FOLDER_NAME_BYTES bytes, no
 * separators, drive letters or characters Windows refuses, not `.` or
 * `..`, not ending in a space or a period, not a name Windows keeps for a
 * device.
 */
export function isMediaFolderName(name: unknown): name is string {
  if (typeof name !== "string" || name.length === 0 || !wellFormed(name)) return false;
  if (utf8(name).length > MEDIA_FOLDER_NAME_BYTES) return false;
  if (FORBIDDEN.test(name)) return false;
  if (name === "." || name === "..") return false;
  if (name.endsWith(" ") || name.endsWith(".")) return false;
  const base = name.split(".")[0]!.trimEnd().toUpperCase();
  return !RESERVED.has(base);
}

/**
 * The name a presentation file's media folder gets when the user turns the
 * choice on: the file's name without `.galatsa`, then " media" (Claude's
 * choice, docs/adr/0069: the two sort next to each other, and "media" is a
 * word in Norwegian as in English). Characters a system refuses become "_";
 * a name that would still not do is "Galatsa media".
 */
export function mediaFolderNameFor(fileName: string): string {
  const suffix = " media";
  let base = fileName.replace(/\.galatsa$/iu, "");
  base = [...base].map((ch) => (FORBIDDEN.test(ch) ? "_" : ch)).join("");
  // Cut to fit, whole characters only.
  const room = MEDIA_FOLDER_NAME_BYTES - utf8(suffix).length;
  while (utf8(base).length > room) base = [...base].slice(0, -1).join("");
  base = base.trim();
  const name = `${base}${suffix}`;
  return base !== "" && isMediaFolderName(name) ? name : `Galatsa${suffix}`;
}

/**
 * Extensions of media files by media type. A file's extension lets the
 * system and other programs know it; the program never reads it to learn
 * the type (that is in the asset's description). The desktop program has the
 * same list (`media_folder.rs`), and makes the names itself.
 */
export const MEDIA_EXTENSIONS: Readonly<Record<string, string>> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/ogg": "ogv",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/flac": "flac",
  "audio/webm": "weba",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/tiff": "tif",
  "font/woff": "woff",
  "font/woff2": "woff2",
  "font/ttf": "ttf",
  "font/otf": "otf",
  "application/pdf": "pdf",
};

/** The extension a media file of this type gets; "bin" for a type not listed. */
export function mediaExtension(mediaType: string): string {
  return Object.hasOwn(MEDIA_EXTENSIONS, mediaType)
    ? MEDIA_EXTENSIONS[mediaType]!
    : "bin";
}

/**
 * True for the media types of the program's own data, which an element cannot
 * be shown without and no other program reads: a map's piece of the map data
 * (docs/adr/0073-the-map-element.md). It stays in the file when the media are
 * beside it, since there is no reduced version of it to show instead.
 */
export function isProgramData(mediaType: unknown): boolean {
  return (
    typeof mediaType === "string" && mediaType.startsWith("application/vnd.galatsa.")
  );
}

const PROGRAM_PICTURE = /^application\/vnd\.galatsa\.[a-z0-9.-]+\+(png|webp)$/;

/**
 * What an image decoder is to be told that an asset is: its media type, but
 * for a picture that is the program's own data (`isProgramData`), whose type
 * ends in the kind of picture it is: a map's relief
 * (docs/adr/0079-map-topography.md) is a PNG file.
 */
export function pictureType(mediaType: string): string {
  const own = PROGRAM_PICTURE.exec(mediaType);
  return own === null ? mediaType : `image/${own[1]}`;
}

/** The name of an asset's media file in the folder: its id and an extension. */
export function mediaFileName(id: AssetId, mediaType: string): string {
  return `${id}.${mediaExtension(mediaType)}`;
}

const MEDIA_FILE = /^(sha256-[0-9a-f]{64})\.([a-z0-9]{1,10})$/u;

/**
 * The asset a name in the folder is the media file of, or null for any
 * other name (temporary files, files set aside, the user's own). Any
 * extension of the form is taken, so a file whose asset's media type was
 * described otherwise is still found.
 */
export function mediaFileId(name: string): AssetId | null {
  const match = MEDIA_FILE.exec(name);
  return match === null ? null : (match[1] as AssetId);
}

/**
 * Reads the manifest's `external` (any JSON): the folder if it is an object
 * whose `folder` is a name the folder may have; null if there is none.
 * "invalid" for a value of another form: the reader then treats the file as
 * one without a folder, and says the manifest held something it could not
 * use. Keys it does not know inside are ignored, as in the manifest.
 */
export function readExternal(value: unknown): ExternalMedia | null | "invalid" {
  if (value === undefined) return null;
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return "invalid";
  const folder = (value as Record<string, unknown>)["folder"];
  return isMediaFolderName(folder) ? { folder } : "invalid";
}
