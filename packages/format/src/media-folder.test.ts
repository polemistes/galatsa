// SPDX-License-Identifier: GPL-3.0-or-later

// Media beside the file (docs/adr/0069; docs/adr/0001, section 8.4): the
// manifest's `external` names the folder, and the assets the file does not
// hold are looked for there. The four fixed tests of a new field of the
// format, and the names.

import type { AssetId } from "@galatsa/core";
import { buildSampleDocument, seededRandom } from "@galatsa/core/testing";
import { addAsset, deleteElements, setExt, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readGalatsaFile, readGalatsaFileFrom, writeGalatsaFile } from "./file.ts";
import { assetIdOf } from "./hash.ts";
import { fromUtf8, utf8 } from "./json.ts";
import {
  isMediaFolderName,
  isProgramData,
  mediaExtension,
  mediaFileId,
  mediaFileName,
  mediaFolderNameFor,
  pictureType,
  readExternal,
} from "./media-folder.ts";
import { readGalatsaSnapshot } from "./read.ts";
import { bytesSource, readZip, writeZip } from "./zip.ts";

/** Rebuilds a file's archive with the manifest changed. */
function withManifest(
  bytes: Uint8Array,
  change: (manifest: Record<string, unknown>) => void,
): Uint8Array {
  const entries = readZip(bytes);
  const manifest = JSON.parse(fromUtf8(entries.get("manifest.json")!)) as Record<
    string,
    unknown
  >;
  change(manifest);
  entries.set("manifest.json", utf8(JSON.stringify(manifest)));
  return writeZip(
    [...entries].map(([name, data]) => ({
      name,
      data,
      compress: name === "document.json" || name === "ydoc.bin",
    })),
  );
}

async function sample() {
  const doc = buildSampleDocument(new Y.Doc(), 5);
  const video = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 7, 7, 7, 7]);
  const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const ids = { video: await assetIdOf(video), image: await assetIdOf(image) };
  addAsset(doc, ids.video, { mediaType: "video/webm", byteLength: video.length });
  addAsset(doc, ids.image, {
    mediaType: "image/png",
    byteLength: image.length,
    width: 800,
    height: 600,
  });
  const element = Object.keys(toSnapshot(doc).elements)[0]!;
  setExt(doc, element, "test.video", ids.video);
  setExt(doc, element, "test.image", ids.image);
  const bytes = new Map<AssetId, Uint8Array>([
    [ids.video, video],
    [ids.image, image],
  ]);
  return { doc, ids, bytes, element };
}

/** Random JSON, a few levels deep. */
function randomJson(random: () => number, depth = 0): unknown {
  const pick = Math.floor(random() * (depth > 2 ? 6 : 8));
  const text = () =>
    [
      "",
      ".",
      "..",
      "a/b",
      "C:",
      "CON",
      "nul.txt",
      "Talk media",
      "x ",
      "x.",
      "\u0000",
      "\ud800",
      "ø".repeat(200),
    ][Math.floor(random() * 13)]!;
  switch (pick) {
    case 0:
      return null;
    case 1:
      return random() < 0.5;
    case 2:
      return random() * 1e6 - 5e5;
    case 3:
    case 4:
      return text();
    case 5:
      return undefined;
    case 6:
      return Array.from({ length: Math.floor(random() * 3) }, () =>
        randomJson(random, depth + 1),
      );
    default: {
      const out: Record<string, unknown> = {};
      for (const key of ["folder", "path", "x", "__proto__"])
        if (random() < 0.5) out[key] = randomJson(random, depth + 1);
      return out;
    }
  }
}

describe("the folder's name", () => {
  it("takes only a plain name every system takes", () => {
    for (const good of ["Talk media", "Foredrag media", "a", ".hidden", "Ærlig talt"])
      expect(isMediaFolderName(good), good).toBe(true);
    for (const bad of [
      "",
      ".",
      "..",
      "a/b",
      "a\\b",
      "C:",
      "x?",
      'x"',
      "x*",
      "x|y",
      "<x>",
      "tab\there",
      "ends in space ",
      "ends in period.",
      "CON",
      "con",
      "nul.txt",
      "COM1",
      "LPT¹",
      "\ud800",
      "ø".repeat(128),
      7,
      null,
    ])
      expect(isMediaFolderName(bad), String(bad)).toBe(false);
    // 255 bytes of UTF-8 is the most.
    expect(isMediaFolderName("ø".repeat(127) + "a")).toBe(true);
  });

  it("is made from the file's name, and always one a folder may have", () => {
    expect(mediaFolderNameFor("Talk.galatsa")).toBe("Talk media");
    expect(mediaFolderNameFor("Foredrag.GALATSA")).toBe("Foredrag media");
    expect(mediaFolderNameFor("a:b?.galatsa")).toBe("a_b_ media");
    expect(mediaFolderNameFor(".galatsa")).toBe("Galatsa media");
    expect(mediaFolderNameFor("   .galatsa")).toBe("Galatsa media");
    const long = mediaFolderNameFor(`${"ø".repeat(300)}.galatsa`);
    expect(isMediaFolderName(long)).toBe(true);
    expect(long.endsWith(" media")).toBe(true);
    const random = seededRandom(3);
    for (let i = 0; i < 500; i++) {
      const name = String.fromCharCode(
        ...Array.from({ length: Math.floor(random() * 40) }, () =>
          Math.floor(random() * 0x10000),
        ),
      );
      expect(isMediaFolderName(mediaFolderNameFor(name)), JSON.stringify(name)).toBe(
        true,
      );
    }
  });

  it("names each media file by its asset's id and an extension, and finds the id again", () => {
    const id = `sha256-${"ab".repeat(32)}` as AssetId;
    expect(mediaFileName(id, "video/mp4")).toBe(`${id}.mp4`);
    expect(mediaFileName(id, "application/x-unknown")).toBe(`${id}.bin`);
    expect(mediaExtension("__proto__")).toBe("bin");
    expect(mediaFileId(`${id}.mp4`)).toBe(id);
    expect(mediaFileId(`${id}.webm`)).toBe(id);
    for (const other of [
      `${id}`,
      `${id}.mp4.tmp-1`,
      `${id}.mp4.damaged`,
      `.${id}.mp4`,
      `${id}.MP4`,
      `sha256-${"ab".repeat(31)}.mp4`,
      "film.mp4",
    ])
      expect(mediaFileId(other), other).toBeNull();
  });
});

describe("the program's own data", () => {
  it("stays in the file, and a picture among it is told from other data", () => {
    const relief = "application/vnd.galatsa.map-relief+png";
    const cut = "application/vnd.galatsa.map-cut";
    expect([relief, cut].map(isProgramData)).toEqual([true, true]);
    expect(["image/png", "font/woff2", "", undefined, 4].map(isProgramData)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(pictureType(relief)).toBe("image/png");
    for (const other of [
      cut,
      "image/png",
      "image/svg+xml",
      "application/vnd.other.thing+png",
      "application/vnd.galatsa.x+svg",
      "",
    ])
      expect(pictureType(other)).toBe(other);
  });
});

describe("the reader is total", () => {
  it("reads any JSON as the manifest's external: a folder, none, or left out and said", async () => {
    const s = await sample();
    const plain = writeGalatsaFile(s.doc, (id) => s.bytes.get(id)).bytes;
    const random = seededRandom(11);
    for (let i = 0; i < 200; i++) {
      const value = randomJson(random);
      expect(() => readExternal(value)).not.toThrow();
      const file = withManifest(plain, (m) => {
        if (value === undefined) delete m["external"];
        else m["external"] = value;
      });
      const read = await readGalatsaFile(file);
      const expected = readExternal(value);
      if (expected === "invalid") {
        expect(read.external).toBeNull();
        expect(read.warnings.some((w) => w.code === "content-quarantined")).toBe(true);
      } else expect(read.external).toEqual(expected);
      // The document is the same whatever the field holds.
      expect(read.snapshot).toEqual(toSnapshot(s.doc));
      const snap = await readGalatsaSnapshot(file);
      expect(snap.external).toEqual(read.external);
    }
  });
});

describe("save and open give the same", () => {
  it("names the folder, leaves out what the folder holds, and keeps the still pictures", async () => {
    const s = await sample();
    const preview = {
      width: 256,
      height: 192,
      mediaType: "image/webp" as const,
      bytes: new Uint8Array([1, 2, 3, 4]),
    };
    const write = (doc: Y.Doc) =>
      writeGalatsaFile(doc, (id) => (id === s.ids.video ? undefined : s.bytes.get(id)), {
        external: { folder: "Talk media" },
        previews: (id) => (id === s.ids.image ? [preview] : undefined),
      }).bytes;
    const bytes = write(s.doc);
    const read = await readGalatsaFile(bytes);
    expect(read.external).toEqual({ folder: "Talk media" });
    expect(read.snapshot).toEqual(toSnapshot(s.doc));
    expect(read.assets.has(s.ids.video)).toBe(false);
    expect(read.assets.get(s.ids.image)).toEqual(s.bytes.get(s.ids.image));
    // Not missing: it is to be in the folder.
    expect(read.warnings.filter((w) => w.code === "asset-missing")).toEqual([]);
    expect(read.elsewhere).toContain(s.ids.video);
    expect(read.elsewhere).not.toContain(s.ids.image);
    expect(read.previews.get(s.ids.image)?.length).toBe(1);
    // The same from a source of ranges.
    const from = await readGalatsaFileFrom(bytesSource(bytes));
    expect(from.external).toEqual({ folder: "Talk media" });
    expect(from.elsewhere).toEqual(read.elsewhere);
    expect([...from.assets.keys()]).toEqual([s.ids.image]);
    // Written again from what was read: the same bytes.
    expect(write(read.doc)).toEqual(bytes);
  });

  it("reports an asset not in a file without a folder as missing, as before", async () => {
    const s = await sample();
    const read = await readGalatsaFile(
      writeGalatsaFile(s.doc, (id) => (id === s.ids.video ? undefined : s.bytes.get(id)))
        .bytes,
    );
    expect(read.external).toBeNull();
    expect(read.elsewhere).toEqual([]);
    expect(read.warnings.map((w) => w.code)).toContain("asset-missing");
  });

  it("refuses to write a name a folder may not have", async () => {
    const s = await sample();
    expect(() =>
      writeGalatsaFile(s.doc, () => undefined, { external: { folder: "../x" } }),
    ).toThrow();
  });
});

describe("two copies merge without loss", () => {
  it("is no part of the document: where the assets are changes neither document.json nor ydoc.bin", async () => {
    // Moving an asset between the file and the folder is the file's
    // business (docs/adr/0069): two copies of a presentation saved one
    // with a folder, one without, hold the same document and merge as
    // before.
    const s = await sample();
    const inside = readZip(writeGalatsaFile(s.doc, (id) => s.bytes.get(id)).bytes);
    const beside = readZip(
      writeGalatsaFile(s.doc, () => undefined, { external: { folder: "Talk media" } })
        .bytes,
    );
    expect(beside.get("document.json")).toEqual(inside.get("document.json"));
    expect(beside.get("ydoc.bin")).toEqual(inside.get("ydoc.bin"));
    const a = await readGalatsaFile(
      writeGalatsaFile(s.doc, () => undefined, { external: { folder: "Talk media" } })
        .bytes,
    );
    expect(a.mergeIdentityKept).toBe(true);
  });
});

describe("a file for sharing holds nothing deleted", () => {
  it("names no folder, and holds every asset it is given of what is not deleted", async () => {
    const s = await sample();
    deleteElements(s.doc, [s.element]);
    const shared = writeGalatsaFile(s.doc, (id) => s.bytes.get(id), {
      forSharing: true,
      external: { folder: "Talk media" },
    }).bytes;
    const read = await readGalatsaFile(shared);
    expect(read.external).toBeNull();
    expect(
      JSON.parse(fromUtf8(readZip(shared).get("manifest.json")!)),
    ).not.toHaveProperty("external");
    // The deleted element's assets went with it.
    expect(read.assets.size).toBe(0);
    expect(Object.keys(read.snapshot.elements)).not.toContain(s.element);
  });
});
