// SPDX-License-Identifier: GPL-3.0-or-later

// The same file gives the same lines in every browser engine
// (docs/adr/0032-same-text-everywhere.md):
//
// - the test set of texts (bench/src/text-samples.ts: Norwegian, English and
//   Greek, long words, lists, mixed styles, three families, regular, bold
//   and italic, six widths) is made in Chromium and saved as a file;
// - the file is opened in Firefox, and in WebKit where Playwright's WebKit
//   runs (GitHub; E2E_WEBKIT=1 elsewhere): every text is drawn by the
//   stored lines, which start at the same characters as in Chromium, with
//   the same height, and the boxes have the same heights; opening and
//   drawing write nothing to the document;
// - a text is edited in the other engine: its lines are stored anew there,
//   and the file saved there gives Chromium that engine's lines.
//
// Runs in the "chromium" project, and starts the other browsers itself.

import {
  expect,
  firefox,
  test,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from "@playwright/test";
import { sampleCases } from "@galatsa/bench/text-samples";
import { EMPTY, frames } from "./text-support.ts";

const WEBKIT = Boolean(process.env["CI"] || process.env["E2E_WEBKIT"]);

/** What a page's program gives these tests (apps/web/src/main.ts). */
interface Program {
  storage: {
    exportFile(slot: string): Promise<Uint8Array | null>;
    importFile(
      bytes: Uint8Array,
      from: { name?: string },
    ): Promise<{ ok: boolean; session: { slot: string; close(): Promise<unknown> } }>;
  };
  restore(slot: string): Promise<void>;
  state: { document: { session: { slot: string; checkpoint(): Promise<void> } } | null };
}

interface PageEditor {
  doc: {
    getMap(name: string): {
      get(id: string): {
        get(key: string): {
          get(key: string): unknown;
          toJSON(): unknown;
        };
        toJSON(): { size: { w: number; h: number } };
      };
    };
    transact(fn: () => void, origin?: unknown): void;
    on(event: "update", fn: () => void): void;
  };
  live: { ids(): Iterable<string>; get(id: string): { type: string } | undefined };
  renderer: {
    drawnText(id: string): {
      lines: { start: number; text: string }[];
      height: number;
      stored: boolean;
    } | null;
  };
  services: {
    camera: { set(view: object): void };
    scene: {
      placement(
        id: string,
      ): { worldX: number; worldY: number; w: number; h: number } | null;
    };
  };
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  editText(id: string): boolean;
  invalidate(): void;
}

type PageWindow = {
  galatsaDev: { ready: Promise<Program>; editor(): PageEditor | null };
  galatsaUpdates?: number;
};

/** What each text drew: by its key in the test set. */
type Drawn = Record<
  string,
  { id: string; starts: number[]; height: number; box: number; stored: boolean }
>;

/** Where each case stands: rows of the six widths. */
const GAP = 120;

async function open(page: Page): Promise<void> {
  await page.goto(EMPTY);
  await page.waitForFunction(
    () => Boolean((window as unknown as PageWindow).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => document.fonts.ready);
}

/** Makes every case of the test set in this page, as a user would, with commands. */
async function makeSet(page: Page): Promise<Record<string, string>> {
  const cases = sampleCases().map((c) => ({
    key: c.key,
    delta: c.sample.delta,
    family: c.family,
    bold: c.bold,
    italic: c.italic,
    width: c.width,
  }));
  return page.evaluate(
    ([list, gap]) => {
      const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
      const ids: Record<string, string> = {};
      let x = 0;
      let y = 0;
      let row = 0;
      list.forEach((c, i) => {
        const text = c.delta.map((op) => op.insert).join("");
        const made = editor.run("galatsa.text/insert", {
          x,
          y,
          w: c.width,
          text,
          scale: 1,
          fontFamily: c.family,
          ...(c.bold ? { bold: true } : {}),
          ...(c.italic ? { italic: true } : {}),
        });
        if (!made.ok) throw new Error(`insert ${c.key}`);
        const id = made.value as string;
        // Character and paragraph formatting, then a resize of the width
        // and back, which fits the box and stores its lines. (The height is
        // left alone: one the box is resized to is its least height.)
        const shared = editor.doc.getMap("elements").get(id).get("data").get("text") as {
          format(i: number, n: number, a: object): void;
        };
        editor.doc.transact(() => {
          let at = 0;
          for (const op of c.delta) {
            if (op.attributes) shared.format(at, op.insert.length, op.attributes);
            at += op.insert.length;
          }
        }, "galatsa:local");
        for (const w of [c.width + 1, c.width]) {
          const size = editor.doc.getMap("elements").get(id).toJSON().size;
          if (!editor.run("galatsa.basics/resize", { id, w, h: size.h }).ok)
            throw new Error(`resize ${c.key}`);
        }
        ids[c.key] = id;
        x += c.width + gap;
        row = Math.max(row, editor.doc.getMap("elements").get(id).toJSON().size.h);
        if (i % 6 === 5) {
          x = 0;
          y += row + gap;
          row = 0;
        }
      });
      return ids;
    },
    [cases, GAP] as const,
  );
}

/** Shows every text in turn, and reads what each drew. */
async function drawnTexts(page: Page, ids: Record<string, string>): Promise<Drawn> {
  const out: Drawn = {};
  const keys = Object.keys(ids);
  for (const key of keys) {
    await page.evaluate((id) => {
      const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
      const at = editor.services.scene.placement(id)!;
      editor.services.camera.set({
        space: null,
        cx: at.worldX + at.w / 2,
        cy: at.worldY + at.h / 2,
        zoom: 0.5,
      });
    }, ids[key]!);
    // A layout made before the fonts it needs had come is drawn again once they have.
    await frames(page);
    await page.evaluate(() => document.fonts.ready);
    await frames(page);
    out[key] = await page.evaluate((id) => {
      const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
      const drawn = editor.renderer.drawnText(id);
      if (drawn === null) throw new Error(`${id} drew no text`);
      return {
        id,
        starts: drawn.lines.map((l) => l.start),
        height: drawn.height,
        box: editor.doc.getMap("elements").get(id).toJSON().size.h,
        stored: drawn.stored,
      };
    }, ids[key]!);
  }
  return out;
}

/** The open presentation as a file. */
async function save(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const app = await (window as unknown as PageWindow).galatsaDev.ready;
    const session = app.state.document!.session;
    await session.checkpoint();
    const bytes = await app.storage.exportFile(session.slot);
    if (bytes === null) throw new Error("not saved");
    return [...bytes];
  });
}

/** Opens a file in this page, and counts what is written to its document after. */
async function openFile(page: Page, bytes: number[]): Promise<void> {
  await page.evaluate(async (list) => {
    const dev = (window as unknown as PageWindow).galatsaDev;
    const app = await dev.ready;
    const before = dev.editor();
    const opened = await app.storage.importFile(new Uint8Array(list), {
      name: "text-set.galatsa",
    });
    if (!opened.ok) throw new Error("not opened");
    const slot = opened.session.slot;
    await opened.session.close();
    await app.restore(slot);
    if (dev.editor() === before) throw new Error("the file did not open");
    const w = window as unknown as PageWindow;
    w.galatsaUpdates = 0;
    dev.editor()!.doc.on("update", () => {
      w.galatsaUpdates = (w.galatsaUpdates ?? 0) + 1;
    });
  }, bytes);
}

function expectSame(made: Drawn, seen: Drawn, engine: string): void {
  const elsewhere: string[] = [];
  for (const [key, a] of Object.entries(made)) {
    const b = seen[key]!;
    expect(b.stored, `${engine}: ${key} drawn by its stored lines`).toBe(true);
    if (b.starts.join() !== a.starts.join()) elsewhere.push(key);
    expect(b.height, `${engine}: ${key} height`).toBeCloseTo(a.height, 6);
    expect(b.box, `${engine}: ${key} box`).toBe(a.box);
    expect(Math.abs(b.box - b.height), `${engine}: ${key} fits`).toBeLessThan(1e-6);
  }
  expect(elsewhere, `${engine}: texts with lines elsewhere`).toEqual([]);
}

test.skip(
  ({ browserName }) => browserName !== "chromium",
  "starts the other engines itself",
);

test("a file made in Chromium has the same lines in Firefox and WebKit, and is edited there", async ({
  page,
}) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const ids = await makeSet(page);
  const made = await drawnTexts(page, ids);
  for (const [key, d] of Object.entries(made)) {
    expect(d.stored, `${key} drawn by its stored lines where it was made`).toBe(true);
    expect(Math.abs(d.box - d.height), `${key} fits`).toBeLessThan(1e-6);
  }
  const file = await save(page);

  const engines: [string, BrowserType][] = [["firefox", firefox]];
  if (WEBKIT) engines.push(["webkit", webkit]);
  const edited = ids["norsk/serif/regular/9"]!;
  for (const [name, type] of engines) {
    const browser: Browser = await type.launch();
    try {
      const other = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await open(other);
      await openFile(other, file);
      const seen = await drawnTexts(other, ids);
      expectSame(made, seen, name);
      // Opening, showing and drawing wrote nothing.
      expect(
        await other.evaluate(() => (window as unknown as PageWindow).galatsaUpdates),
      ).toBe(0);

      // The control: without the stored lines, this engine lays the texts
      // out itself, and Firefox breaks some of them elsewhere (as measured
      // for the ADR).
      await other.evaluate(() => {
        const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
        const elements = editor.doc.getMap("elements");
        editor.doc.transact(() => {
          for (const id of editor.live.ids())
            if (editor.live.get(id)?.type === "galatsa.text/text")
              (elements.get(id).get("data") as unknown as Map<string, unknown>).set(
                "layout",
                null,
              );
        }, "galatsa:local");
      });
      const local = await drawnTexts(other, ids);
      const elsewhere = Object.keys(made).filter(
        (key) => local[key]!.starts.join() !== made[key]!.starts.join(),
      );
      console.log(
        `${name}: ${elsewhere.length} of ${Object.keys(made).length} texts break elsewhere when laid out there: ${[...new Set(elsewhere.map((k) => k.split("/")[0]))].map((id) => `${id} ${elsewhere.filter((k) => k.startsWith(`${id}/`)).length}`).join(", ")}`,
      );
      if (name === "firefox") expect(elsewhere.length).toBeGreaterThan(0);
      for (const key of Object.keys(made)) expect(local[key]!.stored).toBe(false);

      // Edited there: a word typed at the end, then Escape.
      expect(
        await other.evaluate((id) => {
          const editor = (window as unknown as PageWindow).galatsaDev.editor()!;
          return editor.editText(id);
        }, edited),
      ).toBe(true);
      await other.keyboard.press("Control+End");
      await other.keyboard.type(" og litt til");
      await other.keyboard.press("Escape");
      const after = await drawnTexts(other, { edited });
      expect(after["edited"]!.stored).toBe(true);
      expect(after["edited"]!.box).toBeCloseTo(after["edited"]!.height, 6);

      // Saved there and opened in Chromium: that engine's lines.
      const back = await save(other);
      const chromiumPage = await page.context().newPage();
      await chromiumPage.setViewportSize({ width: 1280, height: 800 });
      await open(chromiumPage);
      await openFile(chromiumPage, back);
      const again = await drawnTexts(chromiumPage, { edited });
      expect(again["edited"]!.stored).toBe(true);
      expect(again["edited"]!.starts).toEqual(after["edited"]!.starts);
      expect(again["edited"]!.box).toBe(after["edited"]!.box);
      await chromiumPage.close();
    } finally {
      await browser.close();
    }
  }
});
