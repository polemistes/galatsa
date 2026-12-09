// SPDX-License-Identifier: GPL-3.0-or-later

// Assets as handles (docs/adr/0006-storage.md, section 4.4): the id and
// CRC-32 in one pass a piece at a time, the facts kept beside an asset,
// writes of a Blob torn at every piece and programs stopped between pieces,
// two tabs storing the same asset, a full store, and documents stored before
// assets were Blobs.

import type { AssetId } from "@galatsa/core";
import { addAsset, addElement } from "@galatsa/core/ydoc";
import { assetIdOf, crc32, readGalatsaFile } from "@galatsa/format";
import { describe, expect, it } from "vitest";
import { decodeAssetFacts, digestStored } from "./assets.ts";
import { Crc32, Sha256, blobChunks, digestBlob } from "./digest.ts";
import { memoryFile } from "./files.ts";
import { keys } from "./layout.ts";
import { assetKeys, type StorageSession } from "./session.ts";
import { DocumentStorage } from "./storage.ts";
import { ManualScheduler, blobOf, bytesOf, machine, program } from "./test-helpers.ts";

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

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Describes the asset and shows it, so a file carries it and names it if it cannot. */
function show(
  session: StorageSession,
  id: AssetId,
  length: number,
  name = "film.webm",
): void {
  addAsset(session.doc, id, { mediaType: "video/webm", byteLength: length, name });
  addElement(session.doc, {
    type: "test.media/video",
    x: 0,
    y: 0,
    size: { w: 10, h: 10 },
    data: { asset: id },
  });
}

describe("the id and CRC-32 in one pass", () => {
  it("gives Web Crypto's SHA-256 and the zip CRC-32, however the bytes are cut", async () => {
    for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 128, 1000, 70_001]) {
      const bytes = content(length, length + 1);
      const want = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
      for (const cut of [1, 7, 64, 100, 4096]) {
        const sha = new Sha256();
        const crc = new Crc32();
        for (let at = 0; at < length; at += cut) {
          sha.update(bytes.subarray(at, at + cut));
          crc.update(bytes.subarray(at, at + cut));
        }
        expect(hex(sha.digest()), `${length} by ${cut}`).toBe(want);
        expect(crc.value(), `${length} by ${cut}`).toBe(crc32(bytes));
      }
      const digest = await digestBlob(blobOf(bytes), 333);
      expect(digest).toEqual({
        id: await assetIdOf(bytes),
        crc32: crc32(bytes),
        size: length,
      });
    }
  });

  it("reads a Blob a piece at a time", async () => {
    const pieces = [];
    for await (const piece of blobChunks(blobOf(content(10, 1)), 4))
      pieces.push(piece.length);
    expect(pieces).toEqual([4, 4, 2]);
  });
});

describe("assets in the store", () => {
  it("stores a Blob, keeps its size and CRC-32 beside it, and hands out a handle from the store", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create();
    const bytes = content(10_000, 2);
    const given = blobOf(bytes);
    const id = await session.putAsset(given);
    expect(id).toBe(await assetIdOf(bytes));
    expect(session.isStored(id)).toBe(true);
    const facts = decodeAssetFacts(m.store.data.get(keys.assetFacts(session.slot, id)));
    expect(facts).toEqual({ size: bytes.length, crc32: crc32(bytes) });
    const handle = await session.getAsset(id);
    // Not the Blob given (it may be a part of the user's file), but the store's.
    expect(handle).not.toBe(given);
    expect(await bytesOf(handle)).toEqual(bytes);
    expect(await session.hasAsset(id)).toBe(true);
    expect(await session.hasAsset("sha256-0" as AssetId)).toBe(false);
    await session.close();
  });

  it("saves an asset whose kept handle the store no longer backs from the store", async () => {
    // WebKit lets go of a stored Blob's data when its key is removed: a
    // handle kept from before then fails to read.
    const m = machine();
    const inner = m.store.backend();
    let stale = true;
    class Gone extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.reject(new Error("The object can not be found here."));
      }
    }
    const storage = new DocumentStorage({
      backend: {
        ...inner,
        async readBlob(key: string) {
          const blob = await inner.readBlob(key);
          if (blob === undefined || !stale) return blob;
          stale = false;
          return new Gone([]);
        },
      },
      liveness: m.liveness,
      channels: null,
      scheduler: new ManualScheduler(),
      lifecycle: false,
    });
    const session = await storage.create();
    const bytes = content(3000, 9);
    const id = await session.putAsset(blobOf(bytes));
    show(session, id, bytes.length);
    expect(stale).toBe(false);
    const file = memoryFile("a.galatsa");
    const saved = await session.saveToFile(file);
    expect(saved).toMatchObject({ ok: true });
    expect((await readGalatsaFile(file.bytes!)).assets.get(id)).toEqual(bytes);
    await session.close();
  });

  it("works out facts that are missing or damaged again, from the stored copy", async () => {
    const m = machine();
    const p = program(m);
    const a = await p.storage.create();
    const bytes = content(5000, 3);
    const id = await a.putAsset(blobOf(bytes));
    const where = assetKeys(a.slot, id);
    m.store.data.set(where.facts, new Uint8Array([1, 2, 3]));
    // Another document asks for it: the copy is checked again, the facts written.
    const b = await p.storage.create();
    const found = await p.storage.findAsset(id, b.slot);
    expect(await bytesOf(found?.blob)).toEqual(bytes);
    expect(decodeAssetFacts(m.store.data.get(where.facts))).toEqual({
      size: bytes.length,
      crc32: crc32(bytes),
    });
    m.store.data.delete(where.facts);
    expect(await bytesOf((await p.storage.findAsset(id, b.slot))?.blob)).toEqual(bytes);
    expect(m.store.data.has(where.facts)).toBe(true);
    // A copy whose size disagrees with its facts is checked, found damaged, removed.
    m.store.data.set(where.asset, bytes.slice(0, 10));
    expect(await p.storage.findAsset(id, b.slot)).toBeNull();
    expect(m.store.data.has(where.asset)).toBe(false);
    expect(m.store.data.has(where.facts)).toBe(false);
    await a.close();
    await b.close();
  });

  it("opens a document whose assets were stored as bytes, before assets were Blobs", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create();
    const bytes = content(3000, 4);
    const id = await assetIdOf(bytes);
    // As the earlier version stored it: the bytes under the key, no facts.
    await m.store.backend().create(keys.asset(session.slot, id), bytes);
    show(session, id, bytes.length);
    await session.close();
    const again = await program(m).storage.open(session.slot);
    if (!again.ok) throw new Error(again.problem.code);
    expect(await bytesOf(await again.session.getAsset(id))).toEqual(bytes);
    const file = memoryFile("old.galatsa");
    const saved = await again.session.saveToFile(file);
    expect(saved.ok && saved.notices).toEqual([]);
    expect([...(await readGalatsaFile(file.bytes!)).assets.get(id)!]).toEqual([...bytes]);
    // Putting the same bytes again finds them there and checks them once.
    expect(await again.session.putAsset(blobOf(bytes))).toBe(id);
    expect(m.store.data.has(keys.assetFacts(session.slot, id))).toBe(true);
    await again.session.close();
  });

  it("two tabs storing the same asset at once both get it, stored once", async () => {
    const m = machine();
    const p1 = program(m);
    const a = await p1.storage.create();
    const p2 = program(m);
    const b = opened(await p2.storage.open(a.slot));
    const bytes = content(300_000, 5);
    m.store.chunkBytes = 1000;
    const [x, y] = await Promise.all([
      a.putAsset(blobOf(bytes)),
      b.putAsset(blobOf(bytes)),
    ]);
    expect(x).toBe(y);
    expect([...m.store.data.get(keys.asset(a.slot, x))!]).toEqual([...bytes]);
    expect(a.isStored(x) && b.isStored(x)).toBe(true);
    await a.close();
    await b.close();
  });

  it("keeps an asset the full store does not take, as it came, and stores it once there is room", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create();
    const bytes = content(2000, 6);
    const given = blobOf(bytes);
    m.store.failWrites(1, "full");
    const id = await session.putAsset(given);
    expect(session.isStored(id)).toBe(false);
    expect(session.status.problem?.code).toBe("storage-full");
    expect(await session.getAsset(id)).toBe(given);
    expect(m.store.data.has(keys.asset(session.slot, id))).toBe(false);
    show(session, id, bytes.length);
    await p.scheduler.advance(130_000);
    expect(session.isStored(id)).toBe(true);
    expect([...m.store.data.get(keys.asset(session.slot, id))!]).toEqual([...bytes]);
    await session.close();
  });
});

describe("a write of a Blob that is cut short", () => {
  const piece = 1000;
  const bytes = content(4500, 7);

  it("torn at every piece, by a store that is not atomic: the next program stores it whole", async () => {
    for (let at = 0; at <= bytes.length; at += piece) {
      const m = machine();
      m.store.chunkBytes = piece;
      const p1 = program(m);
      const session = await p1.storage.create();
      // The element that shows it is stored first: the tear stops the program.
      show(session, await assetIdOf(bytes), bytes.length);
      await session.flush();
      m.store.tearNextWrite(at);
      const id = await session.putAsset(blobOf(bytes));
      expect(session.isStored(id), `torn at ${at}`).toBe(false);
      p1.crash(session);
      // The torn copy is there, without facts: never counted as the asset.
      const where = assetKeys(session.slot, id);
      expect(m.store.data.get(where.asset)?.length, `torn at ${at}`).toBe(at);
      expect(m.store.data.has(where.facts)).toBe(false);
      const p2 = program(m);
      const again = opened(await p2.storage.open(session.slot));
      // A save leaves it out and says so; the store's damaged copy goes.
      const file = memoryFile("cut.galatsa");
      const saved = await again.saveToFile(file);
      expect(saved.ok && saved.notices.map((n) => n.code), `torn at ${at}`).toEqual([
        "save-assets-left-out",
      ]);
      // The same file put again is stored whole.
      expect(await again.putAsset(blobOf(bytes))).toBe(id);
      expect(again.isStored(id)).toBe(true);
      expect([...m.store.data.get(where.asset)!], `torn at ${at}`).toEqual([...bytes]);
      const whole = memoryFile("whole.galatsa");
      const second = await again.saveToFile(whole);
      expect(second.ok && second.notices).toEqual([]);
      expect([...(await readGalatsaFile(whole.bytes!)).assets.get(id)!]).toEqual([
        ...bytes,
      ]);
      await again.close();
    }
  });

  it("torn where a copy is there already: the damaged copy is replaced", async () => {
    const m = machine();
    m.store.chunkBytes = piece;
    const p = program(m);
    const session = await p.storage.create();
    const id = await assetIdOf(bytes);
    const where = assetKeys(session.slot, id);
    m.store.data.set(where.asset, bytes.slice(0, 2000));
    expect(await session.putAsset(blobOf(bytes))).toBe(id);
    expect([...m.store.data.get(where.asset)!]).toEqual([...bytes]);
    expect(decodeAssetFacts(m.store.data.get(where.facts))?.size).toBe(bytes.length);
    await session.close();
  });

  it("a program stopped between two pieces stores nothing of it", async () => {
    for (let after = 1; after <= Math.ceil(bytes.length / piece); after++) {
      const m = machine();
      m.store.chunkBytes = piece;
      const p1 = program(m);
      const session = await p1.storage.create();
      await session.flush();
      m.store.stopAfterChunks(after);
      const id = await session.putAsset(blobOf(bytes));
      expect(session.isStored(id)).toBe(false);
      p1.crash(session);
      const where = assetKeys(session.slot, id);
      expect(m.store.data.has(where.asset), `stopped after ${after}`).toBe(false);
      expect(m.store.data.has(where.facts)).toBe(false);
      const again = opened(await program(m).storage.open(session.slot));
      expect(await again.putAsset(blobOf(bytes))).toBe(id);
      expect(await digestStored(m.store.backend(), where.asset)).toEqual({
        id,
        crc32: crc32(bytes),
        size: bytes.length,
      });
      await again.close();
    }
  });
});

function opened(
  result: Awaited<ReturnType<ReturnType<typeof program>["storage"]["open"]>>,
) {
  if (!result.ok) throw new Error(`open failed: ${result.problem.code}`);
  return result.session;
}
