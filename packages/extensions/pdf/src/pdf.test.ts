// SPDX-License-Identifier: GPL-3.0-or-later

// The PDF importer without pdf.js (a stand-in draws the pages): pages become
// frames with their picture and a path through them, in rows; a cancel
// stops between pages; a password, a damaged file and a page that cannot be
// drawn are told. The drawing with pdf.js is tested in the browsers
// (tests/e2e/import-pdf.spec.ts).

import {
  FRAME_TYPE,
  Resolver,
  type AssetId,
  type AssetInfo,
  type FrameElement,
} from "@galatsa/core";
import { initDocument, pasteFragment, toSnapshot, yLookup } from "@galatsa/core/ydoc";
import {
  CancelledError,
  type Cancellation,
  type ImportContext,
} from "@galatsa/extension-api/editing";
import { IMAGE_TYPE } from "@galatsa/extension-image";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  baseName,
  isPdf,
  pagePlaces,
  pdfImporter,
  PdfDamagedError,
  PdfPasswordError,
  type OpenedPdf,
  type OpenPdf,
} from "./index.ts";

function context(
  options: { cancelAfter?: number; view?: ImportContext["view"] } = {},
): ImportContext & {
  readonly progress: (f: number | undefined) => void;
  seen: number[];
  puts: number;
} {
  let cancelled = false;
  const listeners: (() => void)[] = [];
  const seen: number[] = [];
  const state = { puts: 0 };
  const cancellation: Cancellation = {
    get cancelled() {
      return cancelled;
    },
    onCancel(listener) {
      listeners.push(listener);
      return () => {};
    },
  };
  return {
    cancellation,
    view: options.view ?? { x: 0, y: 0, w: 1000, h: 800 },
    seen,
    get puts() {
      return state.puts;
    },
    progress(fraction) {
      if (fraction !== undefined) seen.push(fraction);
    },
    assets: {
      async put(content, facts) {
        const bytes = new Uint8Array(await content.arrayBuffer());
        state.puts++;
        if (options.cancelAfter !== undefined && state.puts >= options.cancelAfter) {
          cancelled = true;
          for (const l of listeners) l();
        }
        const id = `sha256-${String(bytes[0]).padStart(64, "0")}` as AssetId;
        return { id, info: { ...facts, byteLength: bytes.length } as AssetInfo };
      },
      get: async () => undefined,
    },
  };
}

/** A stand-in for pdf.js: pages of the given sizes; `failing` pages throw. */
function fakePdf(
  sizes: readonly { width: number; height: number }[],
  options: { failing?: number[]; labels?: (string | null)[] } = {},
): OpenPdf & { closed: () => boolean } {
  let closed = false;
  const open = (async () => {
    const pdf: OpenedPdf = {
      pages: sizes.length,
      labels: async () => options.labels ?? null,
      async draw(number) {
        if (options.failing?.includes(number)) throw new Error("bad page");
        const size = sizes[number - 1]!;
        return {
          ...size,
          bytes: new Uint8Array([number]),
          mediaType: "image/png",
          pixelWidth: size.width * 4,
          pixelHeight: size.height * 4,
        };
      },
      close: async () => {
        closed = true;
      },
    };
    return pdf;
  }) as unknown as OpenPdf & { closed: () => boolean };
  open.closed = () => closed;
  return open;
}

const source = (name = "Talk.pdf") => ({
  name,
  mediaType: "application/pdf",
  size: 3,
  bytes: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
  async *chunks() {},
  blob: () => new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])]),
});

describe("importing a PDF", () => {
  it("makes a frame per page with the page in it, and a path through them in order", async () => {
    const sizes = Array.from({ length: 20 }, () => ({ width: 800, height: 450 }));
    const open = fakePdf(sizes);
    const ctx = context();
    const result = await pdfImporter(open).read(source(), ctx);
    expect(result.notices).toEqual([]);
    expect(open.closed()).toBe(true);
    expect(ctx.seen.at(-1)).toBe(1);
    expect(ctx.seen.length).toBeGreaterThanOrEqual(20);

    const doc = new Y.Doc();
    initDocument(doc);
    pasteFragment(doc, result.fragment);
    const snapshot = toSnapshot(doc);
    const r = new Resolver(yLookup(doc));
    const frames = Object.entries(snapshot.elements).filter(
      ([, e]) => e.type === FRAME_TYPE,
    );
    expect(frames).toHaveLength(20);
    const route = Object.values(snapshot.routes)[0]!;
    expect(route.name).toBe("Talk");
    const order = Object.values(route.entries)
      .sort((a, b) => (a.order < b.order ? -1 : 1))
      .map((entry) => snapshot.stops[entry.stop]!.view)
      .map((view) =>
        view.kind === "element" ? snapshot.elements[view.element]!.name : "",
      );
    expect(order).toEqual(sizes.map((_, i) => String(i + 1)));
    // Each frame holds its page's image, filling it.
    for (const [id, frame] of frames) {
      const children = Object.values(snapshot.elements).filter((e) => e.parent === id);
      expect(children).toHaveLength(1);
      expect(children[0]!.type).toBe(IMAGE_TYPE);
      expect(r.boundsIn(id, null)).toEqual(
        expect.objectContaining({
          w: (frame as FrameElement).size.w,
          h: (frame as FrameElement).size.h,
        }),
      );
    }
    // The first page fills 80 % of the view across: 800 by 450 units.
    expect((frames[0]![1] as FrameElement).size).toEqual({ w: 800, h: 450 });
    expect(Object.keys(snapshot.assets)).toHaveLength(20);
  });

  it("names frames after the page labels that say more than the number", async () => {
    const open = fakePdf(
      [
        { width: 100, height: 100 },
        { width: 100, height: 100 },
        { width: 100, height: 100 },
      ],
      { labels: ["i", "2", null] },
    );
    const result = await pdfImporter(open).read(source(), context());
    const names = Object.values(result.fragment.elements)
      .filter((e) => e.type === FRAME_TYPE)
      .map((e) => e.name);
    expect(names).toEqual(["i", "2", "3"]);
  });

  it("leaves out a page that cannot be drawn, and says which", async () => {
    const open = fakePdf(
      [
        { width: 100, height: 100 },
        { width: 100, height: 100 },
      ],
      { failing: [2] },
    );
    const result = await pdfImporter(open).read(source(), context());
    expect(result.notices).toEqual([
      {
        message: "galatsa.pdf:notice.page-failed",
        values: { name: "Talk.pdf", page: 2 },
      },
    ]);
    expect(
      Object.values(result.fragment.elements).filter((e) => e.type === FRAME_TYPE),
    ).toHaveLength(1);
  });

  it("stops when cancelled, and closes the file", async () => {
    const open = fakePdf(Array.from({ length: 10 }, () => ({ width: 10, height: 10 })));
    const ctx = context({ cancelAfter: 3 });
    await expect(pdfImporter(open).read(source(), ctx)).rejects.toBeInstanceOf(
      CancelledError,
    );
    expect(ctx.puts).toBe(3);
    expect(open.closed()).toBe(true);
  });

  it("tells a password, a damaged file and an empty one", async () => {
    const refusing =
      (error: Error): OpenPdf =>
      async () => {
        throw error;
      };
    const password = await pdfImporter(refusing(new PdfPasswordError())).read(
      source(),
      context(),
    );
    expect(password.notices[0]!.message).toBe("galatsa.pdf:notice.password");
    expect(password.fragment.roots).toEqual([]);
    const damaged = await pdfImporter(refusing(new PdfDamagedError())).read(
      source(),
      context(),
    );
    expect(damaged.notices[0]!.message).toBe("galatsa.pdf:notice.damaged");
    const empty = await pdfImporter(fakePdf([])).read(source(), context());
    expect(empty.notices[0]!.message).toBe("galatsa.pdf:notice.empty");
  });
});

describe("the pieces", () => {
  it("recognises a PDF by its first bytes", () => {
    const enc = new TextEncoder();
    expect(isPdf(enc.encode("%PDF-1.7\n"))).toBe(true);
    expect(isPdf(enc.encode(`${" ".repeat(500)}%PDF-1.4`))).toBe(true);
    expect(isPdf(enc.encode("<svg>"))).toBe(false);
  });

  it("puts pages in rows of about the square root of their number, centred in their cells", () => {
    const places = pagePlaces(
      [
        { width: 10, height: 10 },
        { width: 20, height: 10 },
        { width: 10, height: 30 },
      ],
      1,
    );
    // Two columns 20 wide with a gap of 2; the second row starts below the taller page.
    expect(places).toEqual([
      { x: 5, y: 0, w: 10, h: 10 },
      { x: 22, y: 0, w: 20, h: 10 },
      { x: 5, y: 12, w: 10, h: 30 },
    ]);
  });

  it("names the path after the file", () => {
    expect(baseName("C:\\Users\\x\\Report 2026.pdf")).toBe("Report 2026");
    expect(baseName("/tmp/a.b.pdf")).toBe("a.b");
    expect(baseName(".pdf")).toBe(".pdf");
  });
});
