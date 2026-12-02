// SPDX-License-Identifier: GPL-3.0-or-later

// A small PDF writer for the PDF export (docs/adr/0038-pdf-export.md),
// written from ISO 32000-1 (PDF 1.7): pages that are each one JPEG image
// (put in as it is, DCTDecode), with
//
// - an invisible text layer (text rendering mode 3, section 9.3.6) in
//   Type 3 fonts whose glyphs draw nothing (section 9.6.5), with a ToUnicode
//   map (section 9.10.3): any character can be searched and copied, without
//   a font in the file. A font holds at most 256 characters; more fonts are
//   made as needed. Each run is stretched (Tz) to the width it covers;
// - vector drawing (lines, circles, filled boxes) and visible ASCII text in
//   the standard font Helvetica, for the overview's path and numbers;
// - links to other pages (Link annotations with a destination, section
//   12.5.6.5).
//
// Everything is kept until `build`, which writes the file in one go.

/** A run of invisible text, in page points (origin bottom left). */
export interface TextRun {
  readonly text: string;
  /** Left end of the baseline. */
  readonly x: number;
  readonly y: number;
  /** The font size (the run's height). */
  readonly size: number;
  /** The width the run covers. */
  readonly width: number;
}

/** A link from a rectangle of this page to another page (0-based). */
export interface PageLink {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly page: number;
}

/** One page: its size in points, its picture, and what goes over it. */
export interface PdfPage {
  readonly width: number;
  readonly height: number;
  /** A JPEG, drawn at `imageBox` (default the whole page). */
  readonly jpeg: Uint8Array;
  readonly jpegWidth: number;
  readonly jpegHeight: number;
  readonly imageBox?: { x: number; y: number; w: number; h: number };
  /** Raw content-stream operators drawn over the picture (vector drawing). */
  readonly drawing?: string;
  readonly text?: readonly TextRun[];
  readonly links?: readonly PageLink[];
}

const encoder = new TextEncoder();

/** A number as PDF writes it: at most three decimals, no exponent. */
export function num(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
}

/** A PDF string literal of ASCII text, with \ ( ) escaped. */
export function asciiString(text: string): string {
  return `(${text.replace(/[^\x20-\x7e]/g, "?").replace(/[\\()]/g, (c) => `\\${c}`)})`;
}

/** A PDF text string (document information): UTF-16BE with its mark, as hex. */
function textString(text: string): string {
  let hex = "FEFF";
  for (let i = 0; i < text.length; i++)
    hex += text.charCodeAt(i).toString(16).padStart(4, "0");
  return `<${hex.toUpperCase()}>`;
}

/** UTF-16BE hex of one character (a code point), for a ToUnicode map. */
function utf16Hex(char: string): string {
  let hex = "";
  for (let i = 0; i < char.length; i++)
    hex += char.charCodeAt(i).toString(16).padStart(4, "0");
  return hex.toUpperCase();
}

/** Where each character of the text layer is: its font and its code there. */
class Glyphs {
  readonly fonts: string[][] = [];
  readonly #where = new Map<string, { font: number; code: number }>();

  of(char: string): { font: number; code: number } {
    let at = this.#where.get(char);
    if (at === undefined) {
      let font = this.fonts.length - 1;
      if (font < 0 || this.fonts[font]!.length >= 256) {
        this.fonts.push([]);
        font++;
      }
      at = { font, code: this.fonts[font]!.length };
      this.fonts[font]!.push(char);
      this.#where.set(char, at);
    }
    return at;
  }
}

/** The width of every glyph of the text layer, in glyph units (1000 per em). */
const GLYPH_WIDTH = 500;

export interface PdfInfo {
  readonly title?: string;
  readonly producer?: string;
}

/** Writes the pages as one PDF file. */
export function buildPdf(pages: readonly PdfPage[], info: PdfInfo = {}): Uint8Array {
  const glyphs = new Glyphs();
  // The content streams first: they decide the fonts.
  const contents = pages.map((page, index) => {
    const box = page.imageBox ?? { x: 0, y: 0, w: page.width, h: page.height };
    let ops = `q ${num(box.w)} 0 0 ${num(box.h)} ${num(box.x)} ${num(box.y)} cm /Im${index} Do Q\n`;
    if (page.drawing) ops += `q\n${page.drawing}\nQ\n`;
    for (const run of page.text ?? []) {
      const chars = [...run.text].filter((c) => c !== "\n" && c !== "\r");
      if (chars.length === 0 || !(run.size > 0)) continue;
      const natural = (chars.length * GLYPH_WIDTH * run.size) / 1000;
      const stretch = run.width > 0 ? (run.width / natural) * 100 : 100;
      ops += `BT 3 Tr ${num(Math.max(1, Math.min(stretch, 10000)))} Tz 1 0 0 1 ${num(run.x)} ${num(run.y)} Tm`;
      // Consecutive characters of one font in one string.
      let font = -1;
      let hex = "";
      const flush = (): void => {
        if (hex !== "") ops += ` <${hex}> Tj`;
        hex = "";
      };
      for (const char of chars) {
        const at = glyphs.of(char);
        if (at.font !== font) {
          flush();
          font = at.font;
          ops += ` /T${font} ${num(run.size)} Tf`;
        }
        hex += at.code.toString(16).padStart(2, "0").toUpperCase();
      }
      flush();
      ops += " ET\n";
    }
    return ops;
  });

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const offsets: number[] = [];
  const push = (data: string | Uint8Array): void => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    offset += bytes.length;
  };
  // Object numbers: 1 catalog, 2 pages, 3 Helvetica, 4 the empty glyph, 5 the
  // transparency state, then per page: page, content, image; then per Type 3
  // font: font, ToUnicode; then the information dictionary.
  const pageObj = (i: number) => 6 + i * 3;
  const fontBase = 6 + pages.length * 3;
  const fontObj = (f: number) => fontBase + f * 2;
  const infoObj = fontBase + glyphs.fonts.length * 2;
  const total = infoObj + 1;
  const object = (n: number, body: string | (() => void)): void => {
    offsets[n] = offset;
    push(`${n} 0 obj\n`);
    if (typeof body === "string") push(body);
    else body();
    push("\nendobj\n");
  };
  const stream = (n: number, dict: string, data: Uint8Array): void =>
    object(n, () => {
      push(`<< ${dict} /Length ${data.length} >>\nstream\n`);
      push(data);
      push("\nendstream");
    });

  push("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");
  object(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  object(
    2,
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  object(
    3,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`,
  );
  stream(4, "", encoder.encode(`${GLYPH_WIDTH} 0 d0`));
  object(5, `<< /Type /ExtGState /ca 0.85 /CA 0.85 >>`);
  const fontRefs = glyphs.fonts.map((_, f) => `/T${f} ${fontObj(f)} 0 R`).join(" ");
  pages.forEach((page, i) => {
    const links = (page.links ?? [])
      .filter((l) => l.page >= 0 && l.page < pages.length)
      .map(
        (l) =>
          `<< /Type /Annot /Subtype /Link /Rect [${num(l.x)} ${num(l.y)} ${num(l.x + l.w)} ${num(l.y + l.h)}] /Border [0 0 0] /Dest [${pageObj(l.page)} 0 R /Fit] >>`,
      );
    object(
      pageObj(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] ` +
        `/Resources << /XObject << /Im${i} ${pageObj(i) + 2} 0 R >> /Font << /Helv 3 0 R ${fontRefs} >> /ExtGState << /Soft 5 0 R >> >> ` +
        `/Contents ${pageObj(i) + 1} 0 R${links.length > 0 ? ` /Annots [${links.join(" ")}]` : ""} >>`,
    );
    stream(pageObj(i) + 1, "", encoder.encode(contents[i]!));
    stream(
      pageObj(i) + 2,
      `/Type /XObject /Subtype /Image /Width ${page.jpegWidth} /Height ${page.jpegHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
      page.jpeg,
    );
  });
  glyphs.fonts.forEach((chars, f) => {
    const names = chars.map((_, c) => `/g${c}`).join(" ");
    const procs = chars.map((_, c) => `/g${c} 4 0 R`).join(" ");
    object(
      fontObj(f),
      `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 0 0] /FontMatrix [0.001 0 0 0.001 0 0] ` +
        `/CharProcs << ${procs} >> /Encoding << /Type /Encoding /Differences [0 ${names}] >> ` +
        `/FirstChar 0 /LastChar ${chars.length - 1} /Widths [${chars.map(() => GLYPH_WIDTH).join(" ")}] ` +
        `/Resources << >> /ToUnicode ${fontObj(f) + 1} 0 R >>`,
    );
    const map = chars
      .map(
        (char, c) =>
          `<${c.toString(16).padStart(2, "0").toUpperCase()}> <${utf16Hex(char)}>`,
      )
      .join("\n");
    stream(
      fontObj(f) + 1,
      "",
      encoder.encode(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
          "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
          "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" +
          "1 begincodespacerange\n<00> <FF>\nendcodespacerange\n" +
          // At most 100 entries per block (section 9.10.3 refers to the CMap
          // specification's limit).
          chunked(map.split("\n"), 100)
            .map(
              (block) => `${block.length} beginbfchar\n${block.join("\n")}\nendbfchar\n`,
            )
            .join("") +
          "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend",
      ),
    );
  });
  object(
    infoObj,
    `<< /Producer ${textString(info.producer ?? "Galatsa")}${info.title !== undefined ? ` /Title ${textString(info.title)}` : ""} >>`,
  );
  const xref = offset;
  let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++)
    table += `${String(offsets[n] ?? 0).padStart(10, "0")} 00000 n \n`;
  push(table);
  push(
    `trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );

  const out = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function chunked<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
