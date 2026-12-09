// SPDX-License-Identifier: GPL-3.0-or-later

// The storage layer's entry point: creating, opening and recovering documents.
// See docs/adr/0006-storage.md.

import type { AssetId, DocumentSnapshot } from "@galatsa/core";
import {
  independentCopy,
  initDocument,
  roots,
  setTitle,
  toSnapshot,
  trackWork,
} from "@galatsa/core/ydoc";
import {
  readGalatsaFileFrom,
  type AssetInFile,
  type AssetPreview,
  type FileWarning,
  type ReadFromResult,
} from "@galatsa/format";
import * as Y from "yjs";
import {
  checkStored,
  checkedBlob,
  copyAssetFromFile,
  encodeAssetFacts,
  storeAsset,
} from "./assets.ts";
import { storedForFile, writeDocumentFile } from "./save.ts";
import type { StorageBackend } from "./backend.ts";
import { digestBlob } from "./digest.ts";
import {
  encodeCheckpoint,
  encodeCheckpointFile,
  frameCheckpoint,
  loadCheckpoint,
  type CheckpointEncoder,
  type LoadedCheckpoint,
} from "./checkpoint.ts";
import {
  broadcastChannels,
  systemScheduler,
  webLocksLiveness,
  type ChannelFactory,
  type Liveness,
  type Scheduler,
} from "./environment.ts";
import {
  bytesFile,
  isAbort,
  memoryFile,
  openFileSource,
  type FileSource,
  type FileTarget,
  type OpenedFile,
  type Progress,
} from "./files.ts";
import { fileSkeletonHash } from "./stream.ts";
import { readPreviews, storePreviews } from "./previews.ts";
import { FRAME_KIND, decodeFrame } from "./frame.ts";
import {
  DOC_PREFIX,
  decodeInfo,
  decodeLibraryInfo,
  decodeSession,
  encodeJson,
  groupKeys,
  keys,
  libraryName,
  libraryTags,
  randomId,
  type LibraryInfo,
  type SessionRecord,
  type SlotInfo,
  type SlotKeys,
} from "./layout.ts";
import {
  autosaveProblem,
  fileNotices,
  notice,
  openProblem,
  type Notice,
} from "./notices.ts";
import {
  DEFAULT_TIMING,
  StorageSession,
  applyStored,
  dropPending,
  assetKeys,
  openChannel,
  type AutosaveTiming,
  type OpenChannel,
  type SaveResult,
  type SessionContext,
  type SessionStart,
} from "./session.ts";
import {
  addReusable,
  deleteReusable,
  findReusableAsset,
  listReusables,
  readReusable,
  renameReusable,
  reusablePicture,
  type Reusable,
  type ReusableContent,
} from "./reusables.ts";
import { readVersion, versionKeys } from "./versions.ts";

export interface StorageOptions {
  backend: StorageBackend;
  /**
   * How running sessions are told from stopped ones. Default: the Web Locks API
   * where there is one. Null: heartbeats in the session records only. Sessions
   * always write heartbeats, which count wherever the locks cannot be asked.
   */
  liveness?: Liveness | null;
  /** A channel between tabs. Default: BroadcastChannel where there is one. Null: none. */
  channels?: ChannelFactory | null;
  scheduler?: Scheduler;
  /** Builds checkpoint files; a program can pass one that runs in a worker. */
  encodeCheckpoint?: CheckpointEncoder;
  timing?: Partial<AutosaveTiming>;
  /** Name and version of the program, written into files. */
  generator?: string;
  /** Store at once when the page is hidden or left (default: true in a browser). */
  lifecycle?: boolean;
}

/** A document the store holds. */
export interface StoredDocument {
  slot: string;
  title: string;
  documentId: string;
  createdAt: number;
  /** When it last changed, as far as the store knows. */
  changedAt: number;
  /** The file it was opened from, last saved to or last downloaded as. */
  fileName: string | null;
  /** When it was last saved to that file (a download does not count). */
  savedToFileAt: number | null;
  /** When it was last handed to the browser as a download. */
  downloadedAt: number | null;
  /** A running session has it open (in this or another tab), or it cannot be told. */
  open: boolean;
  /** A session stored changes that are not saved to its file. */
  unsaved: boolean;
  /**
   * It has changes not saved to its file (`fileName`): `unsaved`, or a
   * session that closed with such changes. False for a document without a
   * file.
   */
  unsavedToFile: boolean;
  /** A picture of it is stored (`thumbnail`). */
  thumbnail: boolean;
  /** Its folder in the library; "" for none. */
  folder: string;
  /** Its tags in the library. */
  tags: string[];
  /** A template (docs/adr/0044-library-part-2.md). */
  template: boolean;
}

/**
 * The stored presentations as the library (the start page) sees them: listed
 * without opening them, and renamed, duplicated and deleted. `DocumentStorage`
 * is one, over any backend (the browser's store, a folder on the desktop);
 * a library kept in step with a server can be another.
 */
export interface PresentationLibrary {
  /** Every stored presentation, most recently changed first. Reads only descriptions. */
  list(): Promise<StoredDocument[]>;
  /** The stored picture of a presentation, or null. */
  thumbnail(slot: string): Promise<Uint8Array | null>;
  /** Gives a presentation a new title. False if it could not be done. */
  rename(slot: string, title: string): Promise<boolean>;
  /**
   * A new presentation with the same content, independent of the original
   * also for merging (a new document id and a new merge identity), with its
   * own copy of the assets and the picture. Its slot, or null if it failed.
   */
  duplicate(slot: string, init?: { title?: string }): Promise<string | null>;
  /** Deletes a presentation; false (nothing deleted) while it is open anywhere. */
  deleteDocument(slot: string): Promise<boolean>;
  /**
   * Removes stored presentations nothing was ever added to (no title, no
   * file, no content, not open). Returns their slots.
   */
  tidy(): Promise<string[]>;
  /** Puts a presentation in a folder ("" for none), gives it tags, or makes it a template or not. */
  setLibraryInfo(slot: string, change: Partial<LibraryInfo>): Promise<boolean>;
  /** A template made of a presentation: a copy, marked as a template. Its slot, or null. */
  saveAsTemplate(slot: string, init?: { title?: string }): Promise<string | null>;
  /** A new presentation from a template: an independent copy, not a template. Its slot, or null. */
  newFromTemplate(slot: string, init?: { title?: string }): Promise<string | null>;
}

/** Work a session left behind when its program stopped without closing it. */
export interface RecoveryOffer extends StoredDocument {
  /** The sessions that stopped. */
  stoppedSessions: string[];
}

export type OpenResult =
  | { ok: true; session: StorageSession; notices: Notice[] }
  | {
      ok: false;
      problem: Notice;
      /** Copies the store kept of a file with the same name, newest first. */
      lastGood: StoredDocument[];
    };

/** What `discardChanges` did. */
export type DiscardResult =
  /** The file is open (`session`), and the stored copy with its changes is gone. */
  | { ok: true; session: StorageSession; notices: Notice[] }
  /**
   * Nothing was discarded: the document was never saved to a file ("no-file",
   * discarding would delete it), or a running session has it open, or that
   * cannot be told ("open").
   */
  | { ok: false; reason: "no-file" | "open" }
  /** Nothing was discarded: the file could not be opened (`problem` says why). */
  | { ok: false; reason: "file-failed"; problem: Notice };

/** An asset of a file being opened: where it is in the file. */
interface IncomingAsset {
  readonly file: OpenedFile;
  readonly at: AssetInFile;
}

/**
 * An asset of a copy made in the store (a version, a template): the key of
 * the copy it comes from, which the backend copies itself (`copyKey`).
 */
interface StoredAsset {
  readonly storedAt: string;
}

interface Loaded {
  doc: Y.Doc;
  checkpoint: LoadedCheckpoint;
  absorbed: Set<string>;
  skipped: Set<string>;
  info: SlotInfo;
  notices: Notice[];
  damaged: boolean;
}

interface Survey {
  document: StoredDocument;
  info: SlotInfo;
  keys: SlotKeys;
  sessions: { id: string; record: SessionRecord | null; alive: boolean }[];
}

/**
 * The storage layer. One per program; it opens any number of documents.
 *
 * - `create` starts a new document, `openFile` opens a file the user chose,
 *   `open` opens a document the store holds.
 * - At start, `recoverable` lists work that sessions left behind when their
 *   program stopped; `open` restores it, `dismiss` stops offering it,
 *   `discardChanges` drops it (only for a document that has a file), and
 *   `deleteDocument` removes a stored document altogether.
 * - When a file cannot be opened, the result says why and lists the copies the
 *   store kept of a file with that name (`lastGood`).
 *
 * Nothing here fails because the store is full or gone: documents open with a
 * notice saying so, and saving to a file still works.
 */
export class DocumentStorage implements PresentationLibrary {
  readonly backend: StorageBackend;
  #ctx: SessionContext;

  constructor(options: StorageOptions) {
    this.backend = options.backend;
    const hasDocument =
      typeof (globalThis as { document?: unknown }).document !== "undefined";
    this.#ctx = {
      backend: options.backend,
      liveness: options.liveness === undefined ? webLocksLiveness() : options.liveness,
      channels: options.channels === undefined ? broadcastChannels() : options.channels,
      scheduler: options.scheduler ?? systemScheduler,
      encoder: options.encodeCheckpoint ?? encodeCheckpoint,
      timing: { ...DEFAULT_TIMING, ...options.timing },
      generator: options.generator ?? "Galatsa",
      lifecycle: options.lifecycle ?? hasDocument,
    };
  }

  /**
   * Starts a new, empty document. If the store cannot take it, the session's
   * status says so, and the store is tried again.
   */
  async create(init: { title?: string } = {}): Promise<StorageSession> {
    const doc = new Y.Doc();
    initDocument(doc, init.title === undefined ? {} : { title: init.title });
    const slot = await this.#newSlot(doc, null, new Map(), new Map());
    if ("problem" in slot)
      throw new Error("A new document without assets has no copying to fail");
    return this.#start(slot.start);
  }

  /**
   * Opens a Galatsa file's bytes as a new stored document (a file made in
   * memory; `openFile` is how the user's files are opened). If the file
   * cannot be opened, the result says why and offers the copies kept of a
   * file with the same name.
   */
  async importFile(bytes: Uint8Array, from: { name?: string } = {}): Promise<OpenResult> {
    return this.#openFrom(bytesFile(bytes), from.name ?? null, {});
  }

  /**
   * Opens a file the user chose as a new stored document, reading it a piece
   * at a time (docs/adr/0067-saving-and-opening-in-pieces.md): the
   * directory and the document first, then each asset copied into the store
   * and the copy checked against its id, and only then the stored document
   * written, so that none is ever without the assets its file had (an
   * opening that is stopped or fails leaves nothing). `control` reports the
   * bytes copied and checked, and stops it ("open-cancelled"). If the file
   * cannot be opened, the result says why and offers the copies kept of a
   * file with the same name.
   */
  async openFile(source: FileSource, control: Progress = {}): Promise<OpenResult> {
    let file: OpenedFile;
    try {
      file = await openFileSource(source);
    } catch (error) {
      return {
        ok: false,
        problem: notice("file-unreadable", { name: source.name }, error),
        lastGood: await this.#lastGood(source.name),
      };
    }
    return this.#openFrom(file, source.name, control, source);
  }

  async #openFrom(
    file: OpenedFile,
    name: string | null,
    control: Progress,
    source?: FileSource,
  ): Promise<OpenResult> {
    let read: ReadFromResult;
    try {
      read = await readGalatsaFileFrom(file);
    } catch (error) {
      return {
        ok: false,
        problem: openProblem(error, name ?? ""),
        lastGood: await this.#lastGood(name),
      };
    }
    // The same file opened again, and its stored copy not changed since: that
    // copy opens, rather than a second one of the same presentation. Only for
    // a file that read without a word, so nothing it says is lost. The file
    // is told by everything but its assets' content, which the directory
    // names by their ids (docs/adr/0067).
    const ranges: { offset: number; size: number }[] = [];
    for (const at of read.assets.values()) if (at.kind === "range") ranges.push(at);
    const fileHash =
      name === null ? null : await fileSkeletonHash(file, ranges).catch(() => null);
    if (name !== null && fileHash !== null && read.warnings.length === 0) {
      const same = await this.#identicalCopy(name, fileHash).catch(() => null);
      // Only if that copy has every asset the file has, at its size: one
      // lost since (a damaged copy removed) is opened from the file anew.
      if (
        same !== null &&
        (await this.#hasAssets(same, read.assets).catch(() => false))
      ) {
        const reopened = await this.open(same);
        if (reopened.ok) {
          read.doc.destroy();
          await this.#useFolder(reopened.session, read.external, source);
          return reopened;
        }
      }
    }
    const assets = new Map<AssetId, IncomingAsset>();
    for (const [id, at] of read.assets) assets.set(id, { file, at });
    const warnings: FileWarning[] = [...read.warnings];
    const made = await this.#newSlot(read.doc, name, assets, read.previews, fileHash, {
      control,
      media: read.external,
      damaged: (id) =>
        warnings.push({
          code: "asset-damaged",
          // i18n-ignore: for developers; users see the notice (fileNotices)
          message: `The asset ${id} is damaged.`,
        }),
    });
    if ("problem" in made) {
      read.doc.destroy();
      return {
        ok: false,
        problem: made.problem,
        lastGood:
          made.problem.code === "open-cancelled" ? [] : await this.#lastGood(name),
      };
    }
    const session = await this.#start(made.start);
    await this.#useFolder(session, read.external, source);
    const notices = fileNotices(warnings);
    if (session.status.problem) notices.push(session.status.problem);
    return { ok: true, session, notices };
  }

  /**
   * Gives a session opened from a file the way to the media folder the file
   * names, beside it (docs/adr/0069), where the source has one; only the
   * folder's files and their sizes are looked at. Without one, the session
   * says what it misses and the user can point the folder out.
   */
  async #useFolder(
    session: StorageSession,
    external: { folder: string } | null,
    source: FileSource | undefined,
  ): Promise<void> {
    if (external === null) return;
    const folder =
      (await source?.mediaFolder?.(external.folder).catch((): null => null)) ?? null;
    await session.useMediaFolder(folder).catch(() => {});
  }

  /**
   * Opens a stored document: the newest checkpoint that reads, and every change
   * journaled since. Restores recovered work, and stops offering it. Works
   * while the store cannot be written to (the result has a notice about it).
   */
  async open(slot: string): Promise<OpenResult> {
    // Listen to other tabs before reading, so that no entry stored meanwhile
    // is missed.
    const channel = openChannel(this.#ctx.channels, this.backend, slot);
    let loaded: Loaded | Notice;
    try {
      loaded = await this.#load(slot);
    } catch (error) {
      channel?.channel.close();
      return {
        ok: false,
        problem: notice("storage-unavailable", undefined, error),
        lastGood: [],
      };
    }
    if (!("doc" in loaded)) {
      channel?.channel.close();
      return { ok: false, problem: loaded, lastGood: [] };
    }
    const stopped = await this.#stoppedSessions(slot).catch(() => []);
    const info = loaded.info;
    const unsavedToFile =
      stopped.some((s) => s.record?.unsaved) ||
      (info.fileName !== null && (info.savedToFileAt === null || info.unsavedToFile));
    const session = await this.#start({
      slot,
      doc: loaded.doc,
      generation: loaded.checkpoint.header.generation,
      baseIncludes: loaded.checkpoint.header.includes,
      absorbed: loaded.absorbed,
      skipped: loaded.skipped,
      info,
      unsavedToFile,
      needsCheckpoint: loaded.damaged,
      channel,
    });
    if (stopped.length > 0) {
      await this.backend
        .remove(stopped.map((s) => keys.session(slot, s.id)))
        .catch(() => {});
    }
    if (loaded.damaged) await session.checkpoint().catch(() => {});
    const notices = [...loaded.notices];
    if (session.status.problem) notices.push(session.status.problem);
    return { ok: true, session, notices };
  }

  /** Every document the store holds, most recently changed first. */
  async list(): Promise<StoredDocument[]> {
    return (await this.#survey()).map((entry) => entry.document);
  }

  /**
   * Documents whose sessions stopped without closing and had changes not saved
   * to a file, most recent first. Records of stopped sessions without such
   * changes are cleared. A session that cannot be told stopped is not offered.
   */
  async recoverable(): Promise<RecoveryOffer[]> {
    await this.#removeUnfinished().catch(() => undefined);
    const offers: RecoveryOffer[] = [];
    for (const entry of await this.#survey()) {
      const stopped = entry.sessions.filter((s) => !s.alive);
      const unsaved = stopped.filter((s) => s.record?.unsaved);
      const quiet = stopped.filter((s) => s.record && !s.record.unsaved);
      if (quiet.length > 0) {
        await this.backend
          .remove(quiet.map((s) => keys.session(entry.document.slot, s.id)))
          .catch(() => {});
      }
      if (unsaved.length > 0) {
        offers.push({ ...entry.document, stoppedSessions: unsaved.map((s) => s.id) });
      }
    }
    return offers;
  }

  /**
   * Stops offering a document for recovery, for good. The document stays in the
   * store, with the recovered work, and is listed by `list()`.
   */
  async dismiss(slot: string): Promise<void> {
    const stopped = await this.#stoppedSessions(slot);
    // The records are the only place that may say the document has changes not
    // in its file (when it stopped before its first checkpoint): keep that in
    // its description, so it does not open as saved.
    const changedAt = Math.max(
      0,
      ...stopped.map((s) => (s.record?.unsaved ? (s.record.changedAt ?? 0) : 0)),
    );
    const unsaved = stopped.some((s) => s.record?.unsaved);
    const info = decodeInfo(await this.backend.read(keys.info(slot)));
    if (changedAt > info.changedAt || (unsaved && !info.unsavedToFile)) {
      await this.backend.write(
        keys.info(slot),
        encodeJson({
          ...info,
          changedAt: Math.max(changedAt, info.changedAt),
          unsavedToFile: info.unsavedToFile || unsaved,
          fileHash: unsaved ? null : info.fileHash,
        }),
      );
    }
    await this.backend.remove(stopped.map((s) => keys.session(slot, s.id)));
  }

  /**
   * Drops the changes a document has that are not in its file: opens the file
   * (`file`, the one the document was last saved to) as a new stored document,
   * and only if that worked removes the old stored copy. Only for a document
   * that has been saved to a file (`savedToFileAt`); for one that never was this
   * would delete the whole presentation, so it does nothing and says "no-file"
   * (`deleteDocument` is the way, after the user has been told). Does nothing
   * while a running session has the document open.
   */
  async discardChanges(slot: string, file: FileSource): Promise<DiscardResult> {
    const info = decodeInfo(await this.backend.read(keys.info(slot)));
    if (info.fileName === null || info.savedToFileAt === null) {
      return { ok: false, reason: "no-file" };
    }
    if (await this.#isOpen(slot)) return { ok: false, reason: "open" };
    // The file first: the stored copies go only once it has opened.
    const reopened = await this.openFile(file);
    if (!reopened.ok)
      return { ok: false, reason: "file-failed", problem: reopened.problem };
    // If a session opened the old copy meanwhile, it stays (nothing is lost).
    await this.#removeSlot(slot).catch(() => false);
    return { ok: true, session: reopened.session, notices: reopened.notices };
  }

  /**
   * Deletes a stored document and everything kept of it, including every copy
   * of a presentation that was never saved to a file. Returns false (and
   * deletes nothing) while a running session has it open, or while that cannot
   * be told.
   */
  async deleteDocument(slot: string): Promise<boolean> {
    return this.#removeSlot(slot);
  }

  /** The stored picture of a document (`StorageSession.putThumbnail`), or null. */
  async thumbnail(slot: string): Promise<Uint8Array | null> {
    const bytes = await this.backend.read(keys.thumbnail(slot));
    return bytes !== undefined && bytes.length > 0 ? bytes : null;
  }

  /**
   * Gives a stored document a new title: opens it, changes the title as an
   * edit (so it is stored, and reaches a tab that has it open, as any edit
   * does), and closes it. False if it could not be opened, or the change
   * could not be stored.
   */
  async rename(slot: string, title: string): Promise<boolean> {
    const opened = await this.open(slot);
    if (!opened.ok) return false;
    const session = opened.session;
    try {
      setTitle(session.doc, title);
    } catch {
      await session.close({ evenIfUnstored: true }).catch(() => undefined);
      return false;
    }
    const closed = await session.close().catch(() => null);
    if (closed?.ok === true) return true;
    // The store did not take it; the session record stays, and the change is
    // offered at the next start, as after a crash.
    await session.close({ evenIfUnstored: true }).catch(() => undefined);
    return false;
  }

  /**
   * A new stored document with the content of another, independent of it:
   * a new document id and a new merge identity (ADR 0001, section 9.3), so
   * the two never merge; its own copy of every asset and reduced version,
   * and of the picture. Not opened. Its slot, or null if the original cannot
   * be read or the copy could not be stored.
   */
  async duplicate(slot: string, init: { title?: string } = {}): Promise<string | null> {
    const loaded = await this.#load(slot);
    if (!("doc" in loaded)) return null;
    let snapshot: DocumentSnapshot;
    try {
      snapshot = toSnapshot(loaded.doc);
    } catch {
      return null;
    } finally {
      loaded.doc.destroy();
    }
    return this.#copyOf(slot, snapshot, init, keys.thumbnail(slot));
  }

  /**
   * A new stored document with the content of an earlier version of another
   * (docs/adr/0043-version-history.md), independent of both, as `duplicate`
   * makes; its picture is the version's. Not opened. Its slot, or null.
   */
  async copyVersion(
    slot: string,
    version: string,
    init: { title?: string } = {},
  ): Promise<string | null> {
    const snapshot = await readVersion(this.backend, slot, version);
    if (!snapshot) return null;
    return this.#copyOf(slot, snapshot, init, versionKeys.picture(slot, version));
  }

  /** Stores a copy of `snapshot` with the assets of `slot`, as a new document. */
  async #copyOf(
    slot: string,
    snapshot: DocumentSnapshot,
    init: { title?: string },
    pictureKey: string,
  ): Promise<string | null> {
    let copy: Y.Doc;
    try {
      copy = independentCopy(
        init.title === undefined ? snapshot : { ...snapshot, title: init.title },
      );
    } catch {
      return null;
    }
    try {
      const assets = new Map<AssetId, Blob | StoredAsset>();
      const previews = new Map<AssetId, AssetPreview[]>();
      for (const id of Object.keys(snapshot.assets) as AssetId[]) {
        if (this.backend.copyKey !== undefined) {
          // The app copies it from file to file; the page never holds it.
          assets.set(id, { storedAt: keys.asset(slot, id) });
        } else {
          const blob = await this.backend
            .readBlob(keys.asset(slot, id))
            .catch(() => undefined);
          if (blob) assets.set(id, blob);
        }
        const list = await readPreviews(this.backend, slot, id).catch(() => []);
        if (list.length > 0) previews.set(id, list);
      }
      const made = await this.#newSlot(copy, null, assets, previews, null);
      if ("problem" in made) return null;
      const to = made.start.slot;
      made.start.opening?.();
      if (made.start.generation === 0 || (made.start.assets?.size ?? 0) > 0) {
        await this.backend.remove(await this.backend.list(keys.slot(to))).catch(() => {});
        return null;
      }
      const picture = await this.backend.read(pictureKey).catch(() => undefined);
      if (picture) await this.backend.write(keys.thumbnail(to), picture).catch(() => {});
      return to;
    } finally {
      copy.destroy();
    }
  }

  async setLibraryInfo(slot: string, change: Partial<LibraryInfo>): Promise<boolean> {
    try {
      if ((await this.backend.list(keys.checkpoints(slot))).length === 0) return false;
      const now = decodeLibraryInfo(
        await this.backend.read(keys.library(slot)).catch(() => undefined),
      );
      const next: LibraryInfo = {
        folder: change.folder !== undefined ? libraryName(change.folder) : now.folder,
        tags: change.tags !== undefined ? libraryTags(change.tags) : now.tags,
        template: change.template ?? now.template,
      };
      await this.backend.write(keys.library(slot), encodeJson(next));
      return true;
    } catch {
      return false;
    }
  }

  async saveAsTemplate(
    slot: string,
    init: { title?: string } = {},
  ): Promise<string | null> {
    const to = await this.duplicate(slot, init);
    if (to === null) return null;
    if (await this.setLibraryInfo(to, { template: true })) return to;
    await this.#removeSlot(to).catch(() => false);
    return null;
  }

  async newFromTemplate(
    slot: string,
    init: { title?: string } = {},
  ): Promise<string | null> {
    return this.duplicate(slot, init);
  }

  /**
   * Removes the stored documents nothing was ever added to: no title, no
   * file (opened, saved or downloaded), no records of any kind (elements,
   * slides, paths, assets; also none removed since), and no session with it
   * open or left behind. Such a document is what the program makes when it
   * starts or when the user asks for a new one, and leaves unused. Returns
   * the slots removed.
   */
  async tidy(): Promise<string[]> {
    const removed: string[] = [];
    for (const entry of await this.#survey()) {
      const { info, document } = entry;
      if (
        entry.sessions.length > 0 ||
        entry.document.template ||
        entry.document.folder !== "" ||
        entry.document.tags.length > 0 ||
        info.title.trim() !== "" ||
        info.fileName !== null ||
        info.downloadedAt !== null ||
        info.empty === false
      )
        continue;
      if (info.empty === null) {
        // Described before the program noted emptiness: only one never
        // changed is looked into, and that is small.
        if (info.changedAt !== info.createdAt || entry.keys.journal.length > 0) continue;
      }
      // The description alone is not trusted: it is written after a
      // checkpoint, and a session may close with its work only in the journal
      // when that checkpoint failed. What the document holds decides. A
      // document is looked into once; an empty one then goes.
      if (!(await this.#isEmpty(document.slot).catch(() => false))) continue;
      if (await this.#removeSlot(document.slot).catch(() => false))
        removed.push(document.slot);
    }
    return removed;
  }

  /**
   * Writes a stored document, with its assets, as a Galatsa file to a target,
   * the way a session saves (docs/adr/0067): a piece at a time, checked. To
   * save a kept copy somewhere else. Null if the stored document cannot be
   * read. The stored document is not changed, nor its description.
   */
  async exportFileTo(
    slot: string,
    target: FileTarget,
    control: Progress = {},
  ): Promise<SaveResult | null> {
    const loaded = await this.#load(slot).catch(() => null);
    if (loaded === null || !("doc" in loaded)) return null;
    const backend = this.backend;
    try {
      const written = await writeDocumentFile(
        loaded.doc,
        target,
        {
          get: (id, check) =>
            storedForFile(backend, assetKeys(slot, id), id, check).catch((error) => {
              if (isAbort(error)) throw error;
              return undefined;
            }),
          damaged: async (id) => {
            const checked = await checkStored(backend, assetKeys(slot, id), id);
            return checked === "damaged" || checked === "missing";
          },
          previews: (id) => readPreviews(backend, slot, id),
        },
        { ...control, generator: this.#ctx.generator },
      );
      return written.ok ? { ok: true, notices: written.notices } : written;
    } finally {
      loaded.doc.destroy();
    }
  }

  /**
   * The stored document as a Galatsa file's bytes, with its assets (through
   * `exportFileTo` and a file in memory): for small documents and tests.
   * Throws a FileFormatError if it cannot be written, and returns null if it
   * cannot be read.
   */
  async exportFile(slot: string): Promise<Uint8Array | null> {
    const file = memoryFile("export.galatsa");
    const result = await this.exportFileTo(slot, file);
    if (result === null) return null;
    if (!result.ok) {
      const cause = result.problem.cause;
      throw cause instanceof Error ? cause : new Error(result.problem.code);
    }
    return file.bytes;
  }

  /**
   * A handle to an asset, and its reduced versions, from any stored document
   * that has a copy checked against the id, other than `except`; null if
   * none has. For pasting between documents of the program: the clipboard
   * carries an asset's description, not its content.
   */
  async findAsset(
    id: AssetId,
    except?: string,
  ): Promise<{ blob: Blob; previews: AssetPreview[] } | null> {
    const suffix = `/a/${id}`;
    for (const key of await this.backend.list(DOC_PREFIX)) {
      if (!key.endsWith(suffix)) continue;
      const slot = key.slice(DOC_PREFIX.length, key.length - suffix.length);
      if (slot === except || slot.includes("/")) continue;
      const blob = await checkedBlob(this.backend, assetKeys(slot, id), id).catch(
        () => undefined,
      );
      if (blob === undefined) continue;
      const previews = await readPreviews(this.backend, slot, id).catch(() => []);
      return { blob, previews };
    }
    // A reusable's images (docs/adr/0044-library-part-2.md).
    const blob = await findReusableAsset(this.backend, id).catch(() => undefined);
    return blob !== undefined ? { blob, previews: [] } : null;
  }

  /**
   * A stored document's content (its JSON form), read without opening it:
   * no session, nothing written. Null if it cannot be read. For taking
   * frames and elements from another presentation (docs/adr/0044).
   */
  async readDocument(slot: string): Promise<DocumentSnapshot | null> {
    const loaded = await this.#load(slot);
    if (!("doc" in loaded)) return null;
    try {
      return toSnapshot(loaded.doc);
    } catch {
      return null;
    } finally {
      loaded.doc.destroy();
    }
  }

  // --- Reusables (docs/adr/0044-library-part-2.md) -------------------------

  /** The reusables, the newest first. */
  reusables(): Promise<Reusable[]> {
    return listReusables(this.backend);
  }

  /** Keeps elements and frames as a reusable, with the content of their images. */
  async addReusable(input: {
    name: string;
    fragment: unknown;
    assets: ReadonlyMap<AssetId, Blob>;
    picture: Uint8Array | null;
  }): Promise<Reusable | null> {
    try {
      return await addReusable(this.backend, {
        ...input,
        now: this.#ctx.scheduler.now(),
      });
    } catch {
      return null;
    }
  }

  readReusable(id: string): Promise<ReusableContent | null> {
    return readReusable(this.backend, id);
  }

  reusablePicture(id: string): Promise<Uint8Array | null> {
    return reusablePicture(this.backend, id);
  }

  renameReusable(id: string, name: string): Promise<boolean> {
    return renameReusable(this.backend, id, name).catch(() => false);
  }

  async deleteReusable(id: string): Promise<boolean> {
    try {
      await deleteReusable(this.backend, id);
      return true;
    } catch {
      return false;
    }
  }

  // --- Internals ------------------------------------------------------------

  /**
   * Writes a new slot: its assets, its description and two checkpoints, so that
   * a last good copy exists from the start. Never fails because of the store
   * for assets given as Blobs; whatever could not be written is written later
   * by the session. Assets from a file being opened (`{ file, at }`) must all
   * be taken: if the store fails with one, or the work is stopped, everything
   * written of the slot is removed and the problem is the result (rule 3 of
   * docs/adr/0067: no stored document without the assets its file had).
   *
   * While assets are copied, the slot has a record of a session of its own
   * that is running (a lock or heartbeats), so that a start meanwhile does
   * not take it for one left behind; a slot left without checkpoints by a
   * program that stopped is removed at the next start (`recoverable`).
   */
  async #newSlot(
    doc: Y.Doc,
    fileName: string | null,
    assets: ReadonlyMap<AssetId, Blob | IncomingAsset | StoredAsset>,
    previews: ReadonlyMap<AssetId, readonly AssetPreview[]>,
    fileHash: string | null = null,
    options: {
      control?: Progress;
      damaged?: (id: AssetId) => void;
      /** The file keeps media in a folder beside it (docs/adr/0069). */
      media?: { folder: string } | null;
    } = {},
  ): Promise<{ start: SessionStart } | { problem: Notice }> {
    trackWork(doc);
    const slot = randomId();
    const now = this.#ctx.scheduler.now();
    const meta = roots(doc).meta;
    const info: SlotInfo = {
      title: String(meta.get("title") ?? ""),
      documentId: String(meta.get("id") ?? ""),
      createdAt: now,
      changedAt: now,
      fileName,
      savedToFileAt: fileName === null ? null : now,
      downloadedAt: null,
      unsavedToFile: false,
      fileHash,
      empty: isEmptyDoc(doc),
      largeFileTold: null,
      media: options.media ?? null,
    };
    let problem: Notice | null = null;
    // What the store does not take is kept, as the Blob it came as, by the
    // session, which writes it later.
    const unstored = new Map<AssetId, Blob>();
    const opening = assets.size > 0 ? await this.#markOpening(slot) : null;
    try {
      const control = options.control ?? {};
      let total = 0;
      for (const asset of assets.values())
        if (!(asset instanceof Blob) && !("storedAt" in asset))
          total +=
            2 * (asset.at.kind === "range" ? asset.at.size : asset.at.bytes.length);
      let done = 0;
      const report = (bytes: number): void => {
        done += bytes;
        control.progress?.(Math.min(done, total), total);
      };
      for (const [id, asset] of assets) {
        let content: Blob | IncomingAsset | undefined = asset as Blob | IncomingAsset;
        if ("storedAt" in asset) {
          const to = assetKeys(slot, id);
          const copied = await this.backend.copyKey!(asset.storedAt, to.asset, id).catch(
            () => "failed" as const,
          );
          // A copy that is gone or damaged is left out, as below.
          if (copied === "missing" || copied === "damaged") continue;
          if (copied === "exists") {
            if ((await checkStored(this.backend, to, id)) !== "damaged") continue;
          } else if (copied !== "failed") {
            await this.backend.write(
              to.facts,
              encodeAssetFacts({ size: copied.size, crc32: copied.crc32 }),
            );
            continue;
          }
          // The copy failed: through a handle, which the session keeps if
          // the store does not take it.
          content = await this.backend.readBlob(asset.storedAt).catch(() => undefined);
          if (content === undefined) continue;
        }
        if (!(content instanceof Blob)) {
          const asset = content;
          const before = done;
          const copied = await copyAssetFromFile(
            this.backend,
            assetKeys(slot, id),
            id,
            asset.file,
            asset.at,
            { progress: report, ...(control.signal ? { signal: control.signal } : {}) },
          );
          if (copied === "damaged") options.damaged?.(id);
          const size = asset.at.kind === "range" ? asset.at.size : asset.at.bytes.length;
          done = before;
          report(2 * size);
          continue;
        }
        const blob = content;
        const digest = await digestBlob(blob).catch(() => null);
        // A copy that does not read, or not as its id (damaged), is left out.
        if (digest === null || digest.id !== id) continue;
        try {
          await storeAsset(this.backend, assetKeys(slot, id), blob, digest);
        } catch (error) {
          unstored.set(id, blob);
          problem ??= autosaveProblem(error);
        }
      }
      control.signal?.throwIfAborted();
    } catch (error) {
      // An opening that was stopped, or whose assets the store did not take:
      // nothing of it stays.
      try {
        await this.backend.remove(await this.backend.list(keys.slot(slot)));
      } catch {
        // A store that fails: the next start removes it (`recoverable`).
      }
      opening?.release();
      if (isAbort(error))
        return { problem: notice("open-cancelled", { name: fileName ?? "" }) };
      return {
        problem: notice(
          autosaveProblem(error).code === "storage-full"
            ? "open-storage-full"
            : "open-storage-failed",
          { name: fileName ?? "" },
          error,
        ),
      };
    }
    // Previews are a cache: one that cannot be stored now is stored later.
    const unstoredPreviews = new Set<AssetId>();
    for (const [id, list] of previews) {
      try {
        await storePreviews(this.backend, slot, id, list);
      } catch {
        unstoredPreviews.add(id);
      }
    }
    await this.backend.write(keys.info(slot), encodeJson(info)).catch(() => {});
    // The first checkpoints are built here, on this thread: a worker that does
    // not answer must not keep a document from opening.
    const state = Y.encodeStateAsUpdate(doc);
    const encoded = encodeCheckpointFile(state, this.#ctx.generator);
    let generation = 0;
    try {
      for (const g of [1, 2]) {
        const header = {
          generation: g,
          base: g - 1,
          session: "",
          includes: [],
          createdAt: now,
        };
        await this.backend.create(
          keys.checkpoint(slot, g),
          frameCheckpoint(header, encoded, state),
        );
        generation = g;
      }
    } catch (error) {
      problem ??= autosaveProblem(error);
    }
    return {
      start: {
        slot,
        doc,
        generation,
        baseIncludes: [],
        absorbed: new Set(),
        info,
        unsavedToFile: false,
        needsCheckpoint: generation < 2,
        assets: unstored,
        previews,
        unstoredPreviews,
        problem,
        ...(opening ? { opening: opening.release } : {}),
      },
    };
  }

  /**
   * Marks a slot being made as running: a session record of its own, held
   * by the liveness (a lock) and kept alive by heartbeats while it is made.
   * `release` removes it.
   */
  async #markOpening(slot: string): Promise<{ release: () => void }> {
    const id = randomId();
    let unhold: () => void = () => {};
    try {
      unhold = (await this.#ctx.liveness?.hold(id)) ?? (() => {});
    } catch {
      // Heartbeats tell instead.
    }
    const key = keys.session(slot, id);
    const scheduler = this.#ctx.scheduler;
    const record = (): Uint8Array =>
      encodeJson({
        startedAt: now,
        heartbeatAt: scheduler.now(),
        changedAt: null,
        unsaved: false,
      } satisfies SessionRecord);
    const now = scheduler.now();
    await this.backend.write(key, record()).catch(() => undefined);
    let timer: unknown = null;
    let released = false;
    const beat = (): void => {
      timer = scheduler.setTimeout(() => {
        if (released) return;
        void this.backend.write(key, record()).catch(() => undefined);
        beat();
      }, this.#ctx.timing.heartbeatInterval);
    };
    beat();
    return {
      release: () => {
        if (released) return;
        released = true;
        if (timer !== null) scheduler.clearTimeout(timer);
        unhold();
        void this.backend.remove([key]).catch(() => undefined);
      },
    };
  }

  async #start(
    start: SessionStart & { channel?: OpenChannel | null },
  ): Promise<StorageSession> {
    // Every change must be recorded as work from the first one (ADR 0001,
    // section 5.5). Loading attached it already; this makes sure.
    trackWork(start.doc);
    const session = new StorageSession(this.#ctx, start, randomId());
    await session.start();
    // The session's own record is there now: the one of the slot being
    // made can go.
    start.opening?.();
    return session;
  }

  async #load(slot: string): Promise<Loaded | Notice> {
    const backend = this.backend;
    const grouped = groupKeys(await backend.list(keys.slot(slot))).get(slot);
    if (!grouped || grouped.checkpoints.length === 0) return notice("stored-missing");
    const info = decodeInfo(await backend.read(keys.info(slot)));
    let checkpoint: LoadedCheckpoint | null = null;
    let rebuilt: LoadedCheckpoint | null = null;
    let damaged = 0;
    for (let i = grouped.checkpoints.length - 1; i >= 0; i--) {
      const bytes = await backend.read(keys.checkpoint(slot, grouped.checkpoints[i]!));
      const loaded = bytes ? await loadCheckpoint(bytes) : null;
      if (loaded?.mergeIdentityKept) {
        checkpoint = loaded;
        break;
      }
      damaged++;
      if (loaded && !rebuilt) rebuilt = loaded;
      else loaded?.doc.destroy();
    }
    const notices: Notice[] = [];
    if (!checkpoint) {
      if (!rebuilt)
        return notice("stored-damaged", { name: info.fileName ?? info.title });
      // Only a checkpoint whose Yjs state was unusable: the journal cannot be
      // applied to it.
      notices.push(notice("restored-previous-copy"));
      if (grouped.journal.length > 0) {
        notices.push(notice("changes-lost", { count: grouped.journal.length }));
      }
      notices.push(...fileNotices(rebuilt.warnings));
      return {
        doc: rebuilt.doc,
        checkpoint: rebuilt,
        // The journal belongs to the lost Yjs history and cannot be applied.
        absorbed: new Set(grouped.journal),
        skipped: new Set(),
        info,
        notices,
        damaged: true,
      };
    }
    if (rebuilt) rebuilt.doc.destroy();
    const doc = checkpoint.doc;
    const absorbed = new Set(checkpoint.header.includes);
    const skipped = new Set<string>();
    const updates: Uint8Array[] = [];
    for (const key of grouped.journal) {
      if (absorbed.has(key)) continue;
      const bytes = await backend.read(key);
      const frame = bytes ? decodeFrame(bytes, FRAME_KIND.journal) : null;
      if (!frame) {
        if (bytes) skipped.add(key);
        continue;
      }
      updates.push(frame.payload);
      absorbed.add(key);
    }
    applyStored(doc, updates);
    // What builds on a damaged entry cannot be shown, and must not travel
    // into the next checkpoint.
    const incomplete = dropPending(doc);
    if (damaged > 0) notices.push(notice("restored-previous-copy"));
    if (skipped.size > 0) notices.push(notice("changes-lost", { count: skipped.size }));
    if (incomplete) notices.push(notice("changes-incomplete"));
    notices.push(...fileNotices(checkpoint.warnings));
    return {
      doc,
      checkpoint,
      absorbed,
      skipped,
      info,
      notices,
      damaged: damaged > 0 || skipped.size > 0 || incomplete,
    };
  }

  /**
   * The sessions among `ids` that are running, or cannot be told stopped. The
   * locks are asked first; where they cannot answer, heartbeats decide, which
   * every session writes. A record that cannot be read counts as running.
   */
  async #alive(
    ids: readonly string[],
    records: readonly (SessionRecord | null)[],
  ): Promise<ReadonlySet<string>> {
    const asked = this.#ctx.liveness
      ? await this.#ctx.liveness.alive(ids).catch(() => null)
      : null;
    if (asked) return asked;
    const now = this.#ctx.scheduler.now();
    const staleAfter = this.#ctx.timing.staleAfter;
    return new Set(
      ids.filter((_id, i) => {
        const record = records[i];
        return !record || now - record.heartbeatAt < staleAfter;
      }),
    );
  }

  async #sessionsOf(
    slot: string,
    ids: readonly string[],
  ): Promise<{ id: string; record: SessionRecord | null; alive: boolean }[]> {
    const records = await Promise.all(
      ids.map(async (id) =>
        decodeSession(await this.backend.read(keys.session(slot, id))),
      ),
    );
    const alive = await this.#alive(ids, records);
    return ids.map((id, i) => ({ id, record: records[i] ?? null, alive: alive.has(id) }));
  }

  async #survey(): Promise<Survey[]> {
    const slots = [...groupKeys(await this.backend.list(DOC_PREFIX)).values()].filter(
      (entry) => entry.checkpoints.length > 0,
    );
    // Every description and session record at once, and the locks asked once
    // for every session: listing reads nothing else.
    const [infos, libraries, records] = await Promise.all([
      Promise.all(
        slots.map(async (entry) =>
          decodeInfo(await this.backend.read(keys.info(entry.slot))),
        ),
      ),
      Promise.all(
        slots.map(async (entry) =>
          entry.library
            ? decodeLibraryInfo(
                await this.backend.read(keys.library(entry.slot)).catch(() => undefined),
              )
            : decodeLibraryInfo(undefined),
        ),
      ),
      Promise.all(
        slots.map((entry) =>
          Promise.all(
            entry.sessions.map(async (id) =>
              decodeSession(await this.backend.read(keys.session(entry.slot, id))),
            ),
          ),
        ),
      ),
    ]);
    const ids = slots.flatMap((entry) => entry.sessions);
    const alive =
      ids.length === 0 ? new Set<string>() : await this.#alive(ids, records.flat());
    const out: Survey[] = slots.map((entry, i) => {
      const info = infos[i]!;
      const sessions = entry.sessions.map((id, j) => ({
        id,
        record: records[i]![j] ?? null,
        alive: alive.has(id),
      }));
      let changedAt = info.changedAt;
      for (const s of sessions) {
        if (s.record?.changedAt !== null && s.record?.changedAt !== undefined) {
          changedAt = Math.max(changedAt, s.record.changedAt);
        }
      }
      const unsaved = sessions.some((s) => s.record?.unsaved === true);
      return {
        document: {
          slot: entry.slot,
          title: info.title,
          documentId: info.documentId,
          createdAt: info.createdAt,
          changedAt,
          fileName: info.fileName,
          savedToFileAt: info.savedToFileAt,
          downloadedAt: info.downloadedAt,
          open: sessions.some((s) => s.alive),
          unsaved,
          unsavedToFile:
            info.fileName !== null &&
            (unsaved || info.unsavedToFile || info.savedToFileAt === null),
          thumbnail: entry.thumbnail,
          folder: libraries[i]!.folder,
          tags: libraries[i]!.tags,
          template: libraries[i]!.template,
        },
        info,
        keys: entry,
        sessions,
      };
    });
    return out.sort((a, b) => b.document.changedAt - a.document.changedAt);
  }

  /** True if the stored document has every one of these assets, at its size. */
  async #hasAssets(
    slot: string,
    assets: ReadonlyMap<AssetId, AssetInFile>,
  ): Promise<boolean> {
    for (const [id, at] of assets) {
      const size = at.kind === "range" ? at.size : at.bytes.length;
      if ((await this.backend.size(assetKeys(slot, id).asset)) !== size) return false;
    }
    return true;
  }

  /**
   * A stored copy of the file `name` with these bytes (`fileHash`) that has
   * not changed since, and that no session has open or left behind.
   */
  async #identicalCopy(name: string, fileHash: string): Promise<string | null> {
    for (const entry of await this.#survey()) {
      const { info } = entry;
      if (
        info.fileName === name &&
        info.fileHash === fileHash &&
        !info.unsavedToFile &&
        info.savedToFileAt !== null &&
        entry.sessions.length === 0
      )
        return entry.document.slot;
    }
    return null;
  }

  /** True if the stored document has no records of any kind. */
  async #isEmpty(slot: string): Promise<boolean> {
    const loaded = await this.#load(slot);
    if (!("doc" in loaded)) return false;
    try {
      return isEmptyDoc(loaded.doc);
    } finally {
      loaded.doc.destroy();
    }
  }

  async #stoppedSessions(
    slot: string,
  ): Promise<{ id: string; record: SessionRecord | null }[]> {
    const ids =
      groupKeys(await this.backend.list(keys.sessions(slot))).get(slot)?.sessions ?? [];
    return (await this.#sessionsOf(slot, ids)).filter((s) => !s.alive);
  }

  async #isOpen(slot: string): Promise<boolean> {
    const ids =
      groupKeys(await this.backend.list(keys.sessions(slot))).get(slot)?.sessions ?? [];
    return (await this.#sessionsOf(slot, ids)).some((s) => s.alive);
  }

  /**
   * Removes what a program that stopped while it made a slot left of it:
   * slots without a checkpoint that no running session has (an opening of
   * a file stopped while its assets were copied leaves them, gigabytes
   * perhaps). A slot being made has a running session (`#markOpening`).
   */
  async #removeUnfinished(): Promise<void> {
    for (const entry of groupKeys(await this.backend.list(DOC_PREFIX)).values()) {
      if (entry.checkpoints.length > 0) continue;
      await this.#removeSlot(entry.slot);
    }
  }

  /** Removes a slot, unless a session has it open or that cannot be told. */
  async #removeSlot(slot: string): Promise<boolean> {
    const all = await this.backend.list(keys.slot(slot));
    const ids = groupKeys(all).get(slot)?.sessions ?? [];
    if ((await this.#sessionsOf(slot, ids)).some((s) => s.alive)) return false;
    await this.backend.remove(all);
    return true;
  }

  async #lastGood(name: string | null): Promise<StoredDocument[]> {
    if (!name) return [];
    try {
      return (await this.list()).filter((d) => d.fileName === name);
    } catch {
      return [];
    }
  }
}

/** True if a document has no records of any kind (removed ones count). */
export function isEmptyDoc(doc: Y.Doc): boolean {
  const r = roots(doc);
  return r.elements.size + r.stops.size + r.routes.size + r.assets.size === 0;
}
