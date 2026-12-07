// SPDX-License-Identifier: GPL-3.0-or-later

// The user's own guides (docs/adr/0060-rulers-guides-and-grid.md): lines
// dragged out of the rulers, which elements snap to. A guide belongs to the
// frame it was made in, and is kept in the frame's `ext` under the key
// "core.guides.<id>", with its place as a share of the frame's width or
// height, so it follows the frame when the frame is moved, resized or copied.
// Guides on the canvas itself are document settings under the same keys, with
// their place in root units. One key per guide, so that two users adding,
// moving and removing guides at once keep each other's.
//
// Readers are total: a value that is not a guide is no guide.

import { ID_PATTERN, Resolver, newId, type ElementId } from "@galatsa/core";
import { edit, roots, setExt, setSetting, yLookup } from "@galatsa/core/ydoc";
import { isFrame } from "@galatsa/extension-basics";
import * as Y from "yjs";

/** The prefix of a guide's key, in a frame's `ext` and in the document's settings. */
export const GUIDE_PREFIX = "core.guides.";

/**
 * Which way a guide runs: "x" is a vertical line at a place along x (dragged
 * out of the left ruler), "y" a horizontal one at a place along y (out of the
 * top ruler).
 */
export type GuideAxis = "x" | "y";

/** A guide as stored: its axis and where it is (a share of the frame, or root units). */
export interface GuideValue {
  readonly axis: GuideAxis;
  readonly at: number;
}

/** A guide with its id. */
export interface RulerGuide extends GuideValue {
  readonly id: string;
}

/** The key of a guide in a frame's `ext` or the document's settings. */
export function guideKey(id: string): string {
  return GUIDE_PREFIX + id;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A guide read from a stored value, or null where it is not one. In a frame
 * (`inFrame`), its place is a share of the frame from 0 to 1; on the canvas,
 * any finite number. Total.
 */
export function readGuide(value: unknown, inFrame: boolean): GuideValue | null {
  if (!isRecord(value)) return null;
  const axis = value["axis"];
  const at = value["at"];
  if (axis !== "x" && axis !== "y") return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (inFrame && !(at >= 0 && at <= 1)) return null;
  return { axis, at: at === 0 ? 0 : at };
}

/**
 * The guides among stored entries (a frame's `ext`, the document's
 * settings): the keys "core.guides.<id>" with a valid id and a valid guide,
 * by id. Total.
 */
export function readGuides(
  entries: Iterable<readonly [string, unknown]>,
  inFrame: boolean,
): RulerGuide[] {
  const out: RulerGuide[] = [];
  for (const [key, value] of entries) {
    if (!key.startsWith(GUIDE_PREFIX)) continue;
    const id = key.slice(GUIDE_PREFIX.length);
    if (!ID_PATTERN.test(id)) continue;
    const guide = readGuide(value, inFrame);
    if (guide !== null) out.push({ id, ...guide });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The `ext` map of an element, or null where it has none. */
function extOf(doc: Y.Doc, id: ElementId): Y.Map<unknown> | null {
  const record = roots(doc).elements.get(id);
  if (!(record instanceof Y.Map)) return null;
  const ext: unknown = record.get("ext");
  return ext instanceof Y.Map ? (ext as Y.Map<unknown>) : null;
}

/**
 * The guides of a frame (`space`), or of the canvas (null), as stored now.
 * Those of an element that is not a frame are none.
 */
export function guidesOf(doc: Y.Doc, space: ElementId | null): RulerGuide[] {
  if (space === null) return readGuides(roots(doc).settings.entries(), false);
  const record = roots(doc).elements.get(space);
  if (!(record instanceof Y.Map) || record.get("type") !== "core/frame") return [];
  const ext = extOf(doc, space);
  return ext === null ? [] : readGuides(ext.entries(), true);
}

/** Whether a frame or the canvas has a guide stored under an id. */
export function hasGuide(doc: Y.Doc, space: ElementId | null, id: string): boolean {
  return guidesOf(doc, space).some((g) => g.id === id);
}

/**
 * Where a guide's place in the local units of its space is stored: a share
 * of the frame's width (axis "x") or height (axis "y"), kept within the
 * frame; the place itself on the canvas. Null for a frame without a size.
 */
export function storedAt(
  doc: Y.Doc,
  space: ElementId | null,
  axis: GuideAxis,
  at: number,
): number | null {
  if (!Number.isFinite(at)) return null;
  if (space === null) return at;
  const size = new Resolver(yLookup(doc)).get(space)?.size;
  const length = size === undefined ? 0 : axis === "x" ? size.w : size.h;
  if (!(length > 0)) return null;
  return Math.min(1, Math.max(0, at / length));
}

/** Writes a guide (a new one, or a new place for one). Inside a command. */
export function writeGuide(
  doc: Y.Doc,
  space: ElementId | null,
  id: string,
  guide: GuideValue,
): void {
  const value = { axis: guide.axis, at: guide.at };
  if (space === null) setSetting(doc, guideKey(id), value);
  else setExt(doc, space, guideKey(id), value);
}

/**
 * Removes a guide: its key goes, so nothing of it is left in the document
 * (or in a copy for sharing). Inside a command.
 */
export function removeGuide(doc: Y.Doc, space: ElementId | null, id: string): void {
  const map = space === null ? roots(doc).settings : extOf(doc, space);
  if (map === null || !map.has(guideKey(id))) return;
  edit(doc, () => map.delete(guideKey(id)));
}

/** A new guide id: one no guide of the space has. */
export function newGuideId(doc: Y.Doc, space: ElementId | null): string {
  const taken = new Set(guidesOf(doc, space).map((g) => g.id));
  for (;;) {
    const id = newId();
    if (!taken.has(id)) return id;
  }
}

/**
 * Whether a space can hold guides now: the canvas always; a frame that is
 * there, seen and not locked (a guide is part of the frame).
 */
export function canHoldGuides(doc: Y.Doc, space: ElementId | null): boolean {
  if (space === null) return true;
  const r = new Resolver(yLookup(doc));
  return isFrame(r, space) && !r.isGone(space) && !r.isLocked(space);
}
