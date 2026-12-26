// SPDX-License-Identifier: GPL-3.0-or-later

// A map for the tests of the whole program: two countries drawn by hand
// (packages/extensions/map/src/test-world.ts), made into a map's data by the
// program's own code in the page, stored as the program stores it, and put in
// with the map's command. Small, and the same in every run.

import { join } from "node:path";
import type { Page } from "@playwright/test";

/** The map extension's source, as the development server gives it to the page. */
const SOURCE = `/@fs${join(import.meta.dirname, "../../packages/extensions/map/src")}/`;

/** The colours a new map has, and where the test map shows them (parts of its width and height). */
export const MAP_COLOURS = {
  sea: { colour: "#bcd9ea", at: [0.05, 0.5] },
  land: { colour: "#eff0dd", at: [0.3, 0.25] },
} as const;

export interface TestMap {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent?: string;
  readonly name?: string;
  /** The set of borders the map follows; "eu" leaves the area between the two countries open. */
  readonly recognition?: string;
}

interface Program {
  readonly galatsaDev: {
    app(): {
      readonly state: {
        readonly document: {
          readonly session: { putAsset(content: Blob): Promise<string> };
        } | null;
      };
    };
    editor(): { run(command: string, args: unknown): { ok: boolean; value?: unknown } };
  };
}

/** Puts the test map in the open presentation; its element's id. */
export async function insertMap(page: Page, map: TestMap): Promise<string> {
  return page.evaluate(
    async ([source, { recognition, ...place }]) => {
      const from = (file: string): Promise<unknown> =>
        import(/* @vite-ignore */ `${source}${file}`);
      const { makeCut } = (await from("make/index.ts")) as {
        makeCut(request: object, world: unknown): Promise<Uint8Array<ArrayBuffer>>;
      };
      const { TEST_SOURCE, TEST_VIEW, LANGUAGES } = (await from("test-world.ts")) as {
        TEST_SOURCE: unknown;
        TEST_VIEW: object;
        LANGUAGES: string[];
      };
      const bytes = await makeCut(
        { view: TEST_VIEW, aspect: place.h / place.w, languages: LANGUAGES },
        TEST_SOURCE,
      );
      const { galatsaDev } = window as unknown as Program;
      const document_ = galatsaDev.app().state.document;
      if (document_ === null) throw new Error("No open presentation");
      const asset = await document_.session.putAsset(new Blob([bytes]));
      const placed = galatsaDev.editor().run("galatsa.map/insert", {
        ...place,
        view: TEST_VIEW,
        cut: {
          asset,
          info: {
            mediaType: "application/vnd.galatsa.map-cut",
            byteLength: bytes.length,
          },
        },
        ...(recognition === undefined ? {} : { recognition }),
      });
      if (!placed.ok) throw new Error("No map inserted");
      return placed.value as string;
    },
    [SOURCE, map] as const,
  );
}
