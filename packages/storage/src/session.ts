// SPDX-License-Identifier: GPL-3.0-or-later

// One open document: it records every change in a journal shortly after it is
// made, folds the journal into checkpoints now and then, and saves to the user's
// file on request. Sections 4 and 5 of docs/adr/0006-storage.md.

import type { AssetId } from "@galatsa/core";
import {
  lineageOf,
  toSnapshot,
  restoreVersion as restoreDocumentVersion,
  roots,
  type RestoreSummary,
} from "@galatsa/core/ydoc";
import {
  FileFormatError,
  assetsInUse,
  assetsToWrite,
  isMediaFolderName,
  isProgramData,
  mediaFolderNameFor,
  normalizePreviews,
  type AssetPreview,
  type ExternalMedia,
  type PreviewFacts,
} from "@galatsa/format";
import { copyMediaToStore, type MediaContent, type MediaFolder } from "./media-folder.ts";
import * as Y from "yjs";
import {
  previewKey,
  readPreviews,
  storePreviews,
  storedPreviewFacts,
} from "./previews.ts";
import { checkStored, checkedFacts, storeAsset, type AssetKeys } from "./assets.ts";
import { StorageError, type MediaAddress, type StorageBackend } from "./backend.ts";
import { digestBlob } from "./digest.ts";
import {
  encodeCheckpointFile,
  frameCheckpoint,
  loadCheckpoint,
  type CheckpointEncoder,
  type EncodedCheckpoint,
} from "./checkpoint.ts";
import type {
  Channel,
  ChannelFactory,
  ChannelMessage,
  Liveness,
  Scheduler,
} from "./environment.ts";
import { StoreNoAnswerError, isAbort, type FileTarget, type Progress } from "./files.ts";
import {
  storedForFile,
  writeDocumentFile,
  type AssetsForFile,
  type FileAsset,
} from "./save.ts";
import { FAT32_MAX_FILE, skeletonHash } from "./stream.ts";

export { leftOutNotice } from "./save.ts";
import { FRAME_KIND, decodeFrame, encodeFrame } from "./frame.ts";
import {
  encodeJson,
  generationOf,
  keys,
  type SessionRecord,
  type SlotInfo,
} from "./layout.ts";
import { autosaveProblem, notice, saveProblem, type Notice } from "./notices.ts";
import {
  AUTO_VERSION_MS,
  documentFingerprint,
  listVersions,
  readVersion,
  removeVersions,
  versionPicture,
  versionsToRemove,
  writeVersion,
  type VersionInfo,
  type VersionKind,
} from "./versions.ts";
import type { DocumentSnapshot } from "@galatsa/core";

/** What became of a version the user asked for. */
export type VersionResult =
  { ok: true; version: VersionInfo } | { ok: false; problem: Notice };

/** What became of a restore. */
export type RestoreResult =
  | { ok: true; summary: RestoreSummary; before: VersionInfo }
  | { ok: false; problem: Notice };

/** The last checkpoint this session wrote, for the version taken when it closes. */
interface Checkpointed {
  encoded: EncodedCheckpoint;
  state: Uint8Array;
  fingerprint: string;
}

/**
 * Origin of the transactions in which the layer brings stored changes into a
 * document (other sessions' journal entries and checkpoints). They are not
 * journaled again, and, being remote, they are neither work nor undoable.
 */
export const STORAGE_ORIGIN = "galatsa:storage";

/** When the layer writes. All times in milliseconds. */
export interface AutosaveTiming {
  /** Journal changes this long after the last one... */
  journalDelay: number;
  /** ...but no later than this after the first one not yet journaled. */
  journalMaxDelay: number;
  /** Write a checkpoint when editing has paused this long... */
  checkpointIdle: number;
  /** ...and the last checkpoint is at least this old... */
  checkpointInterval: number;
  /** ...or the journal has grown by this many bytes since it... */
  checkpointBytes: number;
  /** ...and in any case no later than this after the first change since it. */
  checkpointMaxDelay: number;
  /**
   * How long the checkpoint encoder may take before the checkpoint is built on
   * this thread instead (and the encoder is not used again in this session).
   */
  checkpointTimeout: number;
  /**
   * How long saving to a file waits for the store (to flush, to bring in other
   * tabs' work, to read assets) before it goes on with what is in memory.
   */
  storeWait: number;
  /** How long `close()` waits for its last checkpoint and flush. */
  closeWait: number;
  /** First wait before trying a failed write again (doubles up to a minute). */
  retryDelay: number;
  /** How often a running session writes a sign of life into its record. */
  heartbeatInterval: number;
  /** A session without a sign of life for this long counts as stopped. */
  staleAfter: number;
  /** How often a session updates when it last changed something. */
  changedAtResolution: number;
}

export const DEFAULT_TIMING: AutosaveTiming = {
  journalDelay: 300,
  journalMaxDelay: 1000,
  checkpointIdle: 2000,
  checkpointInterval: 30_000,
  checkpointBytes: 4 * 1024 * 1024,
  checkpointMaxDelay: 300_000,
  checkpointTimeout: 60_000,
  storeWait: 5000,
  closeWait: 90_000,
  retryDelay: 2000,
  heartbeatInterval: 30_000,
  staleAfter: 120_000,
  changedAtResolution: 10_000,
};

export interface SessionStatus {
  /** A write to the store is in progress. */
  saving: boolean;
  /** There are changes that are not in the store yet. */
  pending: boolean;
  /** When a change last reached the store. */
  lastStoredAt: number | null;
  /**
   * There are changes since the document was opened or last saved to a file.
   * A save by download does not clear it: nothing can confirm the file arrived.
   */
  unsavedToFile: boolean;
  /** The file the document was opened from or saved to, if any. */
  fileName: string | null;
  /** When the document was last handed to the browser as a download. */
  downloadedAt: number | null;
  /** Why changes are not reaching the store, while that lasts. */
  problem: Notice | null;
  /**
   * The media folder beside the file, where the presentation keeps its media
   * there (docs/adr/0069); null for one file with everything in it.
   */
  media: MediaStatus | null;
}

/** A media file by its asset and the name the document gives it. */
export interface MediaName {
  readonly id: AssetId;
  /** The asset's name in the document, or the start of its id. */
  readonly name: string;
}

/**
 * The folder of media files beside the file, as the session last found it.
 * What is missing is said for as long as it is missing, not only at opening.
 */
export interface MediaStatus {
  /** The folder's name, as the file names it. */
  readonly folder: string;
  /** Where it was looked for (a path in the app, the name in a browser); null where the program has no way to it yet. */
  readonly where: string | null;
  /** The folder could be read. */
  readonly reachable: boolean;
  /** It can be written. */
  readonly writable: boolean;
  /** Media in view that are neither in the store, the file it came from, nor the folder. */
  readonly missing: readonly MediaName[];
  /** Media files in the folder of another size than the document says, or whose content is not their id's: not used. */
  readonly damaged: readonly MediaName[];
}

export type SaveResult = { ok: true; notices: Notice[] } | { ok: false; problem: Notice };

/**
 * What `close()` did. `ok: false` means changes are not in the store; unless
 * `evenIfUnstored` was passed, the session then stays open (`closed` is false)
 * and goes on trying, so the program can offer to save as a file first.
 */
export type CloseResult =
  { ok: true; closed: true } | { ok: false; closed: boolean; problem: Notice };

const TIMED_OUT = Symbol("timed out");
/** A store that answered with an error. */
const FAILED = Symbol("failed");

/** What a session gets from the storage that opened it. */
export interface SessionContext {
  backend: StorageBackend;
  liveness: Liveness | null;
  channels: ChannelFactory | null;
  scheduler: Scheduler;
  encoder: CheckpointEncoder;
  timing: AutosaveTiming;
  generator: string;
  lifecycle: boolean;
}

/**
 * A channel that was opened before the document was read, so that no entry
 * another tab stores while it is read can be missed. Messages wait until the
 * session takes them.
 */
export interface OpenChannel {
  channel: Channel;
  take(listener: (message: ChannelMessage) => void): void;
}

export function openChannel(
  factory: ChannelFactory | null,
  backend: StorageBackend,
  slot: string,
): OpenChannel | null {
  if (!factory) return null;
  const channel = factory(`galatsa-storage:${backend.name}:${slot}`);
  const waiting: ChannelMessage[] = [];
  let target: ((message: ChannelMessage) => void) | null = null;
  channel.listen((message) => (target ? target(message) : waiting.push(message)));
  return {
    channel,
    take(listener) {
      target = listener;
      for (const message of waiting.splice(0)) listener(message);
    },
  };
}

/** Where a session starts: a document loaded from (or just written to) a slot. */
export interface SessionStart {
  slot: string;
  doc: Y.Doc;
  /** The checkpoint the document was loaded from; 0 if none could be written. */
  generation: number;
  /** The journal entries that checkpoint holds. */
  baseIncludes: string[];
  /** Every journal entry whose content is in the document. */
  absorbed: Set<string>;
  /** Damaged journal entries, removed after the next checkpoint. */
  skipped?: Set<string>;
  info: SlotInfo;
  /** True if the document is not what its file holds (changes were restored). */
  unsavedToFile: boolean;
  /** True if the stored copy should be rewritten soon (it had damage). */
  needsCheckpoint: boolean;
  /**
   * Assets the store could not take (from the file it was opened from), as
   * Blobs: written to the store later, and into a file saved meanwhile.
   */
  assets?: ReadonlyMap<AssetId, Blob>;
  /** Reduced versions of image assets already in memory (from the file). */
  previews?: ReadonlyMap<AssetId, readonly AssetPreview[]>;
  /** Of those, the assets whose previews are not yet in the store. */
  unstoredPreviews?: ReadonlySet<AssetId>;
  /** The channel to other tabs, opened before the document was read. */
  channel?: OpenChannel | null;
  /** Why the store could not take the document, if it could not. */
  problem?: Notice | null;
  /** Removes the record of the slot being made (`DocumentStorage`), once this session's is there. */
  opening?: () => void;
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Applies stored updates as one remote change; falls back to one by one. */
export function applyStored(doc: Y.Doc, updates: readonly Uint8Array[]): number {
  if (updates.length === 0) return 0;
  try {
    Y.applyUpdate(
      doc,
      updates.length === 1 ? updates[0]! : Y.mergeUpdates([...updates]),
      STORAGE_ORIGIN,
    );
    return 0;
  } catch {
    let failed = 0;
    for (const update of updates) {
      try {
        Y.applyUpdate(doc, update, STORAGE_ORIGIN);
      } catch {
        failed++;
      }
    }
    return failed;
  }
}

/**
 * Drops the updates Yjs holds back because something they build on is missing
 * (after a damaged journal entry). Yjs would carry them into every encoded
 * state, and a state with such updates is not a complete document: the file
 * reader rejects it, and every later checkpoint would lose its merge identity.
 * Returns true if anything was dropped. What was dropped is still in the
 * journal entries it came from, and in the checkpoints of a session that had
 * what it builds on.
 */
export function dropPending(doc: Y.Doc): boolean {
  const store = doc.store;
  if (store.pendingStructs === null && store.pendingDs === null) return false;
  store.pendingStructs = null;
  store.pendingDs = null;
  return true;
}

/**
 * An open document. The document (`doc`) has work tracking attached; whoever
 * edits it should get the live resolver with `liveResolver(doc)` and an undo
 * manager with `createUndoManager(doc)`. Every change to it, from any origin
 * other than this layer, is stored. Call `close()` when the document is closed;
 * changes made after that are not stored.
 */
export class StorageSession {
  readonly slot: string;
  readonly id: string;
  readonly doc: Y.Doc;

  #ctx: SessionContext;
  #info: SlotInfo;
  #record: SessionRecord;
  #pending: Uint8Array[] = [];
  #firstPendingAt = 0;
  #seq = 0;
  #absorbed: Set<string>;
  #skipped: Set<string>;
  #generation: number;
  #baseIncludes: string[];
  #journalBytes = 0;
  #changes = 0;
  /**
   * Every update of the document, this session's own and those brought in
   * from other tabs: what tells whether a file holds the document as it is.
   */
  #updates = 0;
  #dirtySince: number | null = null;
  #lastChangeAt = 0;
  #lastCheckpointAt: number;
  /** Journal entries, session records and assets: short writes, in order. */
  #journalQueue: Promise<unknown> = Promise.resolve();
  /** Checkpoints and merges: long work that never holds up the journal. */
  #checkpointQueue: Promise<unknown> = Promise.resolve();
  #saves: Promise<unknown> = Promise.resolve();
  #flushTimer: unknown = null;
  #checkpointTimer: unknown = null;
  #retryTimer: unknown = null;
  #heartbeatTimer: unknown = null;
  #retryDelay: number;
  #encoderBroken = false;
  #status: SessionStatus;
  #listeners = new Set<(status: SessionStatus) => void>();
  #closed = false;
  #release: () => void = () => {};
  #open: OpenChannel | null;
  #startProblem: Notice | null;
  /**
   * Assets the store has not taken, as the Blobs they came as: written to the
   * store later. The only assets the session holds itself.
   */
  #unstored = new Map<AssetId, Blob>();
  /**
   * Handles to assets in the store, where holding one costs no memory (the
   * backend's `blobHandles`): so that saving as a file works for them when
   * the store no longer does.
   */
  #handles = new Map<AssetId, Blob>();
  /**
   * Previews this session made or opened from a file. A cache: kept so that a
   * save works when the store does not, and written to the store later if it
   * could not take them.
   */
  #previews = new Map<AssetId, readonly AssetPreview[]>();
  #unstoredPreviews = new Set<AssetId>();
  #detach: (() => void)[] = [];
  #checkpointed: Checkpointed | null = null;
  /** When the newest version the program took is from, once known. */
  #newestAuto: number | null = null;
  #versions: Promise<unknown> = Promise.resolve();
  /** The media folder beside the file this run has a way to (docs/adr/0069), or null. */
  #folder: MediaFolder | null = null;
  /** The media files found in it at the size the document gives, by id. */
  #beside = new Map<AssetId, number>();
  /** Media files in it whose content was found not to be their id's: not used. */
  #damagedInFolder = new Set<AssetId>();

  /** Use DocumentStorage to open sessions. */
  constructor(ctx: SessionContext, start: SessionStart, id: string) {
    this.#ctx = ctx;
    this.slot = start.slot;
    this.id = id;
    this.doc = start.doc;
    this.#info = start.info;
    this.#generation = start.generation;
    this.#baseIncludes = start.baseIncludes;
    this.#absorbed = start.absorbed;
    this.#skipped = start.skipped ?? new Set();
    this.#open = start.channel ?? null;
    this.#startProblem = start.problem ?? null;
    for (const [assetId, blob] of start.assets ?? []) this.#unstored.set(assetId, blob);
    for (const [assetId, list] of start.previews ?? []) this.#previews.set(assetId, list);
    for (const assetId of start.unstoredPreviews ?? [])
      this.#unstoredPreviews.add(assetId);
    this.#retryDelay = ctx.timing.retryDelay;
    const now = ctx.scheduler.now();
    this.#lastCheckpointAt = now;
    if (start.needsCheckpoint || start.generation === 0) this.#dirtySince = now;
    this.#record = {
      startedAt: now,
      heartbeatAt: now,
      changedAt: start.unsavedToFile ? now : null,
      unsaved: start.unsavedToFile,
    };
    this.#status = {
      saving: false,
      pending: false,
      lastStoredAt: null,
      unsavedToFile: start.unsavedToFile,
      fileName: start.info.fileName,
      downloadedAt: start.info.downloadedAt,
      problem: null,
      media:
        start.info.media === null
          ? null
          : {
              folder: start.info.media.folder,
              where: null,
              reachable: false,
              writable: false,
              missing: [],
              damaged: [],
            },
    };
    const onUpdate = (update: Uint8Array, origin: unknown) =>
      this.#onUpdate(update, origin);
    this.doc.on("update", onUpdate);
    this.#detach.push(() => this.doc.off("update", onUpdate));
  }

  /**
   * Marks the session as running, writes its record and starts listening to
   * other tabs. Never fails because of the store: a store that cannot be
   * written to shows as the status's problem, and writing is tried again.
   */
  async start(): Promise<void> {
    // Running before the record exists, so that no other program can take
    // the record for one of a stopped session.
    try {
      this.#release = (await this.#ctx.liveness?.hold(this.id)) ?? (() => {});
    } catch {
      // Heartbeats tell instead.
    }
    let problem = this.#startProblem;
    try {
      await this.#ctx.backend.write(
        keys.session(this.slot, this.id),
        encodeJson(this.#record),
      );
      // The document may have been deleted elsewhere while it was opened:
      // then the first thing stored must be a whole checkpoint.
      const stored = await this.#ctx.backend.list(keys.checkpoints(this.slot));
      if (stored.length === 0) {
        this.#generation = 0;
        this.#dirtySince ??= this.#ctx.scheduler.now();
      }
    } catch (error) {
      problem ??= autosaveProblem(error);
    }
    this.#scheduleHeartbeat();
    this.#open ??= openChannel(this.#ctx.channels, this.#ctx.backend, this.slot);
    this.#open?.take((message) => this.#onMessage(message));
    this.#attachLifecycle();
    if (problem) {
      this.#setStatus({ problem });
      this.#scheduleRetry();
    } else if (this.#generation === 0 || this.#unstored.size > 0) {
      this.#scheduleRetry();
    }
    await this.refreshMedia().catch(() => {});
  }

  get status(): SessionStatus {
    return { ...this.#status };
  }

  /** Calls the listener whenever the status changes. Returns a function that stops it. */
  subscribe(listener: (status: SessionStatus) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Stores the changes made so far in the journal now. Resolves to false if that failed. */
  flush(): Promise<boolean> {
    return this.#onJournal(() => this.#flushNow());
  }

  /**
   * Stores everything now and folds it into a new checkpoint (when something
   * changed since the last one). Rejects if the store fails; the changes stay
   * in memory and are written later.
   */
  checkpoint(): Promise<void> {
    return this.#onCheckpoints(() => this.#flushAndCheckpoint());
  }

  /**
   * Stores an asset (an image, a video, a font) and returns its id. The caller
   * then describes it in the document (`addAsset`) in the command that uses it.
   * Its id is computed, and the stored copy checked against it, a piece at a
   * time; it is never read whole into one buffer. If the store cannot take it
   * now, the session keeps the Blob as it came, writes it later, and the
   * status says why (`isStored` tells which). Rejects only if the Blob itself
   * cannot be read.
   */
  async putAsset(blob: Blob): Promise<AssetId> {
    const digest = await digestBlob(blob);
    const id = digest.id;
    try {
      await storeAsset(this.#ctx.backend, assetKeys(this.slot, id), blob, digest);
      this.#unstored.delete(id);
      // The handle from the store, not the Blob given: that may be a part of
      // a file of the user's, which changes when the file is written over.
      await this.#keepHandle(id);
    } catch (error) {
      this.#unstored.set(id, blob);
      this.#fail(error);
    }
    // The same file inserted again fills the hole it left (docs/adr/0069).
    if (this.#info.media !== null) await this.refreshMedia().catch(() => {});
    return id;
  }

  /** False while the asset waits for the store to take it (it is in memory). */
  isStored(id: AssetId): boolean {
    return !this.#unstored.has(id);
  }

  /**
   * A handle to an asset's content (its media type is empty), or undefined if
   * it is missing. Not checked against its id: that is done when it comes in
   * and when it is written to a file (docs/adr/0006, section 4.4).
   */
  async getAsset(id: AssetId): Promise<Blob | undefined> {
    const kept = this.#unstored.get(id) ?? this.#handles.get(id);
    if (kept !== undefined) return kept;
    try {
      const blob = await this.#ctx.backend.readBlob(keys.asset(this.slot, id));
      if (blob !== undefined && this.#ctx.backend.blobHandles)
        this.#handles.set(id, blob);
      if (blob !== undefined) return blob;
    } catch {
      // The folder may have it.
    }
    return this.#fromFolder(id);
  }

  /** A handle to a media file in the folder beside the file, where it is there and whole as far as known. */
  async #fromFolder(id: AssetId): Promise<Blob | undefined> {
    const folder = this.#folder;
    if (folder === null || !this.#beside.has(id) || this.#damagedInFolder.has(id))
      return undefined;
    // A file read wrongly gives the still picture and the message, never a blank.
    return folder.blob(id).catch(() => undefined);
  }

  /**
   * An address a video or a sound is played from straight from the store
   * (the app, docs/adr/0068), as `mediaType`; undefined where the backend
   * has none, or the asset is not in the store (it waits in the session, or
   * is missing): the caller then plays a handle (`getAsset`).
   */
  async playFrom(id: AssetId, mediaType: string): Promise<MediaAddress | undefined> {
    const backend = this.#ctx.backend;
    if (this.#unstored.has(id)) return undefined;
    if (backend.playFrom !== undefined) {
      try {
        const address = await backend.playFrom(keys.asset(this.slot, id), mediaType);
        if (address !== undefined) return address;
      } catch {
        // The folder may have it.
      }
    }
    const folder = this.#folder;
    if (
      folder?.playFrom === undefined ||
      !this.#beside.has(id) ||
      this.#damagedInFolder.has(id)
    )
      return undefined;
    return folder.playFrom(id, mediaType).catch(() => undefined);
  }

  /** True if the asset's content is here, without reading it. */
  async hasAsset(id: AssetId): Promise<boolean> {
    if (this.#unstored.has(id) || this.#handles.has(id)) return true;
    if (this.#beside.has(id) && !this.#damagedInFolder.has(id)) return true;
    try {
      return (await this.#ctx.backend.size(keys.asset(this.slot, id))) !== undefined;
    } catch {
      return false;
    }
  }

  /** Keeps the store's handle to an asset, where holding one costs no memory. */
  async #keepHandle(id: AssetId): Promise<void> {
    if (!this.#ctx.backend.blobHandles) return;
    try {
      const blob = await this.#ctx.backend.readBlob(keys.asset(this.slot, id));
      if (blob !== undefined) this.#handles.set(id, blob);
    } catch {
      // Read from the store when it is asked for.
    }
  }

  /**
   * An asset for a file (docs/adr/0067): one the session holds, read through
   * for its id and CRC-32; else the store's copy with its facts, checked
   * against its id where that is not known yet. The time limit (`wait`)
   * applies only to the store's small answers (the facts, a handle), never to
   * a check, which reads the whole copy and takes as long as it takes, with
   * progress and Cancel. Where the store does not answer in time, a handle
   * the session kept; without one, StoreNoAnswerError (the save fails, the
   * old file stays). Undefined where the store says it has none, or only a
   * damaged one, and no kept handle is whole: the asset is left out.
   */
  async #assetForFile(
    id: AssetId,
    wait: number,
    control: Progress,
  ): Promise<FileAsset | undefined> {
    const held = this.#unstored.get(id);
    if (held !== undefined) {
      const digest = await digestBlob(held).catch(() => null);
      if (digest?.id === id)
        return { facts: digest, storeKey: null, blob: async () => held };
      // It changed since it came (a file of the user's, edited): unusable.
      this.#unstored.delete(id);
      return undefined;
    }
    const backend = this.#ctx.backend;
    const where = assetKeys(this.slot, id);
    const known = await this.#within(checkedFacts(backend, where), wait).catch(
      (): typeof FAILED => FAILED,
    );
    if (known === TIMED_OUT) {
      const kept = await this.#keptForFile(id);
      if (kept === undefined) throw new StoreNoAnswerError(id);
      return kept;
    }
    let stored: FileAsset | undefined;
    if (known !== FAILED) {
      try {
        stored = await storedForFile(backend, where, id, control, known);
      } catch (error) {
        if (isAbort(error)) throw error;
        // The store failed: as if it had lost it (docs/adr/0006 section 6).
      }
    }
    if (stored === undefined) return this.#keptForFile(id);
    const fromStore = stored;
    return {
      ...fromStore,
      // The store's handle, fresh; the one kept where the store does not
      // answer by then.
      blob: async () => {
        const fresh = await this.#within(backend.readBlob(where.asset), wait).catch(
          () => undefined,
        );
        if (fresh instanceof Blob) return fresh;
        const kept = this.#handles.get(id);
        if (kept !== undefined) return kept;
        return fromStore.blob();
      },
    };
  }

  /** A handle this session kept, read through for its id; undefined if none, or not whole. */
  async #keptForFile(id: AssetId): Promise<FileAsset | undefined> {
    const kept = this.#handles.get(id);
    if (kept === undefined) return undefined;
    const digest = await digestBlob(kept).catch(() => null);
    if (digest?.id === id)
      return { facts: digest, storeKey: null, blob: async () => kept };
    // A handle the store no longer backs, or a damaged copy.
    this.#handles.delete(id);
    return undefined;
  }

  /** The assets of this session for a file. */
  #assetsForFile(wait: number): AssetsForFile {
    return {
      get: (id, control) => this.#assetForFile(id, wait, control),
      damaged: async (id) => {
        this.#handles.delete(id);
        if (this.#unstored.delete(id)) return true;
        const checked = await checkStored(
          this.#ctx.backend,
          assetKeys(this.slot, id),
          id,
        ).catch(() => undefined);
        return checked === "damaged" || checked === "missing";
      },
      previews: async (id) => {
        const stored = await this.#within(this.getPreviews(id), wait).catch(
          () => undefined,
        );
        return stored === TIMED_OUT || stored === undefined || stored.length === 0
          ? this.#previews.get(id)
          : stored;
      },
    };
  }

  /**
   * Stores reduced versions of an image asset (docs/adr/0012), made when the
   * image was added. They are kept in memory for the session too; if the
   * store cannot take them now, they are written later. Never fails: they are
   * a cache.
   */
  async putPreviews(
    id: AssetId,
    previews: readonly AssetPreview[],
    options: { readonly replace?: boolean } = {},
  ): Promise<void> {
    const list = normalizePreviews(previews);
    if (list.length === 0) return;
    // Kept with what was there before: the new ones first, so they win.
    this.#previews.set(
      id,
      normalizePreviews([...list, ...(this.#previews.get(id) ?? [])]),
    );
    try {
      await storePreviews(this.#ctx.backend, this.slot, id, list, options.replace);
    } catch {
      this.#unstoredPreviews.add(id);
    }
  }

  /**
   * The pixel sizes and encodings of an asset's previews, smallest first,
   * without their bytes (the renderer's list of versions). Empty if there are
   * none, or the store cannot be read and none are in memory.
   */
  async previewFacts(id: AssetId): Promise<PreviewFacts[]> {
    try {
      const stored = await storedPreviewFacts(this.#ctx.backend, this.slot, id);
      if (stored.length > 0) return stored;
    } catch {
      // The store cannot be read: what is in memory.
    }
    return (this.#previews.get(id) ?? []).map(({ width, height, mediaType }) => ({
      width,
      height,
      mediaType,
    }));
  }

  /** The bytes of one preview, or undefined if it is not there. */
  async getPreview(id: AssetId, facts: PreviewFacts): Promise<Uint8Array | undefined> {
    const kept = this.#previews
      .get(id)
      ?.find((p) => p.width === facts.width && p.height === facts.height);
    if (kept) return kept.bytes;
    try {
      const bytes = await this.#ctx.backend.read(previewKey(this.slot, id, facts));
      return bytes !== undefined && bytes.length > 0 ? bytes : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Stores a small picture of the document for the library (an encoded
   * image; the caller draws it). Replaces the one before. A picture that
   * cannot be stored is left out: it is a convenience, the document is not.
   */
  async putThumbnail(bytes: Uint8Array): Promise<boolean> {
    if (this.#closed) return false;
    try {
      await this.#ctx.backend.write(keys.thumbnail(this.slot), bytes);
      return true;
    } catch {
      return false;
    }
  }

  /** Every preview of an asset with its bytes, smallest first (for saving a file). */
  async getPreviews(id: AssetId): Promise<AssetPreview[]> {
    try {
      const stored = await readPreviews(this.#ctx.backend, this.slot, id);
      if (stored.length > 0) return stored;
    } catch {
      // The store cannot be read: what is in memory.
    }
    return [...(this.#previews.get(id) ?? [])];
  }

  /**
   * Saves the document, with its assets, to a file the user chose. The file is
   * replaced atomically (see FileTarget), and read back to check it where that
   * is possible. A save that fails leaves the old file as it was; the document
   * stays safe in the store either way. Before saving, it brings in what other
   * tabs have stored. It works with what is in memory when the store cannot be
   * used, so saving as a file is always a way out.
   *
   * The file is written a piece at a time, from handles to the assets, never
   * whole (docs/adr/0067); the user can work on meanwhile, and changes made
   * after the moment it was planned count as not saved. `progress` reports
   * the bytes written and checked (twice the file's size in all); `signal`
   * stops it ("save-cancelled"), leaving the old file as it was.
   *
   * A target that cannot read back (a download) gives the notice
   * "save-downloaded", and the document still counts as not saved to a file.
   */
  saveToFile(target: FileTarget, options: SaveOptions = {}): Promise<SaveResult> {
    const run = async (): Promise<SaveResult> => {
      // The store gets a while to take the latest changes and to give what other
      // tabs stored; a store that fails or hangs does not stop the save.
      const wait = this.#ctx.timing.storeWait;
      try {
        await this.#within(this.flush(), wait);
        await this.#within(
          this.#onCheckpoints(() => this.#mergeStored()),
          wait,
        );
      } catch {
        // The store cannot be read: save what this session has.
      }
      let updates = this.#updates;
      const download = !target.canRead;
      // Media beside the file first (docs/adr/0069): each written to the
      // folder and checked before the file that leaves it out is written.
      let media: PreparedMedia;
      try {
        media = await this.#prepareMedia(target, options, wait);
      } catch (error) {
        if (isAbort(error))
          return { ok: false, problem: notice("save-cancelled", { name: target.name }) };
        return { ok: false, problem: saveProblem(error, target.name, download) };
      }
      if (!media.ok) return media;
      const written = await writeDocumentFile(
        this.doc,
        target,
        this.#assetsForFile(wait),
        {
          generator: this.#ctx.generator,
          ...(options.thumbnail ? { thumbnail: options.thumbnail } : {}),
          ...(options.progress ? { progress: options.progress } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
          ...(media.external !== null
            ? {
                external: media.external,
                inFolder: media.inFolder,
                elsewhere: media.elsewhere,
              }
            : {}),
          atPlan: () => {
            updates = this.#updates;
          },
        },
      );
      if (!written.ok) return written;
      const notices = [...media.notices, ...written.notices];
      // Where the media are now is the file's, not the document's: the
      // session's description follows the file written.
      this.#info = { ...this.#info, media: media.external };
      if (media.external !== null && media.folder !== null) this.#folder = media.folder;
      if (media.external === null) {
        this.#folder = null;
        this.#beside.clear();
        this.#damagedInFolder.clear();
      }
      await this.refreshMedia().catch(() => {});
      if (download) {
        // Nothing confirms that the file exists: still unsaved.
        const now = this.#ctx.scheduler.now();
        this.#info = { ...this.#info, fileName: target.name, downloadedAt: now };
        await this.#within(
          this.#onJournal(() => this.#writeInfo(false)),
          wait,
        );
        this.#setStatus({ fileName: target.name, downloadedAt: now });
        return {
          ok: true,
          notices: [notice("save-downloaded", { name: target.name }), ...notices],
        };
      }
      const now = this.#ctx.scheduler.now();
      // Any update since the moment it was planned, from this session or
      // another tab, is not in the file.
      const whole = this.#updates === updates;
      // The file's hash only while the stored document is the same as the
      // file: an identical file opened again then opens this copy.
      const fileHash = whole ? skeletonHash(written.parts) : null;
      // A file of 4 GiB or more: a USB stick formatted as FAT32 does not take
      // it; said once for each file.
      let largeFileTold = this.#info.largeFileTold;
      if (written.size > FAT32_MAX_FILE && largeFileTold !== target.name) {
        notices.push(notice("save-large-file", { name: target.name }));
        largeFileTold = target.name;
      }
      this.#info = {
        ...this.#info,
        fileName: target.name,
        savedToFileAt: now,
        fileHash,
        largeFileTold,
      };
      // Not whole: the stored document holds what the file does not (also
      // where only another tab changed it), so it still counts as unsaved.
      this.#record = whole
        ? { ...this.#record, unsaved: false }
        : { ...this.#record, unsaved: true, changedAt: this.#record.changedAt ?? now };
      await this.#within(
        this.#onJournal(async () => {
          await this.#writeInfo(false);
          await this.#writeRecord();
        }),
        wait,
      );
      this.#setStatus({
        fileName: target.name,
        unsavedToFile: !whole,
      });
      return { ok: true, notices };
    };
    const result = this.#saves.then(run, run);
    this.#saves = result;
    return result;
  }

  /**
   * "Pack into one file" (docs/adr/0069): a new file with every asset in it,
   * for sending and moving, made from the store and the folder; neither the
   * presentation's own file, its folder nor its description change. Each
   * media file in the folder is copied into the store first, checked
   * against its id. If one is missing or damaged, nothing is written and the
   * problem names it (`save-media-missing`), unless `withoutMissing` says to
   * go on without it.
   */
  packToFile(
    target: FileTarget,
    options: Progress & { withoutMissing?: boolean; thumbnail?: Uint8Array } = {},
  ): Promise<SaveResult> {
    const run = async (): Promise<SaveResult> => {
      const wait = this.#ctx.timing.storeWait;
      let media: PreparedMedia;
      try {
        media = await this.#prepareMedia(target, { ...options, media: "one" }, wait);
      } catch (error) {
        if (isAbort(error))
          return { ok: false, problem: notice("save-cancelled", { name: target.name }) };
        return { ok: false, problem: saveProblem(error, target.name, !target.canRead) };
      }
      if (!media.ok) return media;
      const written = await writeDocumentFile(
        this.doc,
        target,
        this.#assetsForFile(wait),
        {
          generator: this.#ctx.generator,
          ...(options.thumbnail ? { thumbnail: options.thumbnail } : {}),
          ...(options.progress ? { progress: options.progress } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
        },
      );
      await this.refreshMedia().catch(() => {});
      return written.ok
        ? { ok: true, notices: [...media.notices, ...written.notices] }
        : written;
    };
    const result = this.#saves.then(run, run);
    this.#saves = result;
    return result;
  }

  /** The media folder beside the file this run has a way to, or null (docs/adr/0069). */
  get mediaFolder(): MediaFolder | null {
    return this.#folder;
  }

  /**
   * Gives the session a way to the media folder: the one beside the file
   * it was opened from, or one the user pointed out. Only its presence and
   * the sizes of its files are looked at (docs/adr/0069), and the status
   * says what is missing. Null forgets it. `adopt` (the user pointed the
   * folder out): where its name is another than the one the file states (the
   * user renamed it), the next save states its name, so that a folder beside
   * the file is written to under its new name.
   */
  async useMediaFolder(
    folder: MediaFolder | null,
    options: { adopt?: boolean } = {},
  ): Promise<void> {
    this.#folder = folder;
    if (
      options.adopt === true &&
      folder !== null &&
      this.#info.media !== null &&
      folder.name !== this.#info.media.folder &&
      isMediaFolderName(folder.name)
    ) {
      this.#info = { ...this.#info, media: { folder: folder.name } };
      await this.#writeInfo(false);
    }
    this.#damagedInFolder.clear();
    await this.refreshMedia();
  }

  /**
   * Looks at the media folder again (its files and their sizes) and at the
   * store, and sets the status: what is missing, what is damaged. Never
   * reads a media file's content.
   */
  async refreshMedia(): Promise<void> {
    const stated = this.#info.media;
    if (stated === null) {
      this.#beside.clear();
      if (this.#status.media !== null) this.#setStatus({ media: null });
      return;
    }
    const folder = this.#folder;
    const listed = folder === null ? null : await folder.list().catch((): null => null);
    const snapshot = toSnapshot(this.doc);
    this.#beside.clear();
    const wrongSize = new Set<AssetId>();
    for (const id of assetsToWrite(snapshot)) {
      const size = listed?.get(id);
      if (size === undefined) continue;
      const expected = Object.hasOwn(snapshot.assets, id)
        ? snapshot.assets[id]!.byteLength
        : undefined;
      if (expected === undefined || size === expected) this.#beside.set(id, size);
      else wrongSize.add(id);
    }
    const missing: MediaName[] = [];
    const damaged: MediaName[] = [];
    for (const id of assetsInUse(snapshot)) {
      if (this.#beside.has(id) && !this.#damagedInFolder.has(id)) continue;
      if (this.#unstored.has(id)) continue;
      const stored = await this.#ctx.backend
        .size(keys.asset(this.slot, id))
        .catch(() => undefined);
      if (stored !== undefined) continue;
      if (wrongSize.has(id) || this.#damagedInFolder.has(id))
        damaged.push(mediaName(snapshot, id));
      else missing.push(mediaName(snapshot, id));
    }
    this.#setStatus({
      media: {
        folder: stated.folder,
        where: folder?.where ?? null,
        reachable: listed !== null,
        writable: listed !== null && folder !== null && folder.writable,
        missing,
        damaged,
      },
    });
  }

  /**
   * "Check the media": reads every media file in the folder through and
   * checks it against its id, a piece at a time, with progress and Cancel.
   * One that fails is not used from then on, and, where the store has a
   * checked copy, is set aside and the whole copy written in its place.
   * Resolves to the names of the files that failed.
   */
  async checkMedia(control: Progress = {}): Promise<MediaName[]> {
    const folder = this.#folder;
    if (folder === null) return [];
    await this.refreshMedia();
    const snapshot = toSnapshot(this.doc);
    const failed: MediaName[] = [];
    const ids = [...this.#beside.keys()];
    const total = [...this.#beside.values()].reduce((a, b) => a + b, 0);
    let done = 0;
    for (const id of ids) {
      control.signal?.throwIfAborted();
      const before = done;
      const digest = await folder
        .digest(id, {
          ...(control.signal ? { signal: control.signal } : {}),
          progress: (bytes) => control.progress?.(before + bytes, total),
        })
        .catch((error: unknown) => {
          if (isAbort(error)) throw error;
          return undefined;
        });
      done = before + (this.#beside.get(id) ?? 0);
      if (digest !== undefined && digest.id === id) continue;
      this.#damagedInFolder.add(id);
      failed.push(mediaName(snapshot, id));
      const info = snapshot.assets[id];
      const stored = info === undefined ? undefined : await this.#storedContent(id);
      if (info === undefined || stored === undefined || !folder.writable) continue;
      try {
        await folder.setAside(id);
        if ((await folder.add(id, info.mediaType, stored, control)) === "added")
          this.#damagedInFolder.delete(id);
      } catch (error) {
        if (isAbort(error)) throw error;
      }
    }
    await this.refreshMedia();
    return failed;
  }

  /** The store's checked copy of an asset as content for a folder, or undefined. */
  async #storedContent(id: AssetId): Promise<MediaContent | undefined> {
    const held = this.#unstored.get(id);
    if (held !== undefined) return { storeKey: null, blob: async () => held };
    const where = assetKeys(this.slot, id);
    const stored = await storedForFile(this.#ctx.backend, where, id).catch(
      () => undefined,
    );
    return stored === undefined
      ? undefined
      : { storeKey: stored.storeKey, blob: stored.blob };
  }

  /**
   * Where the media go in a save (docs/adr/0069). One file ("one": the
   * choice off, and "Pack into one file"): every media file in the folder is
   * brought into the store first, checked, so that the file is written from
   * the store as any other; one that is missing or damaged stops the save,
   * named, unless `withoutMissing`. Beside the file: the folder beside the
   * target (or the one given, or the one in use where the target has no way
   * to its neighbours, a browser), each media file the folder does not have
   * written to it and checked (rule 3 of the plan); what cannot go there
   * goes into the file (rule 1). Turning the choice on fails, writing
   * nothing, where there is no folder that can be written.
   */
  async #prepareMedia(
    target: FileTarget,
    options: SaveOptions,
    wait: number,
  ): Promise<PreparedMedia> {
    const control: Progress = {
      ...(options.progress ? { progress: options.progress } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    };
    const nothing: PreparedMedia = {
      ok: true,
      external: null,
      folder: null,
      inFolder: new Set(),
      elsewhere: new Set(),
      notices: [],
    };
    const mode = options.media ?? (this.#info.media !== null ? "beside" : "one");
    const snapshot = toSnapshot(this.doc);
    if (mode === "one") {
      if (this.#info.media === null && this.#beside.size === 0) return nothing;
      const lacking = await this.#bringIntoStore(snapshot, control);
      if (lacking.length > 0 && options.withoutMissing !== true)
        return {
          ok: false,
          problem: notice("save-media-missing", {
            count: lacking.length,
            name: lacking.map((m) => m.name).join(", "),
          }),
        };
      return nothing;
    }
    const turningOn = this.#info.media === null;
    // The folder the user chose, where it was chosen (a browser), else the
    // one the file names, else one named after the file (also when saving
    // as a file of another name: a folder of its own).
    const another =
      options.media === "beside" &&
      this.#info.fileName !== null &&
      target.name !== this.#info.fileName;
    const name =
      options.mediaFolder?.name ??
      (another ? undefined : this.#info.media?.folder) ??
      mediaFolderNameFor(target.name);
    if (!isMediaFolderName(name))
      return { ok: false, problem: notice("save-media-folder-unavailable", { name }) };
    const external: ExternalMedia = { folder: name };
    // A folder is made only when the user asks for one (turning the choice
    // on, or saving as a new file), never in place of one that is missing.
    const create = options.media === "beside";
    let folder: MediaFolder | null = options.mediaFolder ?? null;
    if (folder === null && target.mediaFolder !== undefined)
      folder = await target.mediaFolder(name, { create }).catch((): null => null);
    if (
      folder === null &&
      target.mediaFolder === undefined &&
      this.#folder?.name === name
    )
      folder = this.#folder;
    const listed =
      folder === null || !folder.writable
        ? null
        : await folder.list().catch((): null => null);
    const elsewhere = new Set<AssetId>([...this.#beside.keys()]);
    if (listed === null || folder === null) {
      if (turningOn)
        return { ok: false, problem: notice("save-media-folder-unavailable", { name }) };
      // The folder is missing or cannot be written: the file as usual, with
      // every reference kept and the folder named; what the session has
      // goes into it (rule 10 of the plan).
      return {
        ok: true,
        external,
        folder: null,
        inFolder: new Set(),
        // What it lacks is said by the status, which stands while it lasts.
        elsewhere: new Set(
          assetsToWrite(snapshot).filter((id) => goesBeside(snapshot, id)),
        ),
        notices: [notice("save-media-in-file", { name })],
      };
    }
    await folder.tidy().catch(() => {});
    const inFolder = new Set<AssetId>();
    let failed = 0;
    for (const id of assetsToWrite(snapshot)) {
      control.signal?.throwIfAborted();
      // Every asset the document describes goes beside, but the program's
      // own data; one it does not describe has no media type: in the file.
      if (!goesBeside(snapshot, id)) continue;
      const info = snapshot.assets[id]!;
      const there = listed.get(id);
      if (there === info.byteLength && !this.#damagedInFolder.has(id)) {
        inFolder.add(id);
        continue;
      }
      const content = await this.#contentFor(id, folder, wait, control);
      if (content === undefined) continue;
      try {
        // One of another size (or found damaged) is set aside, never
        // written over, and the whole copy written (rule 11 c).
        if (there !== undefined) await folder.setAside(id);
        const added = await folder.add(id, info.mediaType, content, control);
        if (added === "added") inFolder.add(id);
        else if ((await folder.list()).get(id) === info.byteLength) inFolder.add(id);
        else failed++;
        if (added === "added") this.#damagedInFolder.delete(id);
      } catch (error) {
        if (isAbort(error)) throw error;
        failed++;
      }
    }
    for (const id of inFolder) elsewhere.add(id);
    return {
      ok: true,
      external,
      folder,
      inFolder,
      elsewhere,
      notices: failed > 0 ? [notice("save-media-in-file", { name })] : [],
    };
  }

  /**
   * An asset's content to write to a media folder: what the session or the
   * store has (checked against its id, as for a file), or the media file in
   * the folder in use when that is another (saving as a new file); undefined
   * if there is none.
   */
  async #contentFor(
    id: AssetId,
    into: MediaFolder,
    wait: number,
    control: Progress,
  ): Promise<MediaContent | undefined> {
    const asset = await this.#assetForFile(id, wait, control).catch((error: unknown) => {
      if (isAbort(error)) throw error;
      return undefined;
    });
    if (asset !== undefined) return { storeKey: asset.storeKey, blob: asset.blob };
    const from = this.#folder;
    if (
      from === null ||
      from === into ||
      !this.#beside.has(id) ||
      this.#damagedInFolder.has(id)
    )
      return undefined;
    return {
      folder: from,
      blob: async () => {
        const blob = await from.blob(id);
        if (blob === undefined)
          throw new StorageError("failed", "A media file went away while it was copied");
        return blob;
      },
    };
  }

  /**
   * Brings every asset the document refers to that is only in the media
   * folder into the store, each checked against its id in the same pass
   * (rule 5 of the plan). The media in view that could not be brought
   * (missing, damaged), by name.
   */
  async #bringIntoStore(
    snapshot: DocumentSnapshot,
    control: Progress,
  ): Promise<MediaName[]> {
    const backend = this.#ctx.backend;
    const folder = this.#folder;
    const lacking = new Set<AssetId>();
    for (const id of assetsToWrite(snapshot)) {
      control.signal?.throwIfAborted();
      if (this.#unstored.has(id)) continue;
      const stored = await backend.size(keys.asset(this.slot, id)).catch(() => undefined);
      if (stored !== undefined) continue;
      if (folder === null || !this.#beside.has(id) || this.#damagedInFolder.has(id)) {
        lacking.add(id);
        continue;
      }
      const copied = await copyMediaToStore(
        folder,
        backend,
        assetKeys(this.slot, id),
        id,
        control,
      ).catch((error: unknown) => {
        if (isAbort(error)) throw error;
        return "failed" as const;
      });
      if (copied === "damaged") this.#damagedInFolder.add(id);
      if (copied !== "stored") lacking.add(id);
    }
    return assetsInUse(snapshot)
      .filter((id) => lacking.has(id))
      .map((id) => mediaName(snapshot, id));
  }

  /**
   * Stores everything, writes a last checkpoint and ends the session.
   *
   * If changes could not be stored (the store is full, gone or does not answer
   * within `closeWait`), it says so and the session stays open and goes on
   * trying: the program should offer to save as a file, and may then close with
   * `evenIfUnstored`, which ends the session anyway. The session record then
   * stays, so the next start offers what reached the store.
   */
  async close(options: { evenIfUnstored?: boolean } = {}): Promise<CloseResult> {
    if (this.#closed) return { ok: true, closed: true };
    // A save to a file that is running finishes first (docs/adr/0067).
    await this.#saves.catch(() => undefined);
    if (this.#closed) return { ok: true, closed: true };
    let problem: Notice | null = null;
    try {
      const done = await this.#within(
        (async () => {
          try {
            await this.checkpoint();
          } catch {
            // What matters is that every change is in the journal.
          }
          return this.flush();
        })(),
        this.#ctx.timing.closeWait,
      );
      if (done !== true || this.#pending.length > 0) {
        problem =
          this.#status.problem ?? notice("autosave-failed", undefined, "close timed out");
      }
    } catch (error) {
      problem = autosaveProblem(error);
    }
    if (problem && !options.evenIfUnstored) return { ok: false, closed: false, problem };
    // The end of the session is kept as a version (T23); a store that is slow
    // with it does not make the closing look as if the work were not stored.
    if (!problem)
      await this.#within(this.#autoVersion(true), this.#ctx.timing.storeWait).catch(
        () => undefined,
      );
    this.#closed = true;
    for (const detach of this.#detach) detach();
    this.#detach = [];
    for (const timer of [
      this.#flushTimer,
      this.#checkpointTimer,
      this.#retryTimer,
      this.#heartbeatTimer,
    ]) {
      if (timer !== null) this.#ctx.scheduler.clearTimeout(timer);
    }
    this.#open?.channel.close();
    if (!problem) {
      await this.#within(
        this.#ctx.backend.remove([keys.session(this.slot, this.id)]),
        this.#ctx.timing.storeWait,
      ).catch(() => {});
    }
    this.#release();
    return problem ? { ok: false, closed: true, problem } : { ok: true, closed: true };
  }

  // --- Versions (docs/adr/0043-version-history.md) ---------------------------

  /** The document's earlier versions, the newest first. */
  versions(): Promise<VersionInfo[]> {
    return listVersions(this.#ctx.backend, this.slot, this.#ctx.scheduler.now());
  }

  /** The document's picture when a version was taken, or null. */
  versionPicture(id: string): Promise<Uint8Array | null> {
    return versionPicture(this.#ctx.backend, this.slot, id);
  }

  /** A version's document in its JSON form; null if it is gone or damaged. */
  readVersion(id: string): Promise<DocumentSnapshot | null> {
    return readVersion(this.#ctx.backend, this.slot, id);
  }

  /** Keeps the document as it is now, as a version with the user's name. */
  async saveVersion(name: string): Promise<VersionResult> {
    try {
      return { ok: true, version: await this.#takeVersion("named", name.trim()) };
    } catch (error) {
      return { ok: false, problem: versionProblem(error) };
    }
  }

  /**
   * Restores a version: first keeps the document as it is now (a version of
   * the kind "restore"), then makes the document show what the version shows,
   * by ordinary changes (`restoreVersion` of @galatsa/core). `run` runs the
   * change: the editor gives its undo manager's group(), so that one undo
   * takes it back. Nothing is changed if the version cannot be read or the
   * document as it is now cannot be kept.
   */
  async restoreVersion(
    id: string,
    run: (change: () => RestoreSummary) => RestoreSummary = (change) => change(),
  ): Promise<RestoreResult> {
    const snapshot = await this.readVersion(id);
    if (!snapshot) return { ok: false, problem: notice("version-unreadable") };
    let before: VersionInfo;
    try {
      before = await this.#takeVersion("restore", "", id);
    } catch (error) {
      return { ok: false, problem: versionProblem(error) };
    }
    try {
      const summary = run(() => restoreDocumentVersion(this.doc, snapshot));
      return { ok: true, summary, before };
    } catch (error) {
      return { ok: false, problem: notice("version-unreadable", undefined, error) };
    }
  }

  /** Takes a version of the document as it is now. */
  #takeVersion(
    kind: VersionKind,
    name: string,
    restored: string | null = null,
  ): Promise<VersionInfo> {
    const state = Y.encodeStateAsUpdate(this.doc);
    const fingerprint = documentFingerprint(this.doc);
    const title = roots(this.doc).meta.get("title");
    return this.#inVersions(async () => {
      const encoded = await this.#encode(state);
      const info = await writeVersion(this.#ctx.backend, this.slot, {
        at: this.#ctx.scheduler.now(),
        kind,
        name,
        title: typeof title === "string" ? title : "",
        restored,
        fingerprint,
        encoded,
        state,
        session: this.id,
      });
      await this.#thin().catch(() => undefined);
      return info;
    });
  }

  /** Runs version work one piece at a time. */
  #inVersions<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#versions.then(work, work);
    this.#versions = next.catch(() => undefined);
    return next;
  }

  /**
   * Takes a version the program keeps (T23), from the last checkpoint: at
   * most one each AUTO_VERSION_MS while the user works, and one when the
   * session closes, in place of the newest the program took if that is
   * younger (so the end of every session is kept, and still no more than
   * one per period). Never when nothing changed since the newest version.
   * A version that cannot be taken costs nothing else: the work is stored.
   */
  async #autoVersion(closing: boolean): Promise<void> {
    const at = this.#ctx.scheduler.now();
    const checkpointed = this.#checkpointed;
    if (checkpointed === null) return;
    if (!closing && this.#newestAuto !== null && at - this.#newestAuto < AUTO_VERSION_MS)
      return;
    // At closing, only the state the last checkpoint holds (the journal has
    // everything after it, and the document changed since only if that failed).
    if (closing && checkpointed.fingerprint !== documentFingerprint(this.doc)) return;
    const title = roots(this.doc).meta.get("title");
    await this.#inVersions(async () => {
      const list = await listVersions(this.#ctx.backend, this.slot, at);
      const newestAuto = list.find((v) => v.kind !== "named") ?? null;
      this.#newestAuto = newestAuto?.at ?? null;
      if (list[0]?.fingerprint === checkpointed.fingerprint) return;
      const young = newestAuto !== null && at - newestAuto.at < AUTO_VERSION_MS;
      if (young && (!closing || newestAuto.kind !== "auto")) return;
      const info = await writeVersion(this.#ctx.backend, this.slot, {
        at,
        kind: "auto",
        name: "",
        title: typeof title === "string" ? title : "",
        fingerprint: checkpointed.fingerprint,
        encoded: checkpointed.encoded,
        state: checkpointed.state,
        session: this.id,
      });
      this.#newestAuto = at;
      if (young) await removeVersions(this.#ctx.backend, this.slot, [newestAuto.id]);
      await this.#thin(info);
    }).catch(() => undefined);
  }

  /** Removes the versions the program took that are no longer kept (T23). */
  async #thin(added?: VersionInfo): Promise<void> {
    const at = this.#ctx.scheduler.now();
    const list = await listVersions(this.#ctx.backend, this.slot, at);
    if (added && !list.some((v) => v.id === added.id)) list.push(added);
    await removeVersions(this.#ctx.backend, this.slot, versionsToRemove(list, at));
  }

  /** The work's result, or TIMED_OUT after `ms` (by the session's clock). */
  async #within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
    let timer: unknown = null;
    const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = this.#ctx.scheduler.setTimeout(() => resolve(TIMED_OUT), ms);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      if (timer !== null) this.#ctx.scheduler.clearTimeout(timer);
    }
  }

  // --- Changes --------------------------------------------------------------

  #onUpdate(update: Uint8Array, origin: unknown): void {
    if (this.#closed) return;
    this.#updates++;
    if (origin === STORAGE_ORIGIN) return;
    const now = this.#ctx.scheduler.now();
    this.#pending.push(update);
    if (this.#pending.length === 1) this.#firstPendingAt = now;
    this.#lastChangeAt = now;
    this.#dirtySince ??= now;
    this.#changes++;
    if (!this.#status.pending || !this.#status.unsavedToFile) {
      this.#setStatus({ pending: true, unsavedToFile: true });
    }
    this.#scheduleFlush();
    // The timer looks again when it fires, so it is armed once, not per change.
    if (this.#checkpointTimer === null) this.#scheduleCheckpoint();
  }

  #onMessage(message: ChannelMessage): void {
    if (this.#closed || message.session === this.id || this.#absorbed.has(message.key))
      return;
    try {
      Y.applyUpdate(this.doc, message.update, STORAGE_ORIGIN);
      this.#absorbed.add(message.key);
    } catch {
      // The entry is in the journal; the next checkpoint reads it from there.
    }
  }

  #onJournal<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#journalQueue.then(task, task);
    this.#journalQueue = run.catch(() => {});
    return run;
  }

  #onCheckpoints<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#checkpointQueue.then(task, task);
    this.#checkpointQueue = run.catch(() => {});
    return run;
  }

  #setStatus(change: Partial<SessionStatus>): void {
    const next = { ...this.#status, ...change };
    const keysOf = Object.keys(change) as (keyof SessionStatus)[];
    if (keysOf.every((key) => next[key] === this.#status[key])) return;
    this.#status = next;
    for (const listener of this.#listeners) {
      try {
        listener({ ...next });
      } catch {
        // A listener's error is not the store's.
      }
    }
  }

  #fail(error: unknown): void {
    this.#setStatus({ saving: false, problem: autosaveProblem(error) });
    this.#scheduleRetry();
  }

  // --- Timers ---------------------------------------------------------------

  #timer(current: unknown, ms: number, callback: () => void): unknown {
    if (current !== null) this.#ctx.scheduler.clearTimeout(current);
    return this.#ctx.scheduler.setTimeout(callback, Math.max(0, ms));
  }

  #scheduleFlush(): void {
    const t = this.#ctx.timing;
    const now = this.#ctx.scheduler.now();
    const delay = Math.min(
      t.journalDelay,
      this.#firstPendingAt + t.journalMaxDelay - now,
    );
    this.#flushTimer = this.#timer(this.#flushTimer, delay, () => {
      this.#flushTimer = null;
      void this.flush();
    });
  }

  #checkpointDue(): number | null {
    if (this.#dirtySince === null) return null;
    const t = this.#ctx.timing;
    let due = this.#lastChangeAt + t.checkpointIdle;
    if (this.#journalBytes < t.checkpointBytes) {
      due = Math.max(due, this.#lastCheckpointAt + t.checkpointInterval);
    }
    return Math.min(due, this.#dirtySince + t.checkpointMaxDelay);
  }

  #scheduleCheckpoint(): void {
    const due = this.#checkpointDue();
    if (due === null || this.#closed) return;
    this.#checkpointTimer = this.#timer(
      this.#checkpointTimer,
      due - this.#ctx.scheduler.now(),
      () => {
        this.#checkpointTimer = null;
        const again = this.#checkpointDue();
        if (again === null) return;
        if (again > this.#ctx.scheduler.now()) this.#scheduleCheckpoint();
        else void this.checkpoint().catch(() => {});
      },
    );
  }

  #scheduleRetry(): void {
    if (this.#retryTimer !== null || this.#closed) return;
    const delay = this.#retryDelay;
    this.#retryDelay = Math.min(this.#retryDelay * 2, 60_000);
    this.#retryTimer = this.#ctx.scheduler.setTimeout(() => {
      this.#retryTimer = null;
      void this.checkpoint().catch(() => {});
    }, delay);
  }

  #scheduleHeartbeat(): void {
    // Written also where locks tell running sessions apart: if asking the
    // locks fails, the heartbeats must be there to fall back on.
    this.#heartbeatTimer = this.#ctx.scheduler.setTimeout(() => {
      this.#heartbeatTimer = null;
      if (this.#closed) return;
      this.#record = { ...this.#record, heartbeatAt: this.#ctx.scheduler.now() };
      void this.#onJournal(() => this.#writeRecord());
      this.#scheduleHeartbeat();
    }, this.#ctx.timing.heartbeatInterval);
  }

  #attachLifecycle(): void {
    if (!this.#ctx.lifecycle) return;
    const doc = (globalThis as { document?: Document }).document;
    const win = globalThis as {
      addEventListener?: Window["addEventListener"];
      removeEventListener?: Window["removeEventListener"];
    };
    if (!doc || typeof win.addEventListener !== "function") return;
    // The tab may be closed or frozen after it is hidden: store at once.
    const onHide = () => {
      if (doc.visibilityState === "hidden") void this.flush();
    };
    const onPageHide = () => void this.flush();
    doc.addEventListener("visibilitychange", onHide);
    win.addEventListener("pagehide", onPageHide);
    this.#detach.push(() => {
      doc.removeEventListener("visibilitychange", onHide);
      win.removeEventListener?.("pagehide", onPageHide);
    });
  }

  // --- Journal --------------------------------------------------------------

  async #storeAssets(): Promise<void> {
    for (const [id, blob] of [...this.#unstored]) {
      // Read again: what is stored is what reads now, under its own id.
      const digest = await digestBlob(blob).catch(() => null);
      if (digest !== null && digest.id === id) {
        await storeAsset(this.#ctx.backend, assetKeys(this.slot, id), blob, digest);
        await this.#keepHandle(id);
      }
      this.#unstored.delete(id);
    }
    for (const id of [...this.#unstoredPreviews]) {
      const list = this.#previews.get(id);
      if (list) await storePreviews(this.#ctx.backend, this.slot, id, list);
      this.#unstoredPreviews.delete(id);
    }
  }

  async #flushNow(): Promise<boolean> {
    if (this.#flushTimer !== null) {
      this.#ctx.scheduler.clearTimeout(this.#flushTimer);
      this.#flushTimer = null;
    }
    try {
      await this.#storeAssets();
    } catch (error) {
      this.#fail(error);
      return false;
    }
    if (this.#pending.length === 0) return true;
    if (this.#generation === 0) {
      // No checkpoint yet: entries would have nothing to apply to. The next
      // checkpoint holds these changes; it is written first.
      this.#scheduleRetry();
      return false;
    }
    const taken = this.#pending.length;
    const update =
      taken === 1 ? this.#pending[0]! : Y.mergeUpdates(this.#pending.slice(0, taken));
    const seq = ++this.#seq;
    const key = keys.entry(this.slot, this.id, seq);
    const now = this.#ctx.scheduler.now();
    const bytes = encodeFrame(
      FRAME_KIND.journal,
      { session: this.id, seq, at: now },
      update,
    );
    this.#setStatus({ saving: true });
    try {
      await this.#ctx.backend.write(key, bytes);
    } catch (error) {
      this.#fail(error);
      return false;
    }
    this.#pending.splice(0, taken);
    if (this.#pending.length > 0) this.#firstPendingAt = now;
    this.#absorbed.add(key);
    this.#journalBytes += bytes.length;
    this.#retryDelay = this.#ctx.timing.retryDelay;
    this.#open?.channel.post({ session: this.id, key, update });
    this.#setStatus({
      saving: false,
      pending: this.#pending.length > 0,
      lastStoredAt: now,
      problem: null,
    });
    const record = this.#record;
    if (
      !record.unsaved ||
      record.changedAt === null ||
      now - record.changedAt >= this.#ctx.timing.changedAtResolution
    ) {
      this.#record = { ...record, unsaved: true, changedAt: now };
      await this.#writeRecord();
    }
    this.#scheduleCheckpoint();
    return true;
  }

  async #writeRecord(): Promise<void> {
    if (this.#closed) return;
    try {
      await this.#ctx.backend.write(
        keys.session(this.slot, this.id),
        encodeJson(this.#record),
      );
    } catch {
      // Only the recovery offer depends on it; the journal holds the work.
    }
  }

  async #writeInfo(changed = true): Promise<void> {
    const meta = roots(this.doc).meta;
    const title = meta.get("title");
    const documentId = meta.get("id");
    const unsavedToFile = this.#record.unsaved;
    this.#info = {
      ...this.#info,
      title: typeof title === "string" ? title : this.#info.title,
      documentId: typeof documentId === "string" ? documentId : this.#info.documentId,
      changedAt: changed ? this.#ctx.scheduler.now() : this.#info.changedAt,
      unsavedToFile,
      fileHash: unsavedToFile ? null : this.#info.fileHash,
      empty:
        roots(this.doc).elements.size +
          roots(this.doc).stops.size +
          roots(this.doc).routes.size +
          roots(this.doc).assets.size ===
        0,
    };
    try {
      await this.#ctx.backend.write(keys.info(this.slot), encodeJson(this.#info));
    } catch {
      // Descriptive only.
    }
  }

  // --- Checkpoints ----------------------------------------------------------

  /**
   * Brings in what other sessions stored: the newest readable checkpoint newer
   * than the one this session is based on, and every intact journal entry not
   * yet in the document. Damaged entries are noted, never taken as held.
   */
  async #mergeStored(): Promise<{
    generations: number[];
    base: number;
    baseIncludes: string[];
    journal: Set<string>;
  }> {
    const backend = this.#ctx.backend;
    const generations = (await backend.list(keys.checkpoints(this.slot)))
      .map(generationOf)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    let base = this.#generation;
    let baseIncludes = this.#baseIncludes;
    for (let i = generations.length - 1; i >= 0; i--) {
      const generation = generations[i]!;
      if (generation <= this.#generation) break;
      const bytes = await backend.read(keys.checkpoint(this.slot, generation));
      const loaded = bytes ? await loadCheckpoint(bytes) : null;
      if (!loaded) continue;
      const usable =
        loaded.mergeIdentityKept && lineageOf(loaded.doc) === lineageOf(this.doc);
      if (usable) {
        Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(loaded.doc), STORAGE_ORIGIN);
        for (const key of loaded.header.includes) this.#absorbed.add(key);
        base = generation;
        baseIncludes = loaded.header.includes;
      }
      loaded.doc.destroy();
      if (usable) break;
    }
    const journal = await backend.list(keys.journal(this.slot));
    const updates: Uint8Array[] = [];
    for (const key of journal) {
      if (this.#absorbed.has(key) || this.#skipped.has(key)) continue;
      const bytes = await backend.read(key);
      if (!bytes) continue;
      const frame = decodeFrame(bytes, FRAME_KIND.journal);
      if (!frame) {
        this.#skipped.add(key);
        continue;
      }
      updates.push(frame.payload);
      this.#absorbed.add(key);
    }
    applyStored(this.doc, updates);
    dropPending(this.doc);
    return { generations, base, baseIncludes, journal: new Set(journal) };
  }

  /** The encoder, with a time limit; this thread when it fails or hangs. */
  async #encode(state: Uint8Array): Promise<EncodedCheckpoint> {
    const local = () => encodeCheckpointFile(state, this.#ctx.generator);
    if (this.#encoderBroken) return local();
    let timer: unknown = null;
    const timeout = new Promise<null>((resolve) => {
      timer = this.#ctx.scheduler.setTimeout(
        () => resolve(null),
        this.#ctx.timing.checkpointTimeout,
      );
    });
    try {
      const result = await Promise.race([
        this.#ctx.encoder(state).then(
          (encoded) => encoded,
          (error: unknown) => {
            if (error instanceof FileFormatError) throw error;
            return null;
          },
        ),
        timeout,
      ]);
      if (result) return result;
      this.#encoderBroken = true;
      return local();
    } finally {
      if (timer !== null) this.#ctx.scheduler.clearTimeout(timer);
    }
  }

  /** Flushes the journal, then writes a checkpoint (one first if there is none). */
  async #flushAndCheckpoint(): Promise<void> {
    if (this.#generation === 0) await this.#checkpointNow();
    if (!(await this.flush())) {
      throw (
        this.#status.problem?.cause ??
        new StorageError("failed", "The journal could not be written")
      );
    }
    await this.#checkpointNow();
  }

  async #checkpointNow(): Promise<void> {
    if (this.#closed) return;
    if (this.#checkpointTimer !== null) {
      this.#ctx.scheduler.clearTimeout(this.#checkpointTimer);
      this.#checkpointTimer = null;
    }
    const backend = this.#ctx.backend;
    this.#setStatus({ saving: true });
    try {
      for (let attempt = 0; attempt < 8; attempt++) {
        const merged = await this.#mergeStored();
        for (const key of this.#absorbed)
          if (!merged.journal.has(key)) this.#absorbed.delete(key);
        const top = merged.generations[merged.generations.length - 1] ?? 0;
        // A newer checkpoint that was merged is this session's base from now on.
        this.#generation = merged.base;
        this.#baseIncludes = merged.baseIncludes;
        const held = new Set(merged.baseIncludes);
        const damaged = [...this.#skipped].filter((key) => merged.journal.has(key));
        if (
          this.#dirtySince === null &&
          top > 0 &&
          top === merged.base &&
          damaged.length === 0 &&
          [...merged.journal].every((key) => held.has(key))
        ) {
          break;
        }
        // The state and the list of what it holds, taken together.
        const state = Y.encodeStateAsUpdate(this.doc);
        const fingerprint = documentFingerprint(this.doc);
        const includes = [...this.#absorbed].sort();
        const changes = this.#changes;
        const encoded = await this.#encode(state);
        const generation = top + 1;
        const key = keys.checkpoint(this.slot, generation);
        const bytes = frameCheckpoint(
          {
            generation,
            base: merged.base,
            session: this.id,
            includes,
            createdAt: this.#ctx.scheduler.now(),
          },
          encoded,
          state,
        );
        // Only one session can create a generation; the one that loses merges
        // the winner's checkpoint and tries again.
        if (!(await backend.create(key, bytes))) continue;
        const back = await backend.read(key);
        this.#generation = generation;
        this.#baseIncludes = includes;
        this.#journalBytes = 0;
        this.#lastCheckpointAt = this.#ctx.scheduler.now();
        this.#dirtySince = this.#changes === changes ? null : this.#lastCheckpointAt;
        if (!sameBytes(back, bytes)) {
          // Nothing is removed: the store does not keep what it is given.
          throw new StorageError(
            "failed",
            "A checkpoint read back differs from what was written",
          );
        }
        // The previous base and what it holds stay: they are the last good copy
        // should this checkpoint be damaged later. Damaged entries hold nothing
        // that can be used, and go.
        const stale = merged.generations
          .filter((g) => g < generation && g !== merged.base)
          .map((g) => keys.checkpoint(this.slot, g));
        await backend.remove([...stale, ...merged.baseIncludes, ...damaged]);
        for (const entry of merged.baseIncludes) this.#absorbed.delete(entry);
        for (const entry of damaged) this.#skipped.delete(entry);
        await this.#writeInfo();
        this.#checkpointed = { encoded, state, fingerprint };
        await this.#autoVersion(false);
        break;
      }
      this.#setStatus({ saving: false, problem: null });
    } catch (error) {
      this.#fail(error);
      throw error;
    }
    this.#scheduleCheckpoint();
  }
}

/**
 * True for an asset that goes in the media folder: every one the document
 * describes, image files, videos, sounds and fonts alike (docs/adr/0069).
 * Their reduced versions stay in the file, so that a file without its
 * folder still shows its pictures. The program's own data (a map's piece of
 * the map data) has no reduced version and stays in the file itself
 * (`isProgramData`). An asset the document does not describe has no media
 * type to name its file by: it stays in the file too.
 */
export function goesBeside(
  snapshot: { assets: Record<string, { readonly mediaType?: unknown }> },
  id: string,
): boolean {
  return (
    Object.hasOwn(snapshot.assets, id) && !isProgramData(snapshot.assets[id]!.mediaType)
  );
}

/** How a save writes the media (docs/adr/0069). */

export interface SaveOptions extends Progress {
  thumbnail?: Uint8Array;
  /**
   * "beside": the media in a folder beside the file (turning the choice on,
   * or saving as a new file with it on; the folder is made if it is not
   * there). "one": everything in the file (turning it off). Default: as
   * the presentation has it, and a folder is then never made.
   */
  media?: "beside" | "one";
  /** The folder to write the media to, where the target has no way to its neighbours (a browser). */
  mediaFolder?: MediaFolder;
  /** Turning it off: go on without the media files that are missing or damaged. */
  withoutMissing?: boolean;
}

/** Where the media go in a save. */
type PreparedMedia =
  | {
      ok: true;
      /** The folder the file names; null for one file with everything. */
      external: ExternalMedia | null;
      /** The folder written to, or null. */
      folder: MediaFolder | null;
      /** The assets in the folder, checked: the file leaves them out. */
      inFolder: ReadonlySet<AssetId>;
      /** The assets known to be in the folder (also where it cannot be reached now). */
      elsewhere: ReadonlySet<AssetId>;
      notices: Notice[];
    }
  | { ok: false; problem: Notice };

/** An asset by its name in the document, or the start of its id. */
function mediaName(snapshot: DocumentSnapshot, id: AssetId): MediaName {
  const name = Object.hasOwn(snapshot.assets, id) ? snapshot.assets[id]!.name : undefined;
  return { id, name: name !== undefined && name !== "" ? name : id.slice(0, 15) };
}

export function assetKeys(slot: string, id: AssetId): AssetKeys {
  return { asset: keys.asset(slot, id), facts: keys.assetFacts(slot, id) };
}

/** The notice for a version that could not be kept. */
function versionProblem(error: unknown): Notice {
  const problem = autosaveProblem(error);
  return problem.code === "storage-full" || problem.code === "autosave-newer-version"
    ? problem
    : notice("version-not-saved", undefined, error);
}
