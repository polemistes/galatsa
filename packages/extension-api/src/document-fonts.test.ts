// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  fontFaceKey,
  fontFamilyName,
  fontIdOf,
  fontIdOfKey,
  fontNameKey,
  fontRef,
  readDocumentFont,
} from "./document-fonts.ts";
import type { DocumentSettings } from "./element-type.ts";

const A = `sha256-${"a".repeat(64)}` as const;
const B = `sha256-${"b".repeat(64)}` as const;

const settingsOf =
  (values: Record<string, unknown>): DocumentSettings =>
  (key) =>
    Object.hasOwn(values, key) ? (values[key] as never) : undefined;

describe("the presentation's fonts as settings", () => {
  it("reads a font's name and faces", () => {
    const settings = settingsOf({
      [fontNameKey("fabc")]: "Galatsa Boxes",
      [fontFaceKey("fabc", "400")]: A,
      [fontFaceKey("fabc", "700-italic")]: B,
    });
    expect(readDocumentFont(settings, "fabc")).toEqual({
      id: "fabc",
      name: "Galatsa Boxes",
      faces: { "400": A, "700-italic": B },
    });
  });

  it("a font without a face is no font", () => {
    expect(
      readDocumentFont(settingsOf({ [fontNameKey("fabc")]: "X" }), "fabc"),
    ).toBeNull();
    expect(readDocumentFont(settingsOf({}), "fabc")).toBeNull();
  });

  it("is total: any value reads as a font or none, without throwing", () => {
    const values: unknown[] = [
      null,
      1,
      true,
      "",
      "x".repeat(500),
      "sha256-1",
      [],
      {},
      { a: A },
      A,
    ];
    for (const name of values)
      for (const face of values) {
        const font = readDocumentFont(
          settingsOf({ [fontNameKey("f1")]: name, [fontFaceKey("f1", "400")]: face }),
          "f1",
        );
        if (face === A) expect(font?.faces["400"]).toBe(A);
        else expect(font).toBeNull();
        if (font !== null)
          expect(font.name === null || typeof font.name === "string").toBe(true);
      }
    expect(readDocumentFont(settingsOf({}), "../x")).toBeNull();
  });

  it("names fonts in fontFamily and setting keys", () => {
    expect(fontIdOf(fontRef("fabc"))).toBe("fabc");
    expect(fontIdOf("sans")).toBeNull();
    expect(fontIdOf("font:")).toBeNull();
    expect(fontIdOf("font:A B")).toBeNull();
    expect(fontIdOf(3)).toBeNull();
    expect(fontIdOfKey(fontFaceKey("fabc", "700"))).toBe("fabc");
    expect(fontIdOfKey("galatsa.text.style.body.fontFamily")).toBeNull();
  });

  it("the family name follows the files, not the id", () => {
    const one = fontFamilyName({ faces: { "400": A } });
    expect(one).toMatch(/^galatsa-font-[0-9a-z]+$/);
    expect(fontFamilyName({ faces: { "400": A } })).toBe(one);
    expect(fontFamilyName({ faces: { "400": B } })).not.toBe(one);
    expect(fontFamilyName({ faces: { "400": A, "700": B } })).not.toBe(one);
  });
});
