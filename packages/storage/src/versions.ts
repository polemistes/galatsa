// SPDX-License-Identifier: GPL-3.0-or-later

// Earlier versions of a stored document (docs/adr/0043-version-history.md):
// kept beside it in the store, never in the .galatsa file, so the file that
// is shared does not grow (R10). Assets are stored once per document
// (doc/<slot>/a/, section 4.4 of docs/adr/0006-storage.md) and never removed
// while it exists, so every version finds its images there.
//
//   doc/<slot>/v/<id>    what a version is (JSON): when, which kind, its name, size
//   doc/<slot>/vd/<id>   the version: a framed Galatsa file without assets (a checkpoint's)
//   doc/<slot>/vt/<id>   the document's picture when the version was taken
//
// A version exists once its description does: the content and the picture are
// written first, the description last (`create`), and the description goes
// first when a version is removed. Content without a description is left over
// from a write that stopped, and goes when the versions are listed.

import { toBase64, toSnapshot } from "@galatsa/core/ydoc";
import { crc32 } from "@galatsa/format";
import * as Y from "yjs";
import type { DocumentSnapshot } from "@galatsa/core";
import type { StorageBackend } from "./backend.ts";
import { frameCheckpoint, loadCheckpoint, type EncodedCheckpoint } from "./checkpoint.ts";
import { DOC_PREFIX, encodeJson, keys, randomId } from "./layout.ts";

/**
 * How a version came about: taken by the program while the user works
 * ("auto"), saved and named by the user ("named"), or taken of the document
 * as it was just before another version was restored ("restore").
 */
export type VersionKind = "auto" | "named" | "restore";

export interface VersionInfo {
  /** Sorts by time: the newest last. */
  id: string;
  /** When it was taken (milliseconds since 1970). */
  at: number;
  kind: VersionKind;
  /** The user's name for it; "" for one the program took. */
  name: string;
  /** The document's title then. */
  title: string;
  /** Bytes of its content in the store (without the picture). */
  size: number;
  /** For "restore": the version that was restored after it was taken. */
  restored: string | null;
  /**
   * What the document's Yjs state was then, in short (`documentFingerprint`):
   * to tell whether it has changed since.
   */
  fingerprint: string;
}

export const versionKeys = {
  infos: (slot: string) => `${DOC_PREFIX}${slot}/v/`,
  info: (slot: string, id: string) => `${DOC_PREFIX}${slot}/v/${id}`,
  datas: (slot: string) => `${DOC_PREFIX}${slot}/vd/`,
  data: (slot: string, id: string) => `${DOC_PREFIX}${slot}/vd/${id}`,
  picture: (slot: string, id: string) => `${DOC_PREFIX}${slot}/vt/${id}`,
};

const TIME_DIGITS = 13;

/** A new version id for the time `at`: the time first, so ids sort by time. */
export function newVersionId(at: number): string {
  const time = String(Math.max(0, Math.floor(at))).padStart(TIME_DIGITS, "0");
  return `${time}-${randomId().slice(0, 8)}`;
}

const KINDS: readonly VersionKind[] = ["auto", "named", "restore"];

function decodeInfo(id: string, bytes: Uint8Array | undefined): VersionInfo | null {
  if (!bytes) return null;
  try {
    const raw = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const kind = raw["kind"] as VersionKind;
    if (
      typeof raw["at"] !== "number" ||
      !KINDS.includes(kind) ||
      typeof raw["size"] !== "number"
    )
      return null;
    return {
      id,
      at: raw["at"],
      kind,
      name: typeof raw["name"] === "string" ? raw["name"] : "",
      title: typeof raw["title"] === "string" ? raw["title"] : "",
      size: raw["size"],
      restored: typeof raw["restored"] === "string" ? raw["restored"] : null,
      fingerprint: typeof raw["fingerprint"] === "string" ? raw["fingerprint"] : "",
    };
  } catch {
    return null;
  }
}

function lastPart(key: string): string {
  return key.slice(key.lastIndexOf("/") + 1);
}

/**
 * Content left without a description is removed only when it is this old: a
 * session in another tab may be between writing the content and the
 * description. Claude's choice, far longer than the two writes take.
 */
const ORPHAN_MS = 10 * 60_000;

/** The versions of a stored document, the newest first. */
export async function listVersions(
  backend: StorageBackend,
  slot: string,
  now: number = Date.now(),
): Promise<VersionInfo[]> {
  const ids = (await backend.list(versionKeys.infos(slot))).map(lastPart);
  const infos = await Promise.all(
    ids.map(async (id) =>
      decodeInfo(
        id,
        await backend.read(versionKeys.info(slot, id)).catch(() => undefined),
      ),
    ),
  );
  const known = new Set(ids);
  const orphans = (await backend.list(versionKeys.datas(slot)))
    .map(lastPart)
    .filter((id) => !known.has(id) && now - versionTime(id) > ORPHAN_MS);
  if (orphans.length > 0)
    await backend
      .remove(
        orphans.flatMap((id) => [
          versionKeys.data(slot, id),
          versionKeys.picture(slot, id),
        ]),
      )
      .catch(() => undefined);
  return infos
    .filter((info): info is VersionInfo => info !== null)
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/** The time in a version id. */
export function versionTime(id: string): number {
  const time = Number(id.slice(0, TIME_DIGITS));
  return Number.isFinite(time) ? time : 0;
}

export interface NewVersion {
  at: number;
  kind: VersionKind;
  name: string;
  title: string;
  restored?: string | null;
  fingerprint: string;
  /** The document's checkpoint file, and its Yjs state (kept only if the file cannot hold it). */
  encoded: EncodedCheckpoint;
  state: Uint8Array;
  session: string;
}

/**
 * Stores a version: its content, the document's picture, then its
 * description. Its description, or null if it could not be stored (then
 * nothing of it is left that counts).
 */
export async function writeVersion(
  backend: StorageBackend,
  slot: string,
  version: NewVersion,
): Promise<VersionInfo> {
  const id = newVersionId(version.at);
  const data = frameCheckpoint(
    {
      generation: 0,
      base: 0,
      session: version.session,
      includes: [],
      createdAt: version.at,
    },
    version.encoded,
    version.state,
  );
  await backend.write(versionKeys.data(slot, id), data);
  const picture = await backend.read(keys.thumbnail(slot)).catch(() => undefined);
  if (picture && picture.length > 0)
    await backend.write(versionKeys.picture(slot, id), picture).catch(() => undefined);
  const info: VersionInfo = {
    id,
    at: version.at,
    kind: version.kind,
    name: version.name,
    title: version.title,
    size: data.length,
    restored: version.restored ?? null,
    fingerprint: version.fingerprint,
  };
  const stored = {
    at: info.at,
    kind: info.kind,
    name: info.name,
    title: info.title,
    size: info.size,
    restored: info.restored,
    fingerprint: info.fingerprint,
  };
  if (!(await backend.create(versionKeys.info(slot, id), encodeJson(stored)))) {
    // A random id that is taken: nothing of ours is under it but the content.
    throw new Error("A version id was taken");
  }
  return info;
}

/** Removes versions: the description first, so what is left never counts. */
export async function removeVersions(
  backend: StorageBackend,
  slot: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await backend.remove(ids.map((id) => versionKeys.info(slot, id)));
  await backend.remove(
    ids.flatMap((id) => [versionKeys.data(slot, id), versionKeys.picture(slot, id)]),
  );
}

/** A version's document in its JSON form; null if it is gone or damaged. */
export async function readVersion(
  backend: StorageBackend,
  slot: string,
  id: string,
): Promise<DocumentSnapshot | null> {
  const bytes = await backend.read(versionKeys.data(slot, id)).catch(() => undefined);
  if (!bytes) return null;
  const loaded = await loadCheckpoint(bytes);
  if (!loaded) return null;
  try {
    return toSnapshot(loaded.doc);
  } finally {
    loaded.doc.destroy();
  }
}

/** The document's picture when the version was taken, or null. */
export async function versionPicture(
  backend: StorageBackend,
  slot: string,
  id: string,
): Promise<Uint8Array | null> {
  const bytes = await backend.read(versionKeys.picture(slot, id)).catch(() => undefined);
  return bytes !== undefined && bytes.length > 0 ? bytes : null;
}

// --- Which versions the program keeps (T23) --------------------------------

/** At most one version the program takes while the user works, this often (T23). */
export const AUTO_VERSION_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/**
 * How much room the versions the program took may have in all, per
 * document: Claude's choice. A presentation whose content without images
 * is 1 MB keeps a hundred or more such versions; the images are not counted,
 * since versions share them with the document.
 */
export const AUTO_VERSIONS_BYTES = 100 * 1024 * 1024;

/** The newest versions the program took that are always kept, whatever the room. */
const KEEP_NEWEST = 2;

/** The local calendar day of a time, as a number. */
function dayOf(at: number): number {
  const date = new Date(at);
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS,
  );
}

/**
 * The versions the program took that are to go (T23): all from the last
 * day stay; from the last thirty days the newest of each day; before that
 * the newest of each week. Then, while they take more room than the limit,
 * the oldest, but never the newest two. Named versions never go.
 */
export function versionsToRemove(
  versions: readonly VersionInfo[],
  now: number,
  limit: number = AUTO_VERSIONS_BYTES,
): string[] {
  const taken = versions
    .filter((v) => v.kind !== "named")
    .slice()
    .sort((a, b) => b.at - a.at);
  const remove = new Set<string>();
  const seen = new Set<string>();
  for (const v of taken) {
    const age = now - v.at;
    if (age < DAY_MS) continue;
    const bucket =
      age < 30 * DAY_MS ? `d${dayOf(v.at)}` : `w${Math.floor((dayOf(v.at) + 3) / 7)}`;
    // The newest in each bucket stays (they come newest first).
    if (seen.has(bucket)) remove.add(v.id);
    else seen.add(bucket);
  }
  let room = taken.filter((v) => !remove.has(v.id)).reduce((sum, v) => sum + v.size, 0);
  const kept = taken.filter((v) => !remove.has(v.id));
  for (let i = kept.length - 1; i >= KEEP_NEWEST && room > limit; i--) {
    remove.add(kept[i]!.id);
    room -= kept[i]!.size;
  }
  return [...remove];
}

/**
 * What a document's Yjs state is, in short: its state vector (what was
 * added) and a checksum of its delete set (what was taken away, which the
 * state vector does not count). Equal for equal states; a change of either
 * changes it.
 */
export function documentFingerprint(doc: Y.Doc): string {
  const added = toBase64(Y.encodeStateVector(doc));
  const removed = crc32(Y.encodeSnapshot(Y.snapshot(doc))).toString(36);
  return `${added}.${removed}`;
}
