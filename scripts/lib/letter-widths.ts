// SPDX-License-Identifier: GPL-3.0-or-later

// How wide each letter is in the program's own fonts, read from the font files
// (scripts/letter-widths.ts, docs/adr/0080-names-on-a-map.md): a map finds room for
// its names by these numbers and never by what a browser measures, so that the same
// names are at the same places everywhere.
//
// Read from the WOFF 1.0 files beside the WOFF2 ones the program ships, which are the
// same font packed in another way (https://www.w3.org/TR/WOFF/); the tables:
// https://learn.microsoft.com/en-us/typography/opentype/spec/cmap, hhea, hmtx, head.

import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { inflateSync } from "node:zlib";
import { format, resolveConfig } from "prettier";

const ROOT = join(import.meta.dirname, "../..");
/** What the script writes, and the test compares. */
export const WIDTHS_FILE = join(
  ROOT,
  "packages/extensions/map/src/letter-widths.data.ts",
);

/** The faces names on a map are written in, and the files they are in. */
const FACES = {
  sans: { family: "noto-sans", face: "400-normal" },
  "sans-bold": { family: "noto-sans", face: "700-normal" },
  "sans-italic": { family: "noto-sans", face: "400-italic" },
  "serif-italic": { family: "noto-serif", face: "400-italic" },
} as const;

/**
 * The letters: Latin with all its accents (Vietnamese too), Greek, Cyrillic, the marks
 * that are put over letters, and dashes, quotes and the like.
 */
const LETTERS: readonly (readonly [from: number, to: number])[] = [
  [0x20, 0x7e],
  [0xa0, 0x24f],
  [0x259, 0x259],
  [0x2b0, 0x36f],
  [0x370, 0x45f],
  [0x48a, 0x4ff],
  [0x1e00, 0x1eff],
  [0x2010, 0x2033],
];

/** The tables of a WOFF 1.0 file. */
function tablesOf(file: Uint8Array): Map<string, DataView> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint32(0) !== 0x774f4646) throw new Error("Not a WOFF 1.0 file");
  const tables = new Map<string, DataView>();
  for (let i = 0; i < view.getUint16(12); i++) {
    const at = 44 + 20 * i;
    const tag = String.fromCharCode(...file.subarray(at, at + 4));
    const [offset, packed, length] = [4, 8, 12].map((n) => view.getUint32(at + n));
    const part = file.subarray(offset, offset! + packed!);
    const bytes = packed === length ? part : new Uint8Array(inflateSync(part));
    tables.set(tag, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  }
  return tables;
}

/** The glyph of each letter a font file has (cmap, formats 4 and 12). */
function glyphsOf(cmap: DataView): Map<number, number> {
  const glyphs = new Map<number, number>();
  for (let i = 0; i < cmap.getUint16(2); i++) {
    const at = cmap.getUint32(8 + 8 * i);
    const kind = cmap.getUint16(at);
    if (kind === 12) {
      for (let g = 0; g < cmap.getUint32(at + 12); g++) {
        const [from, to, first] = [0, 4, 8].map((n) =>
          cmap.getUint32(at + 16 + 12 * g + n),
        );
        for (let code = from!; code <= to!; code++)
          glyphs.set(code, first! + code - from!);
      }
    } else if (kind === 4) {
      const segments = cmap.getUint16(at + 6) / 2;
      const [ends, starts, deltas, offsets] = [0, 1, 2, 3].map(
        (n) => at + 14 + 2 * n * segments + (n > 0 ? 2 : 0),
      );
      for (let s = 0; s < segments; s++) {
        const from = cmap.getUint16(starts! + 2 * s);
        const to = cmap.getUint16(ends! + 2 * s);
        const delta = cmap.getUint16(deltas! + 2 * s);
        const offset = cmap.getUint16(offsets! + 2 * s);
        for (let code = from; code <= to && code !== 0xffff; code++) {
          const glyph =
            offset === 0
              ? code
              : cmap.getUint16(offsets! + 2 * s + offset + 2 * (code - from));
          if (glyph !== 0) glyphs.set(code, (glyph + delta) & 0xffff);
        }
      }
    }
  }
  return glyphs;
}

/** The width of each letter of a font file, in thousandths of the font's size. */
export function widthsOf(file: Uint8Array): Map<number, number> {
  const tables = tablesOf(file);
  const table = (tag: string): DataView => {
    const found = tables.get(tag);
    if (found === undefined) throw new Error(`The font has no ${tag}`);
    return found;
  };
  const em = table("head").getUint16(18);
  const measured = table("hhea").getUint16(34);
  const hmtx = table("hmtx");
  const widths = new Map<number, number>();
  for (const [code, glyph] of glyphsOf(table("cmap")))
    widths.set(
      code,
      Math.round((1000 * hmtx.getUint16(4 * Math.min(glyph, measured - 1))) / em),
    );
  return widths;
}

/** The numbers as they are kept: runs of letters, each its first letter and the widths, all to base 36. */
function packed(widths: ReadonlyMap<number, number>): string {
  const runs: string[] = [];
  let next = -1;
  for (const [from, to] of LETTERS)
    for (let code = from; code <= to; code++) {
      const width = widths.get(code);
      if (width === undefined) continue;
      if (code !== next) runs.push(`${code.toString(36)}:${width.toString(36)}`);
      else runs[runs.length - 1] += `,${width.toString(36)}`;
      next = code + 1;
    }
  return runs.join(" ");
}

/** The source file with the widths of all faces, made from the installed fonts. */
export async function widthsSource(): Promise<string> {
  const require = createRequire(join(ROOT, "packages/renderer/package.json"));
  const faces = Object.entries(FACES).map(([name, { family, face }]) => {
    const dir = join(dirname(require.resolve(`@fontsource/${family}/400.css`)), "files");
    const all = new Map<number, number>();
    for (const file of readdirSync(dir).sort())
      if (file.endsWith(`-${face}.woff`))
        for (const [code, width] of widthsOf(readFileSync(join(dir, file))))
          all.set(code, width);
    return `  ${JSON.stringify(name)}: ${JSON.stringify(packed(all))},`;
  });
  const source = `// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Made by scripts/letter-widths.ts from the program's own fonts: not to be changed by
// hand. How wide each letter is, in thousandths of the font's size: runs of letters,
// each its first letter and then their widths, all to base 36 (letter-widths.ts).

export const LETTER_WIDTHS = {
${faces.join("\n")}
} as const;
`;
  const options = await resolveConfig(WIDTHS_FILE);
  return format(source, { ...options, filepath: WIDTHS_FILE });
}
