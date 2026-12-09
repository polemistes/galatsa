// SPDX-License-Identifier: GPL-3.0-or-later

// Saving to a file and opening a file a piece at a time
// (docs/adr/0067-saving-and-opening-in-pieces.md): a save stopped at every
// piece leaves the old file whole; an asset whose copy changed is left out
// and named; an opening stopped at every step, or whose assets the store will
// not take, leaves nothing; a program stopped while it opens leaves nothing
// after the next start; the file's hash leaves out the assets' content; the
// note about FAT32; closing waits for a save; changes made while a file is
// written count as not saved.

import type { AssetId } from "@galatsa/core";
import { addAsset, addElement, toSnapshot } from "@galatsa/core/ydoc";
import { assetIdOf, crc32, readGalatsaFile, readGalatsaFileFrom } from "@galatsa/format";
import { describe, expect, it } from "vitest";
import { encodeAssetFacts } from "./assets.ts";
import { CHUNK_BYTES } from "./digest.ts";
import {
  FileSystemLimitError,
  bytesFile,
  memoryFile,
  type FileTarget,
  type FileWriter,
  type SavePart,
} from "./files.ts";
import { keys } from "./layout.ts";
import { assetKeys, type StorageSession } from "./session.ts";
import { FAT32_MAX_FILE, fileSkeletonHash, skeletonHash } from "./stream.ts";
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
  const big = content(2 * CHUNK_BYTES + 1000, 3);
  const small = content(5000, 4);
  const ids: AssetId[] = [];
  for (const [bytes, name] of [
    [big, "big.webm"],
    [small, "small.webm"],
  ] as const) {
    const id = await session.putAsset(blobOf(bytes));
    show(session, id, bytes.length, name);
    ids.push(id);
  }
  for (let i = 0; i < 3; i++) addBox(session.doc, i * 20, 0);
  return ids;
}

// These write and read a file of over 8 MiB (an asset in several pieces of
// CHUNK_BYTES) many times: seconds alone, more when every test file runs.
describe("saving a piece at a time", { timeout: 60_000 }, () => {
  it("leaves the old file whole when the save stops at any piece", async () => {
    const m = machine();
    const session = (await program(m).storage.create({ title: "Pieces" }))!;
    await withAssets(session);
    const file = memoryFile("talk.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    const old = file.bytes!.slice();
    const pieces = file.pieces.length;
    // Assets go in pieces; the bytes between them in one each.
    expect(pieces).toBeGreaterThan(5);
    addBox(session.doc, 0, 300);
    for (let stop = 0; stop < pieces; stop++) {
      file.stopAfterPieces(stop);
      const result = await session.saveToFile(file);
      expect(!result.ok && result.problem.code).toBe("save-failed");
      expect(file.bytes, `stopped after ${stop}`).toEqual(old);
      expect(session.status.unsavedToFile).toBe(true);
    }
    const saved = await session.saveToFile(file);
    expect(saved.ok).toBe(true);
    expect(toSnapshot((await readGalatsaFile(file.bytes!)).doc)).toEqual(
      toSnapshot(session.doc),
    );
    expect(session.status.unsavedToFile).toBe(false);
    await session.close();
  });

  it("leaves the old file whole when the save is cancelled at any step", async () => {
    const m = machine();
    const session = (await program(m).storage.create())!;
    await withAssets(session);
    const file = memoryFile("talk.galatsa");
    let steps = 0;
    expect((await session.saveToFile(file, { progress: () => steps++ })).ok).toBe(true);
    const old = file.bytes!.slice();
    addBox(session.doc, 50, 50);
    // Each step of the writing; once written, the file is in place.
    for (let at = 1; at <= steps; at++) {
      const controller = new AbortController();
      let seen = 0;
      let total = 0;
      let doneWhenStopped = 0;
      const result = await session.saveToFile(file, {
        signal: controller.signal,
        progress: (done, of) => {
          total = of;
          if (++seen === at) {
            doneWhenStopped = done;
            controller.abort();
          }
        },
      });
      if (doneWhenStopped < total / 2) {
        expect(!result.ok && result.problem.code, `at ${at}`).toBe("save-cancelled");
        expect(file.bytes, `at ${at}`).toEqual(old);
      }
    }
    await session.close();
  });

  it("leaves out an asset whose stored copy changed, names it, and removes the copy", async () => {
    const m = machine();
    const session = (await program(m).storage.create())!;
    const [big, small] = await withAssets(session);
    const where = assetKeys(session.slot, small!);
    // The store's copy changes after it was checked (its facts stay).
    const damaged = m.store.data.get(where.asset)!.slice();
    damaged[10]! ^= 0xff;
    m.store.data.set(where.asset, damaged);
    const file = memoryFile("talk.galatsa");
    const result = await session.saveToFile(file);
    expect(result.ok && result.notices.map((n) => n.code)).toEqual([
      "save-assets-left-out",
    ]);
    expect(result.ok && result.notices[0]!.values?.["name"]).toBe("small.webm");
    expect(m.store.data.has(where.asset)).toBe(false);
    const read = await readGalatsaFile(file.bytes!);
    expect([...read.assets.keys()]).toEqual([big]);
    await session.close();
  });

  it("does not count changes made while the file is written as saved", async () => {
    const m = machine();
    const session = (await program(m).storage.create())!;
    await withAssets(session);
    const file = memoryFile("talk.galatsa");
    const writer = file.writer!.bind(file);
    let changed = false;
    const target: FileTarget = {
      ...file,
      async writer() {
        const inner = await writer();
        return {
          ...inner,
          async write(data) {
            if (!changed) {
              changed = true;
              addBox(session.doc, 1, 2);
            }
            return inner.write(data);
          },
        };
      },
    };
    const result = await session.saveToFile(target);
    expect(result.ok).toBe(true);
    expect(session.status.unsavedToFile).toBe(true);
    // The file holds the document as it was planned, without that box.
    const read = await readGalatsaFile(file.bytes!);
    expect(Object.keys(read.snapshot.elements).length).toBe(
      Object.keys(toSnapshot(session.doc).elements).length - 1,
    );
    await session.close();
  });

  it("closes only once a save that runs has ended", async () => {
    const m = machine();
    const session = (await program(m).storage.create())!;
    await withAssets(session);
    const file = memoryFile("talk.galatsa");
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const writer = file.writer!.bind(file);
    const target: FileTarget = {
      ...file,
      async writer(): Promise<FileWriter> {
        const inner = await writer();
        return {
          ...inner,
          async close() {
            await gate;
            return inner.close();
          },
        };
      },
    };
    const saving = session.saveToFile(target);
    await settle();
    let closed = false;
    const closing = session.close().then(() => (closed = true));
    await settle();
    expect(closed).toBe(false);
    release();
    expect((await saving).ok).toBe(true);
    await closing;
    expect(closed).toBe(true);
    expect(file.bytes).not.toBeNull();
  });

  it("tells once per file that FAT32 does not take a file of 4 GiB or more", async () => {
    const m = machine();
    const p = program(m);
    const session = (await p.storage.create())!;
    // An asset the store says is 5 GiB: its facts, and a size to match.
    const id = (await assetIdOf(new Uint8Array([1]))) as AssetId;
    const huge = 5 * 2 ** 30;
    const where = assetKeys(session.slot, id);
    m.store.data.set(where.asset, new Uint8Array([1]));
    m.store.data.set(where.facts, encodeAssetFacts({ size: huge, crc32: 0 }));
    const size = p.backend.size.bind(p.backend);
    p.backend.size = async (key) => (key === where.asset ? huge : size(key));
    show(session, id, huge, "huge.webm");
    const written: SavePart[][] = [];
    const target = (name: string, fail = false): FileTarget => ({
      ...memoryFile(name),
      async writeParts(parts) {
        if (fail) throw new FileSystemLimitError("FAT32");
        written.push([...parts]);
      },
    });
    const results = [];
    for (const name of ["a.galatsa", "a.galatsa", "b.galatsa"])
      results.push(await session.saveToFile(target(name)));
    expect(results.map((r) => r.ok && r.notices.map((n) => n.code))).toEqual([
      ["save-large-file"],
      [],
      ["save-large-file"],
    ]);
    const failed = await session.saveToFile(target("c.galatsa", true));
    expect(!failed.ok && failed.problem.code).toBe("save-file-system-limit");
    expect(written[0]!.some((part) => part.kind === "asset" && part.size === huge)).toBe(
      true,
    );
    expect(FAT32_MAX_FILE).toBe(2 ** 32 - 1);
    await session.close();
  });

  it("calls a failed write where the file reaches 4 GiB the file system's limit", async () => {
    const m = machine();
    const p = program(m);
    const session = (await p.storage.create())!;
    const id = (await assetIdOf(new Uint8Array([1]))) as AssetId;
    const huge = 5 * 2 ** 30;
    const where = assetKeys(session.slot, id);
    m.store.data.set(where.asset, new Uint8Array([1]));
    m.store.data.set(where.facts, encodeAssetFacts({ size: huge, crc32: 0 }));
    const size = p.backend.size.bind(p.backend);
    p.backend.size = async (key) => (key === where.asset ? huge : size(key));
    // A handle of 5 GiB whose pieces are one buffer of zeros, read again and
    // again: the writer counts what it is given.
    const zeros = new ArrayBuffer(CHUNK_BYTES);
    const sliced = (length: number): Blob =>
      ({
        size: length,
        arrayBuffer: async () =>
          length === CHUNK_BYTES ? zeros : new ArrayBuffer(length),
      }) as Blob;
    const readBlob = p.backend.readBlob.bind(p.backend);
    p.backend.readBlob = async (key) =>
      key === where.asset
        ? ({
            size: huge,
            slice: (start: number, end: number) => sliced(end - start),
          } as Blob)
        : readBlob(key);
    show(session, id, huge, "huge.webm");
    let length = 0;
    const file = memoryFile("stick.galatsa");
    const target: FileTarget = {
      ...file,
      async writer() {
        return {
          async write(data) {
            const add = data instanceof Uint8Array ? data.length : data.size;
            // A file system that takes at most 4 GiB less one byte.
            if (length + add > FAT32_MAX_FILE) throw new Error("EFBIG");
            length += add;
          },
          async close() {},
          async abort() {},
        };
      },
    };
    const result = await session.saveToFile(target);
    expect(!result.ok && result.problem.code).toBe("save-file-system-limit");
    await session.close();
  });
});

describe("opening a piece at a time", { timeout: 60_000 }, () => {
  async function saved(): Promise<{
    bytes: Uint8Array;
    ids: AssetId[];
    m: ReturnType<typeof machine>;
  }> {
    const m = machine();
    const session = (await program(m).storage.create({ title: "Saved" }))!;
    const ids = await withAssets(session);
    const file = memoryFile("talk.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    await session.close();
    return { bytes: file.bytes!, ids, m };
  }

  it("copies each asset into the store and opens with the store's copies", async () => {
    const { bytes, ids } = await saved();
    const m = machine();
    const p = program(m);
    const steps: number[] = [];
    const result = await p.storage.openFile(memoryFile("talk.galatsa", bytes), {
      progress: (done, total) => steps.push(done / total),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(steps.at(-1)).toBe(1);
    expect(steps.every((s, i) => i === 0 || s >= steps[i - 1]!)).toBe(true);
    for (const id of ids) {
      const stored = m.store.data.get(keys.asset(result.session.slot, id))!;
      expect(await assetIdOf(stored)).toBe(id);
      expect(m.store.data.has(keys.assetFacts(result.session.slot, id))).toBe(true);
    }
    await result.session.close();
  });

  it("leaves nothing when it is cancelled at any step", async () => {
    const { bytes } = await saved();
    let steps = 0;
    {
      const m = machine();
      const done = await program(m).storage.openFile(memoryFile("talk.galatsa", bytes), {
        progress: () => steps++,
      });
      expect(done.ok).toBe(true);
    }
    for (let at = 1; at <= steps; at++) {
      const m = machine();
      const p = program(m);
      const controller = new AbortController();
      let seen = 0;
      const result = await p.storage.openFile(memoryFile("talk.galatsa", bytes), {
        signal: controller.signal,
        progress: () => {
          if (++seen === at) controller.abort();
        },
      });
      expect(!result.ok && result.problem.code, `at ${at}`).toBe("open-cancelled");
      await settle();
      expect([...m.store.data.keys()], `at ${at}`).toEqual([]);
      expect(await p.storage.list()).toEqual([]);
    }
  });

  it("refuses to open, and leaves nothing, when the store does not take an asset", async () => {
    const { bytes } = await saved();
    const m = machine();
    const p = program(m);
    m.store.failWrites(1000, "full");
    const result = await p.storage.openFile(memoryFile("talk.galatsa", bytes));
    expect(!result.ok && result.problem.code).toBe("open-storage-full");
    m.store.failWrites(0);
    await settle();
    expect([...m.store.data.keys()]).toEqual([]);
  });

  it("opens without an asset whose copy in the file is damaged, and says so", async () => {
    const { bytes, ids } = await saved();
    const at = await readGalatsaFileFrom(bytesFile(bytes));
    const place = at.assets.get(ids[1]!)!;
    if (place.kind !== "range") throw new Error("expected a range");
    const damaged = bytes.slice();
    damaged[place.offset + 3]! ^= 0x55;
    const m = machine();
    const result = await program(m).storage.openFile(memoryFile("talk.galatsa", damaged));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notices.map((n) => n.code)).toEqual(["assets-damaged"]);
    expect(m.store.data.has(keys.asset(result.session.slot, ids[1]!))).toBe(false);
    expect(m.store.data.has(keys.asset(result.session.slot, ids[0]!))).toBe(true);
    await result.session.close();
  });

  it("removes at the next start what a program that stopped while opening left", async () => {
    const { bytes } = await saved();
    for (const stopAt of [1, 2, 3]) {
      const m = machine();
      const p1 = program(m);
      let seen = 0;
      const opening = p1.storage.openFile(memoryFile("talk.galatsa", bytes), {
        progress: () => {
          if (++seen === stopAt) p1.backend.kill();
        },
      });
      const result = await opening;
      expect(result.ok, `stopped at ${stopAt}`).toBe(false);
      // The program died: its locks with it.
      for (const key of m.store.data.keys())
        if (key.includes("/s/")) m.liveness.kill(key.slice(key.lastIndexOf("/") + 1));
      const left = [...m.store.data.keys()];
      expect(
        left.some((k) => k.includes("/a/")),
        `stopped at ${stopAt}`,
      ).toBe(true);
      const p2 = program(m);
      expect(await p2.storage.recoverable()).toEqual([]);
      expect([...m.store.data.keys()], `stopped at ${stopAt}`).toEqual([]);
    }
  });

  it("does not remove a slot that a running program is still making", async () => {
    const { bytes } = await saved();
    const m = machine();
    const p1 = program(m);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let waited = false;
    m.store.beforeOperation = async (operation, key) => {
      if (!waited && operation === "write" && key.includes("/af/")) {
        waited = true;
        await gate;
      }
    };
    const opening = p1.storage.openFile(memoryFile("talk.galatsa", bytes));
    await settle();
    expect(waited).toBe(true);
    await program(m).storage.recoverable();
    expect([...m.store.data.keys()].some((k) => k.includes("/a/"))).toBe(true);
    release();
    m.store.beforeOperation = null;
    const result = await opening;
    expect(result.ok).toBe(true);
    if (result.ok) await result.session.close();
  });

  it("knows the file again by everything but its assets' content", async () => {
    const { bytes, m } = await saved();
    const p = program(m);
    const first = await p.storage.openFile(memoryFile("talk.galatsa", bytes));
    if (!first.ok) throw new Error("expected to open");
    await first.session.close();
    const again = await p.storage.openFile(memoryFile("talk.galatsa", bytes));
    if (!again.ok) throw new Error("expected to open");
    expect(again.session.slot).toBe(first.session.slot);
    await again.session.close();
    // The hash of the parts written is the hash of the file read.
    const read = await readGalatsaFileFrom(bytesFile(bytes));
    const ranges = [...read.assets.values()].filter((a) => a.kind === "range");
    const parts: SavePart[] = [];
    let at = 0;
    for (const range of [...ranges].sort((a, b) => a.offset - b.offset)) {
      parts.push({ kind: "bytes", bytes: bytes.subarray(at, range.offset) });
      at = range.offset + range.size;
    }
    parts.push({ kind: "bytes", bytes: bytes.subarray(at) });
    expect(skeletonHash(parts)).toBe(await fileSkeletonHash(bytesFile(bytes), ranges));
  });
});

describe("a copy in the store", () => {
  it("has its assets copied by the backend where it can, checked, never through a handle", async () => {
    const m = machine();
    const p = program(m);
    const session = (await p.storage.create({ title: "Original" }))!;
    const ids = await withAssets(session);
    const slot = session.slot;
    await session.close();
    const copies: string[] = [];
    const handles: string[] = [];
    const readBlob = p.backend.readBlob.bind(p.backend);
    p.backend.readBlob = async (key) => {
      if (key.includes("/a/")) handles.push(key);
      return readBlob(key);
    };
    // As the app's program does: copied, checked against the id.
    p.backend.copyKey = async (from, to, id) => {
      const bytes = await p.backend.read(from);
      if (bytes === undefined) return "missing";
      if ((await assetIdOf(bytes)) !== id) return "damaged";
      if (!(await p.backend.create(to, bytes))) return "exists";
      copies.push(to);
      return { made: true, crc32: crc32(bytes), size: bytes.length };
    };
    const to = (await p.storage.duplicate(slot, { title: "Copy" }))!;
    expect(to).not.toBeNull();
    expect(copies.sort()).toEqual(ids.map((id) => assetKeys(to, id).asset).sort());
    expect(handles).toEqual([]);
    const opened = await p.storage.open(to);
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      for (const id of ids) expect(await opened.session.getAsset(id)).toBeDefined();
      await opened.session.close();
    }
    // A damaged original is left out of the copy, as through a handle.
    const where = assetKeys(slot, ids[1]!);
    const bad = (await p.backend.read(where.asset))!.slice();
    bad[0] = bad[0]! ^ 1;
    m.store.data.set(where.asset, bad);
    const second = (await p.storage.duplicate(slot))!;
    expect(second).not.toBeNull();
    expect(await p.backend.size(assetKeys(second, ids[1]!).asset)).toBeUndefined();
    expect(await p.backend.size(assetKeys(second, ids[0]!).asset)).toBeDefined();
  });
});
