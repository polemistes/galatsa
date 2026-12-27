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
  /**
   * What a source of the map asks to have written on it wherever it is shown
   * (docs/adr/0087-drawing-fine-maps.md), in `CREDIT_COLOUR`; with it the map has a scale,
   * in `SCALE_COLOUR`.
   */
  readonly credit?: string;
}

/** Colours nothing else has, to find the notes on a map by. */
export const CREDIT_COLOUR = "#d4007f";
export const SCALE_COLOUR = "#5a00d6";

/**
 * Where the mountain of a map with `terrain` is lit and where it is in the shade,
 * the colour of the height band there without the relief, and the plain beside
 * it, whose slopes nobody sees.
 */
export const TERRAIN_COLOURS = {
  lit: { at: [0.31, 0.21] },
  shaded: { at: [0.42, 0.42] },
  plain: { colour: "#dfe8c8", at: [0.85, 0.35] },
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
    async ([source, { recognition, terrain, credit, ...place }, colours]) => {
      const [maker, world] = [`${source}make/index.ts`, `${source}test-world.ts`];
      const { makeCut } = (await import(/* @vite-ignore */ maker)) as {
        makeCut(request: object, world: unknown): Promise<Uint8Array<ArrayBuffer>>;
      };
      const { TEST_SOURCE, TEST_VIEW, LANGUAGES, testHeights } = (await import(
        /* @vite-ignore */ world
      )) as {
        testHeights(cell: number): unknown;
        TEST_SOURCE: object;
        TEST_VIEW: object;
        LANGUAGES: string[];
      };
      const request = { view: TEST_VIEW, aspect: place.h / place.w };
      const sources = [{ name: "Test", license: "Test", credit, required: true }];
      const bytes = await makeCut(
        { ...request, languages: LANGUAGES },
        { ...TEST_SOURCE, ...(credit === undefined ? {} : { sources }) },
      );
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
        const load = (file: string): Promise<unknown> => import(/* @vite-ignore */ file);
        const { makeRelief } = (await load(`${source}make/relief.ts`)) as {
          makeRelief(
            request: object,
            heights: unknown,
          ): Promise<{ bytes: Uint8Array<ArrayBuffer>; width: number; height: number }>;
        };
        const { makeBands } = (await load(`${source}make/bands.ts`)) as {
          makeBands(
            request: object,
            heights: unknown,
          ): Promise<{ bytes: Uint8Array<ArrayBuffer> }>;
        };
        const heights = testHeights(1 / 60);
        const { bytes: png, width, height } = await makeRelief(request, heights);
        const size = { width, height };
        made["relief"] = await put(png, "application/vnd.galatsa.map-relief+png", size);
        made["heights"] = await put((await makeBands(request, heights)).bytes, CUT);
      }
      const placed = galatsaDev.editor().run("galatsa.map/insert", {
        ...place,
        view: TEST_VIEW,
        cut: await put(bytes, CUT),
        ...made,
        layers: {
          "relief/on": terrain === true,
          "heights/on": terrain === true,
          ...(credit === undefined ? {} : colours),
        },
        ...(recognition === undefined ? {} : { recognition }),
      });
      if (!placed.ok) throw new Error("No map inserted");
      return placed.value as string;
    },
    [
      SOURCE,
      map,
      {
        "credit/color": CREDIT_COLOUR,
        "scale/color": SCALE_COLOUR,
        "scale/on": true,
      },
    ] as const,
  );
}
