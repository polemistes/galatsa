// SPDX-License-Identifier: GPL-3.0-or-later

// Closing a document with the offer to save as a file first, the save status,
// and asking for persistent storage (docs/adr/0006, section 7.1).

import { addAsset, addElement } from "@galatsa/core/ydoc";
import { readZip } from "@galatsa/format";
import {
  DocumentStorage,
  createMemoryStore,
  memoryFile,
  memoryFolder,
  memoryLiveness,
  type MemoryFile,
  type MemoryStore,
} from "@galatsa/storage";
import { describe, expect, it, vi } from "vitest";
import { openedDamaged } from "./app.ts";
import {
  acceptsInput,
  EditorDocument,
  MEDIA_OFFER_MS,
  statusMessage,
} from "./document.ts";
import { registerEditorMessages } from "./extensions.ts";
import { testI18n } from "./test-support.ts";

function setup(store: MemoryStore = createMemoryStore()) {
  const storage = new DocumentStorage({
    backend: store.backend(),
    liveness: memoryLiveness(),
    channels: null,
    lifecycle: false,
    timing: { storeWait: 200, closeWait: 500 },
  });
  const i18n = testI18n();
  registerEditorMessages(i18n);
  return { store, storage, i18n };
}

function addBox(doc: import("yjs").Doc): void {
  addElement(doc, {
    type: "test/box",
    typeVersion: 1,
    parent: null,
    x: 0,
    y: 0,
    size: { w: 10, h: 10 },
    data: {},
  });
}

describe("closing a document", () => {
  it("closes when everything is stored, showing that closing goes on", async () => {
    const { storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const persist = vi.fn(async () => true);
    const doc = new EditorDocument(session, {
      i18n,
      requestPersistence: persist,
      warnOnUnload: false,
    });
    const phases: string[] = [];
    doc.subscribe((s) => phases.push(s.phase));
    addBox(session.doc);
    const closed = await doc.close();
    expect(closed).toBe("closed");
    expect(phases).toContain("closing");
    expect(phases[phases.length - 1]).toBe("closed");
    expect(session.closed).toBe(true);
    // Asked once there was work worth keeping (once per program run).
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("offers to save as a file when the store fails, and closes after the save", async () => {
    const { store, storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const file = memoryFile("talk.galatsa");
    const doc = new EditorDocument(session, {
      i18n,
      pickTarget: async () => file,
      requestPersistence: async () => true,
      warnOnUnload: false,
    });
    await session.flush();
    store.failWrites(1_000_000, "full");
    addBox(session.doc);
    expect(await doc.close()).toBe("offer-save");
    expect(doc.state.phase).toBe("offer-save");
    expect(session.closed).toBe(false);
    // A file that is checked after writing: the offer closes the document.
    expect(await doc.saveThenClose()).toBe("closed");
    expect(file.bytes).not.toBeNull();
    expect(session.closed).toBe(true);
  });

  it("stays at the offer after a save by download, which nothing can confirm", async () => {
    const { store, storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const downloads: Uint8Array[] = [];
    const doc = new EditorDocument(session, {
      i18n,
      pickTarget: async (name) => ({
        name,
        canRead: false,
        read: () => Promise.reject(new Error("a download cannot be read back")),
        write: async (bytes) => {
          downloads.push(bytes);
        },
      }),
      requestPersistence: async () => true,
      warnOnUnload: false,
    });
    await session.flush();
    store.failWrites(1_000_000, "full");
    addBox(session.doc);
    expect(await doc.close()).toBe("offer-save");
    expect(await doc.saveThenClose()).toBe("offer-save");
    expect(downloads).toHaveLength(1);
    expect(session.closed).toBe(false);
    expect(doc.state.notices.map((n) => n.code)).toContain("save-downloaded");
    // The user closes when they have checked the downloads folder.
    await doc.closeAnyway();
    expect(doc.state.phase).toBe("closed");
  });

  it("goes back to editing when the user keeps it open", async () => {
    const { store, storage, i18n } = setup();
    const session = await storage.create();
    const doc = new EditorDocument(session, {
      i18n,
      requestPersistence: async () => true,
      warnOnUnload: false,
    });
    await session.flush();
    store.failWrites(1_000_000, "full");
    addBox(session.doc);
    expect(await doc.close()).toBe("offer-save");
    doc.keepOpen();
    expect(doc.state.phase).toBe("open");
    expect(session.closed).toBe(false);
    await session.close({ evenIfUnstored: true });
  });

  it("is not left at 'closing' when the store's close fails, and can close again", async () => {
    const { storage, i18n } = setup();
    const session = await storage.create();
    const doc = new EditorDocument(session, { i18n, warnOnUnload: false });
    const realClose = session.close.bind(session);
    let fail = true;
    session.close = (options) =>
      fail ? Promise.reject(new Error("store gone")) : realClose(options);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await doc.close()).toBe("offer-save");
    expect(doc.state.phase).toBe("offer-save");
    // Closing anyway fails too: back to the offer, not stuck.
    await doc.closeAnyway();
    expect(doc.state.phase).toBe("offer-save");
    error.mockRestore();
    fail = false;
    doc.keepOpen();
    expect(await doc.close()).toBe("closed");
  });

  it("closes anyway only from the offer, and not while a file is being saved", async () => {
    const { store, storage, i18n } = setup();
    const session = await storage.create();
    let finishWrite: () => void = () => {};
    const doc = new EditorDocument(session, {
      i18n,
      pickTarget: async (name) => ({
        name,
        canRead: false,
        read: () => Promise.reject(new Error("no")),
        write: () => new Promise<void>((resolve) => (finishWrite = resolve)),
      }),
      warnOnUnload: false,
    });
    // Not from "open".
    await doc.closeAnyway();
    expect(session.closed).toBe(false);
    await session.flush();
    store.failWrites(1_000_000, "full");
    addBox(session.doc);
    expect(await doc.close()).toBe("offer-save");
    const saving = doc.saveAsFile();
    await vi.waitFor(() => expect(doc.state.savingFile).toBe(true));
    await doc.closeAnyway();
    expect(session.closed).toBe(false);
    expect(await doc.close()).toBe("offer-save");
    finishWrite();
    await saving;
    await doc.closeAnyway();
    expect(doc.state.phase).toBe("closed");
  });

  it("waits for a save to a file before closing, shows its progress, and can cancel it", async () => {
    const { storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const file = memoryFile("talk.galatsa");
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const slow = {
      ...file,
      writer: async () => {
        const writer = await file.writer!();
        return {
          ...writer,
          write: async (data: Uint8Array | Blob) => {
            await held;
            await writer.write(data);
          },
        };
      },
    };
    const doc = new EditorDocument(session, {
      i18n,
      pickTarget: async () => slow,
      warnOnUnload: false,
    });
    addBox(session.doc);
    const saving = doc.saveAsFile();
    await vi.waitFor(() => expect(doc.state.savingFile).toBe(true));
    expect(doc.wouldLoseWork()).toBe(true);
    let closed = false;
    const closing = doc.close().then((phase) => {
      closed = true;
      return phase;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(closed).toBe(false);
    expect(statusMessage(doc.state)?.key).toMatch(/^editor:status\.savingFile/);
    release();
    expect((await saving)?.ok).toBe(true);
    expect(await closing).toBe("closed");
    expect(file.bytes).not.toBeNull();

    // Cancelled: the file stays as it was.
    const second = await storage.create({ title: "Again" });
    const other = memoryFile("again.galatsa");
    const doc2 = new EditorDocument(second, {
      i18n,
      pickTarget: async () => ({
        ...other,
        writer: async () => {
          const writer = await other.writer!();
          return {
            ...writer,
            write: async (data: Uint8Array | Blob) => {
              doc2.cancelSave();
              await writer.write(data);
            },
          };
        },
      }),
      warnOnUnload: false,
    });
    addBox(second.doc);
    const cancelled = await doc2.saveAsFile();
    expect(cancelled?.ok === false && cancelled.problem.code).toBe("save-cancelled");
    expect(other.bytes).toBeNull();
    await doc2.whenSaved();
    expect(doc2.state.savingFile).toBe(false);
  });

  it("lets the canvas take input only while the document is open", () => {
    expect(acceptsInput("open")).toBe(true);
    expect(acceptsInput("closing")).toBe(false);
    expect(acceptsInput("offer-save")).toBe(false);
    expect(acceptsInput("closed")).toBe(false);
  });

  it("names the file after the title, or 'Untitled presentation'", async () => {
    const { storage, i18n } = setup();
    const named = new EditorDocument(await storage.create({ title: "Talk" }), {
      i18n,
      warnOnUnload: false,
    });
    expect(named.suggestedName()).toBe("Talk.galatsa");
    const untitled = new EditorDocument(await storage.create(), {
      i18n,
      warnOnUnload: false,
    });
    expect(untitled.suggestedName()).toBe("Untitled presentation.galatsa");
    expect(untitled.state.notices).toEqual([]);
  });
});

describe("without the browser's storage (a store in memory)", () => {
  it("never says saved, warns and offers a file while changes are not in a file", async () => {
    const { storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const file = memoryFile("talk.galatsa");
    const doc = new EditorDocument(session, {
      i18n,
      volatile: true,
      pickTarget: async () => file,
      requestPersistence: async () => true,
      warnOnUnload: false,
    });
    expect(doc.wouldLoseWork()).toBe(false);
    addBox(session.doc);
    await session.flush();
    // Stored in memory: the status must not say "Saved".
    expect(session.status.pending).toBe(false);
    expect(session.status.lastStoredAt).not.toBeNull();
    expect(statusMessage(doc.state)?.key).toBe("editor:status.notStored");
    expect(doc.wouldLoseWork()).toBe(true);
    expect(await doc.close()).toBe("offer-save");
    expect(session.closed).toBe(false);
    // Saved to a file: nothing to lose, and it closes.
    doc.keepOpen();
    expect((await doc.saveAsFile())?.ok).toBe(true);
    expect(doc.wouldLoseWork()).toBe(false);
    expect(await doc.close()).toBe("closed");
  });

  it("with the browser's storage, a stored change is saved and leaving is safe", async () => {
    const { storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const doc = new EditorDocument(session, { i18n, warnOnUnload: false });
    addBox(session.doc);
    await session.flush();
    expect(statusMessage(doc.state)?.key).toBe("storage:status.saved");
    expect(doc.wouldLoseWork()).toBe(false);
    await session.close({ evenIfUnstored: true });
  });
});

describe("saving to the same file", () => {
  it("asks where the first time, then saves to that file without asking", async () => {
    const { storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const file = memoryFile("talk.galatsa");
    const pick = vi.fn(async () => file);
    const doc = new EditorDocument(session, {
      i18n,
      pickTarget: pick,
      warnOnUnload: false,
    });
    expect(doc.state.file).toBeNull();
    addBox(session.doc);
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(pick).toHaveBeenCalledTimes(1);
    expect(doc.state.file).toBe("talk.galatsa");
    const first = file.bytes!;
    addBox(session.doc);
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(pick).toHaveBeenCalledTimes(1);
    expect(file.bytes).not.toEqual(first);
    expect(doc.state.status.unsavedToFile).toBe(false);
    // "Save as" still asks.
    await doc.saveAsFile();
    expect(pick).toHaveBeenCalledTimes(2);
    await session.close({ evenIfUnstored: true });
  });

  it("saves to the file it was opened from, and never to a download", async () => {
    const { storage, i18n } = setup();
    const opened = memoryFile("opened.galatsa");
    const doc = new EditorDocument(await storage.create(), {
      i18n,
      file: opened,
      warnOnUnload: false,
      pickTarget: async (name) => ({
        name,
        canRead: false,
        read: () => Promise.reject(new Error("a download")),
        write: async () => {},
      }),
    });
    expect(doc.state.file).toBe("opened.galatsa");
    addBox(doc.session.doc);
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(opened.bytes).not.toBeNull();
    // A download, chosen with "save as", is not where the next save goes.
    await doc.saveAsFile();
    expect(doc.state.file).toBe("opened.galatsa");
    const downloaded = new EditorDocument(await storage.create(), {
      i18n,
      file: { ...memoryFile("x.galatsa"), canRead: false },
      warnOnUnload: false,
    });
    expect(downloaded.state.file).toBeNull();
    await doc.session.close({ evenIfUnstored: true });
    await downloaded.session.close({ evenIfUnstored: true });
  });

  /** A document opened from `file`, as EditorApp.openFile opens one. */
  async function openedFrom(file: MemoryFile) {
    const { storage, i18n } = setup();
    const fileStamp = await file.stat!();
    const doc = new EditorDocument(await storage.create(), {
      i18n,
      file,
      fileStamp,
      warnOnUnload: false,
      pickTarget: async () => memoryFile("new.galatsa"),
    });
    addBox(doc.session.doc);
    return doc;
  }

  it("asks before writing over a file someone else saved to since, and writes only when told", async () => {
    const file = memoryFile("talk.galatsa", new Uint8Array([1]));
    const doc = await openedFrom(file);
    // Another window saves to the file.
    await file.write(new Uint8Array([2, 2]));
    expect(await doc.saveFile()).toBeNull();
    expect(doc.state.fileConflict).toBe(true);
    expect(file.bytes).toEqual(new Uint8Array([2, 2]));
    // "Don't save now": nothing written; the next save asks again.
    expect(await doc.resolveConflict("cancel")).toBeNull();
    expect(doc.state.fileConflict).toBe(false);
    expect(file.bytes).toEqual(new Uint8Array([2, 2]));
    expect(await doc.saveFile()).toBeNull();
    // "Overwrite the file": written; then it is this program's own last save.
    expect((await doc.resolveConflict("overwrite"))?.ok).toBe(true);
    expect(file.bytes!.length).toBeGreaterThan(2);
    addBox(doc.session.doc);
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(doc.state.fileConflict).toBe(false);
    await doc.session.close({ evenIfUnstored: true });
  });

  it("saves as a new file instead, when the user chooses that", async () => {
    const file = memoryFile("talk.galatsa", new Uint8Array([1]));
    const doc = await openedFrom(file);
    await file.write(new Uint8Array([2, 2]));
    expect(await doc.saveFile()).toBeNull();
    expect((await doc.resolveConflict("save-as"))?.ok).toBe(true);
    expect(file.bytes).toEqual(new Uint8Array([2, 2]));
    expect(doc.state.file).toBe("new.galatsa");
    await doc.session.close({ evenIfUnstored: true });
  });

  it("asks for permission to write first, and writes nothing when it is refused", async () => {
    const file = memoryFile("talk.galatsa", new Uint8Array([1]));
    const order: string[] = [];
    const guarded = {
      ...file,
      requestWrite: async () => {
        order.push("permission");
        return false;
      },
      write: async (bytes: Uint8Array) => {
        order.push("write");
        await file.write(bytes);
      },
    };
    const { storage, i18n } = setup();
    const doc = new EditorDocument(await storage.create(), {
      i18n,
      file: guarded,
      warnOnUnload: false,
    });
    const result = await doc.saveFile();
    expect(result).toEqual({
      ok: false,
      problem: expect.objectContaining({ code: "save-failed" }),
    });
    expect(order).toEqual(["permission"]);
    expect(file.bytes).toEqual(new Uint8Array([1]));
    expect(doc.state.notices.map((n) => n.code)).toEqual(["save-failed"]);
    await doc.session.close({ evenIfUnstored: true });
  });

  it("closes from the offer after the user overwrites a changed file, or saves as a new file", async () => {
    const store = createMemoryStore();
    const file = memoryFile("talk.galatsa", new Uint8Array([1]));
    const { storage, i18n } = setup(store);
    const doc = new EditorDocument(await storage.create(), {
      i18n,
      file,
      fileStamp: await file.stat!(),
      warnOnUnload: false,
      pickTarget: async () => memoryFile("new.galatsa"),
    });
    addBox(doc.session.doc);
    await file.write(new Uint8Array([2, 2]));
    store.failWrites(1_000_000, "full");
    expect(await doc.close()).toBe("offer-save");
    expect(await doc.saveThenClose()).toBe("offer-save");
    expect(doc.state.fileConflict).toBe(true);
    await doc.resolveConflict("overwrite");
    expect(doc.state.phase).toBe("closed");
  });

  it("offers to save as a new file from the offer, when saving to the file fails", async () => {
    const store = createMemoryStore();
    const file = memoryFile("talk.galatsa", new Uint8Array([1]));
    const fresh = memoryFile("new.galatsa");
    const { storage, i18n } = setup(store);
    const doc = new EditorDocument(await storage.create(), {
      i18n,
      file,
      warnOnUnload: false,
      pickTarget: async () => fresh,
    });
    addBox(doc.session.doc);
    store.failWrites(1_000_000, "full");
    expect(await doc.close()).toBe("offer-save");
    file.failNextWrite();
    expect(await doc.saveThenClose()).toBe("offer-save");
    expect(await doc.saveThenClose({ asNew: true })).toBe("closed");
    expect(fresh.bytes).not.toBeNull();
  });
});

describe("a file that opened damaged", () => {
  it("is not where saves go without asking", () => {
    for (const code of [
      "document-recovered",
      "content-quarantined",
      "assets-damaged",
      "assets-missing",
    ] as const)
      expect(openedDamaged([{ code, severity: "warning" }])).toBe(true);
    expect(openedDamaged([{ code: "file-upgraded", severity: "info" }])).toBe(false);
    expect(openedDamaged([])).toBe(false);
  });
});

describe("media beside the file", () => {
  async function withVideo() {
    const { storage, i18n } = setup();
    const session = await storage.create({ title: "Talk" });
    const bytes = new Uint8Array(4000).map((_, i) => (i * 7) & 0xff);
    const id = await session.putAsset(new Blob([bytes]));
    addAsset(session.doc, id, {
      mediaType: "video/mp4",
      byteLength: bytes.length,
      name: "v.mp4",
    });
    addElement(session.doc, {
      type: "test/video",
      typeVersion: 1,
      parent: null,
      x: 0,
      y: 0,
      size: { w: 10, h: 10 },
      data: { asset: id },
    });
    const folders = new Map<string, ReturnType<typeof memoryFolder>>();
    const file = Object.assign(memoryFile("Talk.galatsa"), {
      mediaFolder: async (name: string, options: { create?: boolean } = {}) => {
        if (!folders.has(name) && options.create === true)
          folders.set(name, memoryFolder(name));
        return folders.get(name) ?? null;
      },
    });
    const doc = new EditorDocument(session, {
      i18n,
      pickTarget: async () => file,
      warnOnUnload: false,
    });
    return { session, doc, file, folders, id };
  }

  it("offers the choice once, after a save that took long, where video is most of the file", async () => {
    const { session, doc } = await withVideo();
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const save = session.saveToFile.bind(session);
    vi.spyOn(session, "saveToFile").mockImplementation(async (target, options) => {
      const result = await save(target, options);
      clock += MEDIA_OFFER_MS;
      return result;
    });
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(doc.state.mediaOffer).toBe(MEDIA_OFFER_MS / 1000);
    doc.dismissMediaOffer();
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(doc.state.mediaOffer).toBeNull();
    now.mockRestore();
    await session.close({ evenIfUnstored: true });
  });

  it("does not offer it after a quick save", async () => {
    const { session, doc } = await withVideo();
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(doc.state.mediaOffer).toBeNull();
    await session.close({ evenIfUnstored: true });
  });

  it("turns the choice on and off: the video beside the file, then in it", async () => {
    const { session, doc, file, folders, id } = await withVideo();
    expect(doc.canKeepMediaBeside()).toBe(false);
    expect((await doc.saveFile())?.ok).toBe(true);
    expect(doc.canKeepMediaBeside()).toBe(true);
    expect((await doc.keepMedia("beside"))?.ok).toBe(true);
    expect(doc.state.status.media?.folder).toBe("Talk media");
    expect([...folders.get("Talk media")!.files.keys()]).toEqual([`${id}.mp4`]);
    expect([...readZip(file.bytes!).keys()].some((n) => n.startsWith("assets/"))).toBe(
      false,
    );
    expect((await doc.keepMedia("one"))?.ok).toBe(true);
    expect(doc.state.status.media).toBeNull();
    expect(readZip(file.bytes!).has(`assets/${id}`)).toBe(true);
    // The folder is left as it was.
    expect(folders.get("Talk media")!.files.size).toBe(1);
    await session.close({ evenIfUnstored: true });
  });
});
