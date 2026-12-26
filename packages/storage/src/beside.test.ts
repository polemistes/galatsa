// SPDX-License-Identifier: GPL-3.0-or-later

// Media beside the file (docs/adr/0069-media-beside-the-file.md): the file
// and the folder are the whole presentation together; media files are
// written to the folder first, checked, and never written over or removed;
// a folder that is missing, or out of step with the file, costs no
// reference and is said; turning the choice on and off, "Pack into one
// file" and "Save as" keep everything, also when stopped at any step.

import type { AssetId } from "@galatsa/core";
import {
  addAsset,
  addElement,
  deleteElements,
  tidyUp,
  toSnapshot,
} from "@galatsa/core/ydoc";
import { fromUtf8, mediaFileName, readGalatsaFile, readZip } from "@galatsa/format";
import { describe, expect, it } from "vitest";
import { CHUNK_BYTES } from "./digest.ts";
import { memoryFile, type FileTarget, type MemoryFile } from "./files.ts";
import { keys } from "./layout.ts";
import { isTemporaryName, memoryFolder, type MemoryFolder } from "./media-folder.ts";
import type { StorageSession } from "./session.ts";
import { blobOf, bytesOf, machine, program } from "./test-helpers.ts";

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

/** A place on a disk: files and folders by name, side by side. */
class Place {
  readonly folders = new Map<string, MemoryFolder>();
  /** Folders that exist but are unreachable stay in the map with `gone`. */
  file(name: string, from?: MemoryFile): MemoryFile & FileTarget {
    const file = from ?? memoryFile(name);
    return Object.assign(file, {
      mediaFolder: async (folder: string, options: { create?: boolean } = {}) => {
        const there = this.folders.get(folder);
        if (there !== undefined && !there.gone) return there;
        if (!options.create) return null;
        const made = memoryFolder(folder, `/place/${folder}`);
        this.folders.set(folder, made);
        return made;
      },
    });
  }
}

/** A video element showing an asset. */
function show(
  session: StorageSession,
  id: AssetId,
  length: number,
  name: string,
): string {
  addAsset(session.doc, id, { mediaType: "video/webm", byteLength: length, name });
  return addElement(session.doc, {
    type: "test.media/video",
    x: 0,
    y: 0,
    size: { w: 10, h: 10 },
    data: { asset: id },
  });
}

async function withVideos(session: StorageSession, count = 2, size = 3000) {
  const ids: AssetId[] = [];
  const bytes = new Map<AssetId, Uint8Array>();
  for (let i = 0; i < count; i++) {
    const data = content(size + i * 17, 10 + i);
    const id = await session.putAsset(blobOf(data));
    show(session, id, data.length, `film${i}.webm`);
    ids.push(id);
    bytes.set(id, data);
  }
  return { ids, bytes };
}

function manifestOf(bytes: Uint8Array): Record<string, unknown> {
  return JSON.parse(fromUtf8(readZip(bytes).get("manifest.json")!)) as Record<
    string,
    unknown
  >;
}

function assetsInFile(bytes: Uint8Array): string[] {
  return [...readZip(bytes).keys()]
    .filter((n) => n.startsWith("assets/"))
    .map((n) => n.slice(7))
    .sort();
}

async function setUp(count = 2) {
  const m = machine();
  const p = program(m);
  const session = (await p.storage.create({ title: "Beside" }))!;
  const media = await withVideos(session, count);
  const place = new Place();
  const file = place.file("Talk.galatsa");
  return { m, p, session, ...media, place, file };
}

/** Turns the choice on: the media go into "Talk media" beside the file. */
async function turnOn(s: Awaited<ReturnType<typeof setUp>>) {
  const saved = await s.session.saveToFile(s.file, { media: "beside" });
  expect(saved.ok).toBe(true);
  return s.place.folders.get("Talk media")!;
}

describe("turning the choice on", () => {
  it("writes each media file to the folder, checked, and the file without them", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const bytes = s.file.bytes!;
    expect(manifestOf(bytes)["external"]).toEqual({ folder: "Talk media" });
    expect(assetsInFile(bytes)).toEqual([]);
    for (const id of s.ids) {
      expect(folder.files.get(mediaFileName(id, "video/webm"))).toEqual(s.bytes.get(id));
    }
    // Written under a temporary name first, then named.
    expect(folder.renames.every(([from]) => isTemporaryName(from))).toBe(true);
    expect([...folder.files.keys()].some(isTemporaryName)).toBe(false);
    expect(s.session.status.media).toMatchObject({
      folder: "Talk media",
      reachable: true,
      missing: [],
      damaged: [],
    });
    expect(s.session.status.unsavedToFile).toBe(false);
  });

  it("puts image files beside too, and keeps their reduced versions in the file", async () => {
    const s = await setUp(1);
    const picture = content(500, 3);
    const image = await s.session.putAsset(blobOf(picture));
    addAsset(s.session.doc, image, {
      mediaType: "image/png",
      byteLength: picture.length,
      name: "p.png",
      width: 3000,
      height: 2000,
    });
    const reduced = {
      width: 256,
      height: 171,
      mediaType: "image/webp" as const,
      bytes: new Uint8Array(32).fill(7),
    };
    await s.session.putPreviews(image, [reduced]);
    addElement(s.session.doc, {
      type: "test.media/image",
      x: 0,
      y: 0,
      size: { w: 10, h: 10 },
      data: { asset: image },
    });
    const folder = await turnOn(s);
    expect(assetsInFile(s.file.bytes!)).toEqual([]);
    expect([...folder.files.keys()].sort()).toEqual(
      [mediaFileName(s.ids[0]!, "video/webm"), mediaFileName(image, "image/png")].sort(),
    );
    // Opened without the folder, the picture is there in its reduced version.
    expect((await readGalatsaFile(s.file.bytes!)).previews.get(image)).toEqual([reduced]);
    folder.gone = true;
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media?.reachable).toBe(false);
    expect(await session.getPreviews(image)).toEqual([reduced]);
  });

  it("keeps the program's own data (a map's) in the file, so that it is there without the folder", async () => {
    const s = await setUp(1);
    const data = content(700, 5);
    const cut = await s.session.putAsset(blobOf(data));
    addAsset(s.session.doc, cut, {
      mediaType: "application/vnd.galatsa.map-cut",
      byteLength: data.length,
    });
    addElement(s.session.doc, {
      type: "galatsa.map/map",
      x: 0,
      y: 0,
      size: { w: 10, h: 10 },
      data: { cut: { asset: cut, for: "v1" } },
    });
    const folder = await turnOn(s);
    expect(assetsInFile(s.file.bytes!)).toEqual([cut]);
    expect([...folder.files.keys()]).toEqual([mediaFileName(s.ids[0]!, "video/webm")]);
    // Saved again, and with the folder gone: still in the file.
    expect((await s.session.saveToFile(s.file)).ok).toBe(true);
    expect(assetsInFile(s.file.bytes!)).toEqual([cut]);
    folder.gone = true;
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media).toMatchObject({ reachable: false });
    expect(session.status.media?.missing.map((m) => m.name)).toEqual(["film0.webm"]);
    expect(await bytesOf(await session.getAsset(cut))).toEqual(data);
    const again = memoryFile("Talk.galatsa");
    expect((await session.saveToFile(again)).ok).toBe(true);
    expect(assetsInFile(again.bytes!)).toEqual([cut]);
  });

  it("does not write the media again at the next save", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const renames = folder.renames.length;
    const before = new Map(folder.files);
    expect((await s.session.saveToFile(s.file)).ok).toBe(true);
    expect(folder.renames.length).toBe(renames);
    expect(folder.files).toEqual(before);
  });

  it("does not change the document, nor make it unsaved", async () => {
    const s = await setUp();
    const before = toSnapshot(s.session.doc);
    await turnOn(s);
    expect(toSnapshot(s.session.doc)).toEqual(before);
    expect(s.session.status.unsavedToFile).toBe(false);
  });

  it("writes nothing when no folder can be made", async () => {
    const s = await setUp();
    const file = memoryFile("Talk.galatsa");
    const result = await s.session.saveToFile(file, { media: "beside" });
    expect(!result.ok && result.problem.code).toBe("save-media-folder-unavailable");
    expect(file.bytes).toBeNull();
    expect(s.session.status.media).toBeNull();
  });

  it("leaves only whole files or temporary ones in the folder when stopped at any piece, and the video in the file", async () => {
    // A video of two pieces of the store's reading.
    const m = machine();
    const session = (await program(m).storage.create({ title: "Pieces" }))!;
    const data = content(CHUNK_BYTES + 1000, 7);
    const id = await session.putAsset(blobOf(data));
    show(session, id, data.length, "big.webm");
    for (let stop = 0; stop <= 2; stop++) {
      const place = new Place();
      const folder = memoryFolder("Talk media");
      place.folders.set("Talk media", folder);
      folder.stopAfterPieces(stop);
      const target = place.file("Talk.galatsa");
      const result = await session.saveToFile(target, { media: "beside" });
      expect(result.ok, `stop ${stop}`).toBe(true);
      const named = [...folder.files.keys()].filter((n) => !isTemporaryName(n));
      if (stop < 2) {
        // The folder failed: the video goes into the file (rule 1), said.
        expect(result.ok && result.notices.map((n) => n.code)).toContain(
          "save-media-in-file",
        );
        expect(named).toEqual([]);
        expect(assetsInFile(target.bytes!)).toEqual([id]);
      } else {
        expect(named).toEqual([mediaFileName(id, "video/webm")]);
        expect(folder.files.get(named[0]!)).toEqual(data);
        expect(assetsInFile(target.bytes!)).toEqual([]);
      }
    }
  });

  it("puts a media file in the file when the folder keeps a changed byte, and tidies the temporary one next time", async () => {
    const s = await setUp(1);
    const folder = memoryFolder("Talk media");
    s.place.folders.set("Talk media", folder);
    folder.damageNextWrite();
    const saved = await s.session.saveToFile(s.file, { media: "beside" });
    expect(saved.ok && saved.notices.map((n) => n.code)).toContain("save-media-in-file");
    expect(assetsInFile(s.file.bytes!)).toEqual([s.ids[0]]);
    expect([...folder.files.keys()].filter((n) => !isTemporaryName(n))).toEqual([]);
    // The next save tidies the program's temporary file and moves the video.
    expect((await s.session.saveToFile(s.file)).ok).toBe(true);
    expect([...folder.files.keys()]).toEqual([mediaFileName(s.ids[0]!, "video/webm")]);
    expect(assetsInFile(s.file.bytes!)).toEqual([]);
  });

  it("never writes over a file in the folder: a name taken is left as it is", async () => {
    const s = await setUp(1);
    const folder = memoryFolder("Talk media");
    s.place.folders.set("Talk media", folder);
    const name = mediaFileName(s.ids[0]!, "video/webm");
    // The same name, another size: set aside, the whole one written.
    folder.files.set(name, new Uint8Array([1, 2, 3]));
    expect((await s.session.saveToFile(s.file, { media: "beside" })).ok).toBe(true);
    expect(folder.files.get(`${name}.damaged`)).toEqual(new Uint8Array([1, 2, 3]));
    expect(folder.files.get(name)).toEqual(s.bytes.get(s.ids[0]!));
  });
});

/** Opens a file at a place, as the user's program would. */
async function openAt(
  _s: Awaited<ReturnType<typeof setUp>>,
  place: Place,
  file: MemoryFile,
) {
  const m = machine();
  const p = program(m);
  const opened = await p.storage.openFile(place.file(file.name, file));
  expect(opened.ok).toBe(true);
  return { m, p, session: (opened as { session: StorageSession }).session };
}

describe("opening a file with media beside it", () => {
  it("does not read the media in: they are played and drawn from the folder", async () => {
    const s = await setUp();
    await turnOn(s);
    const { p, session } = await openAt(s, s.place, s.file);
    expect(session.status.media).toMatchObject({ reachable: true, missing: [] });
    for (const id of s.ids) {
      expect(await p.backend.size(keys.asset(session.slot, id))).toBeUndefined();
      expect(await bytesOf(await session.getAsset(id))).toEqual(s.bytes.get(id));
      expect(await session.hasAsset(id)).toBe(true);
    }
  });

  it("opens without the folder, with still pictures, and says what is missing until it is pointed out", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    folder.gone = true;
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media?.reachable).toBe(false);
    expect(session.status.media?.missing.map((m) => m.name).sort()).toEqual([
      "film0.webm",
      "film1.webm",
    ]);
    // Every reference stays.
    expect(Object.keys(toSnapshot(session.doc).assets).sort()).toEqual([...s.ids].sort());
    // Still there after a save: nothing is dropped.
    const again = memoryFile("Talk.galatsa");
    expect((await session.saveToFile(again)).ok).toBe(true);
    const read = await readGalatsaFile(again.bytes!);
    expect(Object.keys(read.snapshot.assets).sort()).toEqual([...s.ids].sort());
    expect(read.external).toEqual({ folder: "Talk media" });
    expect(session.status.media?.missing.length).toBe(2);
    // The user points out the folder (here, it came back).
    folder.gone = false;
    await session.useMediaFolder(folder);
    expect(session.status.media).toMatchObject({ reachable: true, missing: [] });
  });

  it("states a folder's new name when the user renamed it and points it out", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const files = new Map(folder.files);
    // Renamed by the user: the file's name for it finds nothing.
    s.place.folders.delete("Talk media");
    const renamed = memoryFolder("Talk videos", "/place/Talk videos");
    for (const [n, b] of files) renamed.files.set(n, b);
    s.place.folders.set("Talk videos", renamed);
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media?.reachable).toBe(false);
    await session.useMediaFolder(renamed, { adopt: true });
    expect(session.status.media).toMatchObject({
      folder: "Talk videos",
      reachable: true,
      missing: [],
    });
    const saved = await session.saveToFile(s.file);
    expect(saved.ok).toBe(true);
    // Saved beside, without the media, and nothing in the folder written.
    expect(manifestOf(s.file.bytes!)["external"]).toEqual({ folder: "Talk videos" });
    expect(assetsInFile(s.file.bytes!)).toEqual([]);
    expect(renamed.files).toEqual(files);
  });

  it("names a file in the folder of another size as damaged and does not use it", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const name = mediaFileName(s.ids[0]!, "video/webm");
    folder.files.set(name, new Uint8Array([9]));
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media?.damaged.map((m) => m.id)).toEqual([s.ids[0]]);
    expect(await session.getAsset(s.ids[0]!)).toBeUndefined();
    // Not touched.
    expect(folder.files.get(name)).toEqual(new Uint8Array([9]));
  });

  it("finds a file with the wrong content only when asked to check, and then does not use it", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const name = mediaFileName(s.ids[0]!, "video/webm");
    const spoiled = folder.files.get(name)!.slice();
    spoiled[5]! ^= 1;
    folder.files.set(name, spoiled);
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media?.damaged).toEqual([]);
    const failed = await session.checkMedia();
    expect(failed.map((m) => m.id)).toEqual([s.ids[0]]);
    expect(session.status.media?.damaged.map((m) => m.id)).toEqual([s.ids[0]]);
    expect(await session.getAsset(s.ids[0]!)).toBeUndefined();
    expect(folder.files.get(name)).toEqual(spoiled);
  });

  it("sets a damaged file aside and writes the whole one where the store has a checked copy", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const name = mediaFileName(s.ids[0]!, "video/webm");
    const spoiled = folder.files.get(name)!.slice();
    spoiled[5]! ^= 1;
    folder.files.set(name, spoiled);
    // The session that made it still has the store's copy.
    const failed = await s.session.checkMedia();
    expect(failed.map((m) => m.id)).toEqual([s.ids[0]]);
    expect(folder.files.get(`${name}.damaged`)).toEqual(spoiled);
    expect(folder.files.get(name)).toEqual(s.bytes.get(s.ids[0]!));
    expect(s.session.status.media?.damaged).toEqual([]);
  });

  it("takes the file's copy where an asset is in both", async () => {
    const s = await setUp(1);
    await s.session.saveToFile(s.file);
    // The folder has a copy too (another presentation put it there).
    const folder = memoryFolder("Talk media");
    folder.files.set(mediaFileName(s.ids[0]!, "video/webm"), s.bytes.get(s.ids[0]!)!);
    s.place.folders.set("Talk media", folder);
    const { p, session } = await openAt(s, s.place, s.file);
    expect(
      await bytesOf(await p.backend.readBlob(keys.asset(session.slot, s.ids[0]!))),
    ).toEqual(s.bytes.get(s.ids[0]!));
  });

  it("lets files the file does not name lie in the folder (a folder newer than the file)", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const extra = mediaFileName(`sha256-${"c".repeat(64)}` as AssetId, "video/mp4");
    folder.files.set(extra, new Uint8Array([1]));
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media?.missing).toEqual([]);
    expect((await session.saveToFile(s.place.file("Talk.galatsa", s.file))).ok).toBe(
      true,
    );
    expect(folder.files.get(extra)).toEqual(new Uint8Array([1]));
  });

  it("says what a folder older than the file lacks", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    folder.files.delete(mediaFileName(s.ids[1]!, "video/webm"));
    const { session } = await openAt(s, s.place, s.file);
    expect(session.status.media?.missing.map((m) => m.name)).toEqual(["film1.webm"]);
  });

  it("is found again after a crash, from the store, once the folder is pointed out", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const { m, p, session } = await openAt(s, s.place, s.file);
    const slot = session.slot;
    p.crash(session);
    // The store of the crashed program, opened again by the next start.
    const reopened = await program(m).storage.open(slot);
    expect(reopened.ok).toBe(true);
    const back = (reopened as { session: StorageSession }).session;
    expect(back.status.media?.folder).toBe("Talk media");
    expect(back.status.media?.missing.length).toBe(2);
    await back.useMediaFolder(folder);
    expect(back.status.media?.missing).toEqual([]);
  });
});

describe("saving while the folder is missing", () => {
  it("keeps every reference and the folder's name, puts new media in the file, and makes no new folder", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    folder.gone = true;
    const data = content(1234, 99);
    const id = await s.session.putAsset(blobOf(data));
    show(s.session, id, data.length, "new.webm");
    const result = await s.session.saveToFile(s.file);
    expect(result.ok && result.notices.map((n) => n.code)).toContain(
      "save-media-in-file",
    );
    expect(s.place.folders.size).toBe(1);
    const bytes = s.file.bytes!;
    expect(manifestOf(bytes)["external"]).toEqual({ folder: "Talk media" });
    // What the session has goes into the file (rule 1): the new one, and
    // those the store still has; every reference stays.
    expect(assetsInFile(bytes)).toEqual([...s.ids, id].sort());
    expect(Object.keys((await readGalatsaFile(bytes)).snapshot.assets).sort()).toEqual(
      [...s.ids, id].sort(),
    );
    // The folder comes back: the next save moves the new one there.
    folder.gone = false;
    await s.session.useMediaFolder(folder);
    expect((await s.session.saveToFile(s.file)).ok).toBe(true);
    expect(assetsInFile(s.file.bytes!)).toEqual([]);
    expect(folder.files.get(mediaFileName(id, "video/webm"))).toEqual(data);
  });
});

describe("turning it off, and Pack into one file", () => {
  it("writes everything into the file, checked, and leaves the folder as it was", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const files = new Map(folder.files);
    const { session } = await openAt(s, s.place, s.file);
    const target = s.place.file("Talk.galatsa", s.file);
    expect((await session.saveToFile(target, { media: "one" })).ok).toBe(true);
    expect(manifestOf(target.bytes!)).not.toHaveProperty("external");
    expect(assetsInFile(target.bytes!)).toEqual([...s.ids].sort());
    expect(session.status.media).toBeNull();
    expect(folder.files).toEqual(files);
  });

  it("writes nothing when a media file is missing, unless told to go on without it", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    folder.files.delete(mediaFileName(s.ids[1]!, "video/webm"));
    const { session } = await openAt(s, s.place, s.file);
    const packed = memoryFile("Talk packed.galatsa");
    const refused = await session.packToFile(packed);
    expect(!refused.ok && refused.problem.code).toBe("save-media-missing");
    expect(!refused.ok && refused.problem.values?.["name"]).toBe("film1.webm");
    expect(packed.bytes).toBeNull();
    const anyway = await session.packToFile(packed, { withoutMissing: true });
    expect(anyway.ok).toBe(true);
    expect(assetsInFile(packed.bytes!)).toEqual([s.ids[0]]);
  });

  it("gives the same presentation packed and opened again, and touches neither the file nor the folder", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const fileBefore = s.file.bytes!.slice();
    const files = new Map(folder.files);
    const { session } = await openAt(s, s.place, s.file);
    const packed = memoryFile("Talk packed.galatsa");
    expect((await session.packToFile(packed)).ok).toBe(true);
    expect(s.file.bytes).toEqual(fileBefore);
    expect(folder.files).toEqual(files);
    expect(session.status.media?.folder).toBe("Talk media");
    const read = await readGalatsaFile(packed.bytes!);
    expect(read.external).toBeNull();
    expect(read.snapshot).toEqual(toSnapshot(session.doc));
    for (const id of s.ids) expect(read.assets.get(id)).toEqual(s.bytes.get(id));
    // And back beside a file again: the same media files, the same document.
    const p2 = program(machine());
    const opened = await p2.storage.openFile(packed);
    const back = (opened as { session: StorageSession }).session;
    const place = new Place();
    const there = place.file("Again.galatsa");
    expect((await back.saveToFile(there, { media: "beside" })).ok).toBe(true);
    const folder2 = place.folders.get("Again media")!;
    for (const id of s.ids)
      expect(folder2.files.get(mediaFileName(id, "video/webm"))).toEqual(s.bytes.get(id));
    expect((await readGalatsaFile(there.bytes!)).snapshot).toEqual(read.snapshot);
  });

  it("leaves the file as it was when stopped", async () => {
    const s = await setUp();
    await turnOn(s);
    const { session } = await openAt(s, s.place, s.file);
    const before = s.file.bytes!.slice();
    const stop = new AbortController();
    stop.abort();
    const result = await session.saveToFile(s.place.file("Talk.galatsa", s.file), {
      media: "one",
      signal: stop.signal,
    });
    expect(!result.ok && result.problem.code).toBe("save-cancelled");
    expect(s.file.bytes).toEqual(before);
    expect(session.status.media?.folder).toBe("Talk media");
  });
});

describe("save as to another place", () => {
  it("copies the media files there first, checked, and leaves the old file and folder as they were", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const old = s.file.bytes!.slice();
    const files = new Map(folder.files);
    const { session } = await openAt(s, s.place, s.file);
    const elsewhere = new Place();
    const target = elsewhere.file("Talk.galatsa");
    expect((await session.saveToFile(target, { media: "beside" })).ok).toBe(true);
    const copy = elsewhere.folders.get("Talk media")!;
    for (const id of s.ids)
      expect(copy.files.get(mediaFileName(id, "video/webm"))).toEqual(s.bytes.get(id));
    expect(s.file.bytes).toEqual(old);
    expect(folder.files).toEqual(files);
  });

  it("gives a file of another name a folder of its own beside it", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const files = new Map(folder.files);
    const { session } = await openAt(s, s.place, s.file);
    const target = s.place.file("Other.galatsa");
    expect((await session.saveToFile(target, { media: "beside" })).ok).toBe(true);
    expect(manifestOf(target.bytes!)["external"]).toEqual({ folder: "Other media" });
    const copy = s.place.folders.get("Other media")!;
    for (const id of s.ids)
      expect(copy.files.get(mediaFileName(id, "video/webm"))).toEqual(s.bytes.get(id));
    expect(folder.files).toEqual(files);
  });

  it("leaves the old file and folder untouched when the copy stops", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    const files = new Map(folder.files);
    const old = s.file.bytes!.slice();
    const { session } = await openAt(s, s.place, s.file);
    const elsewhere = new Place();
    const copy = memoryFolder("Talk media");
    elsewhere.folders.set("Talk media", copy);
    copy.stopAfterPieces(0);
    const target = elsewhere.file("Talk.galatsa");
    await session.saveToFile(target, { media: "beside" });
    expect(s.file.bytes).toEqual(old);
    expect(folder.files).toEqual(files);
  });
});

describe("two presentation files that share a folder", () => {
  it("lose nothing when one of them is tidied up", async () => {
    const s = await setUp();
    const folder = await turnOn(s);
    // A second presentation in the same place, using the same folder.
    const p2 = program(machine());
    const other = (await p2.storage.create({ title: "Other" }))!;
    const data = content(4000, 55);
    const id = await other.putAsset(blobOf(data));
    const element = show(other, id, data.length, "other.webm");
    const otherFile = s.place.file("Other.galatsa");
    // Saved beside "Other media"? It names the folder it gets: point it at the shared one.
    expect(
      (await other.saveToFile(otherFile, { media: "beside", mediaFolder: folder })).ok,
    ).toBe(true);
    const files = new Map(folder.files);
    expect(files.size).toBe(3);
    // The first presentation drops its videos and is tidied up.
    const elements = Object.keys(toSnapshot(s.session.doc).elements);
    deleteElements(s.session.doc, elements);
    tidyUp(s.session.doc);
    expect((await s.session.saveToFile(s.file)).ok).toBe(true);
    // Nothing in the folder is removed.
    expect(folder.files).toEqual(files);
    void element;
  });
});
