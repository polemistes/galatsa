// SPDX-License-Identifier: GPL-3.0-or-later

// The library of symbols (symbols.ts, symbol-choice.ts): their names, which are part
// of the file format; what they are found by; how they are drawn; and the box an
// image of the user's gets as one.

import type { Label } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import en from "./messages/en.ts";
import nb from "./messages/nb.ts";
import {
  boxFor,
  isOwnSymbol,
  readSymbolFile,
  symbolLabel,
  symbolPicture,
  symbolsCalled,
  type OwnSymbol,
} from "./symbol-choice.ts";
import { SYMBOLS, isSymbolName, symbolOf } from "./symbols.ts";

const inWords =
  (messages: { readonly [key: string]: string }) =>
  (label: Label): string =>
    messages[label.slice(label.indexOf(":") + 1)]!;

describe("the symbols", () => {
  it("have the names presentations are saved with", () => {
    // A name that is here stays, and stays what it is: files have it.
    expect(SYMBOLS.map(({ name }) => name)).toEqual([
      "dot",
      "ring",
      "town",
      "capital",
      "star",
      "battle",
      "fortress",
      "camp",
      "flag",
      "harbour",
      "airport",
      "mine",
      "church",
      "monastery",
      "x-mark",
    ]);
    expect(isSymbolName("church")).toBe(true);
    for (const other of ["castle", "toString", 3, null, undefined])
      expect(isSymbolName(other)).toBe(false);
    // One of a later version.
    expect(symbolOf("castle").name).toBe("dot");
  });

  it("are each drawn within their square, and are not alike", () => {
    const all = SYMBOLS.map(({ name }) => symbolPicture(name));
    for (const [i, { shape, inside }] of all.entries()) {
      const { name } = SYMBOLS[i]!;
      const numbers = `${shape}${inside}`.match(/-?\d+(\.\d+)?/g)!.map(Number);
      // The line round them has room for a little more.
      for (const n of numbers) expect(Math.abs(n), name).toBeLessThanOrEqual(1.25);
      expect(Math.max(...numbers.map(Math.abs)), name).toBeGreaterThan(0.9);
      expect(shape, name).toMatch(/^M.*Z$/);
    }
    expect(new Set(all.map(({ shape, inside }) => shape + inside)).size).toBe(all.length);
  });

  it("are found by their names and by other words, in both languages", () => {
    const names = (written: string, messages: object) =>
      symbolsCalled(written, inWords(messages as never));
    expect(names("", nb)).toHaveLength(SYMBOLS.length);
    expect(names("slag", nb)).toEqual(["battle"]);
    expect(names(" Borg ", nb)).toEqual(["fortress"]);
    expect(names("anker", nb)).toEqual(["harbour"]);
    // What is called so comes before what is something like it.
    expect(names("by", nb)[0]).toBe("town");
    expect(names("by", nb)).toContain("capital");
    expect(names("harbor", en)).toEqual(["harbour"]);
    expect(names("cross", en)).toEqual(["x-mark"]);
    expect(names("zzz", en)).toEqual([]);
    const called = SYMBOLS.map(({ name }) => inWords(nb)(symbolLabel(name)));
    expect(new Set(called).size).toBe(called.length);
  });
});

describe("an image of the user's as a symbol", () => {
  const info = { mediaType: "image/png", byteLength: 9, width: 60, height: 30 };
  const image: OwnSymbol = { asset: `sha256-${"a".repeat(64)}`, info };

  it("has a box in its own shape, that takes as much of the map as any symbol", () => {
    const { w, h } = boxFor(100, { image });
    expect(w / h).toBeCloseTo(2, 9);
    expect(w * h).toBeCloseTo(100, 9);
    expect(boxFor(100, { symbol: "star" })).toEqual({ w: 10, h: 10 });
  });

  it("is an image with a size, and nothing else", () => {
    expect(isOwnSymbol(image)).toBe(true);
    for (const other of [
      { ...image, asset: "image.png" },
      { ...image, info: { ...info, width: 0 } },
      { ...image, info: { mediaType: "image/png", byteLength: 9 } },
      { ...image, info: { ...info, mediaType: "video/mp4" } },
      { ...image, info: { width: 1, height: 1 } },
      { asset: image.asset },
      null,
      "x",
    ])
      expect(isOwnSymbol(other), JSON.stringify(other)).toBe(false);
  });

  it("is read from its file as an import reads it, and says what is wrong with another", async () => {
    const put: { mediaType: string; name?: string }[] = [];
    const context = {
      cancellation: { cancelled: false },
      assets: {
        put: async (_: Blob, facts: { mediaType: string }) => {
          put.push(facts);
          return { id: image.asset, info: { ...facts, byteLength: 1 } };
        },
        get: async () => undefined,
      },
    } as never;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"/>`;
    expect(await readSymbolFile(new File([svg], "ship.svg"), context)).toEqual({
      asset: image.asset,
      info: {
        mediaType: "image/svg+xml",
        name: "ship.svg",
        width: 40,
        height: 10,
        byteLength: 1,
      },
    });
    const text = await readSymbolFile(new File(["Hello"], "notes.txt"), context);
    expect(text).toEqual({
      message: "galatsa.map:symbols.notImage",
      values: { name: "notes.txt" },
    });
    expect(put).toHaveLength(1);
    // An image by its name, with nothing in it that says how large it is.
    const empty = await readSymbolFile(new File(["Hello"], "broken.png"), context);
    expect(empty).toEqual({
      message: "galatsa.map:symbols.noSize",
      values: { name: "broken.png" },
    });
  });
});
