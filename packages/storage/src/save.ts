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
  type FilePlan,
  type PlanResult,
} from "@galatsa/format";
import type * as Y from "yjs";
import { checkStored, checkedFacts, type AssetKeys } from "./assets.ts";
import { StorageError, type StorageBackend } from "./backend.ts";
import {
  AssetChangedError,
  FileSystemLimitError,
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
  /** The asset for the file, or undefined if it cannot be had (it is left out). */
  get(id: AssetId): Promise<FileAsset | undefined>;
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
          const asset = await source.get(id);
          if (asset !== undefined) gathered.set(id, asset);
          const list = await source.previews(id).catch(() => undefined);
          if (list !== undefined && list.length > 0) previews.set(id, list);
        }
        snapshot = toSnapshot(doc);
        if (round < 3 && assetsToWrite(snapshot).some((id) => !tried.has(id))) continue;
        options.atPlan?.();
        planned = planGalatsaFile(doc, (id) => gathered.get(id)?.facts, {
          generator: options.generator,
          ...(options.thumbnail ? { thumbnail: options.thumbnail } : {}),
          previews: (id) => previews.get(id),
        });
        break;
      }
    } catch (error) {
      if (isAbort(error)) return { ok: false, problem: notice("save-cancelled") };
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
    const left = leftOutNotice(snapshot, gathered);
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
 * against its id (kept beside it), or checked now, a piece at a time; a copy
 * that fails is removed. Undefined if the store has none (or a damaged one).
 * Rejects if the store fails.
 */
export async function storedForFile(
  backend: StorageBackend,
  keys: AssetKeys,
  id: AssetId,
): Promise<FileAsset | undefined> {
  let facts = await checkedFacts(backend, keys);
  if (facts === null) {
    const checked = await checkStored(backend, keys, id);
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

/**
 * The notice for assets that visible content uses and that could not be
 * written into a file (missing, or damaged in the store), naming them; null
 * if there are none.
 */
export function leftOutNotice(
  snapshot: DocumentSnapshot,
  written: ReadonlyMap<AssetId, unknown>,
): Notice | null {
  const names: string[] = [];
  for (const id of assetsInUse(snapshot)) {
    const info = snapshot.assets[id];
    if (written.has(id) || info?.external !== undefined) continue;
    names.push(
      info?.name !== undefined && info.name !== "" ? info.name : id.slice(0, 15),
    );
  }
  return names.length === 0
    ? null
    : notice("save-assets-left-out", { count: names.length, name: names.join(", ") });
}
