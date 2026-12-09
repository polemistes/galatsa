// SPDX-License-Identifier: GPL-3.0-or-later

// A document written to the user's file (docs/adr/0067-saving-and-opening-in-
// pieces.md): the file planned at one moment, from the assets' facts (their
// size and CRC-32), and written a piece at a time from handles, never whole;
// then read back and checked. Shared by a session's save and an export of a
// stored document.

import type { AssetId, DocumentSnapshot } from "@galatsa/core";
import { toSnapshot } from "@galatsa/core/ydoc";
import {
  assetsToWrite,
  planGalatsaFile,
  type AssetFacts,
  type AssetPreview,
  type ExternalMedia,
  type FilePlan,
  type PlanResult,
} from "@galatsa/format";
import type * as Y from "yjs";
import { checkStored, checkedFacts, type AssetKeys } from "./assets.ts";
import { StorageError, type StorageBackend } from "./backend.ts";
import {
  AssetChangedError,
  FileSystemLimitError,
  StoreNoAnswerError,
  WriteCheckError,
  isAbort,
  type FileTarget,
  type Progress,
  type SavePart,
} from "./files.ts";
import { fileNotices, notice, saveProblem, type Notice } from "./notices.ts";
import { assetsInUse } from "@galatsa/format";
import { writeFileParts } from "./stream.ts";

/** An asset as a file needs it: its facts, and where its content is. */
export interface FileAsset {
  readonly facts: AssetFacts;
  /** The store's key, where the store holds a checked copy; null if only the session does. */
  readonly storeKey: string | null;
  /** A handle to the content. */
  blob(): Promise<Blob>;
}

/** Where the assets of a document being saved come from. */
export interface AssetsForFile {
  /**
   * The asset for the file, or undefined if the store says it does not have
   * it, or has only a damaged copy (it is left out and named). A copy that
   * has to be checked first is checked however long that takes, reporting
   * to `control` and stopped by it. Rejects with StoreNoAnswerError when the
   * store does not answer in time and there is no other handle (the save
   * then fails, and the old file stays).
   */
  get(id: AssetId, control: Progress): Promise<FileAsset | undefined>;
  /**
   * Its content in the file was not what was checked: the copy it came from
   * is checked again, and removed if damaged. True if it was (the file is
   * then written again without it).
   */
  damaged(id: AssetId): Promise<boolean>;
  /** The asset's reduced versions, if any. */
  previews(id: AssetId): Promise<readonly AssetPreview[] | undefined>;
}

export interface DocumentFileOptions extends Progress {
  readonly generator: string;
  readonly thumbnail?: Uint8Array;
  /** Called at the moment the file is planned: what it holds is the document then. */
  readonly atPlan?: () => void;
  /** The media folder beside the file it names (docs/adr/0069). */
  readonly external?: ExternalMedia;
  /** The assets in that folder, checked: the file leaves them out. */
  readonly inFolder?: ReadonlySet<AssetId>;
  /**
   * The assets that are to be in the folder (also where it cannot be
   * reached now): not named as left out of the file.
   */
  readonly elsewhere?: ReadonlySet<AssetId>;
}

export type DocumentFileResult =
  | {
      ok: true;
      notices: Notice[];
      /** The parts written, in order. */
      parts: readonly SavePart[];
      size: number;
    }
  | { ok: false; problem: Notice };

/**
 * Writes a document to a file, with its assets, as one file the target
 * replaces atomically, and checks it. An asset found damaged while it is
 * written is removed from where it came from, and the file is written once
 * more without it.
 */
export async function writeDocumentFile(
  doc: Y.Doc,
  target: FileTarget,
  source: AssetsForFile,
  options: DocumentFileOptions,
): Promise<DocumentFileResult> {
  const download = !target.canRead;
  for (let attempt = 0; ; attempt++) {
    const gathered = new Map<AssetId, FileAsset>();
    const previews = new Map<AssetId, readonly AssetPreview[]>();
    const tried = new Set<AssetId>();
    let snapshot: DocumentSnapshot;
    let planned: PlanResult;
    try {
      // The assets the document uses; a change while they are gathered
      // can add some, so they are gathered again, a few times at most
      // (Claude's choice: a document being edited still gets saved, with
      // what is left out named).
      for (let round = 0; ; round++) {
        for (const id of assetsToWrite(toSnapshot(doc))) {
          if (tried.has(id)) continue;
          tried.add(id);
          options.signal?.throwIfAborted();
          // One in the folder beside the file is not written into it; its
          // reduced versions are, so that the file shows its pictures
          // without the folder (docs/adr/0069).
          if (!options.inFolder?.has(id)) {
            const asset = await source.get(id, {
              ...(options.progress ? { progress: options.progress } : {}),
              ...(options.signal ? { signal: options.signal } : {}),
            });
            if (asset !== undefined) gathered.set(id, asset);
          }
          const list = await source.previews(id).catch(() => undefined);
          if (list !== undefined && list.length > 0) previews.set(id, list);
        }
        snapshot = toSnapshot(doc);
        if (round < 3 && assetsToWrite(snapshot).some((id) => !tried.has(id))) continue;
        options.atPlan?.();
        planned = planGalatsaFile(doc, (id) => gathered.get(id)?.facts, {
          generator: options.generator,
          ...(options.external ? { external: options.external } : {}),
          ...(options.thumbnail ? { thumbnail: options.thumbnail } : {}),
          previews: (id) => previews.get(id),
        });
        break;
      }
    } catch (error) {
      if (isAbort(error))
        return { ok: false, problem: notice("save-cancelled", { name: target.name }) };
      if (error instanceof StoreNoAnswerError)
        return {
          ok: false,
          problem: notice(
            "save-store-no-answer",
            { name: assetName(toSnapshot(doc), error.id) },
            error,
          ),
        };
      return { ok: false, problem: saveProblem(error, target.name, download) };
    }
    const parts = partsOf(planned.plan, gathered);
    try {
      await writeFileParts(target, parts, options);
    } catch (error) {
      if (isAbort(error))
        return { ok: false, problem: notice("save-cancelled", { name: target.name }) };
      if (error instanceof AssetChangedError) {
        if (attempt === 0 && (await source.damaged(error.id).catch(() => false)))
          continue;
        return {
          ok: false,
          problem: notice("save-verify-failed", { name: target.name }, error),
        };
      }
      if (error instanceof WriteCheckError)
        return {
          ok: false,
          problem: notice("save-verify-failed", { name: target.name }, error),
        };
      if (error instanceof FileSystemLimitError)
        return {
          ok: false,
          problem: notice("save-file-system-limit", { name: target.name }, error),
        };
      return { ok: false, problem: saveProblem(error, target.name, download) };
    }
    const notices = fileNotices(planned.warnings);
    const left = leftOutNotice(snapshot, gathered, options.elsewhere);
    if (left !== null) notices.push(left);
    return { ok: true, notices, parts, size: planned.plan.size };
  }
}

/** The plan's parts with each asset's content found. */
function partsOf(
  plan: FilePlan,
  assets: ReadonlyMap<AssetId, FileAsset>,
): readonly SavePart[] {
  return plan.parts.map((part): SavePart => {
    if (part.kind === "bytes") return part;
    const asset = assets.get(part.id)!;
    return {
      kind: "asset",
      id: part.id,
      size: part.size,
      crc32: part.crc32,
      storeKey: asset.storeKey,
      blob: () => asset.blob(),
    };
  });
}

/**
 * An asset in the store, for a file: its facts if its copy has been checked
 * against its id (kept beside it; `known`, where the caller read them), or
 * checked now, a piece at a time, reporting the bytes checked of the copy's
 * size to `control` and stopped by it; a copy that fails is removed.
 * Undefined if the store has none (or a damaged one). Rejects if the store
 * fails, and with an "AbortError" when stopped.
 */
export async function storedForFile(
  backend: StorageBackend,
  keys: AssetKeys,
  id: AssetId,
  control: Progress = {},
  known?: AssetFacts | null,
): Promise<FileAsset | undefined> {
  let facts = known === undefined ? await checkedFacts(backend, keys) : known;
  if (facts === null) {
    const size = await backend.size(keys.asset);
    if (size === undefined) return undefined;
    let done = 0;
    const checked = await checkStored(backend, keys, id, {
      ...(control.signal ? { signal: control.signal } : {}),
      progress: (bytes) => control.progress?.((done += bytes), size),
    });
    if (checked === "damaged" || checked === "missing") return undefined;
    facts = checked;
  }
  return {
    facts,
    storeKey: keys.asset,
    async blob() {
      const blob = await backend.readBlob(keys.asset);
      if (blob === undefined)
        throw new StorageError("failed", "A stored asset went away while it was saved");
      return blob;
    },
  };
}

/** An asset's name as the document gives it, or the start of its id. */
function assetName(snapshot: DocumentSnapshot, id: AssetId): string {
  const name = snapshot.assets[id]?.name;
  return name !== undefined && name !== "" ? name : id.slice(0, 15);
}

/**
 * The notice for assets that visible content uses and that could not be
 * written into a file (missing, or damaged in the store), naming them; null
 * if there are none.
 */
export function leftOutNotice(
  snapshot: DocumentSnapshot,
  written: ReadonlyMap<AssetId, unknown>,
  elsewhere?: ReadonlySet<AssetId>,
): Notice | null {
  const names: string[] = [];
  for (const id of assetsInUse(snapshot)) {
    const info = snapshot.assets[id];
    if (written.has(id) || elsewhere?.has(id)) continue;
    names.push(
      info?.name !== undefined && info.name !== "" ? info.name : id.slice(0, 15),
    );
  }
  return names.length === 0
    ? null
    : notice("save-assets-left-out", { count: names.length, name: names.join(", ") });
}
