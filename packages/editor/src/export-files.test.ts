// SPDX-License-Identifier: GPL-3.0-or-later

// Exports of several files (export-files.ts, docs/adr/0031-export.md): the
// set collected per file, saved in a new folder (never over a file the user
// has, removed again when a write fails) or as one ZIP file read back here
// entry by entry, each CRC-32 checked (the CRC itself against the standard
// check value); one file of a set saved as that file; and the exporter's
// own notice when an export made no file.

import {
  EXTENSION_API_VERSION,
  defineViewExtension,
  messageKey,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  type ExporterDefinition,
} from "@galatsa/extension-api/editing";
import { defineMessages } from "@galatsa/i18n";
import { memoryFile, type FileTarget } from "@galatsa/storage";
import { afterEach, describe, expect, it } from "vitest";
import type { Editor } from "./editor.ts";
import { BlobCollector, withoutExtension, type ExportTargetPicker } from "./export.ts";
import {
  FileSet,
  crc32,
  dosDateTime,
  isPlainName,
  withCrc,
  writeToFolder,
  zipFiles,
  type CollectedFile,
  type FolderTarget,
} from "./export-files.ts";
import { loadExtensions } from "./extensions.ts";
import { testEditor, testI18n } from "./test-support.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

function set(...files: [string, string][]): CollectedFile[] {
  const out = new FileSet(
    () => "text/plain",
    (type) => new BlobCollector(type),
  );
  for (const [name, text] of files) out.add(name).write(bytes(text));
  return out.files();
}

/** The entries of a ZIP file, read from its central directory, each checked against its local header. */
function readZip(zip: Uint8Array): { name: string; text: string; flags: number }[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let at = view.getUint32(end + 16, true);
  expect(at + size).toBe(end);
  const out: { name: string; text: string; flags: number }[] = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const flags = view.getUint16(at + 8, true);
    expect(view.getUint16(at + 10, true)).toBe(0); // stored
    const crc = view.getUint32(at + 16, true);
    const length = view.getUint32(at + 20, true);
    expect(view.getUint32(at + 24, true)).toBe(length);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength));
    // The local header says the same.
    expect(view.getUint32(offset, true)).toBe(0x04034b50);
    expect(view.getUint32(offset + 14, true)).toBe(crc);
    expect(view.getUint16(offset + 26, true)).toBe(nameLength);
    const start = offset + 30 + nameLength + view.getUint16(offset + 28, true);
    const data = zip.subarray(start, start + length);
    expect(crc32(data)).toBe(crc);
    out.push({ name, text: new TextDecoder().decode(data), flags });
    at += 46 + nameLength;
  }
  return out;
}

describe("a set of files", () => {
  it("collects each file with its CRC-32, and refuses names a file system would not take", () => {
    expect(crc32(bytes("123456789"))).toBe(0xcbf43926);
    const files = set(["a 01.png", "one"], ["a 02.png", "two"]);
    expect(files.map((f) => [f.name, f.size, f.crc])).toEqual([
      ["a 01.png", 3, crc32(bytes("one"))],
      ["a 02.png", 3, crc32(bytes("two"))],
    ]);
    const twice = new FileSet(
      () => "",
      (type) => new BlobCollector(type),
    );
    twice.add("A.png");
    expect(() => twice.add("a.png")).toThrow(/already/);
    for (const name of ["", "a/b.png", "..", "x:y", " a.png", "a.png."])
      expect(isPlainName(name)).toBe(false);
    expect(isPlainName("Presentasjon – bilde 1.png")).toBe(true);
  });

  it("is one ZIP file, its entries stored and named in UTF-8", async () => {
    const files = set(["Første 1.png", "én"], ["Første 2.png", "to"]);
    const zip = new Uint8Array(
      await zipFiles(files, new Date(2026, 11, 2, 13, 45, 30)).arrayBuffer(),
    );
    expect(readZip(zip)).toEqual([
      { name: "Første 1.png", text: "én", flags: 0x0800 },
      { name: "Første 2.png", text: "to", flags: 0x0800 },
    ]);
    expect(dosDateTime(new Date(2026, 11, 2, 13, 45, 30))).toEqual({
      time: (13 << 11) | (45 << 5) | 15,
      date: (46 << 9) | (12 << 5) | 2,
    });
  });

  it("takes a file written from a Blob unread, and finds its CRC-32 only for a ZIP file", async () => {
    const files = new FileSet(
      () => "text/plain",
      (type) => new BlobCollector(type),
    );
    files.add("page.html").write(bytes("<p>"));
    files.add("film.mp4").writeBlob(new Blob([bytes("a film")]));
    const collected = files.files();
    expect(collected.map((f) => f.crc)).toEqual([crc32(bytes("<p>")), undefined]);
    expect(() => zipFiles(collected)).toThrow(/withCrc/);
    const checked = await withCrc(collected);
    expect(checked[1]!.crc).toBe(crc32(bytes("a film")));
    const zip = new Uint8Array(await zipFiles(checked).arrayBuffer());
    expect(readZip(zip).map((e) => [e.name, e.text])).toEqual([
      ["page.html", "<p>"],
      ["film.mp4", "a film"],
    ]);
  });

  it("goes into a new folder, never over what is there, and a failed write leaves nothing", async () => {
    const made: Record<string, Record<string, string>> = { Talk: {} };
    let failAt: string | null = null;
    const folder = (path: string): FolderTarget => ({
      name: path,
      async getDirectoryHandle(name, options) {
        if (!(name in made)) {
          if (!options?.create)
            throw Object.assign(new Error(), { name: "NotFoundError" });
          made[name] = {};
        }
        return folder(name);
      },
      async getFileHandle(name) {
        return {
          async createWritable() {
            return {
              async write(data: Blob) {
                if (name === failAt) throw new Error("Disk full");
                made[path]![name] = await data.text();
              },
              async close() {},
            };
          },
        };
      },
      async removeEntry(name) {
        delete made[name];
      },
    });
    const files = set(["Talk 1.png", "one"], ["Talk 2.png", "two"]);
    expect(await writeToFolder(folder(""), "Talk", files)).toBe("Talk (2)");
    expect(made["Talk (2)"]).toEqual({ "Talk 1.png": "one", "Talk 2.png": "two" });
    expect(made["Talk"]).toEqual({});
    failAt = "Talk 2.png";
    await expect(writeToFolder(folder(""), "Talk", files)).rejects.toThrow("Disk full");
    expect(Object.keys(made).sort()).toEqual(["Talk", "Talk (2)"]);
  });

  it("strips the file type's extension from a name", () => {
    expect(withoutExtension("Talk.PNG", ["png"])).toBe("Talk");
    expect(withoutExtension("Talk.zip", ["png"])).toBe("Talk.zip");
  });
});

// An exporter of several files, as an extension would write it.
const messages = defineMessages("test.files", {
  nb: { many: "Mange", file: "Fil", nothing: "Ingenting å vise" },
  en: { many: "Many", file: "File", nothing: "Nothing to show" },
});
let howMany = 2;
const many: ExporterDefinition = {
  name: "many",
  label: messageKey(messages, "many"),
  quick: true,
  fileType: {
    label: messageKey(messages, "file"),
    mediaTypes: ["text/plain"],
    extensions: ["txt"],
  },
  scopes: ["canvas"],
  output: "files",
  async write(input, output) {
    if (howMany === 0) return { notices: [{ message: messageKey(messages, "nothing") }] };
    await expect(output.write(bytes("refused"))).rejects.toThrow();
    for (let i = 1; i <= howMany; i++)
      await output.file!(`${input.name} ${i}.txt`).write(bytes(`file ${i}`));
    return { notices: [] };
  },
};
const extension = defineEditExtension({
  view: defineViewExtension({
    id: "test.files",
    version: "0.1.0",
    api: EXTENSION_API_VERSION,
    messages: [messages],
  }),
  contributes: { exporters: [many] },
});

const open: Editor[] = [];
afterEach(() => {
  for (const e of open.splice(0)) e.dispose();
  howMany = 2;
});

function setup(pickFolder: (() => Promise<FolderTarget | null>) | null) {
  const asked: { name: string; mediaType: string }[] = [];
  const saved: FileTarget[] = [];
  const pick: ExportTargetPicker = async (name, _label, type) => {
    asked.push({ name, mediaType: type.mediaType });
    const target = memoryFile(name);
    saved.push(target);
    return target;
  };
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [extension]);
  const { editor } = testEditor({
    i18n,
    host: loaded.host,
    exportOptions: { pickTarget: pick, pickFolder, noRenderer: true },
  });
  open.push(editor);
  return { editor, asked, saved };
}

async function exportAs(editor: Editor, fileName: string): Promise<boolean> {
  editor.exports.open();
  const choice = editor.exports.initialChoice()!;
  return editor.exports.start({ ...choice, fileName });
}

describe("the host, with an exporter of several files", () => {
  it("saves several files as one ZIP file where there is no folder dialog", async () => {
    const { editor, asked, saved } = setup(null);
    expect(await exportAs(editor, "Talk.txt")).toBe(true);
    expect(asked).toEqual([{ name: "Talk.zip", mediaType: "application/zip" }]);
    const zip = await saved[0]!.read();
    expect(readZip(zip).map((e) => [e.name, e.text])).toEqual([
      ["Talk 1.txt", "file 1"],
      ["Talk 2.txt", "file 2"],
    ]);
  });

  it("saves several files in a new folder where there is a folder dialog", async () => {
    const written: Record<string, string> = {};
    let made = "";
    const parent: FolderTarget = {
      name: "Pictures",
      async getDirectoryHandle(name, options) {
        if (!options?.create) throw Object.assign(new Error(), { name: "NotFoundError" });
        made = name;
        return parent;
      },
      async getFileHandle(name) {
        return {
          async createWritable() {
            return {
              async write(data: Blob) {
                written[name] = await data.text();
              },
              async close() {},
            };
          },
        };
      },
      async removeEntry() {},
    };
    const { editor, asked } = setup(async () => parent);
    expect(await exportAs(editor, "Talk")).toBe(true);
    expect(asked).toEqual([]);
    expect(made).toBe("Talk");
    expect(written).toEqual({ "Talk 1.txt": "file 1", "Talk 2.txt": "file 2" });
    expect(editor.exports.isOpen).toBe(false);
  });

  it("waits with the set when the folder dialog is closed", async () => {
    const { editor } = setup(async () => null);
    expect(await exportAs(editor, "Talk")).toBe(false);
    expect(editor.exports.state).toMatchObject({
      phase: "ready",
      count: 2,
      fileName: "Talk",
      size: 12,
    });
  });

  it("saves one file of a set as that file", async () => {
    howMany = 1;
    const { editor, asked, saved } = setup(null);
    expect(await exportAs(editor, "Talk")).toBe(true);
    expect(asked).toEqual([{ name: "Talk 1.txt", mediaType: "text/plain" }]);
    expect(new TextDecoder().decode(await saved[0]!.read())).toBe("file 1");
  });

  it("shows the exporter's own notice when it made no file", async () => {
    howMany = 0;
    const { editor } = setup(null);
    expect(await exportAs(editor, "Talk")).toBe(false);
    expect(editor.exports.state.problem).toEqual({ message: "test.files:nothing" });
  });
});
