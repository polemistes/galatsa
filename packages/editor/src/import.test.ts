// SPDX-License-Identifier: GPL-3.0-or-later

// Importing files (docs/adr/0012): the importer is chosen by type or by the
// first bytes; several files are pasted as one undo step, centred where they
// were dropped; files on the clipboard are imported; the same file imported
// ten times is one asset; the asset store makes an image's reduced versions
// once.

import type { AssetId, ExtensionElement } from "@galatsa/core";
import { toSnapshot } from "@galatsa/core/ydoc";
import type { AssetPreview, PreviewFacts } from "@galatsa/format";
import { previewSizes } from "@galatsa/renderer";
import { describe, expect, it } from "vitest";
import { ensurePreviews, sessionAssetStore, type AssetAccess } from "./assets.ts";
import { readClipboard } from "./clipboard.ts";
import { chooseImporter, importSource, type ImportFile } from "./import.ts";
import { backgroundElements, backgroundName } from "./background.ts";
import { testEditor } from "./test-support.ts";

function png(width: number, height: number, salt = 0): Uint8Array {
  const b = new Uint8Array(40);
  b.set([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  ]);
  const view = new DataView(b.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  b[36] = salt;
  return b;
}

function file(name: string, bytes: Uint8Array, type = ""): ImportFile {
  return new File([bytes as Uint8Array<ArrayBuffer>], name, { type });
}

/** Bytes as the Blob the asset store takes. */
function blob(bytes: Uint8Array): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>]);
}

/** A session stand-in: assets by real SHA-256, previews in memory. */
function memoryAccess(full = false): AssetAccess & {
  readonly assets: Map<AssetId, Blob>;
  readonly previews: Map<AssetId, AssetPreview[]>;
} {
  const assets = new Map<AssetId, Blob>();
  const previews = new Map<AssetId, AssetPreview[]>();
  return {
    assets,
    previews,
    // A full store keeps what it is given in the session only.
    isStored: () => !full,
    async putAsset(content) {
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", await content.arrayBuffer()),
      );
      const id =
        `sha256-${[...digest].map((b) => b.toString(16).padStart(2, "0")).join("")}` as AssetId;
      // The store keeps its own copy.
      assets.set(id, new Blob([await content.arrayBuffer()]));
      return id;
    },
    getAsset: async (id) => assets.get(id),
    async putPreviews(id, list) {
      previews.set(id, [...list]);
    },
    previewFacts: async (id): Promise<PreviewFacts[]> =>
      (previews.get(id) ?? []).map(({ width, height, mediaType }) => ({
        width,
        height,
        mediaType,
      })),
    getPreview: async (id, facts) =>
      previews.get(id)?.find((p) => p.width === facts.width)?.bytes,
  };
}

/** The whole set of versions an image of that size gets. */
const fakePreviews = async (
  _blob: Blob,
  natural: { width: number; height: number },
): Promise<AssetPreview[]> =>
  previewSizes(natural.width, natural.height).map((size) => ({
    ...size,
    mediaType: "image/webp" as const,
    bytes: new Uint8Array([1, 2, 3]),
  }));

function editorWithStore({ full = false } = {}) {
  const access = memoryAccess(full);
  let made = 0;
  const store = sessionAssetStore(access, async (blob, natural) => {
    made++;
    return fakePreviews(blob, natural);
  });
  const { editor } = testEditor({ assetStore: store });
  return { editor, access, made: () => made };
}

describe("choosing an importer", () => {
  it("by media type or extension, else by the first bytes, else none", async () => {
    const { editor } = testEditor();
    const byName = await chooseImporter(
      editor.host,
      importSource(file("a.png", png(1, 1))),
      "quick",
    );
    expect(byName?.id).toBe("examples.image/files");
    const bySniff = await chooseImporter(
      editor.host,
      importSource(file("noname", png(1, 1))),
      "quick",
    );
    expect(bySniff?.id).toBe("examples.image/files");
    const none = await chooseImporter(
      editor.host,
      importSource(file("noname", new Uint8Array([1, 2, 3]))),
      "quick",
    );
    expect(none).toBeNull();
  });
});

describe("importing files", () => {
  it("pastes several files as one undo step, centred where they were dropped, and selects them", async () => {
    const { editor } = editorWithStore();
    const steps = editor.undo.undoStack.length;
    const pasted = await editor.importFiles(
      [file("a.png", png(100, 50, 1)), file("b.png", png(100, 50, 2))],
      { x: 300, y: 200 },
    );
    expect(pasted).toBe(true);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(editor.selection.length).toBe(2);
    const first = toSnapshot(editor.doc).elements[
      editor.selection[0]!
    ] as ExtensionElement;
    // A screen pixel is a world unit at (x, y): the first is centred on the drop.
    expect(first.pos.x + first.size.w / 2).toBeCloseTo(300, 6);
    expect(first.pos.y + first.size.h / 2).toBeCloseTo(200, 6);
    const ids = [...editor.selection];
    editor.undo.undo();
    expect(ids.every((id) => editor.live.isGone(id))).toBe(true);
  });

  it("stores the same image imported ten times once, and makes its reduced versions once", async () => {
    const { editor, access, made } = editorWithStore();
    for (let i = 0; i < 10; i++)
      await editor.importFiles([file("same.png", png(2000, 1000))]);
    const snapshot = toSnapshot(editor.doc);
    const elements = Object.values(snapshot.elements) as ExtensionElement[];
    expect(elements.length).toBe(10);
    expect(new Set(elements.map((e) => e.data.asset)).size).toBe(1);
    expect(Object.keys(snapshot.assets).length).toBe(1);
    expect(access.assets.size).toBe(1);
    expect(made()).toBe(1);
    expect(access.previews.get(elements[0]!.data.asset as AssetId)!.length).toBe(3);
  });

  it("imports an image as a background filling what is seen, as one undo step", async () => {
    const { editor } = editorWithStore();
    const steps = editor.undo.undoStack.length;
    expect(await editor.importBackground(file("back.png", png(200, 100)))).toBe(true);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    const [back] = backgroundElements(editor);
    expect(back).toBeDefined();
    expect(backgroundName(editor.doc, back!.id)).toBe("back.png");
    // The view is 1000 x 800 about (500, 400): 1600 x 800 covers it.
    const element = toSnapshot(editor.doc).elements[back!.id] as ExtensionElement;
    expect(element.size.w).toBeCloseTo(1600);
    expect(element.size.h).toBeCloseTo(800);
    expect(element.pos.x).toBeCloseTo(-300);
    expect(editor.selection).toEqual([]);
    expect(await editor.importBackground(file("notes.bin", new Uint8Array([7, 7])))).toBe(
      false,
    );
    expect(editor.notice?.message).toBe("editor:import.unsupported");
  });

  it("says which files no importer takes", async () => {
    const { editor } = editorWithStore();
    const pasted = await editor.importFiles([file("notes.bin", new Uint8Array([7, 7]))]);
    expect(pasted).toBe(false);
    expect(editor.notice).toEqual({
      message: "editor:import.unsupported",
      values: { name: "notes.bin" },
    });
  });

  it("imports image files on the clipboard", async () => {
    const { editor } = editorWithStore();
    const content = readClipboard({
      types: ["Files"],
      getData: () => "",
      files: [file("copied.png", png(64, 64), "image/png")],
    });
    expect(editor.clipboardPaste(content)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(Object.keys(toSnapshot(editor.doc).elements).length).toBe(1);
  });

  it("does not import without an asset store", async () => {
    const { editor } = testEditor();
    expect(editor.canImport).toBe(false);
    expect(await editor.importFiles([file("a.png", png(1, 1))])).toBe(false);
  });
});

describe("reduced versions", () => {
  it("are made for images large enough to need them, once", async () => {
    const access = memoryAccess();
    const id = await access.putAsset(blob(png(4000, 3000)));
    let calls = 0;
    const make = async (blob: Blob, natural: { width: number; height: number }) => {
      calls++;
      return fakePreviews(blob, natural);
    };
    const facts = { mediaType: "image/png", width: 4000, height: 3000 };
    expect(await ensurePreviews(access, id, blob(png(4000, 3000)), facts, make)).toBe(
      true,
    );
    expect(await ensurePreviews(access, id, blob(png(4000, 3000)), facts, make)).toBe(
      false,
    );
    expect(calls).toBe(1);
    // Small images, other media and unknown sizes get none.
    const small = { mediaType: "image/png", width: 200, height: 100 };
    expect(await ensurePreviews(access, id, blob(png(1, 1)), small, make)).toBe(false);
    expect(
      await ensurePreviews(
        access,
        id,
        blob(png(1, 1)),
        { mediaType: "video/mp4", width: 4000, height: 3000 },
        make,
      ),
    ).toBe(false);
    expect(
      await ensurePreviews(access, id, blob(png(1, 1)), { mediaType: "image/png" }, make),
    ).toBe(false);
    // A maker that fails costs the versions, nothing else.
    const other = await access.putAsset(blob(png(5000, 3000)));
    expect(
      await ensurePreviews(access, other, blob(png(1, 1)), facts, async () => {
        throw new Error("cannot decode");
      }),
    ).toBe(false);
  });
});

describe("reading files", () => {
  /** A file that counts how it is read. */
  class CountingFile extends File {
    whole = 0;
    parts = 0;
    override arrayBuffer(): Promise<ArrayBuffer> {
      this.whole++;
      return super.arrayBuffer();
    }
    override slice(start?: number, end?: number, type?: string): Blob {
      this.parts++;
      return super.slice(start, end, type);
    }
  }

  it("reads only the first bytes to recognise a file, and gives it unread as a Blob", async () => {
    const big = new CountingFile(
      [png(1, 1) as Uint8Array<ArrayBuffer>, new Uint8Array(100_000)],
      "noname",
    );
    const source = importSource(big);
    const head = await source.head();
    expect(head.length).toBe(4096);
    expect([...head.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect([big.whole, big.parts]).toEqual([0, 1]);
    expect(source.blob()).toBe(big);
    // A piece at a time, never the whole.
    let total = 0;
    for await (const piece of source.chunks()) total += piece.length;
    expect(total).toBe(big.size);
    expect(big.whole).toBe(0);
  });

  it("has no limit on a file's size, and names a file there is no memory for", async () => {
    const { editor } = editorWithStore();
    class TooLarge extends File {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.reject(new RangeError("Array buffer allocation failed"));
      }
    }
    const huge = new TooLarge([png(1, 1) as Uint8Array<ArrayBuffer>], "huge.png", {
      type: "image/png",
    });
    expect(await editor.importFiles([huge])).toBe(false);
    expect(editor.notice).toEqual({
      message: "editor:import.outOfMemory",
      values: { name: "huge.png" },
    });
  });

  it("says when the store is full, naming the file, and inserts it all the same", async () => {
    const { editor, access } = editorWithStore({ full: true });
    expect(await editor.importFiles([file("full.png", png(10, 10), "image/png")])).toBe(
      true,
    );
    expect(access.assets.size).toBe(1);
    expect(editor.notice).toEqual({
      message: "editor:import.storeFull",
      values: { name: "full.png" },
    });
  });
});

describe("pasting images from elsewhere", () => {
  it("brings the bytes of pasted images in, and says which it could not find", async () => {
    const asked: string[][] = [];
    let missing: AssetId[] = [];
    const { editor } = testEditor({
      adoptAssets: async (ids) => {
        asked.push([...ids]);
        return missing.filter((id) => ids.includes(id));
      },
    });
    const id = `sha256-${"ab".repeat(32)}` as AssetId;
    const element = editor.run<string>("examples.image/insert", {
      asset: id,
      info: { mediaType: "image/png", byteLength: 3, width: 10, height: 10 },
    });
    expect(element.ok).toBe(true);
    editor.services.selection.set([element.ok ? element.value : ""]);
    expect(editor.clipboardCopy()).toBe(true);
    expect(editor.clipboardPaste()).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toEqual([[id]]);
    expect(editor.notice).toBeNull();
    // Copied from another program: the bytes are nowhere here.
    missing = [id];
    expect(editor.clipboardPaste()).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.notice).toEqual({
      message: "editor:paste.assetsMissing",
      values: { count: 1 },
    });
  });
});

describe("videos and sounds in the store (docs/adr/0064)", () => {
  it("take the size the browser shows, keep the still picture as reduced versions, and say whether they play", async () => {
    const access = memoryAccess();
    const natural: { width: number; height: number }[] = [];
    const store = sessionAssetStore(
      access,
      async (blob, size) => {
        natural.push(size);
        return fakePreviews(blob, size);
      },
      undefined,
      // A phone's video: the header says 1920 by 1080, the browser shows it turned.
      async () => ({
        playable: true,
        width: 1080,
        height: 1920,
        duration: 3,
        still: new Blob([new Uint8Array([1])], { type: "image/png" }),
      }),
    );
    const put = await store.put(blob(new Uint8Array([9, 9, 9])), {
      mediaType: "video/mp4",
      width: 1920,
      height: 1080,
    });
    expect(put.info).toMatchObject({ width: 1080, height: 1920, byteLength: 3 });
    expect(put.media).toEqual({ playable: true });
    expect(natural).toEqual([{ width: 1080, height: 1920 }]);
    expect((await access.previewFacts(put.id)).length).toBeGreaterThan(0);

    // One this machine does not play: the header's size, no still picture.
    const none = sessionAssetStore(access, fakePreviews, undefined, async () => ({
      playable: false,
    }));
    const other = await none.put(blob(new Uint8Array([8])), {
      mediaType: "video/webm",
      width: 640,
      height: 360,
    });
    expect(other.info).toMatchObject({ width: 640, height: 360 });
    expect(other.media).toEqual({ playable: false });
    expect(await access.previewFacts(other.id)).toEqual([]);
  });

  it("are tried from the address they play from where there is one (the app, docs/adr/0068), never read", async () => {
    const base = memoryAccess();
    const asked: [string, string][] = [];
    let released = 0;
    let read = 0;
    const access: AssetAccess = {
      ...base,
      getAsset: async (id) => {
        read++;
        return base.getAsset(id);
      },
      playFrom: async (id, mediaType) => {
        asked.push([id, mediaType]);
        return {
          url: "http://127.0.0.1:9/k",
          release: () => {
            released++;
          },
        };
      },
    };
    const tried: unknown[] = [];
    const store = sessionAssetStore(access, fakePreviews, undefined, async (file) => {
      tried.push(file);
      return { playable: true, width: 64, height: 36 };
    });
    const put = await store.put(blob(new Uint8Array([7, 7, 7, 7])), {
      mediaType: "video/webm",
    });
    expect(asked).toEqual([[put.id, "video/webm"]]);
    expect(tried).toEqual([{ url: "http://127.0.0.1:9/k", type: "video/webm" }]);
    expect(released).toBe(1);
    expect(read).toBe(0);
    expect(put.info).toMatchObject({ byteLength: 4, width: 64, height: 36 });
    expect(put.media).toEqual({ playable: true });
    // And it is offered to the players.
    expect((await store.playFrom?.(put.id, "video/webm"))?.url).toBe(
      "http://127.0.0.1:9/k",
    );
  });

  it("are tried from a Blob, as before, where the engine does not play them from the address", async () => {
    const base = memoryAccess();
    let released = 0;
    const access: AssetAccess = {
      ...base,
      playFrom: async () => ({
        url: "http://127.0.0.1:9/refused",
        release: () => {
          released++;
        },
      }),
    };
    const tried: string[] = [];
    const store = sessionAssetStore(access, fakePreviews, undefined, async (file) => {
      tried.push("url" in file ? "address" : "blob");
      return "url" in file
        ? { playable: false }
        : { playable: true, width: 8, height: 8 };
    });
    const put = await store.put(blob(new Uint8Array([5, 5])), { mediaType: "video/mp4" });
    expect(tried).toEqual(["address", "blob"]);
    expect(released).toBe(1);
    expect(put.media).toEqual({ playable: true });
    expect(put.info).toMatchObject({ byteLength: 2 });
  });
});
