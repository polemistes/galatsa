// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type { Feature } from "./natural-earth.ts";
import { checkOwnNames, ownNamesById, parseOwnNames } from "./own-names.ts";

const line = (...parts: string[]): string => parts.join("\t");
const gulf: Feature = {
  properties: { name: "Gulf of Riga", ne_id: 1 },
  type: "Polygon",
  coordinates: [],
};

describe("our own list of names", () => {
  it("is read, and a line that is not whole is an error", () => {
    const lines = parseOwnNames(
      ["# id", line("m:1", "nb", "Rigabukta", "Rigabukten", "https://snl.no/Rigabukta")]
        .concat(line("m:1", "nn", "Rigabukta", "Rigabukta", "looked up"), "")
        .join("\n"),
    );
    expect(ownNamesById(lines).get("m:1")).toEqual({
      id: "m:1",
      nb: "Rigabukta",
      nn: "Rigabukta",
    });
    expect(() => parseOwnNames(line("m:1", "nb", "Rigabukta", "Rigabukten"))).toThrow(
      /cannot be read/,
    );
    expect(() => parseOwnNames(line("m:1", "sv", "a", "b", "c"))).toThrow(/cannot/);
    const twice = line("m:1", "nb", "a", "b", "c");
    expect(() => parseOwnNames(`${twice}\n${twice}`)).toThrow(/twice/);
  });

  it("says so when a line replaces nothing any more, or something else", () => {
    const nb = line("m:1", "nb", "Rigabukta", "Rigabukten", "x");
    const check = (text: string, labels: object): string[] =>
      checkOwnNames(parseOwnNames(text), gulf, labels, false);
    expect(check(nb, { nb: "Rigabukten" })).toEqual([]);
    expect(check(nb, { nb: "Rigabukta" })).toEqual([
      "m:1 nb: it is Rigabukta without the line too.",
    ]);
    expect(check(nb, {})).toEqual([
      "m:1 nb: Rigabukta was instead of Rigabukten, but now it is Gulf of Riga.",
    ]);
    // Where Wikidata has no name in Nynorsk, ours in Bokmål is what it replaces.
    const both = `${nb}\n${line("m:1", "nn", "Rigabukta i aust", "Rigabukta", "x")}`;
    expect(check(both, { nb: "Rigabukten" })).toEqual([]);
    // Looked up, and as it should be.
    const kept = line("m:1", "nb", "Gulf of Riga", "Gulf of Riga", "not in snl.no");
    expect(check(kept, {})).toEqual([]);
    expect(check(kept, { nb: "Rigabukten" })).toHaveLength(1);
  });
});
