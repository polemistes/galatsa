// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Links (docs/adr/0057): on characters of a text, the attribute `link`, and on
// a whole element, the `ext` slot `core.link`. A link goes to a web address
// or to a stop of the presentation. Only http, https and mailto addresses are
// links: a file or the clipboard may hold any value, so the check is made
// where a link is written, where it is read, and where it is followed.

import { ID_PATTERN } from "./grammar.ts";
import type { StopId } from "./types.ts";

/** Where a link goes: a web address, or a stop of the presentation. */
export type Link = { readonly url: string } | { readonly stop: StopId };

/** The `ext` slot of an element that makes the whole element a link (a button). */
export const LINK_SLOT = "core.link";

/** The character attribute of a text that makes characters a link. */
export const LINK_ATTRIBUTE = "link";

/** The longest web address a link holds. */
export const MAX_URL_LENGTH = 2048;

/**
 * An http, https or mailto address, with nothing that is not part of one:
 * no spaces, no control characters, no quotes or angle brackets.
 */
const SAFE_URL =
  // eslint-disable-next-line no-control-regex -- control characters are what it keeps out
  /^(?:https?:\/\/[^\s/?#\\]+|mailto:[^\s])[^\s\\"'<>`\u0000-\u001f\u007f-\u009f]*$/i;

/** Whether a string is an address a link may go to: http, https or mailto. */
export function isLinkUrl(url: unknown): boolean {
  return (
    typeof url === "string" &&
    url.length <= MAX_URL_LENGTH &&
    // eslint-disable-next-line no-control-regex -- the same
    !/[\s\u0000-\u001f\u007f-\u009f]/.test(url) &&
    SAFE_URL.test(url)
  );
}

/**
 * A link read from a stored value: one with an address a link may go to, or
 * one to a stop with a valid id; null for anything else. Total.
 */
export function readLink(value: unknown): Link | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as { readonly url?: unknown; readonly stop?: unknown };
  if (Object.hasOwn(record, "url"))
    return isLinkUrl(record.url) ? { url: record.url as string } : null;
  if (Object.hasOwn(record, "stop"))
    return typeof record.stop === "string" && ID_PATTERN.test(record.stop)
      ? { stop: record.stop as StopId }
      : null;
  return null;
}

/** Whether two links go to the same place (null is no link). */
export function sameLink(a: Link | null, b: Link | null): boolean {
  if (a === null || b === null) return a === b;
  if ("url" in a) return "url" in b && a.url === b.url;
  return "stop" in b && a.stop === b.stop;
}

/**
 * What the user wrote as an address, as one a link may go to: an address
 * without a scheme ("example.com") gets https, an e-mail address gets
 * mailto. Null where it cannot be one (another scheme, spaces).
 */
export function linkUrlOf(written: string): string | null {
  const text = written.trim();
  if (text === "") return null;
  if (isLinkUrl(text)) return text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^:/]+:\d/.test(text)) return null;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(text)) {
    const mail = `mailto:${text}`;
    return isLinkUrl(mail) ? mail : null;
  }
  const web = `https://${text.replace(/^\/\//, "")}`;
  return isLinkUrl(web) ? web : null;
}

/**
 * A link's address, checked again by the browser's own reading where there
 * is one, as it is about to be followed: null where it is not http, https
 * or mailto.
 */
export function followableUrl(link: Link): string | null {
  if (!("url" in link) || !isLinkUrl(link.url)) return null;
  const URLClass = (
    globalThis as { URL?: new (url: string) => { protocol: string; href: string } }
  ).URL;
  if (URLClass === undefined) return link.url;
  try {
    const parsed = new URLClass(link.url);
    return ["http:", "https:", "mailto:"].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}
