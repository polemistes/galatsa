// SPDX-License-Identifier: GPL-3.0-or-later

// The web page's side of the desktop app (docs/adr/0036-desktop-shell.md).
// The page is the web edition's; when it runs in the app (Tauri), it loads
// this module, which gives it:
//
// - the store on the file system (`desktopBackend`), through the app's
//   commands, with keys in a header and bytes as the raw body;
// - the system's dialogs for the user's files (`useFilePickers`), and file
//   targets that write atomically and can tell whether a file changed;
// - full screen through the window: the page's Fullscreen API is answered by
//   the window, since WebKitGTK leaves its own full screen by itself (0015);
// - the files given on the command line or to a second start;
// - the folder of media files beside a presentation file (`appMediaFolder`,
//   docs/adr/0069), whose files the program reads, writes and plays itself.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AssetId } from "@galatsa/core";
import type { EditorApp } from "@galatsa/editor";
import { refuseMedia } from "@galatsa/renderer";
import { mediaFileId, mediaFileName } from "@galatsa/format";
import {
  AssetChangedError,
  Crc32,
  FileSystemLimitError,
  WriteCheckError,
  MediaFileDamagedError,
  isAbort,
  useFilePickers,
  type MediaFolder,
  type OpenedFile,
  type Progress,
  type SavePart,
  type FileSource,
  type FileStamp,
  type RecentFile,
  type RecentFiles,
  type FileTarget,
  type SaveFileType,
  type StorageBackend,
} from "@galatsa/storage";
import { desktopRecentFiles, integrate, recentSource } from "./integration.ts";

/** True when the page runs in the desktop app. */
export function inDesktopApp(): boolean {
  return typeof globalThis === "object" && "__TAURI_INTERNALS__" in globalThis;
}

const bytesOf = (value: unknown): Uint8Array =>
  value instanceof Uint8Array
    ? value
    : value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value as number[]);

/**
 * How many bytes one call carries when an asset is read or written a piece
 * at a time: of calls of 1, 4 and 8 MiB, 8 were the fastest each way on
 * Linux, Windows and macOS (docs/adr/0065, "Measurements").
 */
export const DESKTOP_PIECE_BYTES = 8 * 1024 * 1024;

/**
 * How many bytes one call copies when the program copies an asset itself,
 * from a file into the store or from the store into a file (64 MiB, the most
 * the program reads in one call): the bytes do not pass through the page, so
 * the size only sets how often progress moves and how soon a stop is seen.
 */
export const DESKTOP_COPY_BYTES = 64 * 1024 * 1024;

/** The store in the app's library folder (docs/adr/0006, section 3). */
export function desktopBackend(): StorageBackend {
  const keyed = (key: string) => ({ headers: { "x-key": encodeURIComponent(key) } });
  const readRange = async (
    key: string,
    start: number,
    end: number,
  ): Promise<Uint8Array | undefined> => {
    try {
      return bytesOf(
        await invoke("store_read_range", undefined, {
          headers: {
            "x-key": encodeURIComponent(key),
            "x-start": String(Math.max(0, start)),
            "x-end": String(Math.max(0, start, end)),
          },
        }),
      );
    } catch (error) {
      if (error === "absent") return undefined;
      throw new Error(String(error), { cause: error });
    }
  };
  const size = async (key: string): Promise<number | undefined> =>
    (await invoke<number | null>("store_size", { key })) ?? undefined;
  return {
    name: "file system",
    async read(key) {
      try {
        return bytesOf(await invoke("store_read", undefined, keyed(key)));
      } catch (error) {
        if (error === "absent") return undefined;
        throw new Error(String(error), { cause: error });
      }
    },
    // A Blob here is made in the page's memory, a piece at a time: the
    // session does not keep it, and a player lets it go when it is not used
    // (docs/adr/0064). Videos and sounds do not get one: they play from the
    // disk (`playFrom`).
    blobHandles: false,
    size,
    readRange,
    async readBlob(key) {
      const length = await size(key);
      if (length === undefined) return undefined;
      // Each piece joins the Blob made so far: no list of all the pieces is
      // kept as well.
      let blob = new Blob([]);
      for (let at = 0; at < length; at += DESKTOP_PIECE_BYTES) {
        const piece = await readRange(
          key,
          at,
          Math.min(length, at + DESKTOP_PIECE_BYTES),
        );
        if (piece === undefined) return undefined;
        blob = new Blob([blob, piece as Uint8Array<ArrayBuffer>]);
      }
      return blob;
    },
    async createBlob(key, blob) {
      const write = await invoke<number | null>("store_begin", { key });
      if (write === null) return false;
      try {
        for (let at = 0; at < blob.size; at += DESKTOP_PIECE_BYTES) {
          const piece = new Uint8Array(
            await blob
              .slice(at, Math.min(blob.size, at + DESKTOP_PIECE_BYTES))
              .arrayBuffer(),
          );
          await invoke("store_append", piece, {
            headers: { "x-write": String(write) },
          });
        }
        return await invoke<boolean>("store_commit", { write });
      } catch (error) {
        await invoke("store_abort", { write }).catch(() => {});
        throw new Error(String(error), { cause: error });
      }
    },
    // An asset in a file the user opened: the program copies it into the
    // store and makes its SHA-256 and CRC-32 in the same pass
    // (docs/adr/0067); the page never holds it.
    async copyFromFile(key, path, range, control = {}) {
      const write = await invoke<number | null>("store_begin", { key });
      if (write === null) return "exists";
      try {
        const size = range.end - range.start;
        let at = 0;
        do {
          control.signal?.throwIfAborted();
          const end = Math.min(size, at + DESKTOP_COPY_BYTES);
          await invoke("store_copy_from_file", {
            write,
            path,
            at: range.start,
            start: at,
            end,
          });
          at = end;
          control.progress?.(at);
        } while (at < size);
        const checked = await invoke<{
          result: "made" | "exists" | "damaged";
          crc32: number;
        }>("store_commit_checked", { write, id: range.id });
        return checked.result === "made"
          ? { made: true, crc32: checked.crc32 }
          : checked.result;
      } catch (error) {
        await invoke("store_abort", { write }).catch(() => {});
        throw isAbort(error) ? error : new Error(String(error), { cause: error });
      }
    },
    async copyKey(from, to, id) {
      const copied = await invoke<{
        result: "made" | "exists" | "damaged" | "missing";
        crc32: number;
        size: number;
      }>("store_copy_key", { from, to, id });
      return copied.result === "made"
        ? { made: true, crc32: copied.crc32, size: copied.size }
        : copied.result;
    },
    // A video or a sound plays from the program's server on 127.0.0.1,
    // which reads the store's file a range at a time: the page never holds
    // it (docs/adr/0068). The media type is the asset's description's.
    async playFrom(key, mediaType) {
      const url = await invoke<string | null>("media_url", { key, mediaType });
      if (url === null) return undefined;
      let released = false;
      return {
        url,
        release() {
          if (released) return;
          released = true;
          void invoke("media_release", { url }).catch(() => {});
        },
      };
    },
    async list(prefix) {
      return invoke<string[]>("store_list", { prefix });
    },
    async write(key, bytes) {
      await invoke("store_write", bytes, keyed(key));
    },
    async create(key, bytes) {
      return invoke<boolean>("store_create", bytes, keyed(key));
    },
    async remove(keys) {
      if (keys.length > 0) await invoke("store_remove", { keys: [...keys] });
    },
  };
}

/** The file's name, the last part of its path. */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** A file on the disk the user chose: read, written atomically, stamped. */
export function pathTarget(path: string): FileTarget {
  return {
    name: baseName(path),
    // The way back to it for the recent files: its path.
    handle: path,
    canRead: true,
    async read() {
      return bytesOf(await invoke("file_read", { path }));
    },
    async write(bytes: Uint8Array) {
      await invoke("file_write", bytes, {
        headers: { "x-path": encodeURIComponent(path) },
      });
    },
    // An export: its pieces go to the program one at a time, never the
    // whole file at once (docs/adr/0067).
    writeBlob: (blob: Blob) => writeBlobTo(path, blob),
    async stat(): Promise<FileStamp> {
      const s = await invoke<{ modified: number; size: number }>("file_stat", { path });
      return { lastModified: s.modified, size: s.size };
    },
    // Read a piece at a time; the program copies its assets into the store
    // from the path itself (docs/adr/0067).
    async open(): Promise<OpenedFile> {
      const { size } = await invoke<{ size: number }>("file_stat", { path });
      return {
        size,
        path,
        async read(start, end) {
          const pieces: Uint8Array[] = [];
          let length = 0;
          for (let at = start; at < end; at += DESKTOP_COPY_BYTES) {
            const piece = bytesOf(
              await invoke("file_read_range", {
                path,
                start: at,
                end: Math.min(end, at + DESKTOP_COPY_BYTES),
              }),
            );
            pieces.push(piece);
            length += piece.length;
            if (piece.length < Math.min(end, at + DESKTOP_COPY_BYTES) - at) break;
          }
          if (pieces.length === 1) return pieces[0]!;
          const out = new Uint8Array(length);
          let at = 0;
          for (const piece of pieces) {
            out.set(piece, at);
            at += piece.length;
          }
          return out;
        },
      };
    },
    writeParts: (parts, control) => writePartsTo(path, parts, control),
    // The folder of media files beside it (docs/adr/0069): the program
    // finds it, by the name the file states, only beside this file.
    async mediaFolder(name, options = {}) {
      const info = await invoke<FolderInfo | null>("media_folder_beside", {
        path,
        name,
        create: options.create === true,
      });
      return info === null ? null : appMediaFolder(info);
    },
  };
}

/** A media folder as the program names it (`media_folder.rs`). */
interface FolderInfo {
  readonly folder: number;
  readonly name: string;
  readonly where: string;
  readonly writable: boolean;
}

/** The program's folders by the page's object, for a copy from one to another. */
const folderNumbers = new WeakMap<MediaFolder, number>();

/**
 * A folder of media files the program reads and writes itself
 * (`media_folder.rs`, docs/adr/0069): the page names it by a number and its
 * files by an asset's id. A video or a sound plays from the program's server
 * (docs/adr/0068), and is copied from the store or another folder into the
 * folder, and from the folder into the store, by the program, checked
 * against its id as it passes: the page never holds it.
 */
export function appMediaFolder(info: FolderInfo): MediaFolder {
  const { folder } = info;
  const listed = async (): Promise<[string, number][]> =>
    invoke<[string, number][]>("media_folder_list", { folder });
  const find = async (id: AssetId): Promise<[string, number] | undefined> =>
    (await listed()).find(([n]) => mediaFileId(n) === id);
  const copyPieces = async (
    size: number,
    step: (start: number, end: number) => Promise<unknown>,
    control: Progress,
  ): Promise<void> => {
    let at = 0;
    do {
      control.signal?.throwIfAborted();
      const end = Math.min(size, at + DESKTOP_COPY_BYTES);
      await step(at, end);
      at = end;
      control.progress?.(at, size);
    } while (at < size);
  };
  const self: MediaFolder = {
    name: info.name,
    where: info.where,
    writable: info.writable,
    async list() {
      const out = new Map<AssetId, number>();
      for (const [n, size] of await listed()) {
        const id = mediaFileId(n);
        if (id !== null && !out.has(id)) out.set(id, size);
      }
      return out;
    },
    // Read a piece at a time into the page's memory, for what is not
    // played; a video or a sound plays from the server (`playFrom`).
    async blob(id) {
      const found = await find(id);
      if (found === undefined) return undefined;
      const [name, size] = found;
      let blob = new Blob([]);
      for (let at = 0; at < size; at += DESKTOP_PIECE_BYTES) {
        const piece = bytesOf(
          await invoke("media_folder_read_range", {
            folder,
            name,
            start: at,
            end: Math.min(size, at + DESKTOP_PIECE_BYTES),
          }),
        );
        blob = new Blob([blob, piece as Uint8Array<ArrayBuffer>]);
      }
      return blob;
    },
    async digest(id, control = {}) {
      const found = await find(id);
      if (found === undefined) return undefined;
      const begun = await invoke<{ reading: number; size: number } | null>(
        "media_folder_digest_begin",
        { folder, name: found[0] },
      );
      if (begun === null) return undefined;
      const { reading, size } = begun;
      try {
        let done = 0;
        for (;;) {
          control.signal?.throwIfAborted();
          const got = await invoke<number>("media_folder_digest_step", {
            reading,
            bytes: DESKTOP_COPY_BYTES,
          });
          if (got === 0) break;
          done += got;
          control.progress?.(done, size);
        }
        return await invoke<{ id: AssetId; crc32: number; size: number }>(
          "media_folder_digest_finish",
          { reading },
        );
      } catch (error) {
        void invoke("media_folder_digest_abort", { reading }).catch(() => {});
        throw isAbort(error) ? error : new Error(String(error), { cause: error });
      }
    },
    async playFrom(id, mediaType) {
      const found = await find(id);
      if (found === undefined) return undefined;
      const url = await invoke<string | null>("media_folder_url", {
        folder,
        name: found[0],
        mediaType,
      });
      if (url === null) return undefined;
      let released = false;
      return {
        url,
        release() {
          if (released) return;
          released = true;
          void invoke("media_release", { url }).catch(() => {});
        },
      };
    },
    async add(id, mediaType, from, control = {}) {
      const name = mediaFileName(id, mediaType);
      const adding = await invoke<number | null>("media_folder_add_begin", {
        folder,
        name,
      });
      if (adding === null) return "exists";
      try {
        const other =
          from.folder === undefined ? undefined : folderNumbers.get(from.folder);
        const inOther =
          other === undefined || from.folder === undefined
            ? undefined
            : (await from.folder.list()).has(id)
              ? await appMediaFolderName(other, id)
              : undefined;
        if (from.storeKey !== undefined && from.storeKey !== null) {
          const key = from.storeKey;
          const size = await invoke<number | null>("store_size", { key });
          if (size === null) throw new Error(`absent: ${key}`);
          await copyPieces(
            size,
            (start, end) =>
              invoke("media_folder_add_from_store", { adding, key, start, end }),
            control,
          );
        } else if (other !== undefined && inOther !== undefined) {
          await copyPieces(
            inOther[1],
            (start, end) =>
              invoke("media_folder_add_from_folder", {
                adding,
                folder: other,
                name: inOther[0],
                start,
                end,
              }),
            control,
          );
        } else {
          const blob = await from.blob();
          for (let at = 0; at < blob.size; at += DESKTOP_PIECE_BYTES) {
            control.signal?.throwIfAborted();
            const piece = new Uint8Array(
              await blob
                .slice(at, Math.min(blob.size, at + DESKTOP_PIECE_BYTES))
                .arrayBuffer(),
            );
            await invoke("media_folder_add_bytes", piece, {
              headers: { "x-adding": String(adding) },
            });
            control.progress?.(at + piece.length, blob.size);
          }
        }
        control.signal?.throwIfAborted();
        // The program reads it back from the disk and checks it, and names
        // it only if the name is free.
        const result = await invoke<"added" | "exists" | "damaged">(
          "media_folder_add_commit",
          { adding, id },
        );
        if (result === "damaged") throw new MediaFileDamagedError(id);
        return result;
      } catch (error) {
        await invoke("media_folder_add_abort", { adding }).catch(() => {});
        throw isAbort(error) || error instanceof Error
          ? error
          : new Error(String(error), { cause: error });
      }
    },
    async setAside(id) {
      const found = await find(id);
      if (found !== undefined)
        await invoke("media_folder_set_aside", { folder, name: found[0] });
    },
    async tidy() {
      await invoke("media_folder_tidy", { folder });
    },
    async copyToStore(key, id, control = {}) {
      const found = await find(id);
      if (found === undefined) return "missing";
      const [name, size] = found;
      const write = await invoke<number | null>("store_begin", { key });
      if (write === null) return "exists";
      try {
        await copyPieces(
          size,
          (start, end) =>
            invoke("store_copy_from_media", { write, folder, name, start, end }),
          control,
        );
        const checked = await invoke<{
          result: "made" | "exists" | "damaged";
          crc32: number;
        }>("store_commit_checked", { write, id });
        return checked.result === "made"
          ? { made: true, crc32: checked.crc32, size }
          : checked.result;
      } catch (error) {
        await invoke("store_abort", { write }).catch(() => {});
        throw isAbort(error) ? error : new Error(String(error), { cause: error });
      }
    },
  };
  folderNumbers.set(self, folder);
  return self;
}

/** The name and size of an asset's media file in the program's folder `folder`. */
async function appMediaFolderName(
  folder: number,
  id: AssetId,
): Promise<[string, number] | undefined> {
  const list = await invoke<[string, number][]>("media_folder_list", { folder });
  return list.find(([n]) => mediaFileId(n) === id);
}

/**
 * A presentation saved to the file at `path` from its parts
 * (docs/adr/0067): the bytes the layer made go to the program a piece at a
 * time; an asset in the store is copied by the program from there; one only
 * in the page (not yet stored) goes as bytes, its CRC-32 checked as it goes.
 * The program writes a temporary file, reads it through and checks it, and
 * only then renames it over the user's file. Progress counts writing and
 * checking: twice the file's size.
 */
async function writePartsTo(
  path: string,
  parts: readonly SavePart[],
  control: Progress,
): Promise<void> {
  let total = 0;
  for (const part of parts)
    total += part.kind === "bytes" ? part.bytes.length : part.size;
  const report = (done: number): void => control.progress?.(done, total * 2);
  const signal = control.signal;
  signal?.throwIfAborted();
  const save = await invoke<number>("save_begin", { path });
  const sendBytes = async (bytes: Uint8Array): Promise<void> => {
    await invoke("save_bytes", bytes, { headers: { "x-save": String(save) } });
  };
  let done = 0;
  try {
    for (const part of parts) {
      if (part.kind === "bytes") {
        for (let at = 0; at < part.bytes.length; at += DESKTOP_PIECE_BYTES) {
          signal?.throwIfAborted();
          const piece = part.bytes.subarray(at, at + DESKTOP_PIECE_BYTES);
          await sendBytes(piece);
          done += piece.length;
          report(done);
        }
      } else if (part.storeKey !== null) {
        let at = 0;
        do {
          signal?.throwIfAborted();
          const end = Math.min(part.size, at + DESKTOP_COPY_BYTES);
          await invoke("save_asset", {
            save,
            key: part.storeKey,
            id: part.id,
            size: part.size,
            crc32: part.crc32,
            start: at,
            end,
          });
          done += end - at;
          at = end;
          report(done);
        } while (at < part.size);
      } else {
        const blob = await part.blob();
        if (blob.size !== part.size) throw new AssetChangedError(part.id);
        const crc = new Crc32();
        for (let at = 0; at < part.size; at += DESKTOP_PIECE_BYTES) {
          signal?.throwIfAborted();
          const piece = new Uint8Array(
            await blob
              .slice(at, Math.min(part.size, at + DESKTOP_PIECE_BYTES))
              .arrayBuffer(),
          );
          crc.update(piece);
          await sendBytes(piece);
          done += piece.length;
          report(done);
        }
        if (crc.value() !== part.crc32) throw new AssetChangedError(part.id);
      }
    }
    for (;;) {
      signal?.throwIfAborted();
      const checked = await invoke<{ done: number; total: number }>("save_check", {
        save,
      });
      report(total + checked.done);
      if (checked.done >= checked.total) break;
    }
    await invoke("save_finish", { save });
  } catch (error) {
    // The program gives a save up by itself when one of its calls fails.
    await invoke("save_abort", { save }).catch(() => {});
    throw saveError(error);
  }
}

/**
 * A Blob (an export) saved to the file at `path` as `writePartsTo` saves a
 * presentation: a piece at a time, checked, then put in place.
 */
async function writeBlobTo(path: string, blob: Blob): Promise<void> {
  const save = await invoke<number>("save_begin", { path });
  try {
    for (let at = 0; at < blob.size; at += DESKTOP_PIECE_BYTES) {
      const end = Math.min(blob.size, at + DESKTOP_PIECE_BYTES);
      const piece = new Uint8Array(await blob.slice(at, end).arrayBuffer());
      await invoke("save_bytes", piece, { headers: { "x-save": String(save) } });
    }
    for (;;) {
      const checked = await invoke<{ done: number; total: number }>("save_check", {
        save,
      });
      if (checked.done >= checked.total) break;
    }
    await invoke("save_finish", { save });
  } catch (error) {
    await invoke("save_abort", { save }).catch(() => {});
    throw saveError(error);
  }
}

/** An error of a save in the program, as the storage layer's kind. */
function saveError(error: unknown): unknown {
  if (isAbort(error) || error instanceof Error) return error;
  const text = String(error);
  const changed = /^asset-changed: (sha256-[0-9a-f]{64})$/.exec(text);
  if (changed !== null)
    return new AssetChangedError(changed[1] as AssetChangedError["id"]);
  if (text.startsWith("write-check")) return new WriteCheckError(text);
  if (text.startsWith("file-system-limit"))
    return new FileSystemLimitError(text, { cause: error });
  return new Error(text, { cause: error });
}

/** The system's dialogs, for every place the program opens or saves a file. */
function installPickers(): void {
  useFilePickers({
    async open(typeLabel) {
      const path = await invoke<string | null>("pick_open", {
        label: typeLabel,
        extensions: ["galatsa"],
      });
      return path === null ? null : pathTarget(path);
    },
    async save(suggestedName: string, typeLabel: string, type?: SaveFileType) {
      const path = await invoke<string | null>("pick_save", {
        name: suggestedName,
        label: typeLabel,
        extensions: type === undefined ? ["galatsa"] : [...type.extensions],
      });
      return path === null ? null : pathTarget(path);
    },
    async folder() {
      const info = await invoke<FolderInfo | null>("media_folder_pick");
      return info === null ? null : appMediaFolder(info);
    },
  });
}

/**
 * The Fullscreen API answered by the window: an element asking for full
 * screen gets the window's, `document.fullscreenElement` is that element,
 * and "fullscreenchange" fires as in a browser, also when the window leaves
 * full screen by itself (the window manager, a change of screens).
 */
function installFullscreen(): void {
  let element: Element | null = null;
  const changed = (): void => {
    document.dispatchEvent(new Event("fullscreenchange"));
  };
  Object.defineProperty(Document.prototype, "fullscreenElement", {
    configurable: true,
    get: () => element,
  });
  Object.defineProperty(Document.prototype, "fullscreenEnabled", {
    configurable: true,
    get: () => true,
  });
  const enter = async (asking: Element): Promise<void> => {
    await invoke("set_fullscreen", { on: true });
    element = asking;
    changed();
  };
  Element.prototype.requestFullscreen = function (this: Element) {
    return enter(this);
  };
  Document.prototype.exitFullscreen = async function () {
    if (element === null) return;
    element = null;
    await invoke("set_fullscreen", { on: false });
    changed();
  };
  // The window can leave full screen without the page asking.
  window.addEventListener("resize", () => {
    if (element === null) return;
    void invoke<boolean>("is_fullscreen").then((full) => {
      if (!full && element !== null) {
        element = null;
        changed();
      }
    });
  });
}

/** Opens files given to the app, one after the other, in place of the open document. */
async function openGiven(app: EditorApp, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    try {
      const result = await app.openFile(pathTarget(path));
      if (!result.ok) app.state.document?.addNotices([result.problem]);
    } catch (error) {
      console.error(error);
    }
  }
}

/**
 * The screens, for the presentation (`ScreenChoice` in the player). Whether
 * there is more than one must be known the moment a presentation starts (the
 * notes' window opens from that key press or click, or not at all), so it is
 * asked for now and again every few seconds and when the window gets focus.
 */
function installScreens(): void {
  type Screen = {
    id: number;
    name: string;
    width: number;
    height: number;
    audience: boolean;
  };
  let several = false;
  const list = async (): Promise<Screen[]> => {
    const screens = await invoke<Screen[]>("screens");
    several = screens.length > 1;
    return screens;
  };
  const refresh = (): void => {
    if (document.visibilityState === "visible") void list().catch(() => undefined);
  };
  refresh();
  window.addEventListener("focus", refresh);
  window.setInterval(refresh, SCREENS_MS);
  (globalThis as { galatsaScreens?: unknown }).galatsaScreens = {
    get several() {
      return several;
    },
    list,
    show: (id?: number) => invoke<boolean>("present_on", { id: id ?? null }),
    back: () => invoke<void>("set_fullscreen", { on: false }),
  };
}

/**
 * How often the screens are counted (Claude's choice: a projector plugged in
 * is seen within this long; the count is a quick call to the program).
 */
const SCREENS_MS = 3000;

/** What this machine lacks to play videos and sounds (`media_engine.rs`). */
let mediaMissing: string[] = [];

/** Installs what the page needs before the program starts. */
export function installDesktop(): {
  backend: () => Promise<StorageBackend>;
  recentFiles: () => Promise<RecentFiles>;
  recentSource: (file: RecentFile) => FileSource;
} {
  installPickers();
  installFullscreen();
  installScreens();
  return {
    backend: async () => {
      // Before any page of the program makes a media element: on Linux
      // without GStreamer's plugins, the first one would stop the page.
      mediaMissing = await invoke<string[]>("media_engine").catch(() => []);
      refuseMedia(mediaMissing);
      return desktopBackend();
    },
    recentFiles: async () => desktopRecentFiles(),
    recentSource,
  };
}

/**
 * After the program has started: opens the files given at the start, and
 * those a second start gives; runs a check when one was asked for
 * (scripts/desktop-check.ts).
 */
export async function afterStart(app: EditorApp): Promise<void> {
  await integrate(app);
  if (mediaMissing.length > 0)
    refuseMedia(mediaMissing, () => {
      void invoke("tell", {
        title: app.i18n.t("web:desktop.media.title"),
        message: app.i18n.t("web:desktop.media.missing", {
          packages: mediaMissing.join("\n"),
        }),
      }).catch(() => {});
    });
  await listen<string[]>("galatsa://files", (event) => {
    void openGiven(app, event.payload);
  });
  const given = await invoke<string[]>("take_files");
  await openGiven(app, given);
  if (await invoke<boolean>("measure_mode")) {
    const { measure } = await import("./measure.ts");
    await measure(app);
    return;
  }
  const check = await invoke<string | null>("check_mode");
  if (check !== null) {
    const { runCheck } = await import("./check.ts");
    await runCheck(app, check);
  }
}
