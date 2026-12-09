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
// - the files given on the command line or to a second start.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { EditorApp } from "@galatsa/editor";
import {
  useFilePickers,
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
    // (docs/adr/0064). Playing from the disk is a later step.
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
    async writeBlob(blob: Blob) {
      await invoke("file_write", new Uint8Array(await blob.arrayBuffer()), {
        headers: { "x-path": encodeURIComponent(path) },
      });
    },
    async stat(): Promise<FileStamp> {
      const s = await invoke<{ modified: number; size: number }>("file_stat", { path });
      return { lastModified: s.modified, size: s.size };
    },
  };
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
    backend: async () => desktopBackend(),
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
