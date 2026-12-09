// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/storage: the layer between the editor and the files, which keeps the
// user's work safe: autosave, the last good copy and recovery after a crash. See
// docs/adr/0006-storage.md.

export {
  StorageError,
  checkKey,
  errorKind,
  type MediaAddress,
  type StorageBackend,
  type StorageErrorKind,
} from "./backend.ts";
export { Crc32, digestBlob, type AssetDigest } from "./digest.ts";
export {
  encodeCheckpoint,
  encodeCheckpointFile,
  type CheckpointEncoder,
  type EncodedCheckpoint,
} from "./checkpoint.ts";
export {
  broadcastChannels,
  memoryChannels,
  memoryLiveness,
  systemScheduler,
  webLocksLiveness,
  type Channel,
  type ChannelFactory,
  type ChannelMessage,
  type Liveness,
  type MemoryLiveness,
  type Scheduler,
} from "./environment.ts";
export {
  AssetChangedError,
  FileSystemLimitError,
  WriteCheckError,
  blobFile,
  bytesFile,
  isAbort,
  openFileSource,
  canSaveInPlace,
  downloadTarget,
  fileHandleTarget,
  memoryFile,
  pickFileToOpen,
  pickFileToSave,
  pickMediaFolder,
  canPickMediaFolder,
  sameStamp,
  uploadedFile,
  useFilePickers,
  type FilePickers,
  type FileSource,
  type FileStamp,
  type FileTarget,
  type FileWriter,
  type MemoryFile,
  type OpenedFile,
  type Progress,
  type SaveFileType,
  type SavePart,
} from "./files.ts";
export { FAT32_MAX_FILE, checkWritten, writeFileParts } from "./stream.ts";
export {
  indexedDbBackend,
  isStoragePersisted,
  requestPersistentStorage,
  type IndexedDbOptions,
} from "./indexeddb.ts";
export {
  createMemoryStore,
  memoryBackend,
  type MemoryBackend,
  type MemoryOperation,
  type MemoryStore,
} from "./memory.ts";
export { storageMessages } from "./messages/index.ts";
export {
  fileNotices,
  noticeText,
  openProblem,
  type Notice,
  type NoticeCode,
  type Severity,
} from "./notices.ts";
export {
  DEFAULT_TIMING,
  STORAGE_ORIGIN,
  StorageSession,
  type AutosaveTiming,
  type CloseResult,
  type MediaName,
  type MediaStatus,
  type RestoreResult,
  type SaveOptions,
  type SaveResult,
  type SessionStatus,
  type VersionResult,
} from "./session.ts";
export {
  AUTO_VERSION_MS,
  AUTO_VERSIONS_BYTES,
  versionsToRemove,
  type VersionInfo,
  type VersionKind,
} from "./versions.ts";
export {
  serveCheckpoints,
  workerEncoder,
  type WorkerEncoderOptions,
  type WorkerLike,
} from "./worker.ts";
export {
  indexedDbRecentFiles,
  memoryRecentFiles,
  RECENT_FILES_KEPT,
  type RecentFile,
  type RecentFiles,
} from "./recent.ts";
export {
  DocumentStorage,
  isEmptyDoc,
  type DiscardResult,
  type OpenResult,
  type PresentationLibrary,
  type RecoveryOffer,
  type StorageOptions,
  type StoredDocument,
} from "./storage.ts";
export {
  LIBRARY_NAME_MAX,
  libraryName,
  libraryTags,
  type LibraryInfo,
} from "./layout.ts";
export type { Reusable, ReusableContent } from "./reusables.ts";
export {
  MediaFileDamagedError,
  copyMediaToStore,
  directoryMediaFolder,
  isTemporaryName,
  memoryFolder,
  setAsideName,
  temporaryName,
  type MediaAdded,
  type MediaContent,
  type MediaFolder,
  type MemoryFolder,
} from "./media-folder.ts";
