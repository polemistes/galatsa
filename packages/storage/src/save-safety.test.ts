// SPDX-License-Identifier: GPL-3.0-or-later

// What keeps a save to a file from losing work (docs/adr/0067): a store that
// is slow, or does not answer, never makes an asset fall out of the file; a
// copy in the store that changed never reaches the user's file; a change
// from another tab during a save never counts as saved; a download is
// checked as the file is; and opening the same file again only goes to its
// stored copy when that copy has every asset.

import type { AssetId } from "@galatsa/core";
import { addAsset, addElement, toSnapshot } from "@galatsa/core/ydoc";
import { readGalatsaFile } from "@galatsa/format";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CHUNK_BYTES } from "./digest.ts";
import { memoryFile, type FileTarget } from "./files.ts";
import { keys } from "./layout.ts";
import {
  DEFAULT_TIMING,
  STORAGE_ORIGIN,
  assetKeys,
  type StorageSession,
} from "./session.ts";
import { addBox, blobOf, machine, program, settle } from "./test-helpers.ts";

function content(length: number, seed: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

function show(session: StorageSession, id: AssetId, length: number, name: string): void {
  addAsset(session.doc, id, { mediaType: "video/webm", byteLength: length, name });
  addElement(session.doc, {
    type: "test.media/video",
    x: 0,
    y: 0,
    size: { w: 10, h: 10 },
    data: { asset: id },
  });
}

/** A document with two assets, one of them in several pieces. */
async function withAssets(session: StorageSession): Promise<AssetId[]> {
  const ids: AssetId[] = [];
  for (const [bytes, name] of [
    [content(2 * CHUNK_BYTES + 1000, 3), "big.webm"],
    [content(5000, 4), "small.webm"],
  ] as const) {
    const id = await session.putAsset(blobOf(bytes));
    show(session, id, bytes.length, name);
    ids.push(id);
  }
  addBox(session.doc, 0, 0);
  return ids;
}

/**
 * A stored document whose assets have no facts beside them (stored before
 * they were kept), opened by a program that has asked for none of them, so
 * its session holds no handle.
 */
async function slotWithoutFacts() {
  const m = machine();
  const first = (await program(m).storage.create({ title: "Old" }))!;
  const ids = await withAssets(first);
  const slot = first.slot;
  await first.close();
  for (const id of ids) m.store.data.delete(assetKeys(slot, id).facts);
  const p = program(m);
  const opened = await p.storage.open(slot);
  if (!opened.ok) throw new Error("not opened");
  return { m, p, session: opened.session, ids };
}

describe("a store that is slow or does not answer", { timeout: 60_000 }, () => {
  it("checks an asset whose facts are not kept however long the check takes", async () => {
    const { m, p, session, ids } = await slotWithoutFacts();
    const file = memoryFile("old.galatsa");
    // Every piece of the check takes longer than the time limit.
    m.store.beforeOperation = async (operation) => {
      if (operation === "readRange") await p.scheduler.advance(DEFAULT_TIMING.storeWait);
    };
    let reported = 0;
    const result = await session.saveToFile(file, { progress: () => reported++ });
    m.store.beforeOperation = null;
    expect(result.ok && result.notices.map((n) => n.code)).toEqual([]);
    const read = await readGalatsaFile(file.bytes!);
    expect(new Set(read.assets.keys())).toEqual(new Set(ids));
    expect(reported).toBeGreaterThan(0);
    await session.close();
  });

  it("stops the check of an asset when the save is cancelled", async () => {
    const { m, session } = await slotWithoutFacts();
    const file = memoryFile("old.galatsa", new Uint8Array([1, 2, 3]));
    const controller = new AbortController();
    m.store.beforeOperation = async (operation) => {
      if (operation === "readRange") controller.abort();
    };
    const result = await session.saveToFile(file, { signal: controller.signal });
    m.store.beforeOperation = null;
    expect(!result.ok && result.problem.code).toBe("save-cancelled");
    expect([...file.bytes!]).toEqual([1, 2, 3]);
    await session.close();
  });

  it("fails the save, and leaves the old file, when the store does not answer for an asset", async () => {
    const { m, p, session } = await slotWithoutFacts();
    const file = memoryFile("old.galatsa", new Uint8Array([1, 2, 3]));
    // The store does not answer about the assets in time.
    let hold = true;
    m.store.beforeOperation = async (_operation, key) => {
      if (hold && key.includes("/af/"))
        await p.scheduler.advance(DEFAULT_TIMING.storeWait + 1);
    };
    const result = await session.saveToFile(file);
    hold = false;
    m.store.beforeOperation = null;
    expect(!result.ok && result.problem.code).toBe("save-store-no-answer");
    expect(!result.ok && result.problem.values?.["name"]).toMatch(/\.webm$/);
    expect([...file.bytes!]).toEqual([1, 2, 3]);
    // Once it answers, the save goes through with every asset.
    const again = await session.saveToFile(file);
    expect(again.ok && again.notices).toEqual([]);
    await settle();
    await session.close();
  });
});

describe("another tab's change while a file is written", { timeout: 60_000 }, () => {
  it("does not count as saved", async () => {
    const m = machine();
    const session = (await program(m).storage.create())!;
    await withAssets(session);
    const file = memoryFile("talk.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    expect(session.status.unsavedToFile).toBe(false);
    // Another tab's change, brought in as the layer brings them in, after
    // the file was planned.
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(session.doc));
    const before = Y.encodeStateVector(other);
    addBox(other, 70, 70);
    const update = Y.encodeStateAsUpdate(other, before);
    const writer = file.writer!.bind(file);
    let brought = false;
    const target: FileTarget = {
      ...file,
      async writer() {
        const inner = await writer();
        return {
          ...inner,
          async write(data) {
            if (!brought) {
              brought = true;
              Y.applyUpdate(session.doc, update, STORAGE_ORIGIN);
            }
            return inner.write(data);
          },
        };
      },
    };
    const result = await session.saveToFile(target);
    expect(result.ok).toBe(true);
    expect(brought).toBe(true);
    expect(session.status.unsavedToFile).toBe(true);
    const info = JSON.parse(
      new TextDecoder().decode(m.store.data.get(keys.info(session.slot))),
    ) as { unsavedToFile: boolean; fileHash: string | null };
    expect(info.fileHash).toBeNull();
    expect(info.unsavedToFile).toBe(true);
    // The file holds the document as it was planned, without that box.
    const read = await readGalatsaFile(file.bytes!);
    expect(Object.keys(read.snapshot.elements).length).toBe(
      Object.keys(toSnapshot(session.doc).elements).length - 1,
    );
    await session.close();
  });
});

describe("the same file opened again", { timeout: 60_000 }, () => {
  it("opens as a new copy when the stored one has lost an asset the file has", async () => {
    const m = machine();
    const p = program(m);
    const session = (await p.storage.create())!;
    const [big, small] = await withAssets(session);
    const file = memoryFile("talk.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    const slot = session.slot;
    await session.close();
    const same = await p.storage.openFile(file);
    if (!same.ok) throw new Error("expected to open");
    expect(same.session.slot).toBe(slot);
    await same.session.close();
    // The stored copy loses one (a damaged copy removed).
    const where = assetKeys(slot, small!);
    m.store.data.delete(where.asset);
    m.store.data.delete(where.facts);
    const again = await p.storage.openFile(file);
    if (!again.ok) throw new Error("expected to open");
    expect(again.session.slot).not.toBe(slot);
    expect(await again.session.hasAsset(small!)).toBe(true);
    expect(await again.session.hasAsset(big!)).toBe(true);
    await again.session.close();
  });
});

describe("a copy in the store that changed", { timeout: 60_000 }, () => {
  it("never reaches the user's file: the writer is aborted before it is put in place", async () => {
    const m = machine();
    const session = (await program(m).storage.create())!;
    const [, small] = await withAssets(session);
    const file = memoryFile("talk.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    const old = file.bytes!.slice();
    addBox(session.doc, 40, 40);
    // The store's copy changes after it was checked (its facts stay).
    const where = assetKeys(session.slot, small!);
    const damaged = m.store.data.get(where.asset)!.slice();
    damaged[10]! ^= 0xff;
    m.store.data.set(where.asset, damaged);
    // Every write after the first one fails: what the first one left is the file.
    let writers = 0;
    let closed = 0;
    const writer = file.writer!.bind(file);
    const target: FileTarget = {
      ...file,
      async writer() {
        if (++writers > 1) throw new Error("The disk went away");
        const inner = await writer();
        return {
          ...inner,
          async close() {
            closed++;
            return inner.close();
          },
        };
      },
    };
    const result = await session.saveToFile(target);
    expect(result.ok).toBe(false);
    expect(closed).toBe(0);
    expect(file.bytes).toEqual(old);
    // The damaged copy was found and removed from the store.
    expect(m.store.data.has(where.asset)).toBe(false);
    await session.close();
  });

  it("is found before a download, left out of it, and named", async () => {
    const m = machine();
    const session = (await program(m).storage.create())!;
    const [big, small] = await withAssets(session);
    const where = assetKeys(session.slot, small!);
    const damaged = m.store.data.get(where.asset)!.slice();
    damaged[10]! ^= 0xff;
    m.store.data.set(where.asset, damaged);
    // A download: written once, as one Blob, and never read back.
    const file = memoryFile("talk.galatsa");
    const downloads: Blob[] = [];
    const target: FileTarget = {
      name: "talk.galatsa",
      canRead: false,
      read: file.read,
      write: file.write,
      async writeBlob(blob) {
        downloads.push(blob);
      },
    };
    const result = await session.saveToFile(target);
    expect(result.ok && result.notices.map((n) => n.code)).toEqual([
      "save-downloaded",
      "save-assets-left-out",
    ]);
    expect(downloads.length).toBe(1);
    const read = await readGalatsaFile(new Uint8Array(await downloads[0]!.arrayBuffer()));
    expect([...read.assets.keys()]).toEqual([big]);
    expect(m.store.data.has(where.asset)).toBe(false);
    await session.close();
  });
});
