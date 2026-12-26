// SPDX-License-Identifier: GPL-3.0-or-later

// Writing a presentation into a page for the standalone player (data.ts
// reads it): the JSON, the parts, and a page around them. For an exporter
// (docs/adr/0030-the-standalone-player.md, "Data in the page") and for the
// test pages; not part of the player itself.
//
// Nothing the document holds may become markup or script in the page of the
// one who opens it. Inside a script element only "</script" (and "<!--",
// which changes how the end is found) can end it early, so:
//
// - the JSON has every "<", ">" and "&" written as a \u escape, which JSON
//   reads as the same character, so no "<" is left in the element at all;
//   U+2028 and U+2029 likewise, for any reader that takes it as script;
// - a part is base64, whose characters are letters, digits, "+", "/" and "=";
// - the page's title is written as text, with "&", "<", ">" and quotes as
//   character references;
// - the page forbids itself every request (`PAGE_POLICY`), so even a
//   mistake here could not fetch anything or run a script of its own.

import {
  DATA_ELEMENT_ID,
  DATA_FORMAT,
  DATA_VERSION,
  PART_ELEMENT_PREFIX,
  type PlayerDataJson,
} from "./data.ts";

/** JSON that can stand inside a script element: no "<", ">" or "&" is left in it. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Text for an HTML text node or a quoted attribute. */
export function htmlText(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

/** Bytes as base64, in pieces so that a large part needs no huge intermediate string. */
export function base64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  return btoa(chunks.join(""));
}

/** The script element with the JSON. */
export function dataElement(data: Omit<PlayerDataJson, "format" | "version">): string {
  const json: PlayerDataJson = { format: DATA_FORMAT, version: DATA_VERSION, ...data };
  return `<script type="application/json" id="${DATA_ELEMENT_ID}">${scriptJson(json)}</script>`;
}

/** The script element of one part. */
export function partElement(part: number, bytes: Uint8Array): string {
  if (!Number.isSafeInteger(part) || part < 0) throw new RangeError("part");
  return `<script type="application/octet-stream" id="${PART_ELEMENT_PREFIX}${part}">${base64(bytes)}</script>`;
}

/**
 * The content security policy of a page with the player: no request of any
 * kind, the one script of the page (by its hash), the player's own style
 * sheets, images and fonts from what the page holds (blob: and data: URLs,
 * which the renderer and the notes window make), a worker from a blob:
 * URL (the renderer decodes images in one where the browser has no
 * ImageDecoder; without it, it decodes them on the main thread), and videos
 * and sounds from what the page holds (blob:) or from files beside it
 * (docs/adr/0035): 'self' is the page's own place on a web server, and
 * Chromium takes it for a neighbour of a page opened from disk; `file:`
 * for the engines that do not. A page on a web server cannot load a
 * `file:` address anyway, and no script can name one: only a media element
 * loads, by the names the player reads from the data.
 */
export function pagePolicy(scriptHash: string): string {
  return [
    "default-src 'none'",
    `script-src '${scriptHash}'`,
    "style-src 'unsafe-inline'",
    "img-src blob: data:",
    "font-src blob: data:",
    "worker-src blob:",
    "media-src 'self' file: blob:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** The hash of a script for a content security policy ("sha256-…"). */
export async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${base64(new Uint8Array(digest))}`;
}

export interface PageParts {
  /** The page's title (the presentation's). */
  readonly title: string;
  /** The page's language before the player chooses one ("nb", "en"). */
  readonly lang?: string;
  /** The player: the built standalone script. */
  readonly script: string;
  /** The script element with the JSON (`dataElement`). */
  readonly data: string;
  /** The script elements of the parts (`partElement`). */
  readonly parts: readonly string[];
  /** Comments or notices placed at the start of the page (a licence notice), as HTML. */
  readonly head?: string;
}

/** The page around the data and the parts, as an exporter writes it piece by piece. */
export interface PageFrame {
  /** From the doctype to the opening of the body, before the data. */
  readonly start: string;
  /** The player and the end of the page, after the parts. */
  readonly end: string;
}

/**
 * The page around a presentation: the data and the parts go between `start`
 * and `end`, the data first, then the player, which reads them when it runs.
 * The player's script may not contain "</script" or "<!--" (a built script
 * does not; it is checked), and `head` may not contain a comment's end.
 */
export async function pageFrame(
  parts: Omit<PageParts, "data" | "parts">,
): Promise<PageFrame> {
  if (/<\/script|<!--/i.test(parts.script))
    throw new Error('The player script contains "</script" or "<!--".');
  const hash = await scriptHash(parts.script);
  return {
    start: [
      "<!doctype html>",
      `<html lang="${htmlText(parts.lang ?? "en")}">`,
      "<head>",
      '<meta charset="utf-8">',
      `<meta http-equiv="Content-Security-Policy" content="${htmlText(pagePolicy(hash))}">`,
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
      `<title>${htmlText(parts.title)}</title>`,
      parts.head ?? "",
      "</head>",
      "<body>",
      "",
    ].join("\n"),
    end: ["", `<script>${parts.script}</script>`, "</body>", "</html>", ""].join("\n"),
  };
}

/**
 * An HTML comment with `text` in it (a licence notice). Refused if the text
 * could end the comment or open another ("-->", "--!>", "<!--"), or start
 * with ">" or "->", which the HTML standard does not allow in a comment.
 */
export function htmlComment(text: string): string {
  if (/-->|--!>|<!--|<!-$/.test(text) || /^-?>/.test(text))
    throw new Error("The text cannot stand in an HTML comment.");
  return `<!--${text}-->`;
}

/** A whole page: the data first, then the player (`pageFrame`). */
export async function playerPage(parts: PageParts): Promise<string> {
  const frame = await pageFrame(parts);
  return frame.start + [parts.data, ...parts.parts].join("\n") + frame.end;
}

export {
  familiesByElement,
  fontsUsed,
  type AssetReader,
  type FontUse,
} from "./fonts-used.ts";
export type {
  EmbeddedFont,
  EmbeddedImageLevel,
  EmbeddedMedia,
  PlayerDataJson,
} from "./data.ts";
export {
  IMAGE_MEDIA_TYPES,
  PART_ELEMENT_PREFIX,
  partBytes,
  readPlayerData,
} from "./data.ts";
