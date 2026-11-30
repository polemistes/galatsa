// SPDX-License-Identifier: GPL-3.0-or-later

// The words of the interface (docs/terminology.md): every message file uses
// the words the users chose, not the older ones. The names in the code
// (route, stop, view) are not the interface's words, so the message keys keep
// them; only the text is checked.

import { globSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..");

/** Every message folder: the nb and en catalogs, read as their default exports. */
async function catalogs(): Promise<
  { folder: string; nb: Record<string, string>; en: Record<string, string> }[]
> {
  const folders = globSync(
    [
      "packages/*/src/messages",
      "packages/extensions/*/src/messages",
      "apps/*/src/messages",
    ],
    { cwd: root },
  ).sort();
  const load = async (path: string) =>
    (
      (await import(pathToFileURL(join(root, path)).href)) as {
        default: Record<string, string>;
      }
    ).default;
  return Promise.all(
    folders.map(async (folder) => ({
      folder,
      nb: await load(`${folder}/nb.ts`),
      en: await load(`${folder}/en.ts`),
    })),
  );
}

/** A pattern that finds any of the words as a whole word, in any case. */
function words(list: readonly string[]): RegExp {
  return new RegExp(`(?<!\\p{L})(?:${list.join("|")})(?!\\p{L})`, "iu");
}

/** The words for path, slide and path panel before the users changed them. */
const OLD_NB = words([
  "rute",
  "ruten",
  "ruter",
  "rutene",
  "rutepanel",
  "rutepanelet",
  "stopp",
  "stoppet",
  "stoppene",
]);
/** The old English words, and "view" where the interface now says "area". */
const OLD_EN = words(["route", "routes", "stop", "stops", "view", "views"]);
/** "Bilde" is a slide; an image inserted from a file is a "bildefil". */
const SLIDE_NB = words(["bilde", "bildet", "bilder", "bildene"]);
const IMAGE_EN = words(["image", "images"]);

describe("the words of the interface", () => {
  it("are found in some message folders (the test reads them)", async () => {
    const all = await catalogs();
    expect(all.length).toBeGreaterThan(5);
    expect(all.some((c) => c.folder.includes("routes"))).toBe(true);
  });

  it("leave out the old words in every message file", async () => {
    const found: string[] = [];
    for (const { folder, nb, en } of await catalogs()) {
      for (const [key, text] of Object.entries(nb))
        if (OLD_NB.test(text)) found.push(`${folder}/nb.ts ${key}: ${text}`);
      for (const [key, text] of Object.entries(en))
        if (OLD_EN.test(text)) found.push(`${folder}/en.ts ${key}: ${text}`);
    }
    expect(found).toEqual([]);
  });

  it("call an image a bildefil in Norwegian, never a bilde", async () => {
    const found: string[] = [];
    for (const { folder, nb, en } of await catalogs()) {
      for (const [key, text] of Object.entries(en)) {
        const norwegian = nb[key] ?? "";
        if (IMAGE_EN.test(text) && SLIDE_NB.test(norwegian))
          found.push(`${folder}/nb.ts ${key}: ${norwegian}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("finds the old words where they are (the patterns work)", () => {
    expect(OLD_NB.test("Gå til stoppet")).toBe(true);
    expect(OLD_NB.test("Ruter")).toBe(true);
    expect(OLD_NB.test("Stien har ingen bilder")).toBe(false);
    expect(OLD_NB.test("Rutenett")).toBe(false);
    expect(OLD_EN.test("Move the view left")).toBe(true);
    expect(OLD_EN.test("Preview")).toBe(false);
    expect(SLIDE_NB.test("Sett inn bildefil")).toBe(false);
    expect(SLIDE_NB.test("Bildet mangler")).toBe(true);
  });
});
