// SPDX-License-Identifier: GPL-3.0-or-later

// The HTML export without a browser: what goes into the page (the document,
// the image versions by quality, the fonts the text uses), that nothing in
// the document can end its element, the notice and the fonts' licence,
// cancellation, and what cannot be read. Opening the file in browsers is
// tests/e2e/export-html.spec.ts.

import ofl from "@fontsource/noto-sans-mono/LICENSE?raw";
import type { AssetId, DocumentSnapshot, Element } from "@galatsa/core";
import {
  CancelledError,
  type AssetVersion,
  type Cancellation,
  type ExportAssets,
  type ExportContext,
  type FontFile,
} from "@galatsa/extension-api/editing";
import { htmlComment, partBytes, readPlayerData } from "@galatsa/player/embed";
import { describe, expect, it } from "vitest";
import {
  MEDIA_PART_BYTES,
  covers,
  fontFilesFor,
  unicodeRanges,
  writePresentation,
} from "./html.ts";
import {
  MEDIA_IN_FILE_BYTES,
  PRESENTATION_HTML,
  chosenMedia,
  chosenQuality,
  mediaPlace,
  presentationExporter,
} from "./index.ts";
import { FONT_COPYRIGHT, FONT_LICENCE, SOURCE_URL, notice } from "./notice.ts";

const PICTURE = `sha256-${"ab".repeat(32)}` as AssetId;
const SMALL = `sha256-${"cd".repeat(32)}` as AssetId;
const HOSTILE =
  '</script><script>window.__pwned = 1</script><!-- <img src=x onerror="window.__pwned = 2">  ';

function base(type: string, data: Record<string, unknown>, size = { w: 400, h: 300 }) {
  return {
    type,
    typeVersion: 1,
    parent: null,
    order: "a0",
    pos: { x: 0, y: 0, space: null },
    rebase: null,
    name: "",
    locked: false,
    rev: { s: 1 },
    deleted: {},
    dissolved: false,
    purged: false,
    refs: [],
    ext: {},
    data,
    size,
    rot: 0,
  } as unknown as Element;
}

function presentation(title = "Prøve"): DocumentSnapshot {
  return {
    schemaVersion: 1,
    minReaderVersion: 1,
    id: "d",
    title,
    settings: {},
    elements: {
      t: base("galatsa.text/text", {
        text: {
          $y: "text",
          delta: [
            { insert: "Hei " },
            { insert: "αβ", attributes: { bold: true } },
            { insert: `${HOSTILE}\n` },
          ],
        },
        style: "body",
      }),
      i: base("galatsa.image/image", { asset: PICTURE, crop: null, opacity: 1 }),
      s: base("galatsa.image/image", { asset: SMALL, crop: null, opacity: 1 }),
    },
    stops: {},
    routes: {},
    assets: {
      [PICTURE]: { mediaType: "image/jpeg", byteLength: 9, width: 3000, height: 2000 },
      [SMALL]: { mediaType: "image/png", byteLength: 3, width: 100, height: 50 },
    },
  } as DocumentSnapshot;
}

const VERSIONS: AssetVersion[] = [
  { width: 512, height: 341, mediaType: "image/webp" },
  { width: 256, height: 171, mediaType: "image/webp" },
];

function assets(fail = false): ExportAssets {
  return {
    get: (id) =>
      Promise.resolve(
        id === PICTURE
          ? new Blob([new Uint8Array(9).fill(7)])
          : id === SMALL
            ? new Blob([new Uint8Array([1, 2, 3])])
            : undefined,
      ),
    versions: (id) => Promise.resolve(id === PICTURE ? VERSIONS : []),
    // A copy at the level's longest side for the picture; the small PNG
    // would not be smaller, so none.
    reduced: (id, info, level) =>
      Promise.resolve(
        id === PICTURE
          ? {
              bytes: new Uint8Array(level === "small" ? 5 : 6).fill(9),
              mediaType: "image/webp",
              width: level === "small" ? 1280 : 2560,
              height: Math.round(
                (info.height * (level === "small" ? 1280 : 2560)) / info.width,
              ),
            }
          : undefined,
      ),
    version: (_id, v) =>
      fail && v.width === 512
        ? Promise.resolve(undefined)
        : Promise.resolve(new Uint8Array(v.width / 64)),
  };
}

function font(
  family: string,
  weight: string,
  style: string,
  unicodeRange: string,
  fill: number,
): FontFile {
  return {
    family,
    weight,
    style,
    unicodeRange,
    mediaType: "font/woff2",
    bytes: () => Promise.resolve(new Uint8Array(10).fill(fill)),
  };
}

const LATIN = "U+0000-00FF, U+0131, U+2028-2029";
const GREEK = "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF";
const FONTS: FontFile[] = [
  font("Noto Sans", "400", "normal", LATIN, 1),
  font("Noto Sans", "400", "normal", GREEK, 2),
  font("Noto Sans", "700", "normal", LATIN, 3),
  font("Noto Sans", "700", "normal", GREEK, 4),
  font("Noto Sans", "400", "italic", LATIN, 5),
  font("Noto Serif", "400", "normal", LATIN, 6),
];

const NOT_CANCELLED: Cancellation = { cancelled: false, onCancel: () => () => {} };

async function write(
  snapshot: DocumentSnapshot,
  more: Partial<Parameters<typeof writePresentation>[0]> = {},
) {
  const chunks: Uint8Array[] = [];
  const progress: (number | undefined)[] = [];
  const result = await writePresentation({
    snapshot,
    quality: "optimized",
    assets: assets(),
    fonts: { files: () => Promise.resolve(FONTS) },
    script: "window.player=1",
    write: (chunk) => {
      chunks.push(chunk);
      return Promise.resolve();
    },
    cancellation: NOT_CANCELLED,
    progress: (f) => progress.push(f),
    ...more,
  });
  const page = new TextDecoder().decode(
    chunks.reduce((all, c) => {
      const out = new Uint8Array(all.length + c.length);
      out.set(all);
      out.set(c, all.length);
      return out;
    }, new Uint8Array()),
  );
  return { page, result, progress, chunks };
}

/** The page read as the player reads it: the JSON and the parts by number. */
function read(page: string) {
  const json =
    /<script type="application\/json" id="galatsa-presentation">([^<]*)<\/script>/.exec(
      page,
    )?.[1];
  const data = readPlayerData(json ?? null);
  const part = (n: number) => {
    const m = new RegExp(
      `<script type="application/octet-stream" id="galatsa-part-${n}">([^<]*)</script>`,
    ).exec(page);
    return m === null ? null : partBytes(m[1]!);
  };
  return { data, part };
}

describe("the fonts' licence and the notice", () => {
  it("carries the fonts' licence word for word", () => {
    const [first, ...rest] = ofl.split("\n");
    expect(FONT_COPYRIGHT).toBe(first);
    expect(FONT_LICENCE).toBe(rest.join("\n").replace(/^\n+/, ""));
    expect(FONT_LICENCE).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });

  it("names the player's licence, the exception and its source, and fits in a comment", () => {
    const text = notice(["Noto Sans"]);
    expect(text).toContain("GNU General Public");
    expect(text).toContain("Galatsa Player Exception");
    expect(text).toContain(SOURCE_URL);
    expect(text).toContain(FONT_COPYRIGHT);
    expect(() => htmlComment(text)).not.toThrow();
    // Without fonts, no font licence.
    expect(notice([])).not.toContain("SIL Open Font License");
  });

  it("names the presentation's own fonts so that a name cannot end the comment", () => {
    const text = notice([], ["Galatsa Boxes", "Sly-->Font<!--", "A--!>B"]);
    expect(text).toContain(
      "The presentation's own fonts (Galatsa Boxes, Sly-Font!-, A-!B)",
    );
    expect(() => htmlComment(text)).not.toThrow();
  });
});

describe("fonts", () => {
  it("reads unicode ranges, with wildcards", () => {
    expect(unicodeRanges("U+0-FF, U+131, U+4??")).toEqual([
      [0, 255],
      [0x131, 0x131],
      [0x400, 0x4ff],
    ]);
    expect(covers({ unicodeRange: GREEK }, "abc")).toBe(false);
    expect(covers({ unicodeRange: GREEK }, "aβ")).toBe(true);
    expect(covers({}, "x")).toBe(true);
  });

  it("takes of each face the files whose characters the text uses", () => {
    const files = fontFilesFor(
      [
        { family: "Noto Sans", weight: "400", style: "normal", text: "Hei" },
        { family: "Noto Sans", weight: "700", style: "normal", text: "αβ" },
      ],
      FONTS,
    );
    expect(files.map((f) => f.bytes)).toEqual([FONTS[0]!.bytes, FONTS[3]!.bytes]);
  });
});

describe("the page", () => {
  it("holds the document, the image versions of its level and the fonts the text uses, and reads back", async () => {
    const { page, result, progress } = await write(presentation());
    const { data, part } = read(page);
    expect(data.document.title).toBe("Prøve");
    expect(Object.keys(data.document.elements).sort()).toEqual(["i", "s", "t"]);
    // The picture, optimised: its stored versions, smallest first, then a
    // copy at 2560 pixels, no original. The small image would not be
    // smaller, so its original.
    const picture = data.images.get(PICTURE)!;
    expect(picture.map((l) => l.width)).toEqual([256, 512, 2560]);
    expect(picture[2]).toMatchObject({ mediaType: "image/webp", height: 1707 });
    expect(part(picture[0]!.part)).toEqual(new Uint8Array(4));
    expect(part(picture[1]!.part)).toEqual(new Uint8Array(8));
    expect(part(picture[2]!.part)).toEqual(new Uint8Array(6).fill(9));
    const small = data.images.get(SMALL)!;
    expect(small).toEqual([
      { part: small[0]!.part, mediaType: "image/png", width: 100, height: 50 },
    ]);
    expect(part(small[0]!.part)).toEqual(new Uint8Array([1, 2, 3]));
    // Regular: only Latin (the hostile text included). Bold: only "αβ", so
    // only Greek. Italic and serif are not used.
    expect(
      data.fonts.map((f) => `${f.family} ${f.weight} ${f.style} ${part(f.part)![0]}`),
    ).toEqual(["Noto Sans 400 normal 1", "Noto Sans 700 normal 4"]);
    expect(result).toMatchObject({
      missing: 0,
      fonts: true,
      fontFiles: 2,
      imageParts: 4,
    });
    expect(progress.at(-1)).toBe(1);
  });

  it("makes the copy at 1280 pixels when small, and uses the stored versions where the host makes no copies", async () => {
    const small = read((await write(presentation(), { quality: "small" })).page);
    expect(small.data.images.get(PICTURE)!.map((l) => l.width)).toEqual([256, 512, 1280]);
    const { reduced: _none, ...noCopies } = assets();
    const plain = read((await write(presentation(), { assets: noCopies })).page);
    // The original (3000 wide) is larger than the level: the stored versions only.
    expect(plain.data.images.get(PICTURE)!.map((l) => l.width)).toEqual([256, 512]);
    expect(plain.data.images.get(SMALL)!.map((l) => l.width)).toEqual([100]);
  });

  it("carries a video as its stored still pictures, never the video itself", async () => {
    const VIDEO = `sha256-${"ef".repeat(32)}` as AssetId;
    const snapshot = presentation();
    const withVideo = {
      ...snapshot,
      elements: {
        ...snapshot.elements,
        v: base("galatsa.media/video", { asset: VIDEO }),
      },
      assets: {
        ...snapshot.assets,
        [VIDEO]: { mediaType: "video/mp4", byteLength: 4, width: 1920, height: 1080 },
      },
    } as DocumentSnapshot;
    const stills: AssetVersion[] = [
      { width: 512, height: 288, mediaType: "image/webp" },
      { width: 256, height: 144, mediaType: "image/webp" },
    ];
    const read0 = assets();
    for (const quality of ["optimized", "full"] as const) {
      const { page } = await write(withVideo, {
        quality,
        assets: {
          ...read0,
          get: (id) => (id === VIDEO ? Promise.reject(new Error("read")) : read0.get(id)),
          versions: (id) =>
            id === VIDEO ? Promise.resolve(stills) : read0.versions!(id),
        },
      });
      const levels = read(page).data.images.get(VIDEO)!;
      expect(levels.map((l) => [l.width, l.mediaType])).toEqual([
        [256, "image/webp"],
        [512, "image/webp"],
      ]);
    }
  });

  it("carries a map's data as it is, whatever the quality, and counts what it cannot read", async () => {
    const CUT = `sha256-${"12".repeat(32)}` as AssetId;
    const OTHER = `sha256-${"34".repeat(32)}` as AssetId;
    const snapshot = presentation();
    const withMap = {
      ...snapshot,
      elements: {
        ...snapshot.elements,
        m: base("galatsa.map/map", { cut: { asset: CUT, for: "v" } }),
        // A file of a kind the page does not know: left out, as before.
        x: base("other.thing/thing", { file: OTHER }),
      },
      assets: {
        ...snapshot.assets,
        [CUT]: { mediaType: "application/vnd.galatsa.map-cut", byteLength: 5 },
        [OTHER]: { mediaType: "application/x-thing", byteLength: 1 },
      },
    } as DocumentSnapshot;
    const bytes = new Uint8Array([71, 77, 67, 49, 0]);
    const from = (cut: Blob | undefined): ExportAssets => ({
      ...assets(),
      get: (id) => (id === CUT ? Promise.resolve(cut) : assets().get(id)),
    });
    for (const quality of ["small", "optimized", "full"] as const) {
      const { page, result } = await write(withMap, {
        quality,
        assets: from(new Blob([bytes])),
      });
      const { data, part } = read(page);
      expect([...data.files.keys()]).toEqual([CUT]);
      expect(part(data.files.get(CUT)!)).toEqual(bytes);
      expect(result).toMatchObject({ dataMissing: 0, missing: 0, fonts: true });
    }
    const { page, result } = await write(withMap, { assets: from(undefined) });
    expect(result).toMatchObject({ dataMissing: 1, missing: 0, fonts: true });
    const { data, part } = read(page);
    expect(part(data.files.get(CUT)!)).toEqual(new Uint8Array());
  });

  it("carries a map's relief with the images, by the kind of picture it is, and not as other data", async () => {
    const snapshot = presentation();
    const withRelief = {
      ...snapshot,
      elements: {
        ...snapshot.elements,
        m: base("galatsa.map/map", { relief: { asset: PICTURE, for: "v" } }),
      },
      assets: {
        ...snapshot.assets,
        [PICTURE]: {
          ...snapshot.assets[PICTURE]!,
          mediaType: "application/vnd.galatsa.map-relief+png",
        },
      },
    } as DocumentSnapshot;
    const { page } = await write(withRelief, { quality: "full" });
    const { data } = read(page);
    expect([...data.files.keys()]).toEqual([]);
    const picture = data.images.get(PICTURE)!;
    expect(picture.map((level) => level.width)).toEqual([256, 512, 3000]);
    expect(picture[2]!.mediaType).toBe("image/png");
  });

  it("keeps the originals too with full quality", async () => {
    const { page } = await write(presentation(), { quality: "full" });
    const { data, part } = read(page);
    const picture = data.images.get(PICTURE)!;
    expect(picture.map((l) => l.width)).toEqual([256, 512, 3000]);
    expect(picture[2]!.mediaType).toBe("image/jpeg");
    expect(part(picture[2]!.part)).toEqual(new Uint8Array(9).fill(7));
    expect(chosenQuality({ images: "full" })).toBe("full");
    expect(chosenQuality({ images: "small" })).toBe("small");
    expect(chosenQuality({ images: "other" })).toBe("optimized");
  });

  it("lets nothing in the document end its element or become markup", async () => {
    const { page } = await write(presentation(HOSTILE));
    // Script elements: the data, six parts and the player.
    expect(page.match(/<script/g)).toHaveLength(8);
    expect(page.match(/<\/script>/g)).toHaveLength(8);
    expect(page).not.toContain("window.__pwned = 1</script>");
    expect(page).not.toContain("<img");
    expect(page.match(/<!--/g)).toHaveLength(1);
    // The title as text, and the document read back as it was.
    expect(page).toContain("<title>&lt;/script&gt;&lt;script&gt;");
    expect(read(page).data.document.title).toBe(HOSTILE);
    // The policy forbids every request.
    expect(page).toContain("default-src &#39;none&#39;");
  });

  it("writes large parts in slices, and holds no part whole twice", async () => {
    const big = new Uint8Array(1_000_000).map((_, i) => i % 251);
    const { page, chunks } = await write(presentation(), {
      quality: "full",
      assets: {
        ...assets(),
        get: (id) =>
          Promise.resolve(new Blob([id === PICTURE ? big : new Uint8Array([1])])),
      },
    });
    const { data, part } = read(page);
    expect(part(data.images.get(PICTURE)!.at(-1)!.part)).toEqual(big);
    expect(Math.max(...chunks.map((c) => c.length))).toBeLessThan(300_000);
  });

  it("counts versions that cannot be read, and goes on", async () => {
    const { page, result } = await write(presentation(), { assets: assets(true) });
    expect(result.missing).toBe(1);
    const { data, part } = read(page);
    expect(part(data.images.get(PICTURE)![1]!.part)).toEqual(new Uint8Array());
  });

  it("says when the text has no fonts in the page", async () => {
    const { result, page } = await write(presentation(), { fonts: undefined });
    expect(result.fonts).toBe(false);
    expect(read(page).data.fonts).toEqual([]);
    expect(page).not.toContain("SIL Open Font License");
  });

  it("stops when cancelled", async () => {
    let cancelled = false;
    const cancellation: Cancellation = {
      get cancelled() {
        return cancelled;
      },
      onCancel: () => () => {},
    };
    let writes = 0;
    await expect(
      writePresentation({
        snapshot: presentation(),
        quality: "optimized",
        assets: assets(),
        fonts: undefined,
        script: "1",
        write: () => {
          if (++writes === 3) cancelled = true;
          return Promise.resolve();
        },
        cancellation,
        progress: () => {},
      }),
    ).rejects.toBeInstanceOf(CancelledError);
  });
});

describe("the exporter", () => {
  it("exports the canvas with the player it is given, its size shown before saving", async () => {
    const exporter = presentationExporter(() => Promise.resolve("window.player=2"));
    expect(PRESENTATION_HTML).toBe("galatsa.export-html/presentation");
    expect(exporter.scopes).toEqual(["canvas"]);
    expect(exporter.sizeBeforeSave).toBe(true);
    const chunks: Uint8Array[] = [];
    const context: ExportContext = {
      cancellation: NOT_CANCELLED,
      progress: () => {},
      fonts: { files: () => Promise.resolve(FONTS) },
    };
    const result = await exporter.write(
      {
        snapshot: presentation(),
        scope: { kind: "canvas" },
        options: { images: "optimized" },
        assets: assets(true),
      },
      {
        write: (c) => {
          chunks.push(c);
          return Promise.resolve();
        },
      },
      context,
    );
    const page = chunks.map((c) => new TextDecoder().decode(c)).join("");
    expect(page).toContain("<script>window.player=2</script>");
    expect(result.notices).toEqual([
      { message: "galatsa.export-html:notice.missing", values: { count: 1 } },
    ]);
  });
});

const FILM = `sha256-${"ef".repeat(32)}` as AssetId;
const TONE = `sha256-${"12".repeat(32)}` as AssetId;

/** A presentation with a video of `size` bytes and a sound of 5. */
function withMedia(
  size: number,
  described = size,
): { snapshot: DocumentSnapshot; assets: ExportAssets } {
  const snapshot = presentation();
  const film = new Uint8Array(size);
  for (let i = 0; i < size; i++) film[i] = (i * 31) & 255;
  return {
    snapshot: {
      ...snapshot,
      elements: {
        ...snapshot.elements,
        v: base("galatsa.media/video", { asset: FILM }),
        a: base("galatsa.media/audio", { asset: TONE }),
      },
      assets: {
        ...snapshot.assets,
        [FILM]: { mediaType: "video/mp4", byteLength: described },
        [TONE]: { mediaType: "audio/ogg", byteLength: 5 },
      },
    } as DocumentSnapshot,
    assets: {
      ...assets(),
      get: (id) =>
        id === FILM
          ? Promise.resolve(new Blob([film]))
          : id === TONE
            ? Promise.resolve(new Blob([new Uint8Array([1, 2, 3, 4, 5])]))
            : assets().get(id),
    },
  };
}

describe("videos and sounds", () => {
  it("go into the page in parts of their own, which put together are the file", async () => {
    const size = MEDIA_PART_BYTES * 2 + 10;
    const { snapshot, assets: media } = withMedia(size);
    const { page, result } = await write(snapshot, { assets: media, media: "page" });
    const { data, part } = read(page);
    const film = data.media.get(FILM)!;
    expect(film).toMatchObject({ mediaType: "video/mp4" });
    expect("parts" in film && film.parts.length).toBe(3);
    const bytes = "parts" in film ? film.parts.map((n) => part(n)!) : [];
    expect(bytes.map((b) => b.length)).toEqual([MEDIA_PART_BYTES, MEDIA_PART_BYTES, 10]);
    const joined = new Uint8Array(
      await new Blob(bytes as Uint8Array<ArrayBuffer>[]).arrayBuffer(),
    );
    expect(joined[MEDIA_PART_BYTES + 7]).toBe(((MEDIA_PART_BYTES + 7) * 31) & 255);
    expect(data.media.get(TONE)).toMatchObject({
      mediaType: "audio/ogg",
      parts: [expect.any(Number)],
    });
    expect(result).toMatchObject({ mediaMissing: 0, besideFiles: 0 });
  });

  it("go beside the page as files named by their ids, from their handles", async () => {
    const { snapshot, assets: media } = withMedia(100);
    const files: [string, Blob][] = [];
    const { page, result } = await write(snapshot, {
      assets: media,
      media: "beside",
      writeFile: (name, blob) => {
        files.push([name, blob]);
        return Promise.resolve();
      },
    });
    const { data } = read(page);
    expect(data.media.get(FILM)).toEqual({ mediaType: "video/mp4", file: `${FILM}.mp4` });
    expect(data.media.get(TONE)).toEqual({ mediaType: "audio/ogg", file: `${TONE}.ogg` });
    expect(files.map(([name, blob]) => [name, blob.size]).sort()).toEqual(
      [
        [`${FILM}.mp4`, 100],
        [`${TONE}.ogg`, 5],
      ].sort(),
    );
    expect(result.besideFiles).toBe(2);
  });

  it("are left out, with their still pictures shown, without a place or when they cannot be read", async () => {
    const { snapshot, assets: media } = withMedia(100);
    expect(read((await write(snapshot, { assets: media })).page).data.media.size).toBe(0);
    const { page, result } = await write(snapshot, {
      assets: {
        ...media,
        get: (id) => (id === FILM ? Promise.resolve(undefined) : media.get(id)),
      },
      media: "page",
    });
    expect([...read(page).data.media.keys()]).toEqual([TONE]);
    expect(result.mediaMissing).toBe(1);
  });

  it("go into the file up to the limit and beside it above, unless the user chose", () => {
    expect(mediaPlace("auto", [])).toBe("none");
    expect(mediaPlace("auto", [{ byteLength: MEDIA_IN_FILE_BYTES }])).toBe("page");
    expect(
      mediaPlace("auto", [{ byteLength: MEDIA_IN_FILE_BYTES - 1 }, { byteLength: 2 }]),
    ).toBe("beside");
    expect(mediaPlace("page", [{ byteLength: MEDIA_IN_FILE_BYTES * 9 }])).toBe("page");
    expect(mediaPlace("beside", [{ byteLength: 1 }])).toBe("beside");
    expect(chosenMedia({ media: "nonsense" })).toBe("auto");
  });

  it("make the exporter write the page and the media files as a set, and say why they are beside it", async () => {
    const exporter = presentationExporter(() => Promise.resolve("window.player=2"));
    expect(exporter.output).toBe("files");
    // Described as larger than the limit: "auto" puts them beside the page.
    const { snapshot, assets: media } = withMedia(100, MEDIA_IN_FILE_BYTES + 1);
    const files = new Map<string, number>();
    const result = await exporter.write(
      {
        snapshot,
        scope: { kind: "canvas" },
        options: { images: "optimized", media: "auto" },
        assets: media,
        name: "Talk",
      },
      {
        write: () => Promise.reject(new Error("a set writes through file()")),
        file: (name) => ({
          write: (chunk) => {
            files.set(name, (files.get(name) ?? 0) + chunk.length);
            return Promise.resolve();
          },
          writeBlob: (blob) => {
            files.set(name, (files.get(name) ?? 0) + blob.size);
            return Promise.resolve();
          },
        }),
      },
      { cancellation: NOT_CANCELLED, progress: () => {} },
    );
    expect([...files.keys()].sort()).toEqual(
      ["Talk.html", `${FILM}.mp4`, `${TONE}.ogg`].sort(),
    );
    expect(files.get(`${FILM}.mp4`)).toBe(100);
    expect(result.notices).toContainEqual({
      message: "galatsa.export-html:notice.media-beside",
      values: { count: 2 },
    });
  });
});
