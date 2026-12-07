// SPDX-License-Identifier: GPL-3.0-or-later

import type { AssetId } from "@galatsa/core";
import { fontFamilyName } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { DocumentFontFaces } from "./document-fonts.ts";

const REGULAR = "a".repeat(64) as AssetId;
const BOLD = "b".repeat(64) as AssetId;
const FONT = { faces: { "400": REGULAR, "700": BOLD } } as const;

function setup(broken: ReadonlySet<string> = new Set()) {
  const added: { family: string; weight: string; style: string }[] = [];
  const faces = new DocumentFontFaces(
    { add: (face) => added.push(face as unknown as (typeof added)[number]) },
    (family, bytes, { weight, style }) =>
      ({
        family,
        weight,
        style,
        load: () =>
          new Uint8Array(bytes)[0] === 0xff
            ? Promise.reject(new Error("not a font"))
            : Promise.resolve(),
      }) as unknown as FontFace,
  );
  const source = (asset: string) =>
    broken.has(asset) ? new Uint8Array([0xff]) : new Uint8Array([1, 2, 3]);
  return { faces, added, source };
}

describe("the page's faces of the presentation's fonts", () => {
  it("loads each face under the family named after the files", async () => {
    const { faces, added, source } = setup();
    let changes = 0;
    faces.onChange(() => changes++);
    const first = faces.ensure(FONT, source);
    expect(first).toEqual({ family: fontFamilyName(FONT), state: "loading" });
    await faces.settled();
    expect(faces.state(first.family)).toBe("ready");
    expect(added.map((f) => `${f.weight} ${f.style}`).sort()).toEqual([
      "400 normal",
      "700 normal",
    ]);
    expect(faces.files(first.family)).toHaveLength(2);
    expect(changes).toBe(1);
    // Asked again, nothing is read again.
    expect(faces.ensure(FONT, source).state).toBe("ready");
    expect(faces.settled()).toBeNull();
    expect(added).toHaveLength(2);
  });

  it("fails a font one of whose files is missing or not read", async () => {
    const missing = setup();
    const family = missing.faces.ensure(FONT, (asset) =>
      asset === BOLD ? undefined : new Uint8Array([1]),
    ).family;
    await missing.faces.settled();
    expect(missing.faces.state(family)).toBe("failed");

    const broken = setup(new Set([REGULAR]));
    broken.faces.ensure(FONT, broken.source);
    await broken.faces.settled();
    expect(broken.faces.state(family)).toBe("failed");
  });

  it("keeps nothing of a renderer that cannot read files, so another one can", async () => {
    const { faces, source } = setup();
    expect(faces.ensure(FONT, null).state).toBe("failed");
    expect(faces.state(fontFamilyName(FONT))).toBeUndefined();
    expect(faces.ensure(FONT, source).state).toBe("loading");
    await faces.settled();
    expect(faces.ensure(FONT, null).state).toBe("ready");
  });
});
