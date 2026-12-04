// SPDX-License-Identifier: GPL-3.0-or-later

// Reading tables that come from elsewhere (docs/adr/0049-table-paste.md):
// text separated by tabs, commas or semicolons (a spreadsheet's clipboard, a
// CSV or TSV file), and the HTML tables that spreadsheets and web pages put on
// the clipboard. Nothing here touches a document, so the graph (F3-07) reads
// its data with the same code.
//
// HTML from the clipboard is foreign content. It is never handed to the
// browser's parser: a small tokenizer here reads the tags of tables, rows and
// cells, line breaks, bold and italic, and the text, and drops everything
// else (scripts, styles, comments, attributes other than colspan, rowspan and
// a style's font weight and font style). What comes out is text and two
// flags per run, never markup.

/** A run of a cell's text, with its formatting. */
export interface TabularRun {
  readonly text: string;
  readonly bold?: true;
  readonly italic?: true;
}

/** A cell: its runs, none for an empty cell. */
export type TabularCell = readonly TabularRun[];

/** Cells merged into one: the top left cell, and how many rows and columns it covers. */
export interface TabularMerge {
  readonly row: number;
  readonly col: number;
  readonly rows: number;
  readonly cols: number;
}

/** A table read from elsewhere. Every row has as many cells as the widest. */
export interface Tabular {
  readonly cells: readonly (readonly TabularCell[])[];
  readonly merges: readonly TabularMerge[];
  /** Rows were left out at the end because the table had more cells than allowed. */
  readonly truncated: boolean;
}

export interface TabularLimits {
  /** The most cells read; rows past it are left out (`truncated`). */
  readonly maxCells?: number;
}

/** The most rows or columns one merged cell in HTML covers (colspan, rowspan). */
const MAX_SPAN = 1000;

/** A cell's text without its formatting. */
export function cellString(cell: TabularCell): string {
  let out = "";
  for (const run of cell) out += run.text;
  return out;
}

/** The plain text of each cell, row by row. */
export function tabularStrings(table: Tabular): string[][] {
  return table.cells.map((row) => row.map(cellString));
}

function padded(rows: TabularCell[][]): TabularCell[][] {
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  for (const row of rows) while (row.length < width) row.push([]);
  return rows;
}

/**
 * Keeps the first rows of a table so that it has at most `maxCells` cells;
 * whether rows were left out.
 */
function limitRows(rows: TabularCell[][], maxCells: number | undefined): boolean {
  if (maxCells === undefined) return false;
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  if (width === 0) return false;
  const keep = Math.max(1, Math.floor(maxCells / width));
  if (rows.length <= keep) return false;
  rows.length = keep;
  return true;
}

// ---------------------------------------------------------------------------
// Text separated by tabs, commas or semicolons
// ---------------------------------------------------------------------------

/** The separators guessed, in the order a tie is settled. */
export const DELIMITERS = ["\t", ";", ","] as const;
export type Delimiter = (typeof DELIMITERS)[number];

/** How many records the guess looks at. */
const GUESS_RECORDS = 50;

/**
 * Splits text into records and fields, as CSV does (RFC 4180): a field in
 * double quotes may hold the separator and line breaks, and two quotes in it
 * stand for one. Records end at a line break (CRLF, LF or CR) outside quotes;
 * a line break at the very end ends the last record. Stops after `maxRecords`
 * records, and says whether there were more.
 */
export function splitDelimited(
  text: string,
  delimiter: string,
  maxRecords = Infinity,
): { records: string[][]; more: boolean } {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let i = 0;
  const n = text.length;
  // At the start of a field (where a quote opens a quoted field).
  let fieldStart = true;
  const endRecord = (): boolean => {
    record.push(field);
    records.push(record);
    record = [];
    field = "";
    fieldStart = true;
    return records.length >= maxRecords;
  };
  while (i < n) {
    const ch = text[i]!;
    if (fieldStart && ch === '"') {
      // A quoted field: up to the quote that is not doubled.
      i++;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) {
          field += text.slice(i);
          i = n;
          break;
        }
        field += text.slice(i, q);
        if (text[q + 1] === '"') {
          field += '"';
          i = q + 2;
          continue;
        }
        i = q + 1;
        break;
      }
      fieldStart = false;
      continue;
    }
    if (ch === delimiter) {
      record.push(field);
      field = "";
      fieldStart = true;
      i++;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      if (endRecord()) return { records, more: i < n };
      continue;
    }
    field += ch;
    fieldStart = false;
    i++;
  }
  // The last record, unless the text ended with its line break.
  if (field !== "" || record.length > 0 || !fieldStart) endRecord();
  return { records, more: false };
}

/**
 * Guesses the separator of a text: the one that splits the first records
 * into the same number of fields (more than one) most often. Tabs come
 * first, then semicolons (Excel set to Norwegian writes them), then commas.
 */
export function guessDelimiter(text: string): Delimiter {
  let best: Delimiter = ",";
  let bestScore = 0;
  for (const delimiter of DELIMITERS) {
    const { records } = splitDelimited(text, delimiter, GUESS_RECORDS);
    const counts = new Map<number, number>();
    for (const r of records) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
    let score = 0;
    for (const [fields, times] of counts)
      if (fields > 1 && times * fields > score) score = times * fields;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Reads text separated by tabs, commas or semicolons as a table; the
 * separator is guessed where it is not given. Fields are plain text.
 */
export function parseDelimited(
  text: string,
  options: TabularLimits & { readonly delimiter?: string } = {},
): Tabular & { readonly delimiter: string } {
  // A first line "sep=;" names the separator, as Excel reads it.
  const named = /^sep=([^\r\n])\r?\n/i.exec(text);
  if (named !== null) text = text.slice(named[0].length);
  const delimiter = options.delimiter ?? named?.[1] ?? guessDelimiter(text);
  // A row has at least one cell: no more records than cells are read.
  const max = options.maxCells === undefined ? Infinity : options.maxCells + 1;
  const { records, more } = splitDelimited(text, delimiter, max);
  const rows = padded(
    records.map((r) => r.map((f): TabularCell => (f === "" ? [] : [{ text: f }]))),
  );
  const truncated = limitRows(rows, options.maxCells) || more;
  return { cells: rows, merges: [], truncated, delimiter };
}

/**
 * Whether plain text looks like cells copied from a spreadsheet: more than
 * one field in a record, split by tabs.
 */
export function looksTabular(text: string): boolean {
  return /\t/.test(text);
}

// ---------------------------------------------------------------------------
// Bytes of a file
// ---------------------------------------------------------------------------

/**
 * The text of a file: UTF-8 with or without its byte order mark, UTF-16 with
 * one, and Windows-1252 (what Excel writes in western Europe) where the bytes
 * are not UTF-8.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// ---------------------------------------------------------------------------
// HTML tables
// ---------------------------------------------------------------------------

/** Elements whose content is not text of the page: skipped to their end tag. */
const RAW = new Set([
  "script",
  "style",
  "template",
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noscript",
  "noembed",
  "noframes",
  "object",
  "svg",
  "math",
  "head",
  "select",
]);

/** Elements that end a line of text where they start or end. */
const BLOCK = new Set([
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "pre",
  "blockquote",
  "dt",
  "dd",
]);

/** Named character references, the ones spreadsheets and pages write in text. */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  shy: "",
  aelig: "æ",
  AElig: "Æ",
  oslash: "ø",
  Oslash: "Ø",
  aring: "å",
  Aring: "Å",
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  uuml: "ü",
  Uuml: "Ü",
  eacute: "é",
  Eacute: "É",
  egrave: "è",
  agrave: "à",
  aacute: "á",
  oacute: "ó",
  iacute: "í",
  uacute: "ú",
  ccedil: "ç",
  ntilde: "ñ",
  szlig: "ß",
  euro: "€",
  pound: "£",
  copy: "©",
  reg: "®",
  deg: "°",
  plusmn: "±",
  times: "×",
  divide: "÷",
  middot: "·",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  hellip: "…",
  bull: "•",
  sect: "§",
  para: "¶",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  sup2: "²",
  sup3: "³",
  micro: "µ",
};

/** Text with its character references decoded; non-breaking spaces as spaces. */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});?/g,
    (whole, ref: string) => {
      if (ref[0] === "#") {
        const code =
          ref[1] === "x" || ref[1] === "X"
            ? parseInt(ref.slice(2), 16)
            : parseInt(ref.slice(1), 10);
        if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff))
          return "�";
        return code === 0xa0 ? " " : String.fromCodePoint(code);
      }
      return Object.hasOwn(ENTITIES, ref) ? ENTITIES[ref]! : whole;
    },
  );
}

interface Tag {
  readonly name: string;
  readonly closing: boolean;
  readonly attrs: string;
}

/** A tag's attribute, decoded; undefined where it has none. */
function attribute(attrs: string, name: string): string | undefined {
  const pattern = new RegExp(
    `(?:^|[\\s/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`,
    "i",
  );
  const m = pattern.exec(attrs);
  if (m === null) return undefined;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? "");
}

function span(attrs: string, name: string): number {
  const value = Number.parseInt(attribute(attrs, name) ?? "1", 10);
  return Number.isFinite(value) && value >= 1 ? Math.min(value, MAX_SPAN) : 1;
}

/** What a tag's style says of bold and italic: true, false, or undefined where it says nothing. */
function styleFormat(attrs: string): { bold?: boolean; italic?: boolean } {
  const style = attribute(attrs, "style");
  if (style === undefined) return {};
  const out: { bold?: boolean; italic?: boolean } = {};
  const weight = /font-weight\s*:\s*([a-z0-9]+)/i.exec(style)?.[1]?.toLowerCase();
  if (weight !== undefined)
    out.bold = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
  const fontStyle = /font-style\s*:\s*([a-z]+)/i.exec(style)?.[1]?.toLowerCase();
  if (fontStyle !== undefined)
    out.italic = fontStyle === "italic" || fontStyle === "oblique";
  return out;
}

/** A cell being read. */
class CellText {
  readonly runs: { text: string; bold: boolean; italic: boolean }[] = [];

  /** The last character, or "" for none. */
  last(): string {
    const run = this.runs[this.runs.length - 1];
    return run === undefined ? "" : run.text.slice(-1);
  }

  add(text: string, bold: boolean, italic: boolean): void {
    if (text === "") return;
    const run = this.runs[this.runs.length - 1];
    if (run !== undefined && run.bold === bold && run.italic === italic) run.text += text;
    else this.runs.push({ text, bold, italic });
  }

  /** Text of the page: white space collapsed, as a browser shows it. */
  addText(raw: string, bold: boolean, italic: boolean): void {
    let text = decodeEntities(raw.replace(/[ \t\n\r\f]+/g, " ")).replace(/\u00a0/g, " ");
    const last = this.last();
    if (text.startsWith(" ") && (last === "" || last === " " || last === "\n"))
      text = text.slice(1);
    this.add(text, bold, italic);
  }

  /** A line break (`<br>`), or the end of a block where text came before it. */
  addBreak(always: boolean, bold: boolean, italic: boolean): void {
    const last = this.last();
    if (!always && (last === "" || last === "\n")) return;
    this.add("\n", bold, italic);
  }

  /** The runs, with the spaces around line breaks and at the ends left out. */
  finish(): TabularCell {
    const runs = this.runs
      .map((r) => ({ ...r, text: r.text.replace(/ *\n */g, "\n") }))
      .filter((r) => r.text !== "");
    while (runs.length > 0) {
      const first = runs[0]!;
      first.text = first.text.replace(/^[ \n]+/, "");
      if (first.text !== "") break;
      runs.shift();
    }
    while (runs.length > 0) {
      const last = runs[runs.length - 1]!;
      last.text = last.text.replace(/[ \n]+$/, "");
      if (last.text !== "") break;
      runs.pop();
    }
    return runs.map((r) => ({
      text: r.text,
      ...(r.bold ? { bold: true as const } : {}),
      ...(r.italic ? { italic: true as const } : {}),
    }));
  }
}

/**
 * Reads the first table of an HTML text (a spreadsheet's or a page's
 * clipboard): its cells' text with bold and italic, and its merged cells
 * (colspan, rowspan). Null if there is no table with a cell. Never runs or
 * loads anything: the HTML is read as text.
 */
export function parseHtmlTable(html: string, limits: TabularLimits = {}): Tabular | null {
  const grid: (TabularCell | null)[][] = [];
  const merges: TabularMerge[] = [];
  /** Slots taken by cells of rows above (rowspan): row -> columns. */
  const taken = new Map<number, Set<number>>();
  let depth = 0;
  let found = false;
  let done = false;
  let row = -1;
  let col = 0;
  let cell: { text: CellText; row: number; col: number } | null = null;
  /** Open formatting elements, innermost last. */
  const formats: { name: string; bold?: boolean; italic?: boolean }[] = [];
  let tooMany = false;
  const maxCells = limits.maxCells;
  let cells = 0;

  const bold = (): boolean => {
    for (let i = formats.length - 1; i >= 0; i--)
      if (formats[i]!.bold !== undefined) return formats[i]!.bold!;
    return false;
  };
  const italic = (): boolean => {
    for (let i = formats.length - 1; i >= 0; i--)
      if (formats[i]!.italic !== undefined) return formats[i]!.italic!;
    return false;
  };
  const closeCell = (): void => {
    if (cell === null) return;
    grid[cell.row]![cell.col] = cell.text.finish();
    cell = null;
    // The cell's own formatting ends with it.
    while (formats.length > 0) {
      const f = formats.pop()!;
      if (f.name === "td" || f.name === "th") break;
    }
  };
  const openRow = (): void => {
    closeCell();
    if (maxCells !== undefined && cells >= maxCells) {
      tooMany = true;
      done = true;
      return;
    }
    row++;
    col = 0;
    grid[row] ??= [];
  };
  const openCell = (tag: Tag): void => {
    closeCell();
    if (row < 0) openRow();
    if (done) return;
    const used = taken.get(row);
    while (used?.has(col) === true || grid[row]![col] !== undefined) col++;
    const cols = span(tag.attrs, "colspan");
    const rows = span(tag.attrs, "rowspan");
    cell = { text: new CellText(), row, col };
    grid[row]![col] = null;
    cells += cols * rows;
    for (let r = row; r < row + rows; r++)
      for (let c = col; c < col + cols; c++) {
        if (r === row && c === col) continue;
        if (r === row) grid[row]![c] = [];
        else {
          const set = taken.get(r) ?? new Set<number>();
          set.add(c);
          taken.set(r, set);
        }
      }
    if (rows > 1 || cols > 1) merges.push({ row, col, rows, cols });
    const own = styleFormat(tag.attrs);
    formats.push({
      name: tag.name,
      ...(tag.name === "th" ? { bold: true } : {}),
      ...own,
    });
    col += cols;
  };

  const onTag = (tag: Tag): void => {
    const { name, closing } = tag;
    if (name === "table") {
      if (closing) {
        depth = Math.max(0, depth - 1);
        if (depth === 0 && found) {
          closeCell();
          done = true;
        }
      } else if (depth++ === 0) found = true;
      else if (cell !== null) cell.text.addBreak(false, bold(), italic());
      return;
    }
    if (depth !== 1) {
      // A table inside a cell: its text goes into the cell.
      if (cell !== null && depth > 1 && !closing && (name === "tr" || name === "br"))
        cell.text.addBreak(name === "br", bold(), italic());
      else if (cell !== null && depth > 1 && !closing && (name === "td" || name === "th"))
        cell.text.addText(" ", bold(), italic());
      return;
    }
    if (name === "tr") {
      if (closing) closeCell();
      else openRow();
      return;
    }
    if (name === "td" || name === "th") {
      if (closing) closeCell();
      else openCell(tag);
      return;
    }
    if (name === "thead" || name === "tbody" || name === "tfoot" || name === "caption") {
      closeCell();
      return;
    }
    if (cell === null) return;
    if (name === "br") {
      cell.text.addBreak(true, bold(), italic());
      return;
    }
    if (BLOCK.has(name)) {
      cell.text.addBreak(false, bold(), italic());
      return;
    }
    const fmt =
      name === "b" || name === "strong"
        ? { bold: true }
        : name === "i" || name === "em"
          ? { italic: true }
          : name === "span" || name === "font"
            ? styleFormat(tag.attrs)
            : null;
    if (fmt === null) return;
    if (!closing) formats.push({ name, ...fmt });
    else {
      // Close the innermost element of this name, not past the cell.
      for (let i = formats.length - 1; i >= 0; i--) {
        const f = formats[i]!;
        if (f.name === "td" || f.name === "th") break;
        if (f.name === name) {
          formats.splice(i, 1);
          break;
        }
      }
    }
  };

  // The tokenizer: text, tags, comments; raw elements skipped to their end.
  const lower = html.toLowerCase();
  // The cell being read (set by the tag handlers above).
  const open = (): { text: CellText } | null => cell;
  let i = 0;
  const n = html.length;
  while (i < n && !done) {
    const lt = html.indexOf("<", i);
    const textEnd = lt < 0 ? n : lt;
    if (textEnd > i && depth >= 1)
      open()?.text.addText(html.slice(i, textEnd), bold(), italic());
    if (lt < 0) break;
    i = lt;
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (html[i + 1] === "!" || html[i + 1] === "?") {
      const end = html.indexOf(">", i);
      i = end < 0 ? n : end + 1;
      continue;
    }
    const m = /^<(\/?)([A-Za-z][A-Za-z0-9:-]*)([^>]*)>?/.exec(html.slice(i, i + 4096));
    if (m === null) {
      // A "<" that starts no tag is text.
      if (depth >= 1) open()?.text.addText("<", bold(), italic());
      i++;
      continue;
    }
    const name = m[2]!.toLowerCase();
    let attrs = m[3] ?? "";
    let end = i + m[0].length;
    if (!m[0].endsWith(">")) {
      // A tag longer than looked at: on to its end.
      const close = html.indexOf(">", end);
      attrs += html.slice(end, close < 0 ? n : close);
      end = close < 0 ? n : close + 1;
    }
    i = end;
    const closing = m[1] === "/";
    if (!closing && RAW.has(name) && !attrs.trimEnd().endsWith("/")) {
      const close = lower.indexOf(`</${name}`, i);
      if (close < 0) break;
      const gt = html.indexOf(">", close);
      i = gt < 0 ? n : gt + 1;
      continue;
    }
    onTag({ name, closing, attrs });
  }
  closeCell();
  if (!found) return null;

  const rows: TabularCell[][] = grid.map((r) => {
    const out: TabularCell[] = [];
    for (let c = 0; c < r.length; c++) out.push(r[c] ?? []);
    return out;
  });
  // Rows a rowspan reaches past the last row, and rows without cells.
  const lastTaken = Math.max(-1, ...taken.keys());
  while (rows.length <= lastTaken) rows.push([]);
  if (rows.every((r) => r.length === 0)) return null;
  for (const [r, set] of taken)
    for (const c of set) if (rows[r]![c] === undefined) rows[r]![c] = [];
  padded(rows);
  const width = rows[0]?.length ?? 0;
  for (const r of rows) for (let c = 0; c < width; c++) r[c] ??= [];
  const truncated = limitRows(rows, maxCells) || tooMany;
  const kept = merges
    .filter((m) => m.row < rows.length)
    .map((m) => ({ ...m, rows: Math.min(m.rows, rows.length - m.row) }))
    .filter((m) => m.rows > 1 || m.cols > 1);
  return { cells: rows, merges: kept, truncated };
}

/**
 * What a paste from another program holds as a table: the HTML's table when
 * there is one, else text with tabs (cells copied from a spreadsheet); null
 * when neither (plain text, a picture).
 */
export function pastedTable(
  paste: { readonly text: string | null; readonly html: string | null },
  limits: TabularLimits = {},
): Tabular | null {
  if (paste.html !== null && /<table[\s>]/i.test(paste.html)) {
    const table = parseHtmlTable(paste.html, limits);
    if (table !== null) return table;
  }
  if (paste.text !== null && looksTabular(paste.text))
    return parseDelimited(paste.text, { ...limits, delimiter: "\t" });
  return null;
}
