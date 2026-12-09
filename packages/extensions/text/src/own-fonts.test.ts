// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's own fonts (docs/adr/0058-own-fonts.md): a font file is
// read by the importer, its bytes stored, and its face added to the font of
// its name by one command; the font field offers the presentation's fonts
// first; a text in one names it as `font:<id>`, which is read and kept; a
// removed font's settings go and its texts keep naming it; two users who add
// faces or remove a font at once end the same.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AssetId, AssetInfo, Json } from "@galatsa/core";
import { createUndoManager, dataMap, initDocument, roots } from "@galatsa/core/ydoc";
import {
  EditorHost,
  documentSettings,
  fontFaceKey,
  fontNameKey,
  fontRef,
  readDocumentFont,
  type CommandEnvironment,
  type ImportContext,
  type ImportResult,
} from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  ADD_FONTS,
  TEXT_COMMANDS,
  documentFonts,
  fontImporter,
  fontOptions,
  readText,
  styleSetting,
  textExtension,
} from "./index.ts";

const FIXTURES = new URL("../test-fonts/", import.meta.url);
const bytesOf = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(name, FIXTURES)));

/** An asset store in memory, with ids as the program makes them. */
function memoryStore() {
  const stored = new Map<string, Uint8Array>();
  return {
    stored,
    put: async (content: Blob, facts: Omit<AssetInfo, "byteLength" | "external">) => {
      const bytes = new Uint8Array(await content.arrayBuffer());
      const id = `sha256-${createHash("sha256").update(bytes).digest("hex")}` as AssetId;
      stored.set(id, bytes);
      return { id, info: { ...facts, byteLength: bytes.length } as AssetInfo };
    },
    get: async (id: AssetId) => {
      const bytes = stored.get(id);
      return bytes && new Blob([bytes as Uint8Array<ArrayBuffer>]);
    },
  };
}

function context(store = memoryStore()): ImportContext {
  return {
    assets: store,
    cancellation: { cancelled: false, throwIfCancelled() {} } as never,
    progress() {},
  };
}

async function importFont(name: string, store = memoryStore()): Promise<ImportResult> {
  const bytes = bytesOf(name);
  return fontImporter.read(
    {
      name,
      mediaType: undefined,
      size: bytes.length,
      bytes: async () => bytes,
      chunks: async function* () {
        yield bytes;
      },
      blob: () => new Blob([bytes as Uint8Array<ArrayBuffer>]),
    },
    context(store),
  );
}

function setup(doc = new Y.Doc()) {
  if (doc.getMap("meta").size === 0) initDocument(doc);
  const undo = createUndoManager(doc, { captureTimeout: 0 });
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  expect(host.load([textExtension])).toEqual([]);
  const services = createTestServices(doc);
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = host.commands.execute<R>(id, env(), args);
    if (!outcome.ok) throw new Error(`${id}: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const settings = () => documentSettings({ doc });
  return { doc, undo, services, must, settings };
}

/** Runs the additions of import results, as the editor does: once per command. */
function add(t: ReturnType<typeof setup>, ...results: ImportResult[]): string[] {
  const items: Json[] = results.flatMap((r) => (r.additions ?? []).map((a) => a.item));
  return t.must<string[]>(ADD_FONTS, { items });
}

describe("reading a font file", () => {
  it("stores its bytes, and adds its face to the font of its name after the import", async () => {
    const store = memoryStore();
    const result = await importFont("GalatsaBoxes-Bold.ttf", store);
    expect(result.fragment.roots).toEqual([]);
    expect(result.additions).toHaveLength(1);
    const addition = result.additions![0]!;
    expect(addition.command).toBe(ADD_FONTS);
    expect(addition.item).toMatchObject({ name: "Galatsa Boxes", face: "700" });
    const asset = (addition.item as { asset: string }).asset;
    expect(store.stored.get(asset)).toEqual(bytesOf("GalatsaBoxes-Bold.ttf"));
    const messages = result.notices.map((n) => String(n.message));
    expect(messages).toContain("galatsa.text:font.added.700");
    expect(messages).toContain("galatsa.text:font.license");
    // Only a regular face says the browser imitates what is missing.
    expect(messages).not.toContain("galatsa.text:font.imitated");
    const regular = await importFont("GalatsaBoxes-Regular.ttf", store);
    expect(regular.notices.map((n) => String(n.message))).toContain(
      "galatsa.text:font.imitated",
    );
  });

  it("warns where the font says it must not be embedded, or only to view and print", async () => {
    const restricted = await importFont("GalatsaRestricted-Regular.ttf");
    expect(restricted.notices.map((n) => String(n.message))).toContain(
      "galatsa.text:font.embedding.restricted",
    );
    expect(restricted.additions).toHaveLength(1);
    const preview = await importFont("GalatsaPreview-Regular.otf");
    expect(preview.notices.map((n) => String(n.message))).toContain(
      "galatsa.text:font.embedding.preview",
    );
  });

  it("refuses WOFF2 with a reason, and adds nothing", async () => {
    const result = await importFont("not-read.woff2");
    expect(result.additions ?? []).toEqual([]);
    expect(result.notices).toEqual([
      { message: "galatsa.text:font.refused.woff2", values: { name: "not-read.woff2" } },
    ]);
  });
});

describe("the presentation's fonts", () => {
  it("adds the faces of one family to one font, in one undo step", async () => {
    const t = setup();
    const store = memoryStore();
    const steps = t.undo.undoStack.length;
    const ids = add(
      t,
      await importFont("GalatsaBoxes-Regular.ttf", store),
      await importFont("GalatsaBoxes-Bold.ttf", store),
      await importFont("GalatsaBoxes-Italic.woff", store),
    );
    expect(t.undo.undoStack.length).toBe(steps + 1);
    expect(ids).toHaveLength(1);
    const font = readDocumentFont(t.settings(), ids[0]!)!;
    expect(font.name).toBe("Galatsa Boxes");
    expect(Object.keys(font.faces).sort()).toEqual(["400", "400-italic", "700"]);
    // The files are described, as every asset a document refers to.
    for (const asset of Object.values(font.faces))
      expect(roots(t.doc).assets.has(asset)).toBe(true);
    // A later file of the same family joins it; another family is another font.
    const more = add(
      t,
      await importFont("GalatsaBoxes-BoldItalic.otf", store),
      await importFont("GalatsaRestricted-Regular.ttf", store),
    );
    expect(more[0]).toBe(ids[0]);
    expect(documentFonts({ doc: t.doc }).map((f) => f.name)).toEqual([
      "Galatsa Boxes",
      "Galatsa Restricted",
    ]);
    t.undo.undo();
    expect(documentFonts({ doc: t.doc })).toHaveLength(1);
  });

  it("offers the presentation's fonts first in the font field, then the program's", async () => {
    const t = setup();
    const [id] = add(t, await importFont("GalatsaBoxes-Regular.ttf"));
    const options = fontOptions({ doc: t.doc });
    expect(options.map((o) => o.value)).toEqual([fontRef(id!), "sans", "serif", "mono"]);
    expect(options[0]!.text).toBe("Galatsa Boxes");
  });

  it("gives a text and a style the font, and reads it back", async () => {
    const t = setup();
    const [id] = add(t, await importFont("GalatsaBoxes-Regular.ttf"));
    const text = t.must<string>(TEXT_COMMANDS.insert, {
      x: 0,
      y: 0,
      scale: 1,
      text: "Hi",
    });
    t.must(TEXT_COMMANDS.setStyle, {
      ids: [text],
      key: "fontFamily",
      value: fontRef(id!),
    });
    expect(dataMap(t.doc, text as never).get("fontFamily")).toBe(fontRef(id!));
    t.must(TEXT_COMMANDS.changeStyle, {
      ids: [],
      key: "fontFamily",
      value: fontRef(id!),
    });
    expect(t.settings()(styleSetting("body", "fontFamily"))).toBe(fontRef(id!));
    const reports: string[] = [];
    const model = readText(
      {
        text: { $y: "text", delta: [{ insert: "x\n" }] },
        fontFamily: fontRef(id!),
      } as never,
      (key) => reports.push(key),
      t.settings(),
    );
    expect(model.fontFamily).toBe(fontRef(id!));
    expect(reports).toEqual([]);
  });

  it("removes a font: its settings go, and its texts keep naming it", async () => {
    const t = setup();
    const [id] = add(t, await importFont("GalatsaBoxes-Regular.ttf"));
    const text = t.must<string>(TEXT_COMMANDS.insert, {
      x: 0,
      y: 0,
      scale: 1,
      text: "Hi",
    });
    t.must(TEXT_COMMANDS.setStyle, {
      ids: [text],
      key: "fontFamily",
      value: fontRef(id!),
    });
    t.must(TEXT_COMMANDS.removeFont, { font: id });
    expect(readDocumentFont(t.settings(), id!)).toBeNull();
    expect(t.settings()(fontNameKey(id!))).toBeNull();
    expect(t.settings()(fontFaceKey(id!, "400"))).toBeNull();
    expect(dataMap(t.doc, text as never).get("fontFamily")).toBe(fontRef(id!));
    expect(fontOptions({ doc: t.doc }).map((o) => o.value)).toEqual([
      "sans",
      "serif",
      "mono",
    ]);
  });

  it("two users who add faces and remove a font at once end the same", async () => {
    const a = setup();
    const store = memoryStore();
    const [first] = add(a, await importFont("GalatsaBoxes-Regular.ttf", store));
    const b = setup(new Y.Doc());
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    add(a, await importFont("GalatsaBoxes-Bold.ttf", store));
    add(b, await importFont("GalatsaBoxes-Italic.woff", store));
    add(b, await importFont("GalatsaRestricted-Regular.ttf", store));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    for (const { settings } of [a, b])
      expect(Object.keys(readDocumentFont(settings(), first!)!.faces).sort()).toEqual([
        "400",
        "400-italic",
        "700",
      ]);
    expect(documentFonts({ doc: a.doc })).toEqual(documentFonts({ doc: b.doc }));
    // One removes the font while the other adds a face to it: the face stays
    // as a font of its own files, the same on both.
    a.must(TEXT_COMMANDS.removeFont, { font: first });
    add(b, await importFont("GalatsaBoxes-BoldItalic.otf", store));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    expect(documentFonts({ doc: a.doc })).toEqual(documentFonts({ doc: b.doc }));
  });
});
