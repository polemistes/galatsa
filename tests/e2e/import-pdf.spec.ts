// SPDX-License-Identifier: GPL-3.0-or-later

// The PDF importer in a real browser (docs/adr/0054-import-svg-and-pdf.md),
// on the editor's development page with an empty document:
//
// - a PDF of 20 pages becomes 20 frames, each with its page drawn as an
//   image, and a path through them in order, without a request outside the
//   page's own server; pdf.js is not loaded before a PDF is imported;
// - a PDF with a password is told, and nothing is inserted;
// - an import cancelled halfway leaves nothing in the document.
//
// The PDFs are written here: pages of coloured squares, whose colour says
// the page's number. The one with a password is made with qpdf, which CI
// installs for the PDF export's tests. Runs in "chromium", "editor-firefox"
// and "editor-webkit".

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const ORIGIN = `http://localhost:${WEB_PORT}`;
const URL = `${ORIGIN}/?lang=en&scene=empty`;
const FRAME = "core/frame";
const IMAGE = "galatsa.image/image";

interface Editor {
  live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    logicalParentOf(id: string): string | null;
  };
  scene: {
    element(id: string): { type: string; data: Record<string, unknown> } | undefined;
  };
  importing: boolean;
  importProgress: { fraction: number | undefined } | null;
  notice: { message: string; values?: Record<string, unknown> } | null;
  importFiles(files: File[]): Promise<boolean>;
  cancelImport(): void;
  doc: { getMap(name: string): { toJSON(): Record<string, unknown> } };
}

interface Dev {
  galatsaDev: {
    ready: Promise<{
      state: {
        document: {
          session: { getAsset(id: string): Promise<Uint8Array | undefined> };
        } | null;
      };
    }>;
    editor(): Editor | null;
  };
}

/** The colour of page `n` (from 1): red, green and blue steps that tell the number. */
function pageColour(n: number): [number, number, number] {
  return [(n * 37) % 256, (n * 91) % 256, (200 - n * 7 + 256) % 256];
}

/**
 * A PDF of `count` pages, 400 by 300 units, each filled with its page's
 * colour, with a white square in the middle and a small square in a print
 * colour (CMYK, which pdf.js converts with a colour profile and its
 * WebAssembly decoder) at the bottom left; written by hand (no fonts, no
 * images), with a correct cross-reference table.
 */
function writePdf(count: number): Buffer {
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // the page tree, written below
  const kids: number[] = [];
  for (let n = 1; n <= count; n++) {
    const [r, g, b] = pageColour(n).map((c) => (c / 255).toFixed(4));
    const content = `${r} ${g} ${b} rg 0 0 400 300 re f 1 1 1 rg 150 100 100 100 re f 0 1 1 0 k 10 10 20 20 re f`;
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents ${stream} 0 R >>`,
      ),
    );
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${count} >>`;
  let out = "%PDF-1.7\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

async function start(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(URL);
  await page.evaluate(async () => {
    await (window as unknown as Dev).galatsaDev.ready;
  });
  await page.waitForFunction(
    () => (window as unknown as Dev).galatsaDev.editor() !== null,
  );
  expect(errors).toEqual([]);
}

/** Starts importing a file in the page (it is sent as base64). */
async function importFile(page: Page, name: string, bytes: Buffer): Promise<void> {
  await page.evaluate(
    ({ name, base64 }) => {
      const binary = atob(base64);
      const data = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      void editor.importFiles([new File([data], name, { type: "application/pdf" })]);
    },
    { name, base64: bytes.toString("base64") },
  );
}

/** The frames the user sees, with the image in each. */
async function frames(page: Page): Promise<{ id: string; images: string[] }[]> {
  return page.evaluate(
    ({ FRAME, IMAGE }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const seen = [...editor.live.ids()].filter((id) => !editor.live.isGone(id));
      return seen
        .filter((id) => editor.scene.element(id)?.type === FRAME)
        .map((id) => ({
          id,
          images: seen
            .filter(
              (child) =>
                editor.live.logicalParentOf(child) === id &&
                editor.scene.element(child)?.type === IMAGE,
            )
            .map((child) => String(editor.scene.element(child)!.data["asset"])),
        }));
    },
    { FRAME, IMAGE },
  );
}

test("a PDF of 20 pages becomes 20 frames and a path, without the network", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const outside: string[] = [];
  const requested: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    requested.push(url);
    if (!url.startsWith(`${ORIGIN}/`) && !/^(data|blob):/.test(url)) outside.push(url);
  });
  await start(page);
  const loaded = () => requested.filter((url) => /pdfjs|pdf\.worker/.test(url));
  expect(loaded()).toEqual([]);

  await importFile(page, "Lecture.pdf", writePdf(20));
  await expect
    .poll(async () => (await frames(page)).length, { timeout: 90_000 })
    .toBe(20);
  await page.waitForFunction(
    () => !(window as unknown as Dev).galatsaDev.editor()!.importing,
  );
  expect(loaded()).not.toEqual([]);

  // A path named after the file, through the 20 frames in the pages' order.
  const route = await page.evaluate(() => {
    const doc = (window as unknown as Dev).galatsaDev.editor()!.doc;
    const routes = doc.getMap("routes").toJSON() as Record<
      string,
      { name: string; entries: Record<string, { stop: string; order: string }> }
    >;
    const stops = doc.getMap("stops").toJSON() as Record<
      string,
      { view: { kind: string; element?: string } }
    >;
    const elements = doc.getMap("elements").toJSON() as Record<string, { name: string }>;
    const [only] = Object.values(routes);
    return {
      count: Object.keys(routes).length,
      name: only!.name,
      names: Object.values(only!.entries)
        .sort((a, b) => (a.order < b.order ? -1 : 1))
        .map((e) => stops[e.stop]!.view.element!)
        .map((id) => elements[id]!.name),
    };
  });
  expect(route).toEqual({
    count: 1,
    name: "Lecture",
    names: Array.from({ length: 20 }, (_, i) => String(i + 1)),
  });

  // Each frame holds one image, of its page: the colour at its edge and the
  // white in its middle, read from the stored picture.
  const list = await frames(page);
  expect(list.every((f) => f.images.length === 1)).toBe(true);
  const byName = await page.evaluate(
    async ({ list }) => {
      const dev = window as unknown as Dev;
      const editor = dev.galatsaDev.editor()!;
      const session = (await dev.galatsaDev.ready).state.document!.session;
      const out: { name: string; edge: number[]; middle: number[]; width: number }[] = [];
      for (const frame of list) {
        const bytes = await session.getAsset(frame.images[0]!);
        const bitmap = await createImageBitmap(
          new Blob([bytes! as Uint8Array<ArrayBuffer>]),
        );
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        const pick = (x: number, y: number) =>
          [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
        out.push({
          name: (editor.doc.getMap("elements").toJSON()[frame.id] as { name: string })
            .name,
          edge: pick(5, 5),
          middle: pick(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2)),
          width: bitmap.width,
        });
      }
      return out;
    },
    { list },
  );
  for (const page of byName) {
    const expected = pageColour(Number(page.name));
    page.edge.forEach((c, i) =>
      expect(Math.abs(c - expected[i]!)).toBeLessThanOrEqual(8),
    );
    expect(Math.min(...page.middle)).toBeGreaterThanOrEqual(245);
    // The longest side is drawn at 3840 pixels.
    expect(page.width).toBe(3840);
  }
  expect(outside).toEqual([]);
  // What pdf.js reads besides the file came from the program itself.
  expect(
    requested.some((url) => url.startsWith(`${ORIGIN}/pdfjs/wasm/qcms_bg.wasm`)),
  ).toBe(true);
});

test("a PDF with a password is told, and nothing is inserted", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "galatsa-pdf-"));
  let locked: Buffer;
  try {
    writeFileSync(join(dir, "open.pdf"), writePdf(2));
    execFileSync("qpdf", [
      "--encrypt",
      "user-secret",
      "owner-secret",
      "256",
      "--",
      join(dir, "open.pdf"),
      join(dir, "locked.pdf"),
    ]);
    locked = readFileSync(join(dir, "locked.pdf"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await start(page);
  await importFile(page, "Locked.pdf", locked);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Dev).galatsaDev.editor()!.notice?.message ?? null,
      ),
    )
    .toBe("galatsa.pdf:notice.password");
  await expect(page.getByRole("alert")).toContainText("protected by a password");
  expect(await frames(page)).toEqual([]);
});

test("an import cancelled halfway leaves nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await start(page);
  await importFile(page, "Long.pdf", writePdf(60));
  // The progress shows after a moment, with a button that cancels.
  const progress = page.locator('[data-id="import-progress"]');
  await expect(progress).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Dev).galatsaDev.editor()!.importProgress?.fraction ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  await progress.getByRole("button", { name: "Cancel" }).click();
  await page.waitForFunction(
    () => !(window as unknown as Dev).galatsaDev.editor()!.importing,
  );
  await expect(progress).toBeHidden();
  expect(await frames(page)).toEqual([]);
  const routes = await page.evaluate(
    () =>
      Object.keys(
        (window as unknown as Dev).galatsaDev.editor()!.doc.getMap("routes").toJSON(),
      ).length,
  );
  expect(routes).toBe(0);
});
