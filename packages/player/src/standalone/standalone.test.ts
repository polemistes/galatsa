// SPDX-License-Identifier: GPL-3.0-or-later

// The standalone player's data in a page: reading it, writing it so that no
// text can end its element, the images and fonts handed to the renderer, the
// presenter's remembered choice, and the sample documents the test pages
// carry. The page itself is tested in tests/e2e/standalone-player.spec.ts.

import { readSnapshot, type AssetId, type DocumentSnapshot } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { pageChoiceStore, MOTION_CHOICE_KEY } from "./app.ts";
import {
  DATA_ELEMENT_ID,
  DATA_FORMAT,
  PlayerDataError,
  partBytes,
  readPlayerData,
  type EmbeddedImageLevel,
} from "./data.ts";
import {
  base64,
  dataElement,
  htmlText,
  pagePolicy,
  partElement,
  playerPage,
  scriptHash,
  scriptJson,
} from "./embed.ts";
import { addEmbeddedFonts, embeddedImages } from "./resources.ts";
import { HOSTILE_TEXT, samples } from "./samples.ts";

const ASSET = `sha256-${"ab".repeat(32)}` as AssetId;
const PICTURE = {
  id: ASSET,
  mediaType: "image/png",
  width: 64,
  height: 48,
  byteLength: 100,
};

function json(document: unknown, more: Record<string, unknown> = {}): string {
  return JSON.stringify({ format: DATA_FORMAT, version: 1, document, ...more });
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof PlayerDataError ? error.code : "other";
  }
  return "none";
}

describe("the sample documents", () => {
  it("are documents the format reads without a problem", () => {
    for (const [name, sample] of Object.entries(samples(PICTURE))) {
      const read = readSnapshot(JSON.parse(JSON.stringify(sample)));
      expect(read.problems, name).toEqual([]);
      expect(read.snapshot, name).toEqual(sample);
    }
  });
});

describe("reading the data in a page", () => {
  const document = samples(PICTURE)["main"]!;

  it("reads videos and sounds in parts or beside the page, and only a plain neighbour's name", () => {
    const id = (c: string) => `sha256-${c.repeat(64)}`;
    const data = readPlayerData(
      json(document, {
        media: {
          [id("a")]: { mediaType: "video/mp4", parts: [3, 4] },
          [id("b")]: { mediaType: "audio/ogg", file: `${id("b")}.ogg` },
          // Never a path, an address, another asset's file or another kind.
          [id("c")]: { mediaType: "video/mp4", file: `../${id("c")}.mp4` },
          [id("d")]: { mediaType: "video/mp4", file: "https://example.com/x.mp4" },
          [id("e")]: { mediaType: "video/mp4", file: `${id("a")}.mp4` },
          [id("f")]: { mediaType: "text/html", file: `${id("f")}.html` },
          [id("1")]: { mediaType: "video/mp4", parts: [] },
          [id("2")]: { mediaType: "video/mp4", parts: [1], file: `${id("2")}.mp4` },
          "not-an-id": { mediaType: "video/mp4", parts: [1] },
        },
      }),
    );
    expect([...data.media]).toEqual([
      [id("a"), { mediaType: "video/mp4", parts: [3, 4] }],
      [id("b"), { mediaType: "audio/ogg", file: `${id("b")}.ogg` }],
    ]);
    expect(data.problems).toBe(7);
    expect(readPlayerData(json(document)).media.size).toBe(0);
  });

  it("reads the document, the images and the fonts", () => {
    const data = readPlayerData(
      json(document, {
        images: {
          [ASSET]: [
            { part: 1, mediaType: "image/png", width: 64, height: 48 },
            { part: 0, mediaType: "image/webp", width: 16, height: 12 },
          ],
        },
        fonts: [
          {
            part: 2,
            family: "Noto Sans",
            weight: "400",
            style: "normal",
            unicodeRange: "U+0000-00FF, U+0131",
          },
        ],
      }),
    );
    expect(data.document).toEqual(document);
    expect(data.problems).toBe(0);
    // Smallest first, as the renderer takes them.
    expect(data.images.get(ASSET)?.map((l) => l.part)).toEqual([0, 1]);
    expect(data.fonts).toEqual([
      {
        part: 2,
        family: "Noto Sans",
        weight: "400",
        style: "normal",
        unicodeRange: "U+0000-00FF, U+0131",
      },
    ]);
  });

  it("refuses a page without a presentation, a damaged one, and one from a newer version", () => {
    expect(code(() => readPlayerData(null))).toBe("missing");
    expect(code(() => readPlayerData("  "))).toBe("missing");
    expect(code(() => readPlayerData("{"))).toBe("damaged");
    expect(code(() => readPlayerData(JSON.stringify({ format: "other" })))).toBe(
      "damaged",
    );
    expect(code(() => readPlayerData(json(document, { version: 0 })))).toBe("damaged");
    expect(code(() => readPlayerData(json(document, { version: 2 })))).toBe(
      "newer-version",
    );
    expect(code(() => readPlayerData(json("not a document")))).toBe("damaged");
    expect(
      code(() =>
        readPlayerData(json({ ...document, minReaderVersion: 99, schemaVersion: 99 })),
      ),
    ).toBe("newer-version");
  });

  it("reads what does not fit in the document as the format does, and counts it", () => {
    const odd = { ...document, title: 7 } as unknown as DocumentSnapshot;
    const data = readPlayerData(json(odd));
    expect(data.document.title).toBe("");
    expect(data.problems).toBeGreaterThan(0);
  });

  it("leaves out images and fonts that do not fit", () => {
    const data = readPlayerData(
      json(document, {
        images: {
          "not-an-asset": [{ part: 0, mediaType: "image/png", width: 1, height: 1 }],
          [ASSET]: [
            { part: -1, mediaType: "image/png", width: 1, height: 1 },
            { part: 0, mediaType: "text/html", width: 1, height: 1 },
            { part: 0, mediaType: "image/png", width: 0, height: 1 },
            { part: 3, mediaType: "image/png", width: 2, height: 2 },
          ],
          [`sha256-${"cd".repeat(32)}`]: "nothing",
        },
        fonts: [
          { part: 0, family: 'x"; src:url(x)', weight: "400", style: "normal" },
          { part: 0, family: "Noto Sans", weight: "heavy", style: "normal" },
          { part: 0, family: "Noto Sans", weight: "400", style: "oblique" },
          {
            part: 0,
            family: "Noto Sans",
            weight: "400",
            style: "normal",
            unicodeRange: "};",
          },
          { part: 1, family: "Noto Serif", weight: "700", style: "italic" },
          "font",
        ],
      }),
    );
    expect([...data.images.keys()]).toEqual([ASSET]);
    expect(data.images.get(ASSET)).toEqual([
      { part: 3, mediaType: "image/png", width: 2, height: 2 },
    ]);
    expect(data.fonts.map((f) => f.family)).toEqual(["Noto Serif"]);
    expect(data.problems).toBe(2 + 3 + 5);
  });

  it("reads a part's base64, with white space in it, and nothing else", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const text = base64(bytes);
    expect(partBytes(text)).toEqual(bytes);
    expect(partBytes(`\n  ${text.slice(0, 4)}\n${text.slice(4)}  `)).toEqual(bytes);
    expect(partBytes("")).toEqual(new Uint8Array());
    expect(partBytes("<script>")).toBeNull();
    expect(partBytes("abcde")).toBeNull();
  });
});

describe("writing the data into a page", () => {
  it("leaves no character in the JSON that could end its element", () => {
    const value = { title: HOSTILE_TEXT, list: ["</SCRIPT >", "<!--", "]]>", "\u2028"] };
    const written = scriptJson(value);
    expect(written).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(written)).toEqual(value);
    const element = dataElement({ document: samples()["hostile"]! });
    // One element: it starts and ends where it was meant to.
    expect(element.match(/<\/script/gi)).toHaveLength(1);
    expect(element.match(/<script/gi)).toHaveLength(1);
    expect(element.endsWith("</script>")).toBe(true);
    const inside = element.slice(element.indexOf(">") + 1, -"</script>".length);
    expect(readPlayerData(inside).document).toEqual(
      readSnapshot(samples()["hostile"]).snapshot,
    );
  });

  it("writes parts as base64 and text as text", () => {
    expect(partElement(4, new Uint8Array([60, 47, 115]))).toBe(
      '<script type="application/octet-stream" id="galatsa-part-4">PC9z</script>',
    );
    expect(() => partElement(-1, new Uint8Array())).toThrow(RangeError);
    expect(htmlText(`<b title="x">&'</b>`)).toBe(
      "&lt;b title=&quot;x&quot;&gt;&amp;&#39;&lt;/b&gt;",
    );
    // A large part in pieces gives the same as in one.
    const large = new Uint8Array(100_000).map((_, i) => i % 251);
    expect(partBytes(base64(large))).toEqual(large);
  });

  it("makes a page that forbids every request and runs only its own script", async () => {
    const script = "console.log(1)";
    const hash = await scriptHash(script);
    const page = await playerPage({
      title: HOSTILE_TEXT,
      script,
      data: dataElement({ document: samples()["hostile"]! }),
      parts: [partElement(0, new Uint8Array([1, 2, 3]))],
    });
    expect(hash).toMatch(/^sha256-[A-Za-z0-9+/]+=*$/);
    expect(page).toContain(htmlText(pagePolicy(hash)));
    expect(pagePolicy(hash)).toContain("default-src 'none'");
    expect(pagePolicy(hash)).toContain("connect-src 'none'");
    expect(page).toContain(`<title>${htmlText(HOSTILE_TEXT)}</title>`);
    expect(page.match(/<script/g)).toHaveLength(3);
    expect(page.match(/<\/script>/g)).toHaveLength(3);
    await expect(
      playerPage({ title: "", script: 'a="</script>"', data: "", parts: [] }),
    ).rejects.toThrow();
    await expect(
      playerPage({ title: "", script: "a<!--b", data: "", parts: [] }),
    ).rejects.toThrow();
  });

  it("names the element the player reads", () => {
    expect(dataElement({ document: samples()["empty"]! })).toContain(
      `id="${DATA_ELEMENT_ID}"`,
    );
  });
});

describe("the images and fonts of a page", () => {
  const parts = (part: number): Uint8Array | null =>
    part === 0 ? new Uint8Array([1, 2, 3]) : null;

  it("gives the renderer each version from its part, and says when one is not there", async () => {
    const images = new Map<AssetId, EmbeddedImageLevel[]>([
      [
        ASSET,
        [
          { part: 0, mediaType: "image/png", width: 16, height: 12 },
          { part: 1, mediaType: "image/png", width: 64, height: 48 },
        ],
      ],
      [
        `sha256-${"cd".repeat(32)}` as AssetId,
        [{ part: 0, mediaType: "image/svg+xml", width: 10, height: 10 }],
      ],
    ]);
    const source = embeddedImages(images, parts);
    expect(source.levels(ASSET)).toEqual([
      { width: 16, height: 12 },
      { width: 64, height: 48 },
    ]);
    expect(source.levels(`sha256-${"cd".repeat(32)}`)).toEqual([
      { width: 10, height: 10, scalable: true },
    ]);
    expect(source.levels("sha256-none")).toBeUndefined();
    const blob = (await source.blob(ASSET, 0)) as Blob;
    expect(blob.type).toBe("image/png");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(() => source.blob(ASSET, 1)).toThrow();
    expect(() => source.blob(ASSET, 5)).toThrow();
  });

  it("adds the fonts to the font set and loads them, leaving out those that fail", async () => {
    const added: Array<{ family: string; descriptors: FontFaceDescriptors }> = [];
    const made: string[] = [];
    const loaded = await addEmbeddedFonts(
      [
        {
          part: 0,
          family: "Noto Sans",
          weight: "400",
          style: "normal",
          unicodeRange: "U+0-FF",
        },
        { part: 0, family: "Noto Serif", weight: "700", style: "italic" },
        { part: 9, family: "Noto Sans Mono", weight: "400", style: "normal" },
        { part: 0, family: "Broken", weight: "400", style: "normal" },
      ],
      parts,
      { add: (face) => added.push(face as never) },
      (family, _source, descriptors) => {
        made.push(family);
        if (family === "Broken") throw new SyntaxError("bad font");
        return {
          family,
          descriptors,
          load: () =>
            family === "Noto Serif" ? Promise.reject(new Error("x")) : Promise.resolve(),
        } as unknown as FontFace;
      },
    );
    expect(made).toEqual(["Noto Sans", "Noto Serif", "Broken"]);
    expect(added.map((f) => f.family)).toEqual(["Noto Sans", "Noto Serif"]);
    expect(added[0]!.descriptors).toEqual({
      weight: "400",
      style: "normal",
      unicodeRange: "U+0-FF",
    });
    expect(loaded).toBe(1);
    expect(await addEmbeddedFonts([], parts, undefined)).toBe(0);
  });
});

describe("the presenter's choice of reduced motion", () => {
  it("is kept in the page's storage", () => {
    const kept = new Map<string, string>();
    const win = {
      localStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => kept.set(key, value),
      },
    } as unknown as Window;
    const store = pageChoiceStore(win);
    expect(store.get()).toBeNull();
    store.set("reduce");
    expect(kept.get(MOTION_CHOICE_KEY)).toBe("reduce");
    expect(pageChoiceStore(win).get()).toBe("reduce");
    kept.set(MOTION_CHOICE_KEY, "something");
    expect(pageChoiceStore(win).get()).toBeNull();
  });

  it("lasts as long as the page where the browser keeps nothing", () => {
    const win = {
      get localStorage(): Storage {
        throw new DOMException("denied", "SecurityError");
      },
    } as unknown as Window;
    const store = pageChoiceStore(win);
    expect(store.get()).toBeNull();
    store.set("allow");
    expect(store.get()).toBe("allow");
    const refusing = {
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new DOMException("full", "QuotaExceededError");
        },
      },
    } as unknown as Window;
    const second = pageChoiceStore(refusing);
    second.set("reduce");
    expect(second.get()).toBe("reduce");
  });
});
