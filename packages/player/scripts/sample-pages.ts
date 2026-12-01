// SPDX-License-Identifier: GPL-3.0-or-later

// Builds the standalone player and writes test pages with it: one page per
// sample document (src/standalone/samples.ts) with the player, the document,
// an image file and the program's fonts in it, and two pages without a
// readable presentation. tests/e2e/standalone-player.spec.ts opens them from
// disk. Not an exporter (that is F2-03's): the fonts here are whole subsets
// (Latin, Latin Extended, Greek), not only the characters the text uses.
//
//   node --conditions=@galatsa/source scripts/sample-pages.ts <folder>
//
// Prints the size of the built script in bytes.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { build } from "vite";
import type { AssetId } from "@galatsa/core";
import {
  dataElement,
  partElement,
  playerPage,
  type EmbeddedFont,
} from "../src/standalone/embed.ts";
import { samples, type SampleImage } from "../src/standalone/samples.ts";

const here = dirname(import.meta.dirname);
const out = process.argv[2];
if (out === undefined) {
  console.error("Usage: sample-pages.ts <folder>");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

// The player, built as the package builds it, into the folder.
await build({
  configFile: join(here, "vite.config.ts"),
  root: here,
  logLevel: "warn",
  build: { outDir: join(out, "build"), emptyOutDir: true },
});
const script = readFileSync(join(out, "build", "galatsa-player.js"), "utf8").trimEnd();

/** A PNG of `width` by `height` pixels: four coloured quarters, which the tests can tell apart. */
function png(width: number, height: number): Uint8Array {
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(0);
    for (let x = 0; x < width; x++) {
      const left = x < width / 2;
      const top = y < height / 2;
      const [r, g, b] = top
        ? left
          ? [255, 0, 255]
          : [0, 255, 255]
        : left
          ? [255, 128, 0]
          : [0, 0, 0];
      rows.push(r, g, b);
    }
  }
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", new Uint8Array()),
  ]);
}

// The fonts the program ships (docs/adr/0011), as the renderer names them.
const require = createRequire(import.meta.url);
const FAMILIES = [
  { pkg: "noto-sans", faces: ["400", "400-italic", "700", "700-italic"] },
  { pkg: "noto-serif", faces: ["400", "400-italic", "700", "700-italic"] },
  { pkg: "noto-sans-mono", faces: ["400", "700"] },
];
const SUBSETS = ["latin", "latin-ext", "greek"];
const fontFiles: Array<{ font: Omit<EmbeddedFont, "part">; bytes: Uint8Array }> = [];
for (const { pkg, faces } of FAMILIES) {
  const folder = dirname(require.resolve(`@fontsource/${pkg}/package.json`));
  for (const face of faces) {
    const css = readFileSync(join(folder, `${face}.css`), "utf8");
    for (const block of css.match(/@font-face\s*{[^}]*}/g) ?? []) {
      const field = (name: string): string =>
        new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";
      const file = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(block)?.[1];
      if (file === undefined) continue;
      const subset = SUBSETS.find((s) =>
        new RegExp(`^${pkg}-${s}-\\d+-(normal|italic)\\.woff2$`).test(file),
      );
      if (subset === undefined) continue;
      fontFiles.push({
        font: {
          family: field("font-family").replace(/^'|'$/g, ""),
          weight: field("font-weight"),
          style: field("font-style"),
          unicodeRange: field("unicode-range"),
        },
        bytes: readFileSync(join(folder, "files", file)),
      });
    }
  }
}

const pictureBytes = png(64, 48);
const picture: SampleImage = {
  id: `sha256-${createHash("sha256").update(pictureBytes).digest("hex")}` as AssetId,
  mediaType: "image/png",
  width: 64,
  height: 48,
  byteLength: pictureBytes.length,
};

for (const [name, document] of Object.entries(samples(picture))) {
  const parts: string[] = [];
  const fonts: EmbeddedFont[] = fontFiles.map(({ font, bytes }) => {
    const part = parts.length;
    parts.push(partElement(part, bytes));
    return { ...font, part };
  });
  const images: Record<
    string,
    Array<{ part: number; mediaType: string; width: number; height: number }>
  > = {};
  if (Object.hasOwn(document.assets, picture.id)) {
    images[picture.id] = [
      { part: parts.length, mediaType: picture.mediaType, width: 64, height: 48 },
    ];
    parts.push(partElement(parts.length, pictureBytes));
  }
  const page = await playerPage({
    title: document.title,
    script,
    data: dataElement({ document, images, fonts }),
    parts,
  });
  writeFileSync(join(out, `${name}.html`), page);
}

// Pages the player cannot show: one whose data is not JSON, one with none.
for (const [name, data] of [
  [
    "damaged",
    '<script type="application/json" id="galatsa-presentation">{"format":</script>',
  ],
  ["missing", ""],
] as const)
  writeFileSync(
    join(out, `${name}.html`),
    await playerPage({ title: "", script, data, parts: [] }),
  );

console.info(String(script.length));
