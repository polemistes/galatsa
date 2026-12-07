// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The presentation's own fonts (since 1.34, docs/adr/0058-own-fonts.md). This
// is part of the file format.
//
// A font the user added is document settings, one per key, so that two
// users adding faces to one font at once both keep theirs:
//
// | Key                                   | Value                                     |
// | ------------------------------------- | ----------------------------------------- |
// | `galatsa.text.font.<id>.name`         | The name it is shown by (the file's own)  |
// | `galatsa.text.font.<id>.face.<face>`  | The asset id of the face's file           |
//
// `<face>` is `400`, `700`, `400-italic` or `700-italic`: regular, bold,
// italic and bold italic, as CSS's font-weight and font-style. The file is an
// asset (docs/adr/0001, section 8), so it travels in the file and in every
// export that carries the document, as an image does. A font with no face
// whose value is an asset id is no font: texts that name it show it as
// missing. A text, a style or a cell names a font as its `fontFamily`:
// `font:<id>`, beside the program's generic names (`sans`, `serif`, `mono`).
//
// Reading is total: a name that is not a string is no name, a face that is
// not an asset id is no face.

import { ASSET_ID_PATTERN, type AssetId } from "@galatsa/core";
import type { DocumentSettings } from "./element-type.ts";

/** Every key of a font starts with this and the font's id. */
export const FONT_SETTING_PREFIX = "galatsa.text.font.";
/** The prefix of a `fontFamily` that names one of the presentation's fonts. */
export const FONT_REF_PREFIX = "font:";
/** The faces a font can have, as CSS's weight and style. */
export const FONT_FACES = ["400", "700", "400-italic", "700-italic"] as const;
export type FontFaceName = (typeof FONT_FACES)[number];
/** The longest name kept for a font; longer ones are cut. */
export const MAX_FONT_NAME = 100;

/** What a font id looks like: written as "f" and ten letters or digits. */
const FONT_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Whether a value is a font id. */
export function isFontId(value: unknown): value is string {
  return typeof value === "string" && FONT_ID.test(value);
}

/** The `fontFamily` that names a font of the presentation. */
export function fontRef(id: string): string {
  return `${FONT_REF_PREFIX}${id}`;
}

/** The font id a `fontFamily` names, or null where it names none (a generic name). */
export function fontIdOf(family: unknown): string | null {
  if (typeof family !== "string" || !family.startsWith(FONT_REF_PREFIX)) return null;
  const id = family.slice(FONT_REF_PREFIX.length);
  return isFontId(id) ? id : null;
}

/** The setting of a font's name. */
export function fontNameKey(id: string): string {
  return `${FONT_SETTING_PREFIX}${id}.name`;
}

/** The setting of one face of a font. */
export function fontFaceKey(id: string, face: FontFaceName): string {
  return `${FONT_SETTING_PREFIX}${id}.face.${face}`;
}

/** The face of a weight and style: bold is 700, the rest 400. */
export function fontFaceOf(bold: boolean, italic: boolean): FontFaceName {
  return `${bold ? "700" : "400"}${italic ? "-italic" : ""}` as FontFaceName;
}

/** CSS's weight and style of a face. */
export function faceStyle(face: FontFaceName): {
  readonly weight: "400" | "700";
  readonly style: "normal" | "italic";
} {
  return {
    weight: face.startsWith("700") ? "700" : "400",
    style: face.endsWith("-italic") ? "italic" : "normal",
  };
}

/** One of the presentation's fonts, as its settings say. */
export interface DocumentFont {
  readonly id: string;
  /** The name it is shown by; null where it has none that can be read. */
  readonly name: string | null;
  /** The file of each face it has; at least one. */
  readonly faces: Readonly<Partial<Record<FontFaceName, AssetId>>>;
}

/** Whether a value is one this version writes as a font's name. */
export function isFontName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_FONT_NAME &&
    ![...value].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)
  );
}

/**
 * A font of the presentation by its id, or null where it has no face (it
 * was never added here, or it was removed).
 */
export function readDocumentFont(
  settings: DocumentSettings,
  id: string,
): DocumentFont | null {
  if (!isFontId(id)) return null;
  const faces: Partial<Record<FontFaceName, AssetId>> = {};
  let any = false;
  for (const face of FONT_FACES) {
    const value = settings(fontFaceKey(id, face));
    if (typeof value === "string" && ASSET_ID_PATTERN.test(value)) {
      faces[face] = value as AssetId;
      any = true;
    }
  }
  if (!any) return null;
  const name = settings(fontNameKey(id));
  return { id, name: isFontName(name) ? name : null, faces };
}

/** The font id of a setting key of a font, or null where the key is not one. */
export function fontIdOfKey(key: string): string | null {
  if (!key.startsWith(FONT_SETTING_PREFIX)) return null;
  const rest = key.slice(FONT_SETTING_PREFIX.length);
  const dot = rest.indexOf(".");
  const id = dot < 0 ? "" : rest.slice(0, dot);
  return isFontId(id) ? id : null;
}

/**
 * A short name of a font's files, the same wherever the same files are
 * used: the family the page knows the font by (two presentations with the
 * same files share it; a font whose files changed gets a new one, so that no
 * line breaking stored for the old files is used for the new).
 */
export function fontFamilyName(font: Pick<DocumentFont, "faces">): string {
  let text = "";
  for (const face of FONT_FACES) {
    const asset = font.faces[face];
    if (asset !== undefined) text += `${face}=${asset};`;
  }
  // cyrb53 (bryc, public domain), as the stored line breaking's key.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  return `galatsa-font-${hash}`;
}
