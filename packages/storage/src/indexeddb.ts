// SPDX-License-Identifier: GPL-3.0-or-later

// A storage backend in the browser's IndexedDB. Section 3 of
// docs/adr/0006-storage.md.

import { StorageError, checkKey, errorKind, type StorageBackend } from "./backend.ts";

const STORE = "blobs";

export interface IndexedDbOptions {
  /** The database name (default "galatsa-storage"). */
  name?: string;
  /** The IndexedDB factory (default `globalThis.indexedDB`). */
  factory?: IDBFactory;
  /**
   * Durability of writes. "strict" (the default) asks the browser to flush to
   * disk before a write resolves, where the browser supports the hint.
   */
  durability?: "strict" | "relaxed" | "default";
}

function wrap(error: unknown, what: string): StorageError {
  if (error instanceof StorageError) return error;
  const name = (error as { name?: unknown } | null)?.name;
  return new StorageError(
    errorKind(error),
    `IndexedDB ${what} failed${typeof name === "string" ? ` (${name})` : ""}`,
    { cause: error },
  );
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // A request's error reaches the transaction before the transaction has
    // an error of its own (WebKit gives none then): the request's is the one.
    tx.onerror = (event) =>
      reject(
        (event.target as { error?: DOMException | null } | null)?.error ??
          tx.error ??
          new StorageError("failed", "A request failed"),
      );
    tx.onabort = () =>
      reject(tx.error ?? new StorageError("failed", "Transaction aborted"));
  });
}

function toBytes(value: unknown): Uint8Array | undefined {
  if (value === undefined) return undefined;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new StorageError("failed", "IndexedDB returned a value that is not bytes");
}

/**
 * A stored value as a Blob. Assets are stored as Blobs, which the browser
 * keeps in files of their own; values stored as bytes (everything else, and
 * the assets of documents stored before assets were Blobs) are made a Blob
 * in memory.
 */
function toBlob(value: unknown): Blob | undefined {
  if (value === undefined) return undefined;
  if (value instanceof Blob) return value;
  return new Blob([toBytes(value) as Uint8Array<ArrayBuffer>]);
}

/** A stored value's bytes, whether it was stored as bytes or as a Blob. */
async function valueBytes(value: unknown): Promise<Uint8Array | undefined> {
  if (value instanceof Blob) {
    try {
      return new Uint8Array(await value.arrayBuffer());
    } catch (error) {
      throw new StorageError("failed", "IndexedDB could not read a stored Blob", {
        cause: error,
      });
    }
  }
  return toBytes(value);
}

/**
 * True for errors that say the browser will not store a Blob in IndexedDB,
 * as opposed to a full or broken store. Which names the engines give is from
 * memory, so the refusal is also recognised by its message; and any other
 * failure to store a Blob is tried once more as bytes (WebKit without a
 * profile on the disk refuses Blobs, docs/adr/0065).
 */
function refusesBlobs(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  const message = String((error as { message?: unknown } | null)?.message ?? "");
  return (
    name === "DataCloneError" ||
    name === "NotSupportedError" ||
    (name === "UnknownError" && /blob/i.test(message))
  );
}

/**
 * Opens (and creates if needed) the IndexedDB database. Rejects with a
 * StorageError of kind "unavailable" where IndexedDB cannot be used (some private
 * modes, blocked storage).
 */
export async function indexedDbBackend(
  options: IndexedDbOptions = {},
): Promise<StorageBackend> {
  const name = options.name ?? "galatsa-storage";
  const factory =
    options.factory ?? (globalThis as { indexedDB?: IDBFactory }).indexedDB ?? undefined;
  if (!factory) throw new StorageError("unavailable", "IndexedDB is not available");
  const durability = options.durability ?? "strict";

  const connect = async (): Promise<IDBDatabase> => {
    let opened: IDBDatabase;
    try {
      // No version: a database that another program upgraded still opens.
      const open = factory.open(name);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(STORE))
          open.result.createObjectStore(STORE);
      };
      opened = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
        open.onblocked = () =>
          reject(new StorageError("unavailable", "IndexedDB is blocked by another tab"));
      });
    } catch (error) {
      throw new StorageError("unavailable", "IndexedDB could not be opened", {
        cause: error,
      });
    }
    // A newer version of the database elsewhere: let it upgrade. The browser
    // may also close the connection itself (site data cleared). Either way the
    // next operation opens a new connection.
    opened.onversionchange = () => {
      opened.close();
      if (db === opened) db = null;
    };
    opened.onclose = () => {
      if (db === opened) db = null;
    };
    return opened;
  };
  let db: IDBDatabase | null = await connect();
  let closed = false;
  /** The browser refused to store a Blob once: content goes as bytes. */
  let blobsRefused = false;
  /** The value under a key, as stored. */
  const get = (what: string, key: string) =>
    run(what, "readonly", async (t) => request<unknown>(t.objectStore(STORE).get(key)));

  /**
   * Runs one transaction, on a new connection if the old one was closed. A
   * transaction that could not start or was aborted wrote nothing, so it is
   * tried once more on a fresh connection.
   */
  const run = async <T>(
    what: string,
    mode: IDBTransactionMode,
    body: (t: IDBTransaction) => Promise<T>,
  ): Promise<T> => {
    if (closed) throw new StorageError("unavailable", "The backend was closed");
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        db ??= await connect();
        const t =
          mode === "readwrite"
            ? db.transaction(STORE, mode, { durability })
            : db.transaction(STORE, mode);
        return await body(t);
      } catch (error) {
        lastError = error;
        const errorName = (error as { name?: unknown } | null)?.name;
        if (errorName !== "InvalidStateError" && errorName !== "AbortError") break;
        db = null;
      }
    }
    throw wrap(lastError, what);
  };

  return {
    name: `indexeddb:${name}`,
    async read(key) {
      checkKey(key);
      return valueBytes(
        await run("read", "readonly", async (t) =>
          request<unknown>(t.objectStore(STORE).get(key)),
        ),
      );
    },
    async list(prefix) {
      return run("list", "readonly", async (t) => {
        const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`, false, true);
        const keys = await request(t.objectStore(STORE).getAllKeys(range));
        return keys.filter((key): key is string => typeof key === "string");
      });
    },
    async write(key, bytes) {
      checkKey(key);
      await run("write", "readwrite", async (t) => {
        t.objectStore(STORE).put(bytes.slice(), key);
        await done(t);
      });
    },
    async create(key, bytes) {
      checkKey(key);
      return run("create", "readwrite", async (t) => {
        const store = t.objectStore(STORE);
        let created = false;
        // Checking and adding in one transaction is atomic.
        const count = store.count(key);
        count.onsuccess = () => {
          if (count.result === 0) {
            store.add(bytes.slice(), key);
            created = true;
          }
        };
        await done(t);
        return created;
      });
    },
    async remove(keys) {
      for (const key of keys) checkKey(key);
      if (keys.length === 0) return;
      await run("remove", "readwrite", async (t) => {
        const store = t.objectStore(STORE);
        for (const key of keys) store.delete(key);
        await done(t);
      });
    },
    blobHandles: true,
    async readBlob(key) {
      checkKey(key);
      return toBlob(await get("readBlob", key));
    },
    async createBlob(key, blob) {
      checkKey(key);
      // The Blob itself goes into the store: the browser copies its content
      // to a file of its own when the transaction commits, without it passing
      // through this page's memory (measured in docs/adr/0006, section 4.4).
      // Where the browser refuses Blobs, the content is stored as bytes.
      const add = (value: Blob | Uint8Array) =>
        run("createBlob", "readwrite", async (t) => {
          const store = t.objectStore(STORE);
          let created = false;
          // Checking and adding in one transaction is atomic.
          const count = store.count(key);
          count.onsuccess = () => {
            if (count.result === 0) {
              store.add(value, key);
              created = true;
            }
          };
          await done(t);
          return created;
        });
      if (!blobsRefused) {
        try {
          return await add(blob);
        } catch (error) {
          // A full store takes the bytes no better.
          if (errorKind(error) === "full") throw error;
          const cause = error instanceof StorageError ? error.cause : error;
          // Known refusals hold for the whole session; anything else is
          // tried as bytes for this content only.
          if (refusesBlobs(cause)) blobsRefused = true;
        }
      }
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await blob.arrayBuffer());
      } catch (error) {
        throw new StorageError("failed", "A Blob could not be read to store it", {
          cause: error,
        });
      }
      return add(bytes);
    },
    async size(key) {
      checkKey(key);
      const value = await get("size", key);
      if (value === undefined) return undefined;
      return value instanceof Blob ? value.size : toBytes(value)!.length;
    },
    async readRange(key, start, end) {
      checkKey(key);
      const value = await get("readRange", key);
      if (value === undefined) return undefined;
      const from = Math.max(0, start);
      if (value instanceof Blob) {
        try {
          return new Uint8Array(
            await value.slice(from, Math.max(from, end)).arrayBuffer(),
          );
        } catch (error) {
          throw new StorageError("failed", "IndexedDB could not read a stored Blob", {
            cause: error,
          });
        }
      }
      const bytes = toBytes(value)!;
      return bytes.slice(from, Math.max(from, Math.min(end, bytes.length)));
    },
    close() {
      closed = true;
      db?.close();
      db = null;
    },
  };
}

/**
 * Asks the browser to keep this site's storage under storage pressure, instead of
 * evicting it. Some browsers decide by themselves, some ask the user. Returns
 * whether storage is persistent now (false where the API is missing).
 */
export async function requestPersistentStorage(): Promise<boolean> {
  const storage = (globalThis as { navigator?: { storage?: StorageManager } }).navigator
    ?.storage;
  if (!storage?.persist) return false;
  try {
    if (await storage.persisted()) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

/**
 * Whether the browser has promised to keep the site's storage (it then does
 * not delete it under storage pressure); null where it cannot be asked.
 */
export async function isStoragePersisted(): Promise<boolean | null> {
  const storage = (globalThis as { navigator?: { storage?: StorageManager } }).navigator
    ?.storage;
  if (!storage?.persisted) return null;
  try {
    return await storage.persisted();
  } catch {
    return null;
  }
}
