// SPDX-License-Identifier: GPL-3.0-or-later

// The PDF writer: a file qpdf finds sound (--check, strict), whose invisible
// text pdftotext reads back, Norwegian and Greek letters included, with more
// characters than one Type 3 font holds, and whose links lead to pages.
// qpdf and pdftotext (poppler) must be installed in CI on Linux
// (GITHUB_ACTIONS); elsewhere the tests that need them are skipped when
// they are missing.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExportOutput } from "@galatsa/extension-api/editing";
import { JpegWriter } from "@galatsa/extension-export-image";
import { afterAll, describe, expect, it } from "vitest";
import { asciiString, buildPdf, num, type PdfPage } from "./pdf.ts";

const has = (tool: string, arg: string) => spawnSync(tool, [arg]).status === 0;
const inCi = process.env["GITHUB_ACTIONS"] === "true" && process.platform === "linux";
const QPDF = has("qpdf", "--version");
const PDFTOTEXT = has("pdftotext", "-v");
if (inCi && (!QPDF || !PDFTOTEXT))
  throw new Error("qpdf and pdftotext must be installed in CI");

const folder = mkdtempSync(join(tmpdir(), "galatsa-pdf-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A JPEG of one colour, made with the export's own encoder. */
async function jpeg(
  width: number,
  height: number,
  rgb: [number, number, number],
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const output = {
    write: async (chunk: Uint8Array) => void parts.push(chunk.slice()),
  } as unknown as ExportOutput;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
  const writer = new JpegWriter(width, height, output, { quality: 90 });
  await writer.add({ y: 0, width, height, data });
  await writer.finish();
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function save(name: string, bytes: Uint8Array): string {
  const path = join(folder, name);
  writeFileSync(path, bytes);
  return path;
}

async function threePages(): Promise<PdfPage[]> {
  const red = await jpeg(32, 18, [220, 38, 38]);
  const green = await jpeg(32, 18, [22, 163, 74]);
  // More than 256 different characters: the text layer needs two fonts.
  const many = Array.from({ length: 300 }, (_, i) =>
    String.fromCodePoint(0x4e00 + i),
  ).join("");
  return [
    {
      width: 960,
      height: 540,
      jpeg: red,
      jpegWidth: 32,
      jpegHeight: 18,
      drawing: "0 0 1 RG 4 w 100 100 m 500 300 l S BT /Helv 24 Tf 90 90 Td (1) Tj ET",
      text: [{ text: "Oversikt", x: 40, y: 500, size: 20, width: 200 }],
      links: [
        { x: 80, y: 80, w: 40, h: 40, page: 1 },
        { x: 480, y: 280, w: 40, h: 40, page: 2 },
      ],
    },
    {
      width: 960,
      height: 540,
      jpeg: green,
      jpegWidth: 32,
      jpegHeight: 18,
      text: [
        { text: "Blåbærsyltetøy på Ærøskøbing", x: 60, y: 400, size: 36, width: 700 },
        { text: "Καλημέρα κόσμε", x: 60, y: 300, size: 36, width: 400 },
      ],
    },
    {
      width: 960,
      height: 540,
      jpeg: red,
      jpegWidth: 32,
      jpegHeight: 18,
      text: [{ text: many, x: 10, y: 270, size: 8, width: 940 }],
    },
  ];
}

describe("the PDF writer", () => {
  it("writes numbers and ASCII strings as PDF wants them", () => {
    expect(num(1.23456)).toBe("1.235");
    expect(num(-0.0001)).toBe("0");
    expect(num(Number.NaN)).toBe("0");
    expect(asciiString("a(b)\\c ø")).toBe("(a\\(b\\)\\\\c ?)");
  });

  it.skipIf(!QPDF)("writes a file that qpdf finds sound", async () => {
    const path = save("check.pdf", buildPdf(await threePages(), { title: "Prøve αβ" }));
    const out = execFileSync("qpdf", ["--check", path], { encoding: "utf8" });
    expect(out).toContain("No syntax or stream encoding errors found");
    // Three pages, links on the first.
    const json = JSON.parse(
      execFileSync("qpdf", ["--json", path], { encoding: "utf8" }),
    ) as {
      pages: { object: string }[];
    };
    expect(json.pages).toHaveLength(3);
  });

  it.skipIf(!PDFTOTEXT)(
    "has a text layer that can be searched and copied, æøå and Greek too",
    async () => {
      const path = save("text.pdf", buildPdf(await threePages()));
      const page = (n: number) =>
        execFileSync(
          "pdftotext",
          ["-f", String(n), "-l", String(n), "-layout", path, "-"],
          {
            encoding: "utf8",
          },
        );
      expect(page(1)).toContain("Oversikt");
      expect(page(2)).toContain("Blåbærsyltetøy på Ærøskøbing");
      expect(page(2)).toContain("Καλημέρα κόσμε");
      expect(page(3).replace(/\s/g, "")).toContain(
        Array.from({ length: 300 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(""),
      );
    },
  );

  it.skipIf(!QPDF)("links lead to the pages they name", async () => {
    const bytes = buildPdf(await threePages());
    const path = save("links.pdf", bytes);
    // "page 2: 9 0 R" for each page, as qpdf reads the file.
    const pages = [
      ...execFileSync("qpdf", ["--show-pages", path], { encoding: "utf8" }).matchAll(
        /^page (\d+): (\d+) 0 R/gm,
      ),
    ].map((m) => Number(m[2]));
    expect(pages).toHaveLength(3);
    const dests = [
      ...new TextDecoder("latin1").decode(bytes).matchAll(/\/Dest \[(\d+) 0 R/g),
    ]
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b);
    expect(dests).toEqual([pages[1]!, pages[2]!].sort((a, b) => a - b));
  });
});
