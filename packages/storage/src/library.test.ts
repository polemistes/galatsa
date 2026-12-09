// SPDX-License-Identifier: GPL-3.0-or-later

// The library over the store (the start page, docs/adr/0033-library.md):
// listing without opening, pictures, renaming, duplicating as an independent
// copy, deleting, tidying away unused documents, and a file opened again.

import {
  addAsset,
  canMerge,
  lineageOf,
  MergeIdentityError,
  roots,
  syncDocs,
} from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import type { StorageBackend } from "./backend.ts";
import { memoryFile } from "./files.ts";
import { keys } from "./layout.ts";
import { memoryRecentFiles, RECENT_FILES_KEPT } from "./recent.ts";
import type { StorageSession } from "./session.ts";
import { DocumentStorage, type OpenResult } from "./storage.ts";
import { addBox, blobOf, bytesOf, machine, program } from "./test-helpers.ts";

function opened(result: OpenResult): StorageSession {
  if (!result.ok) throw new Error(`open failed: ${result.problem.code}`);
  return result.session;
}

/** A backend that notes every key read. */
function recording(backend: StorageBackend): StorageBackend & { reads: string[] } {
  const reads: string[] = [];
  return {
    name: backend.name,
    reads,
    read: (key) => {
      reads.push(key);
      return backend.read(key);
    },
    list: (prefix) => backend.list(prefix),
    write: (key, bytes) => backend.write(key, bytes),
    create: (key, bytes) => backend.create(key, bytes),
    remove: (list) => backend.remove(list),
    blobHandles: backend.blobHandles,
    readBlob: (key) => {
      reads.push(key);
      return backend.readBlob(key);
    },
    createBlob: (key, blob) => backend.createBlob(key, blob),
    size: (key) => backend.size(key),
    readRange: (key, start, end) => {
      reads.push(key);
      return backend.readRange(key, start, end);
    },
  };
}

describe("listing", () => {
  it("lists every stored presentation from descriptions and pictures alone", async () => {
    const m = machine();
    const p = program(m);
    for (let i = 0; i < 20; i++) {
      const session = await p.storage.create({ title: `Talk ${i}` });
      addBox(session.doc);
      await session.putThumbnail(new Uint8Array([i, 1, 2, 3]));
      await session.close();
    }
    const backend = recording(m.store.backend());
    const library = new DocumentStorage({
      backend,
      liveness: m.liveness,
      channels: null,
      lifecycle: false,
    });
    const listed = await library.list();
    expect(listed).toHaveLength(20);
    expect(listed.every((d) => d.thumbnail)).toBe(true);
    for (const d of listed) await library.thumbnail(d.slot);
    // Only the descriptions and the pictures were read: no checkpoint, no
    // journal entry, no asset.
    expect(backend.reads.every((key) => /\/(info|thumb)$/.test(key))).toBe(true);
    expect(backend.reads.filter((key) => key.endsWith("/info"))).toHaveLength(20);
    const picture = await library.thumbnail(listed[0]!.slot);
    expect(picture?.[1]).toBe(1);
  });

  it("says exactly whether a closed presentation has changes not in its file", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create({ title: "Saved" });
    addBox(session.doc);
    const file = memoryFile("saved.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    // Closing writes a checkpoint after the save; it is still saved.
    await session.close();
    let [doc] = await p.storage.list();
    expect(doc).toMatchObject({ fileName: "saved.galatsa", unsavedToFile: false });
    const again = opened(await p.storage.open(doc!.slot));
    expect(again.status.unsavedToFile).toBe(false);
    addBox(again.doc);
    await again.close();
    [doc] = await p.storage.list();
    expect(doc!.unsavedToFile).toBe(true);
  });
});

describe("renaming", () => {
  it("changes the title in the description and the document, as an edit", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create({ title: "Old" });
    addBox(session.doc);
    await session.close();
    const [doc] = await p.storage.list();
    expect(await p.storage.rename(doc!.slot, "New name")).toBe(true);
    const [renamed] = await p.storage.list();
    expect(renamed!.title).toBe("New name");
    const back = opened(await p.storage.open(doc!.slot));
    expect(roots(back.doc).meta.get("title")).toBe("New name");
    await back.close();
  });

  it("reaches a session that has the presentation open", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create({ title: "Old" });
    addBox(session.doc);
    await session.flush();
    expect(await program(m).storage.rename(session.slot, "Renamed")).toBe(true);
    await session.checkpoint();
    expect(roots(session.doc).meta.get("title")).toBe("Renamed");
    await session.close();
  });
});

describe("duplicating", () => {
  it("makes an independent copy, also for merging, with its own assets and picture", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create({ title: "Original" });
    const box = addBox(session.doc);
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const asset = await session.putAsset(blobOf(bytes));
    addAsset(session.doc, asset, { mediaType: "image/png", byteLength: bytes.length });
    await session.putThumbnail(new Uint8Array([9, 9, 9]));
    await session.flush();

    // The original is open while it is copied: what it stored is in the copy.
    const copySlot = await p.storage.duplicate(session.slot, { title: "Copy" });
    expect(copySlot).not.toBeNull();
    const copy = opened(await p.storage.open(copySlot!));
    const meta = roots(copy.doc).meta;
    expect(meta.get("title")).toBe("Copy");
    expect(meta.get("id")).not.toBe(roots(session.doc).meta.get("id"));
    expect(lineageOf(copy.doc)).not.toBe(lineageOf(session.doc));
    expect(roots(copy.doc).elements.has(box)).toBe(true);
    // Never merged with the original.
    expect(canMerge(copy.doc, session.doc)).toBe(false);
    expect(() => syncDocs(copy.doc, session.doc)).toThrow(MergeIdentityError);
    // Its own bytes: the original's can go.
    expect(await bytesOf(await copy.getAsset(asset))).toEqual(bytes);
    expect(await p.storage.thumbnail(copySlot!)).toEqual(new Uint8Array([9, 9, 9]));

    // Changes to one never reach the other.
    addBox(session.doc, 50, 50);
    const added = addBox(copy.doc, 70, 70);
    await session.close();
    await copy.close();
    const original = (await p.storage.list()).find((d) => d.slot === session.slot)!;
    expect(await p.storage.deleteDocument(original.slot)).toBe(true);
    const reopened = opened(await p.storage.open(copySlot!));
    expect(roots(reopened.doc).elements.has(added)).toBe(true);
    expect(roots(reopened.doc).elements.size).toBe(2);
    expect(await bytesOf(await reopened.getAsset(asset))).toEqual(bytes);
    await reopened.close();
  });
});

describe("deleting", () => {
  it("refuses while the presentation is open in another program", async () => {
    const m = machine();
    const other = await program(m).storage.create({ title: "Busy" });
    addBox(other.doc);
    await other.flush();
    const here = program(m).storage;
    const [doc] = await here.list();
    expect(doc!.open).toBe(true);
    expect(await here.deleteDocument(doc!.slot)).toBe(false);
    await other.close();
    expect((await here.list())[0]!.open).toBe(false);
    expect(await here.deleteDocument(doc!.slot)).toBe(true);
    expect(await here.list()).toEqual([]);
  });
});

describe("tidying", () => {
  it("removes unused new presentations, and nothing anyone worked on", async () => {
    const m = machine();
    const p = program(m);
    const unused = await p.storage.create();
    await unused.close();
    const named = await p.storage.create({ title: "Named" });
    await named.close();
    const worked = await p.storage.create();
    const box = addBox(worked.doc);
    await worked.close();
    // Something added and removed again: still worked on.
    const undone = await p.storage.create();
    const { deleteElements } = await import("@galatsa/core/ydoc");
    deleteElements(undone.doc, [addBox(undone.doc)]);
    await undone.close();
    const open = await p.storage.create();
    const fromFile = memoryFile("empty.galatsa");
    const blank = await p.storage.create();
    await blank.saveToFile(fromFile);
    await blank.close();

    const removed = await p.storage.tidy();
    expect(removed).toEqual([unused.slot]);
    const left = (await p.storage.list()).map((d) => d.slot).sort();
    expect(left).toEqual(
      [named.slot, worked.slot, undone.slot, open.slot, blank.slot].sort(),
    );
    expect(box).toBeTruthy();
    await open.close();
    expect(await p.storage.tidy()).toEqual([open.slot]);
  });

  it("looks into a document described before emptiness was noted only if it never changed", async () => {
    const m = machine();
    const p = program(m);
    const old = await p.storage.create();
    await old.close();
    const backend = m.store.backend();
    const strip = async (slot: string) => {
      const info = JSON.parse(
        new TextDecoder().decode(await backend.read(keys.info(slot))),
      );
      delete info.empty;
      await backend.write(
        keys.info(slot),
        new TextEncoder().encode(JSON.stringify(info)),
      );
    };
    await strip(old.slot);
    const worked = await p.storage.create();
    addBox(worked.doc);
    await worked.close();
    await strip(worked.slot);
    expect(await p.storage.tidy()).toEqual([old.slot]);
  });

  it("keeps a document whose description wrongly says it is empty", async () => {
    // The description is written after a checkpoint; when that checkpoint
    // failed, a closed session leaves its work in the journal under a stale
    // description.
    const m = machine();
    const p = program(m);
    const worked = await p.storage.create();
    addBox(worked.doc);
    await worked.close();
    const backend = m.store.backend();
    const info = JSON.parse(
      new TextDecoder().decode(await backend.read(keys.info(worked.slot))),
    );
    await backend.write(
      keys.info(worked.slot),
      new TextEncoder().encode(JSON.stringify({ ...info, empty: true })),
    );
    expect(await p.storage.tidy()).toEqual([]);
    expect((await p.storage.list()).map((d) => d.slot)).toEqual([worked.slot]);
  });
});

describe("opening a file again", () => {
  it("opens the stored copy when the file is the same and the copy unchanged", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create({ title: "Talk" });
    addBox(session.doc);
    const file = memoryFile("talk.galatsa");
    expect((await session.saveToFile(file)).ok).toBe(true);
    await session.close();

    const again = opened(await p.storage.openFile(file));
    expect(again.slot).toBe(session.slot);
    expect(await p.storage.list()).toHaveLength(1);
    // Changed since: a new copy, the changed one stays.
    addBox(again.doc);
    await again.close();
    const third = opened(await p.storage.openFile(file));
    expect(third.slot).not.toBe(session.slot);
    await third.close();
    expect(await p.storage.list()).toHaveLength(2);
  });

  it("opens a new copy when the stored one is open, or the file differs", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create({ title: "Talk" });
    addBox(session.doc);
    const file = memoryFile("talk.galatsa");
    await session.saveToFile(file);
    const whileOpen = opened(await p.storage.openFile(file));
    expect(whileOpen.slot).not.toBe(session.slot);
    await whileOpen.close();
    await session.close();
    const other = memoryFile("talk.galatsa", new Uint8Array(file.bytes!));
    // Same name, other bytes.
    const changed = await p.storage.create({ title: "Talk" });
    addBox(changed.doc);
    await changed.saveToFile(other);
    await changed.close();
    const reopened = opened(await p.storage.openFile(file));
    expect(reopened.slot).not.toBe(changed.slot);
    await reopened.close();
    const same = opened(await p.storage.openFile(other));
    expect(same.slot).toBe(changed.slot);
    await same.close();
  });
});

describe("recent files", () => {
  it("lists a file once, newest first, and keeps ten", async () => {
    let time = 0;
    const recent = memoryRecentFiles(() => ++time);
    const a = { name: "a" };
    await recent.add(a, "a.galatsa");
    await recent.add({ name: "b" }, "b.galatsa");
    await recent.add(a, "a.galatsa");
    expect((await recent.list()).map((f) => f.name)).toEqual(["a.galatsa", "b.galatsa"]);
    for (let i = 0; i < 12; i++) await recent.add({ i }, `${i}.galatsa`);
    const list = await recent.list();
    expect(list).toHaveLength(RECENT_FILES_KEPT);
    expect(list[0]!.name).toBe("11.galatsa");
    await recent.remove(list[0]!.id);
    expect((await recent.list())[0]!.name).toBe("10.galatsa");
  });
});
