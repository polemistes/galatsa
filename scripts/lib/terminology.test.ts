// SPDX-License-Identifier: GPL-3.0-or-later

// The words of the interface (docs/terminology.md): every message file uses
// the words the users chose, not the older ones. The names in the code
// (route, stop, view) are not the interface's words, so the message keys keep
// them; only the text is checked.

import { globSync, readFileSync } from "node:fs";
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

/**
 * The Norwegian words for path, slide and path panel before the users changed
 * them, in any form and in compounds ("ruten", "stoppets", "rutepanel",
 * "standardrute", "stoppunkt"): every word that holds "rute" or "stopp".
 */
const OLD_NB_STEMS = /\p{L}*(?:rute|stopp)\p{L}*/giu;
/** Words that hold one of those stems and mean something else ("rutenett": a grid). */
const ALLOWED_NB = [/rutenett/iu];

/** The old Norwegian words in `text`. */
function oldNorwegian(text: string): string[] {
  return [...text.matchAll(OLD_NB_STEMS)]
    .map((match) => match[0])
    .filter((word) => !ALLOWED_NB.some((allowed) => allowed.test(word)));
}

/** The old English words, and "view" where the interface now says "area". */
const OLD_EN = words([
  "route",
  "routes",
  "route's",
  "stop",
  "stops",
  "stop's",
  "view",
  "views",
]);
/** "Bilde" is a slide, in any form; an image inserted from a file is a "bildefil". */
const SLIDE_NB = /(?<!\p{L})bilde(?!fil)\p{L}*/iu;
const IMAGE_EN = words(["image", "images"]);

/**
 * Norwegian nouns that may take the a-ending, in their en-ending form, also
 * at the end of a compound ("bildefilen", "verktøylinjen"): the interface
 * writes "fila", "lista", "ramma" (docs/terminology.md).
 */
const EN_ENDINGS =
  /(?<!\p{L})\p{L}*(?:filen|listen|klokken|mappen|linjen|rammen|tavlen|maskinen|formen|skriften|tegningen|lagringen|åpningen|innsettingen|avspillingen|endringen|meldingen|tiden)(?!\p{L})/giu;
/** Words that end so and are no such noun ("profilen": a masculine noun). */
const ALLOWED_EN_ENDINGS = [/profilen$/iu];

/** The en-endings of `text` where the interface writes the a-ending. */
function enEndings(text: string): string[] {
  return [...text.matchAll(EN_ENDINGS)]
    .map((match) => match[0])
    .filter((word) => !ALLOWED_EN_ENDINGS.some((allowed) => allowed.test(word)));
}

/** The English word for "utsnitt", which the users may change (docs/terminology.md). */
const AREA = /(?<!\p{L})[Aa]rea(?!\p{L})/gu;

/** A message file's source without its comments. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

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
        if (oldNorwegian(text).length > 0) found.push(`${folder}/nb.ts ${key}: ${text}`);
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

  it("give Norwegian nouns the a-ending: fila, lista, ramma", async () => {
    const found: string[] = [];
    for (const { folder, nb } of await catalogs())
      for (const [key, text] of Object.entries(nb))
        if (enEndings(text).length > 0) found.push(`${folder}/nb.ts ${key}: ${text}`);
    expect(found).toEqual([]);
  });

  it("write the English word for an area once per message file, so it can be changed there", async () => {
    const found: string[] = [];
    let files = 0;
    for (const { folder, en } of await catalogs()) {
      const source = withoutComments(readFileSync(join(root, folder, "en.ts"), "utf8"));
      const written = [...source.matchAll(AREA)].length;
      const used = Object.values(en).some((text) => text.match(AREA) !== null);
      if (used) files += 1;
      if (written > 1 || (used && written !== 1))
        found.push(`${folder}/en.ts: "area" written ${written} times`);
    }
    expect(found).toEqual([]);
    // The word is in use, so the check checks something.
    expect(files).toBeGreaterThan(0);
  });

  it("finds the old words where they are (the patterns work)", () => {
    expect(oldNorwegian("Gå til stoppet")).toEqual(["stoppet"]);
    expect(oldNorwegian("Ruter")).toEqual(["Ruter"]);
    for (const word of [
      "rutens",
      "stoppets",
      "stoppenes",
      "Rutepanelet",
      "Standardrute",
      "Rutenavn",
      "ruteliste",
      "stoppunkt",
    ])
      expect(oldNorwegian(`Et ${word} her`), word).toEqual([word]);
    expect(oldNorwegian("Stien har ingen bilder")).toEqual([]);
    expect(oldNorwegian("Vis rutenettet")).toEqual([]);
    expect(OLD_EN.test("Move the view left")).toBe(true);
    expect(OLD_EN.test("The route's name")).toBe(true);
    expect(OLD_EN.test("Preview")).toBe(false);
    expect(SLIDE_NB.test("Sett inn bildefil")).toBe(false);
    expect(SLIDE_NB.test("Bildefilene")).toBe(false);
    expect(SLIDE_NB.test("Bildet mangler")).toBe(true);
    expect(SLIDE_NB.test("bildets navn")).toBe(true);
    expect(SLIDE_NB.test("Bakgrunnsbilde")).toBe(false);
    expect(enEndings("Lagre bildefilen i mappen")).toEqual(["bildefilen", "mappen"]);
    expect(enEndings("Fjern rammen og verktøylinjen")).toEqual([
      "rammen",
      "verktøylinjen",
    ]);
    expect(enEndings("Lagre bildefila i mappa ved siden av")).toEqual([]);
    expect(enEndings("Profilen")).toEqual([]);
    expect(
      withoutComments('// area\nconst AREA = "area"; /* area */').match(AREA),
    ).toHaveLength(1);
  });
});
