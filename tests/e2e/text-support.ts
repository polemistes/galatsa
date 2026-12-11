// SPDX-License-Identifier: GPL-3.0-or-later

// Helpers for the text tests (text-edit.spec.ts, text-visual.spec.ts): the
// development page with an empty document, and what its editor holds.

import { expect, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

export const EMPTY = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;
export const TEXT_TYPE = "galatsa.text/text";

/** The parts of the page's editor the tests read. */
export interface DevEditor {
  readonly doc: {
    getMap(name: string): {
      get(id: string): {
        get(key: string): {
          get(key: string): {
            toString(): string;
            toDelta(): unknown[];
            format(i: number, n: number, a: object): void;
          };
        };
        toJSON(): { size: { w: number; h: number } };
      };
    };
    transact(fn: () => void, origin?: unknown): void;
  };
  readonly live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
  readonly undo: { undoStack: unknown[] };
  readonly camera: { zoom: number; cx: number; cy: number };
  readonly selection: readonly string[];
  readonly textEdit: { id: string | null };
  readonly tools: { current: string | null };
  readonly renderer: { setOverlay(draw: null): void };
  readonly services: {
    camera: { set(view: object): void };
    selection: { set(ids: string[]): void };
  };
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  editText(id: string): boolean;
}

/** What the development page puts on `window` (apps/web/src/main.ts). */
export interface Dev {
  readonly galatsaDev: { editor(): unknown };
}

/** Opens the development page on an empty document and waits for the editor. */
export async function openEmpty(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(EMPTY);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    {
      timeout: 90_000,
    },
  );
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".galatsa-canvas")).toBeVisible();
  return errors;
}

/** The text boxes of the document and their text, the edited one, and the undo steps. */
export async function textState(page: Page): Promise<{
  texts: { id: string; text: string; h: number }[];
  editing: string | null;
  undoSteps: number;
  zoom: number;
  cx: number;
  cy: number;
  selection: readonly string[];
}> {
  return page.evaluate((type) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
    const texts = [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type)
      .map((id) => {
        const record = editor.doc.getMap("elements").get(id);
        return {
          id,
          text: record.get("data").get("text").toString(),
          h: record.toJSON().size.h,
        };
      });
    return {
      texts,
      editing: editor.textEdit.id,
      undoSteps: editor.undo.undoStack.length,
      zoom: editor.camera.zoom,
      cx: editor.camera.cx,
      cy: editor.camera.cy,
      selection: editor.selection,
    };
  }, TEXT_TYPE);
}

/** The shared text of a text box as a delta. */
export async function delta(page: Page, id: string): Promise<unknown[]> {
  return page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
    return editor.doc.getMap("elements").get(elementId).get("data").get("text").toDelta();
  }, id);
}

/**
 * Gives characters of a text box their own size, as a user does: the text
 * edited, the characters selected, the size chosen, the editing ended
 * (docs/adr/next-character-sizes.md). The command also fits the box and
 * stores its lines, as the exports read them.
 */
export async function sizeCharacters(
  page: Page,
  id: string,
  index: number,
  length: number,
  size: number,
): Promise<void> {
  await page.evaluate(
    ([elementId, at, n, value]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor & {
        editText(id: string): void;
        textEdit: { end(): void };
        services: { text: { select(index: number, length: number): void } };
      };
      editor.editText(elementId);
      editor.services.text.select(at, n);
      const done = editor.run("galatsa.text/set-style", {
        ids: [elementId],
        key: "fontSize",
        value,
      });
      editor.textEdit.end();
      if (!done.ok) throw new Error("the size was refused");
    },
    [id, index, length, size] as const,
  );
}

/** Waits for two frames, so the canvas shows the last change. */
export async function frames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))),
      ),
  );
}

/** How two screenshots differ, compared in the page. */
export interface Difference {
  /** Pixels darker than mid-grey in the first picture (the text). */
  readonly ink: number;
  /** Pixels that differ by more than a quarter of the range from every pixel around them in the other. */
  readonly differing: number;
  /** How far the text's centre of mass moved, in pixels. */
  readonly shift: readonly [number, number];
}

/**
 * How two screenshots of the same place differ (text-visual.spec.ts): the
 * text's pixels, those that differ from every pixel around them in the
 * other, and how far the text's centre of mass moved.
 */
export async function difference(page: Page, a: Buffer, b: Buffer): Promise<Difference> {
  return page.evaluate(
    async ([first, second]) => {
      const load = async (base64: string): Promise<ImageData> => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
      };
      const A = await load(first!);
      const B = await load(second!);
      const light = (d: ImageData, x: number, y: number): number => {
        const i = (y * d.width + x) * 4;
        return (d.data[i]! + d.data[i + 1]! + d.data[i + 2]!) / 3;
      };
      let ink = 0;
      let differing = 0;
      const mass = [0, 0, 0, 0, 0, 0];
      for (let y = 0; y < A.height; y++)
        for (let x = 0; x < A.width; x++) {
          const a = light(A, x, y);
          const b = light(B, x, y);
          if (a < 160) {
            ink++;
            mass[0]! += x;
            mass[1]! += y;
            mass[2]!++;
          }
          if (b < 160) {
            mass[3]! += x;
            mass[4]! += y;
            mass[5]!++;
          }
          let nearest = 255;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= B.width || ny >= B.height) continue;
              nearest = Math.min(nearest, Math.abs(a - light(B, nx, ny)));
            }
          if (nearest > 64) differing++;
        }
      return {
        ink,
        differing,
        shift: [
          mass[3]! / Math.max(1, mass[5]!) - mass[0]! / Math.max(1, mass[2]!),
          mass[4]! / Math.max(1, mass[5]!) - mass[1]! / Math.max(1, mass[2]!),
        ] as const,
      };
    },
    [a.toString("base64"), b.toString("base64")] as const,
  );
}
