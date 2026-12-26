// SPDX-License-Identifier: GPL-3.0-or-later

// How wide names are taken to be, and where they are broken over lines
// (letters.ts). That the numbers are those of the program's fonts is tested by
// scripts/lib/letter-widths.test.ts.

import { describe, expect, it } from "vitest";
import { LETTER_WIDTHS } from "./letter-widths.data.ts";
import { broken, lineWidth, type NameFace } from "./letters.ts";

/** Whether the table has a letter. */
const has = (letter: string, face: NameFace): boolean =>
  LETTER_WIDTHS[face].split(" ").some((run) => {
    const [first, widths] = run.split(":");
    const at = letter.codePointAt(0)! - parseInt(first!, 36);
    return at >= 0 && at < widths!.split(",").length;
  });

describe("the width of a line", () => {
  it("is the sum of its letters', in the size of the font", () => {
    // Noto Sans: A is 639, i is 258, a space 260 thousandths of the size.
    expect(lineWidth("A", "sans")).toBe(0.639);
    expect(lineWidth("Ai A", "sans")).toBeCloseTo(0.639 + 0.258 + 0.26 + 0.639, 9);
    expect(lineWidth("Norge", "sans-bold")).toBeGreaterThan(lineWidth("Norge", "sans"));
    expect(lineWidth("", "sans")).toBe(0);
  });

  it("knows the letters of every language that is offered, and guesses at others", () => {
    for (const face of ["sans", "sans-bold", "sans-italic", "serif-italic"] as const) {
      for (const letter of "æøåÆØÅđßşğıİőűąęłżčřůñçãõāēūαωΆώяїєґЖðþếộưĐạ–’ʻ")
        expect(has(letter, face), `${letter} ${face}`).toBe(true);
      // A mark over the letter before it takes no room.
      expect(lineWidth("\u0301", face)).toBeLessThan(0.05);
    }
    expect(lineWidth("東京", "sans")).toBe(2);
    expect(lineWidth("ع", "sans")).toBe(0.65);
  });
});

describe("a name over several lines", () => {
  const lines = (name: string, most: number) => broken(name, "sans", most).lines;

  it("is broken where the widest line is the narrowest", () => {
    expect(lines("De forente arabiske emirater", 1)).toEqual([
      "De forente arabiske emirater",
    ]);
    expect(lines("De forente arabiske emirater", 2)).toEqual([
      "De forente",
      "arabiske emirater",
    ]);
    expect(lines("De forente arabiske emirater", 3)).toEqual([
      "De forente",
      "arabiske",
      "emirater",
    ]);
    const { width, hyphens } = broken("Bosnia-Hercegovina", "sans", 3);
    expect(width).toBe(lineWidth("Hercegovina", "sans"));
    expect(hyphens).toBe(1);
  });

  it("is broken after a hyphen in a word and nowhere else in one", () => {
    expect(lines("Bosnia-Hercegovina", 3)).toEqual(["Bosnia-", "Hercegovina"]);
    expect(lines("Ny-Ålesund", 2)).toEqual(["Ny-", "Ålesund"]);
    expect(lines("Norge", 3)).toEqual(["Norge"]);
    expect(lines("90 - 25", 3)).toEqual(["90", "-", "25"]);
  });

  it("takes any text a user may write", () => {
    expect(lines("  to   ord ", 1)).toEqual(["to ord"]);
    expect(lines("", 3)).toEqual([""]);
    const long = broken(Array(400).fill("ord").join(" "), "sans", 3);
    expect(long.lines).toHaveLength(3);
    expect(long.lines.join(" ")).toBe(Array(400).fill("ord").join(" "));
    expect(broken("x".repeat(1000), "sans", 3).lines).toHaveLength(1);
  });
});
