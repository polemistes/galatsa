// SPDX-License-Identifier: GPL-3.0-or-later

// Where the layer keeps what in a backend, and the small JSON records. Section 4
// of docs/adr/0006-storage.md.
//
//   doc/<slot>/info                 the stored document's description (JSON)
//   doc/<slot>/cp/<generation>      checkpoints: the whole document (framed .galatsa)
//   doc/<slot>/j/<session>-<seq>    journal: Yjs updates since the checkpoints (framed)
//   doc/<slot>/a/<asset id>         asset bytes, by content address (a Blob in IndexedDB)
//   doc/<slot>/af/<asset id>        its size and CRC-32 (a framed JSON header; assets.ts)
//   doc/<slot>/p/<asset id>/<w>x<h>.<ext>  reduced versions of image assets (previews.ts)
//   doc/<slot>/s/<session>          one record per session that has the document open
//   doc/<slot>/thumb                a small picture of the document, for the library
//   doc/<slot>/lib                  where the library keeps it: folder, tags, template (JSON)

import { isMediaFolderName } from "@galatsa/format";

export const DOC_PREFIX = "doc/";
const GEN_DIGITS = 10;
const SEQ_DIGITS = 8;

export const keys = {
  slot: (slot: string) => `${DOC_PREFIX}${slot}/`,
  info: (slot: string) => `${DOC_PREFIX}${slot}/info`,
  checkpoints: (slot: string) => `${DOC_PREFIX}${slot}/cp/`,
  checkpoint: (slot: string, generation: number) =>
    `${DOC_PREFIX}${slot}/cp/${String(generation).padStart(GEN_DIGITS, "0")}`,
  journal: (slot: string) => `${DOC_PREFIX}${slot}/j/`,
  entry: (slot: string, session: string, seq: number) =>
    `${DOC_PREFIX}${slot}/j/${session}-${String(seq).padStart(SEQ_DIGITS, "0")}`,
  assets: (slot: string) => `${DOC_PREFIX}${slot}/a/`,
  asset: (slot: string, id: string) => `${DOC_PREFIX}${slot}/a/${id}`,
  assetFacts: (slot: string, id: string) => `${DOC_PREFIX}${slot}/af/${id}`,
  previews: (slot: string) => `${DOC_PREFIX}${slot}/p/`,
  sessions: (slot: string) => `${DOC_PREFIX}${slot}/s/`,
  session: (slot: string, id: string) => `${DOC_PREFIX}${slot}/s/${id}`,
  thumbnail: (slot: string) => `${DOC_PREFIX}${slot}/thumb`,
  library: (slot: string) => `${DOC_PREFIX}${slot}/lib`,
};

/** The generation of a checkpoint key, or NaN. */
export function generationOf(key: string): number {
  const last = key.slice(key.lastIndexOf("/") + 1);
  return /^\d+$/.test(last) ? Number(last) : Number.NaN;
}

/** What a list of keys under DOC_PREFIX says about each slot. */
export interface SlotKeys {
  slot: string;
  info: boolean;
  checkpoints: number[];
  journal: string[];
  sessions: string[];
  assets: string[];
  /** A picture of the document is stored (`doc/<slot>/thumb`). */
  thumbnail: boolean;
  /** The library keeps a record of it (`doc/<slot>/lib`). */
  library: boolean;
}

export function groupKeys(all: readonly string[]): Map<string, SlotKeys> {
  const slots = new Map<string, SlotKeys>();
  for (const key of all) {
    if (!key.startsWith(DOC_PREFIX)) continue;
    const parts = key.slice(DOC_PREFIX.length).split("/");
    const slot = parts[0]!;
    let entry = slots.get(slot);
    if (!entry) {
      entry = {
        slot,
        info: false,
        checkpoints: [],
        journal: [],
        sessions: [],
        assets: [],
        thumbnail: false,
        library: false,
      };
      slots.set(slot, entry);
    }
    if (parts.length === 2 && parts[1] === "info") entry.info = true;
    else if (parts.length === 2 && parts[1] === "thumb") entry.thumbnail = true;
    else if (parts.length === 2 && parts[1] === "lib") entry.library = true;
    else if (parts.length === 3 && parts[1] === "cp") {
      const generation = generationOf(key);
      if (Number.isFinite(generation)) entry.checkpoints.push(generation);
    } else if (parts.length === 3 && parts[1] === "j") entry.journal.push(key);
    else if (parts.length === 3 && parts[1] === "s") entry.sessions.push(parts[2]!);
    else if (parts.length === 3 && parts[1] === "a") entry.assets.push(parts[2]!);
  }
  for (const entry of slots.values()) entry.checkpoints.sort((a, b) => a - b);
  return slots;
}

/** The description of a stored document. */
export interface SlotInfo {
  title: string;
  documentId: string;
  createdAt: number;
  /** When the stored document last changed (approximately: at each checkpoint). */
  changedAt: number;
  /** The name of the file it was opened from or last saved to. */
  fileName: string | null;
  /** When it was last saved to that file. */
  savedToFileAt: number | null;
  /** When it was last handed to the browser as a download (not a save). */
  downloadedAt: number | null;
  /**
   * A session stored changes that are not in the file (`fileName`): kept by
   * every session at its checkpoints and saves, so it is exact once no
   * session runs. Without a file, it says whether the document was ever
   * changed.
   */
  unsavedToFile: boolean;
  /**
   * The SHA-256 (hex) of the file as last opened or saved, without its
   * assets' content (docs/adr/0067: the bytes the layer made, which name each
   * asset by its id), while the stored document is the same as that file
   * (`unsavedToFile` false); null otherwise or where it could not be computed.
   */
  fileHash: string | null;
  /**
   * The document has no records of any kind (nothing was ever added to it);
   * null where it is not known (described by an earlier version).
   */
  empty: boolean | null;
  /**
   * The file the user was told about, once, that a USB stick formatted as
   * FAT32 does not take it (it is 4 GiB or more, docs/adr/0067); null for none.
   */
  largeFileTold: string | null;
  /**
   * The presentation keeps its media files in a folder beside its file
   * (docs/adr/0069), of this name, as the file names it; null for one file
   * with everything in it.
   */
  media: { folder: string } | null;
}

/**
 * Where the library keeps a document (docs/adr/0044-library-part-2.md): its
 * folder, its tags and whether it is a template. Written only by the
 * library, never by a session, so a document open elsewhere cannot write
 * over it.
 */
export interface LibraryInfo {
  /** The folder's name; "" for none (the top). */
  folder: string;
  /** Tags, each once, in the order given. */
  tags: string[];
  /** A template: listed with the templates, and "New from template" copies it. */
  template: boolean;
}

export const NO_LIBRARY_INFO: LibraryInfo = { folder: "", tags: [], template: false };

/** The longest folder name or tag kept (Claude's choice: longer is not a name). */
export const LIBRARY_NAME_MAX = 100;

/** A folder name or tag as it is kept: trimmed, inner space made one, cut at LIBRARY_NAME_MAX. */
export function libraryName(text: string): string {
  return text.replace(/\s+/gu, " ").trim().slice(0, LIBRARY_NAME_MAX).trim();
}

/** Tags as they are kept: names, the empty left out, each once (ignoring case). */
export function libraryTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const name = libraryName(tag);
    const key = name.toLocaleLowerCase();
    if (name === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Reads a library record; a missing or damaged one reads as none. */
export function decodeLibraryInfo(bytes: Uint8Array | undefined): LibraryInfo {
  const raw = parseObject(bytes);
  if (!raw) return { ...NO_LIBRARY_INFO, tags: [] };
  return {
    folder: typeof raw["folder"] === "string" ? libraryName(raw["folder"]) : "",
    tags: Array.isArray(raw["tags"])
      ? libraryTags(raw["tags"].filter((t): t is string => typeof t === "string"))
      : [],
    template: raw["template"] === true,
  };
}

/** A session's record: what a later start needs to know if the session dies. */
export interface SessionRecord {
  startedAt: number;
  /** Last sign of life (only kept up to date where liveness cannot be asked). */
  heartbeatAt: number;
  /** When the session last stored a change (approximately). */
  changedAt: number | null;
  /** The session stored changes that are not in the file (if there is one). */
  unsaved: boolean;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeJson(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

function parseObject(bytes: Uint8Array | undefined): Record<string, unknown> | null {
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(decoder.decode(bytes));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const num = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const numOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** Reads an info record; a missing or damaged one reads as defaults. */
export function decodeInfo(bytes: Uint8Array | undefined): SlotInfo {
  const raw = parseObject(bytes) ?? {};
  return {
    title: str(raw["title"]),
    documentId: str(raw["documentId"]),
    createdAt: num(raw["createdAt"], 0),
    changedAt: num(raw["changedAt"], 0),
    fileName: typeof raw["fileName"] === "string" ? raw["fileName"] : null,
    savedToFileAt: numOrNull(raw["savedToFileAt"]),
    downloadedAt: numOrNull(raw["downloadedAt"]),
    unsavedToFile:
      typeof raw["unsavedToFile"] === "boolean"
        ? raw["unsavedToFile"]
        : num(raw["changedAt"], 0) > (numOrNull(raw["savedToFileAt"]) ?? 0),
    fileHash: typeof raw["fileHash"] === "string" ? raw["fileHash"] : null,
    empty: typeof raw["empty"] === "boolean" ? raw["empty"] : null,
    largeFileTold: typeof raw["largeFileTold"] === "string" ? raw["largeFileTold"] : null,
    media: mediaOf(raw["media"]),
  };
}

function mediaOf(value: unknown): { folder: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const folder = (value as Record<string, unknown>)["folder"];
  return isMediaFolderName(folder) ? { folder } : null;
}

/** The SHA-256 of some bytes, in hex; null where the platform cannot compute it. */
export async function sha256(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  try {
    const digest = new Uint8Array(
      await subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
    );
    let hex = "";
    for (const byte of digest) hex += byte.toString(16).padStart(2, "0");
    return hex;
  } catch {
    return null;
  }
}

/** Reads a session record; null if it is missing or damaged. */
export function decodeSession(bytes: Uint8Array | undefined): SessionRecord | null {
  const raw = parseObject(bytes);
  if (!raw) return null;
  return {
    startedAt: num(raw["startedAt"], 0),
    heartbeatAt: num(raw["heartbeatAt"], 0),
    changedAt: numOrNull(raw["changedAt"]),
    unsaved: raw["unsaved"] === true,
  };
}

/** A random id of 20 characters from [a-z0-9]. */
export function randomId(): string {
  const bytes = new Uint8Array(20);
  globalThis.crypto.getRandomValues(bytes);
  let id = "";
  for (const byte of bytes) id += "abcdefghijklmnopqrstuvwxyz0123456789"[byte % 36];
  return id;
}
