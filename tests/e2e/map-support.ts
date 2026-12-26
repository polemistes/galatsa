// SPDX-License-Identifier: GPL-3.0-or-later

// A map for the tests of the whole program: two countries drawn by hand
// (packages/extensions/map/src/test-world.ts), made into a map's data by the
// program's own code in the page, stored as the program stores it, and put in
// with the map's command. Small, and the same in every run. With `terrain` also its
// relief and height bands, of a mountain of the same world; without, both are off,
// since the editor would make them of the real heights there.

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
  /** With shaded relief and height colours (docs/adr/0079-map-topography.md). */
  readonly terrain?: boolean;
}

/**
 * Where the mountain of a map with `terrain` is lit and where it is in the shade,
 * the colour of the height band there without the relief, and the plain beside
 * it, whose slopes nobody sees.
 */
export const TERRAIN_COLOURS = {
  lit: { at: [0.31, 0.21] },
  shaded: { at: [0.42, 0.42] },
  plain: { colour: "#e2ebcf", at: [0.85, 0.35] },
} as const;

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
    async ([source, { recognition, terrain, ...place }]) => {
      const [maker, world] = [`${source}make/index.ts`, `${source}test-world.ts`];
      const { makeCut } = (await import(/* @vite-ignore */ maker)) as {
        makeCut(request: object, world: unknown): Promise<Uint8Array<ArrayBuffer>>;
      };
      const { TEST_SOURCE, TEST_VIEW, LANGUAGES, testHeights } = (await import(
        /* @vite-ignore */ world
      )) as {
        testHeights(cell: number): unknown;
        TEST_SOURCE: unknown;
        TEST_VIEW: object;
        LANGUAGES: string[];
      };
      const request = { view: TEST_VIEW, aspect: place.h / place.w };
      const bytes = await makeCut({ ...request, languages: LANGUAGES }, TEST_SOURCE);
      const { galatsaDev } = window as unknown as Program;
      const document_ = galatsaDev.app().state.document;
      if (document_ === null) throw new Error("No open presentation");
      const put = async (
        content: Uint8Array<ArrayBuffer>,
        mediaType: string,
        size: object = {},
      ) => ({
        asset: await document_.session.putAsset(new Blob([content])),
        info: { mediaType, byteLength: content.length, ...size },
      });
      const CUT = "application/vnd.galatsa.map-cut";
      const made: Record<string, unknown> = {};
      if (terrain === true) {
        const load = (file: string): Promise<unknown> =>
          import(/* @vite-ignore */ `${source}make/${file}`);
        const { makeRelief } = (await load("relief.ts")) as {
          makeRelief(
            request: object,
            heights: unknown,
          ): Promise<{ bytes: Uint8Array<ArrayBuffer>; width: number; height: number }>;
        };
        const { makeBands } = (await load("bands.ts")) as {
          makeBands(request: object, heights: unknown): Promise<Uint8Array<ArrayBuffer>>;
        };
        const heights = testHeights(1 / 60);
        const { bytes: png, ...size } = await makeRelief(request, heights);
        made["relief"] = await put(png, "application/vnd.galatsa.map-relief+png", size);
        made["heights"] = await put(await makeBands(request, heights), CUT);
      }
      const placed = galatsaDev.editor().run("galatsa.map/insert", {
        ...place,
        view: TEST_VIEW,
        cut: await put(bytes, CUT),
        ...made,
        layers: { "relief/on": terrain === true, "heights/on": terrain === true },
        ...(recognition === undefined ? {} : { recognition }),
      });
      if (!placed.ok) throw new Error("No map inserted");
      return placed.value as string;
    },
    [SOURCE, map] as const,
  );
}
