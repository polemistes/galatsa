// SPDX-License-Identifier: GPL-3.0-or-later

// Files opened or saved lately, where the program can keep a way back to them:
// in a browser with the File System Access API, the file handles, which
// IndexedDB can hold. Elsewhere there is no such list. See
// docs/adr/0033-library.md.

/** A file the user opened or saved lately. */
export interface RecentFile {
  readonly id: string;
  readonly name: string;
  /** When it was last opened or saved here. */
  readonly at: number;
  /** The way back to it (a FileSystemFileHandle in a browser). */
  readonly handle: unknown;
}

export interface RecentFiles {
  /** Newest first. */
  list(): Promise<RecentFile[]>;
  /** Notes a file as opened or saved now; the same file is listed once. */
  add(handle: unknown, name: string): Promise<void>;
  remove(id: string): Promise<void>;
}

/** How many files the list keeps. */
export const RECENT_FILES_KEPT = 10;

interface SameEntry {
  isSameEntry?(other: unknown): Promise<boolean>;
}

/** True if two handles are of the same file (by the handle where it can tell, else by name). */
async function same(a: RecentFile, handle: unknown, name: string): Promise<boolean> {
  const h = handle as SameEntry | null;
  if (h !== null && typeof h === "object" && typeof h.isSameEntry === "function") {
    try {
      return await h.isSameEntry(a.handle);
    } catch {
      return false;
    }
  }
  return a.name === name && a.handle === handle;
}

function newId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The list after noting a file: it first, the same file not again, at most RECENT_FILES_KEPT. */
async function withFile(
  list: readonly RecentFile[],
  handle: unknown,
  name: string,
  now: number,
): Promise<{ next: RecentFile[]; dropped: string[] }> {
  const kept: RecentFile[] = [];
  const dropped: string[] = [];
  for (const file of list) {
    if (await same(file, handle, name)) dropped.push(file.id);
    else kept.push(file);
  }
  const next = [{ id: newId(), name, at: now, handle }, ...kept];
  for (const file of next.splice(RECENT_FILES_KEPT)) dropped.push(file.id);
  return { next, dropped };
}

/** A list in memory, for tests. */
export function memoryRecentFiles(now: () => number = Date.now): RecentFiles {
  let files: RecentFile[] = [];
  return {
    async list() {
      return [...files];
    },
    async add(handle, name) {
      files = (await withFile(files, handle, name, now())).next;
    },
    async remove(id) {
      files = files.filter((f) => f.id !== id);
    },
  };
}

const DB_NAME = "galatsa-recent-files";
const STORE = "files";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
  });
}

function isRecent(value: unknown): value is RecentFile {
  const v = value as Partial<RecentFile> | null;
  return (
    v !== null &&
    typeof v === "object" &&
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    typeof v.at === "number" &&
    v.handle !== undefined
  );
}

/**
 * The list in IndexedDB, holding file handles. Null where the browser has no
 * File System Access API (there is nothing to keep a way back to) or
 * IndexedDB cannot be opened.
 */
export async function indexedDbRecentFiles(
  options: { factory?: IDBFactory; now?: () => number } = {},
): Promise<RecentFiles | null> {
  const g = globalThis as { showOpenFilePicker?: unknown; indexedDB?: IDBFactory };
  if (typeof g.showOpenFilePicker !== "function") return null;
  const factory = options.factory ?? g.indexedDB;
  if (!factory) return null;
  const now = options.now ?? Date.now;
  let db: IDBDatabase;
  try {
    const open = factory.open(DB_NAME);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE))
        open.result.createObjectStore(STORE, { keyPath: "id" });
    };
    db = await request(open);
  } catch {
    return null;
  }
  const all = async (): Promise<RecentFile[]> => {
    const tx = db.transaction(STORE, "readonly");
    const values = await request(tx.objectStore(STORE).getAll());
    return values.filter(isRecent).sort((a, b) => b.at - a.at);
  };
  return {
    async list() {
      try {
        return await all();
      } catch {
        return [];
      }
    },
    async add(handle, name) {
      try {
        const { next, dropped } = await withFile(await all(), handle, name, now());
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        for (const id of dropped) store.delete(id);
        store.put(next[0]);
        await done(tx);
      } catch {
        // A convenience: the file was opened or saved all the same.
      }
    },
    async remove(id) {
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(id);
        await done(tx);
      } catch {
        // As above.
      }
    },
  };
}
