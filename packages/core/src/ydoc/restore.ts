// SPDX-License-Identifier: GPL-3.0-or-later

// Restoring an earlier version of a document (docs/adr/0043-version-history.md):
// the document is made to show what the version shows, by ordinary changes
// written on top of it, record by record. So copies of the document elsewhere
// still merge with it (section 9.3 of docs/adr/0001-document-model-and-file-format.md),
// the work tracker records the restore as work like any edit (section 5.5),
// and run in the undo manager's group() it is one step to undo.

import * as Y from "yjs";
import { InvalidDocumentError, jsonEquals, readSnapshot } from "../model/grammar.ts";
import { newId } from "../model/ids.ts";
import { Resolver, lookupFromRecord } from "../model/resolve.ts";
import { isRemoved } from "../model/route.ts";
import {
  type AssetId,
  type DataValue,
  type DocumentSnapshot,
  type ElementId,
} from "../model/types.ts";
import { cloneJson, replaceText, textToY, valueToY } from "./encode.ts";
import {
  addAsset,
  assertWritable,
  createTransact,
  removeRoute,
  removeStop,
  type OpOptions,
} from "./ops.ts";
import { ORIGIN, roots } from "./schema.ts";
import {
  markToY,
  marksOf,
  revisionOf,
  toSnapshot,
  writeElement,
  writeRoute,
  writeStop,
  yLookup,
} from "./snapshot.ts";
import { trackWork } from "./track.ts";

type Kind = "elements" | "stops" | "routes";
const KINDS: readonly Kind[] = ["elements", "stops", "routes"];

/** What a restore changed, in numbers of records. */
export interface RestoreSummary {
  /** Records whose content was set back. */
  changed: number;
  /** Records made again (a tidy up had removed them). */
  made: number;
  /** Records brought back from a delete. */
  restored: number;
  /** Records removed (new since the version, or removed in it). */
  removed: number;
}

/** The plain keys of each kind of record, written as one value each. */
const PLAIN: Record<Kind, readonly string[]> = {
  elements: [
    "type",
    "typeVersion",
    "parent",
    "order",
    "pos",
    "rebase",
    "size",
    "rot",
    "name",
    "locked",
    "dissolved",
    "purged",
  ],
  stops: ["name", "view", "transition"],
  routes: ["name", "order"],
};

/** The keys that are maps of plain values (route entries, a stop's visibility, references). */
const MAPS: Record<Kind, readonly string[]> = {
  elements: ["refs"],
  stops: ["visibility", "builds"],
  routes: ["entries"],
};

/** The keys that are maps of data values (shared types inside). */
const SLOTS: Record<Kind, readonly string[]> = {
  elements: ["ext", "data"],
  stops: ["ext"],
  routes: ["ext"],
};

function mapOf(record: Y.Map<unknown>, key: string): Y.Map<unknown> {
  let map = record.get(key);
  if (!(map instanceof Y.Map)) {
    map = new Y.Map<unknown>();
    record.set(key, map);
  }
  return map as Y.Map<unknown>;
}

function clearMarks(record: Y.Map<unknown>): boolean {
  const marks = record.get("deleted");
  if (!(marks instanceof Y.Map) || marks.size === 0) return false;
  for (const action of [...marks.keys()]) marks.delete(action);
  return true;
}

/** A data value's JSON form says it is a shared text. */
function isTextValue(
  value: DataValue | undefined,
): value is Extract<DataValue, { $y: "text" }> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { $y?: unknown }).$y === "text"
  );
}

/** Makes a map of data values hold `want`, key by key; true if anything was written. */
function writeSlots(
  map: Y.Map<unknown>,
  want: Readonly<Record<string, DataValue>>,
  have: Readonly<Record<string, DataValue>>,
): boolean {
  let wrote = false;
  for (const key of [...map.keys()]) {
    if (!Object.hasOwn(want, key)) {
      map.delete(key);
      wrote = true;
    }
  }
  for (const key of Object.keys(want)) {
    const value = want[key]!;
    if (Object.hasOwn(have, key) && jsonEquals(have[key], value)) continue;
    const there = map.get(key);
    // A text keeps its identity, so an editor bound to it follows.
    if (there instanceof Y.Text && isTextValue(value)) replaceText(there, value);
    else map.set(key, valueToY(value));
    wrote = true;
  }
  return wrote;
}

/** Makes a map of plain values (or a set, as `refs`) hold `want`; true if anything was written. */
function writePlainMap(
  map: Y.Map<unknown>,
  want: Readonly<Record<string, unknown>>,
): boolean {
  let wrote = false;
  for (const key of [...map.keys()]) {
    if (!Object.hasOwn(want, key)) {
      map.delete(key);
      wrote = true;
    }
  }
  for (const key of Object.keys(want)) {
    if (jsonEquals(map.get(key), want[key])) continue;
    map.set(key, cloneJson(want[key]));
    wrote = true;
  }
  return wrote;
}

/** A record's content as the JSON form has it, for the keys of its kind. */
type AnyRecord = Record<string, unknown>;

/** Makes a record's content (everything but its revision and its marks) that of `want`. */
function writeContent(
  kind: Kind,
  record: Y.Map<unknown>,
  want: AnyRecord,
  have: AnyRecord,
): boolean {
  let wrote = false;
  // An element's place is written whole when any of it changes: undo judges
  // a change of container against the positions the step wrote (section 10),
  // and keeps an element where it is if its position was not one of them.
  const place = ["parent", "rebase", "pos"];
  const moved =
    kind === "elements" && place.some((key) => !jsonEquals(have[key], want[key]));
  for (const key of PLAIN[kind]) {
    if (moved && place.includes(key) && Object.hasOwn(want, key)) {
      record.set(key, cloneJson(want[key]));
      wrote = true;
      continue;
    }
    const present = Object.hasOwn(want, key);
    if (present && Object.hasOwn(have, key) && jsonEquals(have[key], want[key])) continue;
    if (!present) {
      if (record.has(key) && !Object.hasOwn(have, key)) continue;
      if (record.has(key)) {
        record.delete(key);
        wrote = true;
      }
      continue;
    }
    record.set(key, cloneJson(want[key]));
    wrote = true;
  }
  for (const key of MAPS[kind]) {
    const value = want[key];
    // `refs` is a sorted list of ids in the JSON form, a set in the Y.Doc.
    const plain = Array.isArray(value)
      ? Object.fromEntries(value.map((id: string) => [id, true]))
      : (value as Record<string, unknown>);
    if (writePlainMap(mapOf(record, key), plain)) wrote = true;
  }
  for (const key of SLOTS[kind]) {
    const want_ = want[key] as Record<string, DataValue>;
    const have_ = (have[key] ?? {}) as Record<string, DataValue>;
    if (writeSlots(mapOf(record, key), want_, have_)) wrote = true;
  }
  if (kind === "stops" && !jsonEquals(have["notes"], want["notes"])) {
    const notes = record.get("notes");
    const value = want["notes"] as Parameters<typeof textToY>[0];
    if (notes instanceof Y.Text) replaceText(notes, value);
    else record.set("notes", textToY(value));
    wrote = true;
  }
  return wrote;
}

/**
 * Makes `doc` show what `version` shows: an earlier version of the same
 * document, as its JSON form (`toSnapshot`). Everything is written as changes
 * on top of the document, so it keeps its merge identity:
 *
 * - every record's content (all but its revision and its delete marks) is
 *   set to the version's, key by key, writing only what differs;
 * - what the version shows and the document hides is brought back (its
 *   marks are taken away, as a restore does), and what the version hides
 *   or does not have is removed, by delete marks as a user's delete writes;
 * - records the version has and the document lacks (a tidy up removed them)
 *   are made again under their ids, in a transaction of their own as every
 *   new record is (section 10), removed until the local step brings back
 *   those the version shows.
 *
 * Settings, the title and the asset descriptions the version has are set
 * too. The document's id and lineage are kept. Run inside the undo manager's
 * `group()`, undo takes the whole restore back.
 *
 * One case is not restored exactly: an element the version shows inside a
 * container the version has deleted (it survived that delete through work
 * another user did on it, section 5.5). A delete written now hides
 * everything in the container, so such an element stays hidden with it.
 */
export function restoreVersion(
  doc: Y.Doc,
  version: DocumentSnapshot,
  options?: OpOptions,
): RestoreSummary {
  const want = readSnapshot(version).snapshot;
  if (!want) throw new InvalidDocumentError("version", ["must be an object"]);
  trackWork(doc, options?.randomBytes);
  assertWritable(doc);
  const r = roots(doc);
  const summary: RestoreSummary = { changed: 0, made: 0, restored: 0, removed: 0 };
  const wantResolver = new Resolver(lookupFromRecord(want.elements));
  const shownInVersion = (kind: Kind, id: string): boolean =>
    kind === "elements"
      ? !wantResolver.isGone(id as ElementId)
      : !isRemoved(id, want[kind][id]!);

  // Asset descriptions are written untracked, as every use of an asset does.
  for (const id of Object.keys(want.assets) as AssetId[]) {
    if (!r.assets.has(id)) addAsset(doc, id, want.assets[id]!);
  }

  // Records a tidy up removed: made again, removed (a mark of creation).
  const creations = new Map<string, string>();
  const missing = KINDS.flatMap((kind) =>
    Object.keys(want[kind])
      .filter((id) => !r[kind].has(id))
      .map((id) => ({ kind, id })),
  );
  if (missing.length > 0) {
    createTransact(doc, () => {
      for (const { kind, id } of missing) {
        const action = newId(options?.randomBytes);
        creations.set(`${kind} ${id}`, action);
        const record = {
          ...cloneJson(want[kind][id]!),
          rev: {},
          deleted: { [action]: { seen: { [id]: "" }, creation: true } },
        };
        const map = new Y.Map<unknown>();
        r[kind].set(id, map);
        if (kind === "elements") writeElement(map, record as never);
        else if (kind === "stops") writeStop(map, record as never);
        else writeRoute(map, record as never);
      }
    });
    summary.made = missing.length;
  }

  const have = toSnapshot(doc);
  doc.transact(() => {
    // The title and the settings.
    if (have.title !== want.title) r.meta.set("title", want.title);
    for (const key of [...r.settings.keys()])
      if (!Object.hasOwn(want.settings, key)) r.settings.delete(key);
    for (const key of Object.keys(want.settings)) {
      if (!jsonEquals(have.settings[key], want.settings[key]))
        r.settings.set(key, cloneJson(want.settings[key]!));
    }

    // Content, record by record.
    for (const kind of KINDS) {
      for (const id of Object.keys(want[kind])) {
        const record = r[kind].get(id);
        if (!(record instanceof Y.Map)) continue;
        const before = (have[kind] as unknown as Record<string, AnyRecord>)[id] ?? {};
        const after = want[kind][id] as unknown as AnyRecord;
        if (writeContent(kind, record, after, before)) summary.changed++;
      }
    }

    // What the version shows comes back: the record's own marks go (as a
    // restore takes them away), and so do those of the containers above it
    // that the version has not deleted (it may show them, or have dissolved
    // them).
    const now = new Resolver(yLookup(doc));
    for (const kind of KINDS) {
      for (const id of Object.keys(want[kind])) {
        if (!shownInVersion(kind, id)) continue;
        const record = r[kind].get(id);
        if (!(record instanceof Y.Map)) continue;
        if (kind !== "elements") {
          const current = (have[kind] as unknown as Record<string, AnyRecord>)[id];
          const removed =
            creations.has(`${kind} ${id}`) ||
            (current !== undefined && isRemoved(id, current as never));
          if (removed && clearMarks(record)) summary.restored++;
          continue;
        }
        if (!now.isDeleted(id as ElementId)) continue;
        for (const deleter of now.deleters(id as ElementId)) {
          // A container the version has deleted too is left so (the case
          // restoreVersion's comment names); one it has only dissolved, or
          // shows, gives its members back.
          if (
            deleter.root !== id &&
            Object.hasOwn(want.elements, deleter.root) &&
            wantResolver.isDeleted(deleter.root)
          )
            continue;
          const container = r.elements.get(deleter.root);
          if (container instanceof Y.Map && clearMarks(container)) summary.restored++;
        }
      }
    }

    // What the version hides, or does not have, is removed.
    const after = new Resolver(yLookup(doc));
    const hide: ElementId[] = [];
    for (const id of r.elements.keys()) {
      const shown = Object.hasOwn(want.elements, id) && shownInVersion("elements", id);
      if (shown || after.isGone(id as ElementId) || !after.get(id as ElementId)) continue;
      // The topmost: what is inside goes with it.
      const parent = after.parentOf(id as ElementId);
      if (parent !== null && !after.isGone(parent)) {
        const parentShown =
          Object.hasOwn(want.elements, parent) && shownInVersion("elements", parent);
        if (!parentShown) continue;
      }
      hide.push(id as ElementId);
    }
    // Written here rather than by deleteElements, whose resolver does not see
    // this transaction's writes (what came back above).
    for (const id of hide) {
      const record = r.elements.get(id);
      if (!(record instanceof Y.Map)) continue;
      mapOf(record, "deleted").set(
        newId(options?.randomBytes),
        markToY(after.coverage(id)),
      );
      summary.removed++;
    }
    for (const kind of ["stops", "routes"] as const) {
      for (const id of r[kind].keys()) {
        const shown = Object.hasOwn(want[kind], id) && shownInVersion(kind, id);
        if (shown) continue;
        const record = r[kind].get(id);
        if (!(record instanceof Y.Map)) continue;
        if (isRemoved(id, { rev: revisionOf(record), deleted: marksOf(record) }))
          continue;
        if (kind === "stops") removeStop(doc, id as never, options);
        else removeRoute(doc, id as never, options);
        summary.removed++;
      }
    }
  }, options?.origin ?? ORIGIN.local);
  return summary;
}
