// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readFontFile, type FontFileInfo } from "@galatsa/extension-api/editing";

const FIXTURES = new URL("../test-fonts/", import.meta.url);
const file = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(name, FIXTURES)));

async function info(name: string): Promise<FontFileInfo> {
  const result = await readFontFile(file(name));
  if (!result.ok) throw new Error(`${name}: ${result.problem}`);
  return result.info;
}

describe("reading a font file", () => {
  it("reads a TrueType file's name, face, embedding and licence", async () => {
    const regular = await info("GalatsaBoxes-Regular.ttf");
    expect(regular).toMatchObject({
      mediaType: "font/ttf",
      family: "Galatsa Boxes",
      subfamily: "Regular",
      bold: false,
      italic: false,
      weight: 400,
      embedding: "installable",
      bitmapOnly: false,
      copyright: "Copyright the Galatsa authors",
      licenseUrl: "https://www.gnu.org/licenses/gpl-3.0.html",
    });
    expect(regular.license).toContain("Made for the tests of Galatsa");
    expect(await info("GalatsaBoxes-Bold.ttf")).toMatchObject({
      bold: true,
      italic: false,
      weight: 700,
    });
  });

  it("reads WOFF (compressed tables) and OpenType with CFF", async () => {
    expect(await info("GalatsaBoxes-Italic.woff")).toMatchObject({
      mediaType: "font/woff",
      family: "Galatsa Boxes",
      italic: true,
      bold: false,
    });
    expect(await info("GalatsaBoxes-BoldItalic.otf")).toMatchObject({
      mediaType: "font/otf",
      bold: true,
      italic: true,
    });
  });

  it("reads what a font allows about embedding", async () => {
    expect((await info("GalatsaRestricted-Regular.ttf")).embedding).toBe("restricted");
    expect((await info("GalatsaPreview-Regular.otf")).embedding).toBe("preview");
  });

  it("refuses WOFF2, collections and what is not a font", async () => {
    expect(await readFontFile(file("not-read.woff2"))).toEqual({
      ok: false,
      problem: "woff2",
    });
    expect(await readFontFile(new TextEncoder().encode("ttcf\0\0\0\0"))).toEqual({
      ok: false,
      problem: "collection",
    });
    expect(await readFontFile(new TextEncoder().encode("<svg></svg>"))).toEqual({
      ok: false,
      problem: "unknown",
    });
  });

  it("is total: a damaged file gives a problem, never an exception", async () => {
    const sources = [
      file("GalatsaBoxes-Regular.ttf"),
      file("GalatsaBoxes-Italic.woff"),
      file("GalatsaBoxes-BoldItalic.otf"),
    ];
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let round = 0; round < 300; round++) {
      const source = sources[round % sources.length]!;
      let bytes = source.slice();
      if (round % 3 === 0) bytes = bytes.subarray(0, Math.floor(random() * bytes.length));
      const flips = 1 + Math.floor(random() * 40);
      for (let i = 0; i < flips; i++) {
        // Keep the signature, so the tables are read.
        const at = 4 + Math.floor(random() * Math.max(1, bytes.length - 4));
        if (at < bytes.length) bytes[at] = Math.floor(random() * 256);
      }
      const result = await readFontFile(bytes);
      if (result.ok) {
        expect(
          result.info.family === null || typeof result.info.family === "string",
        ).toBe(true);
        expect(result.info.family?.length ?? 0).toBeLessThanOrEqual(4001);
      } else expect(["damaged", "unknown"]).toContain(result.problem);
    }
  });

  it("stops inflating a WOFF table that gives more than it says it holds", async () => {
    const bytes = file("GalatsaBoxes-Italic.woff").slice();
    const data = new DataView(bytes.buffer);
    let changed = 0;
    for (let i = 0; i < data.getUint16(12); i++) {
      const at = 44 + i * 20;
      const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
      const compressed = data.getUint32(at + 8);
      const length = data.getUint32(at + 12);
      // The 'name' table, compressed: say it is a byte longer than compressed.
      if (tag === "name" && compressed < length) {
        data.setUint32(at + 12, compressed + 1);
        changed++;
      }
    }
    expect(changed).toBe(1);
    expect(await readFontFile(bytes)).toEqual({ ok: false, problem: "damaged" });
  });
});
