// SPDX-License-Identifier: GPL-3.0-or-later

// Reading tables from elsewhere (docs/adr/0049-table-paste.md): CSV and TSV
// with a guessed separator, quotes and line breaks in fields, the bytes of a
// file in UTF-8 or Windows-1252, and HTML tables from LibreOffice Calc, Excel
// and pages, hostile ones too.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cellString,
  decodeEntities,
  decodeText,
  guessDelimiter,
  parseDelimited,
  parseHtmlTable,
  pastedTable,
  tabularStrings,
} from "./tabular.ts";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

/** What LibreOffice Calc wrote for the sheet in `fixtures/` (merged cells, æøå, a line break in a cell). */
const LIBREOFFICE = [
  ["Fylke", "Ærlig økning", ""],
  ["Østfold", "12,5", "linje 1\nlinje 2"],
  ["Åsane & <Bergen>", "3", '"sitat"; semikolon'],
  ["", "4", ""],
];

describe("text separated by tabs, semicolons or commas", () => {
  it("reads LibreOffice's CSV with semicolons, quotes and a line break in a field", () => {
    const text = fixture("libreoffice-semicolon.csv");
    expect(guessDelimiter(text)).toBe(";");
    const table = parseDelimited(text);
    expect(table.delimiter).toBe(";");
    expect(tabularStrings(table)).toEqual(LIBREOFFICE);
    expect(table.truncated).toBe(false);
  });

  it("reads LibreOffice's text with tabs (its clipboard's plain text)", () => {
    const table = parseDelimited(fixture("libreoffice.tsv"));
    expect(table.delimiter).toBe("\t");
    expect(tabularStrings(table)).toEqual(LIBREOFFICE);
  });

  it("guesses commas, and a decimal comma does not fool the semicolon", () => {
    expect(guessDelimiter("a,b,c\n1,2,3\n")).toBe(",");
    expect(guessDelimiter("navn;verdi\nx;1,5\ny;2,25\n")).toBe(";");
    expect(guessDelimiter("one column\nonly\n")).toBe(",");
  });

  it("takes the separator a first line sep= names, as Excel does", () => {
    const table = parseDelimited("sep=,\r\na;b,c\r\n");
    expect(table.delimiter).toBe(",");
    expect(tabularStrings(table)).toEqual([["a;b", "c"]]);
  });

  it("takes CRLF, CR and a missing final line break, and pads short rows", () => {
    expect(tabularStrings(parseDelimited("a,b\r\nc\rd,e,f"))).toEqual([
      ["a", "b", ""],
      ["c", "", ""],
      ["d", "e", "f"],
    ]);
  });

  it("keeps an unclosed quote's text and empty fields", () => {
    expect(tabularStrings(parseDelimited('a,"b\n,,', { delimiter: "," }))).toEqual([
      ["a", "b\n,,"],
    ]);
    expect(tabularStrings(parseDelimited(",\n,", { delimiter: "," }))).toEqual([
      ["", ""],
      ["", ""],
    ]);
  });

  it("stops at the limit of cells, and says so", () => {
    const big = Array.from({ length: 100_000 }, (_, i) => `${i};x;y`).join("\n");
    const started = performance.now();
    const table = parseDelimited(big, { maxCells: 3000 });
    expect(performance.now() - started).toBeLessThan(500);
    expect(table.cells.length).toBe(1000);
    expect(table.truncated).toBe(true);
    expect(parseDelimited("a;b\nc;d", { maxCells: 4 }).truncated).toBe(false);
  });
});

describe("the bytes of a file", () => {
  it("reads UTF-8 with and without its mark, UTF-16 with one, and Windows-1252", () => {
    const utf8 = new TextEncoder().encode("æøå;ÆØÅ");
    expect(decodeText(utf8)).toBe("æøå;ÆØÅ");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toBe("æøå;ÆØÅ");
    // "æøå;€" as Excel writes it in western Europe.
    expect(decodeText(new Uint8Array([0xe6, 0xf8, 0xe5, 0x3b, 0x80]))).toBe("æøå;€");
    const utf16 = new Uint8Array([0xff, 0xfe, 0xe6, 0x00, 0x3b, 0x00, 0x41, 0x00]);
    expect(decodeText(utf16)).toBe("æ;A");
  });
});

describe("HTML tables", () => {
  it("reads LibreOffice Calc's HTML: text, bold, line breaks and merged cells", () => {
    const table = parseHtmlTable(fixture("libreoffice-clipboard.html.txt"))!;
    expect(tabularStrings(table)).toEqual(LIBREOFFICE);
    expect(table.cells[0]![0]).toEqual([{ text: "Fylke", bold: true }]);
    expect(table.merges).toEqual([
      { row: 0, col: 1, rows: 1, cols: 2 },
      { row: 2, col: 0, rows: 2, cols: 1 },
    ]);
  });

  it("reads Excel's clipboard HTML (as Excel writes it, from memory)", () => {
    // From memory of Excel for Windows: a fragment between comments, classes
    // for the look, mso- styles, a line break in a cell as a <br> with a style.
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta name=Generator content="Microsoft Excel 15"><style><!--
.xl65 {font-weight:700;}
--></style></head><body link="#0563C1">
<table border=0 cellpadding=0 cellspacing=0 width=128 style='border-collapse:collapse;width:96pt'>
<!--StartFragment-->
 <col width=64 span=2 style='width:48pt'>
 <tr height=20 style='height:15.0pt'>
  <td height=20 class=xl65 width=64 style='height:15.0pt;width:48pt'>Navn</td>
  <td class=xl65 width=64 style='width:48pt'>Verdi</td>
 </tr>
 <tr height=40 style='height:30.0pt'>
  <td height=40 style='height:30.0pt'>Bodø<br style='mso-data-placement:same-cell;' />sentrum</td>
  <td align=right style='font-weight:700'>1&nbsp;234,5</td>
 </tr>
 <tr height=20 style='height:15.0pt'>
  <td colspan=2 height=20 style='height:15.0pt;mso-ignore:colspan'><span style='mso-spacerun:yes'>  </span>Sum</td>
 </tr>
<!--EndFragment-->
</table></body></html>`;
    const table = parseHtmlTable(html)!;
    expect(tabularStrings(table)).toEqual([
      ["Navn", "Verdi"],
      ["Bodø\nsentrum", "1 234,5"],
      ["Sum", ""],
    ]);
    expect(table.cells[1]![1]).toEqual([{ text: "1 234,5", bold: true }]);
    expect(table.merges).toEqual([{ row: 2, col: 0, rows: 1, cols: 2 }]);
  });

  it("reads a page's table: header cells bold, entities, a nested table as text", () => {
    const html = `<table><thead><tr><th>Å</th><th>B &amp; C</th></tr></thead>
      <tbody><tr><td><i>kursiv</i> og <b>fet</b></td><td>
        <table><tr><td>inne</td><td>i</td></tr></table></td></tr></tbody></table>
      <table><tr><td>den andre tabellen</td></tr></table>`;
    const table = parseHtmlTable(html)!;
    expect(tabularStrings(table)).toEqual([
      ["Å", "B & C"],
      ["kursiv og fet", "inne i"],
    ]);
    expect(table.cells[0]![0]).toEqual([{ text: "Å", bold: true }]);
    expect(table.cells[1]![0]).toEqual([
      { text: "kursiv", italic: true },
      { text: " og " },
      { text: "fet", bold: true },
    ]);
  });

  it("places cells around rowspans, and pads rows a rowspan reaches past the end", () => {
    const html =
      "<table><tr><td rowspan=3>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>";
    const table = parseHtmlTable(html)!;
    expect(tabularStrings(table)).toEqual([
      ["a", "b", ""],
      ["", "c", "d"],
      ["", "", ""],
    ]);
    expect(table.merges).toEqual([{ row: 0, col: 0, rows: 3, cols: 1 }]);
  });

  it("gives null without a table or without cells", () => {
    expect(parseHtmlTable("<p>no table</p>")).toBeNull();
    expect(parseHtmlTable("<table></table>")).toBeNull();
  });

  it("hostile HTML gives text and nothing else", () => {
    const html = `<table><tr>
      <td onclick="alert(1)"><script>alert("x")</script><img src=x onerror="alert(2)">safe</td>
      <td><style>td{color:red}</style><a href="javascript:alert(3)">link</a></td>
      <td><svg><script>alert(4)</script><text>no</text></svg>&lt;script&gt;</td>
      <td><!-- <td>hidden</td> --><iframe src="https://example.com">x</iframe>end</td>
      <td><textarea></td><td>inside</textarea>after</td>
    </tr></table>`;
    const table = parseHtmlTable(html)!;
    expect(tabularStrings(table)).toEqual([["safe", "link", "<script>", "end", "after"]]);
    for (const row of table.cells)
      for (const cell of row)
        for (const run of cell)
          expect(
            Object.keys(run).every((k) => ["text", "bold", "italic"].includes(k)),
          ).toBe(true);
  });

  it("does not take long over a huge or broken HTML text", () => {
    const rows = Array.from(
      { length: 50_000 },
      (_, i) => `<tr><td>${i}</td><td>x</td></tr>`,
    );
    const started = performance.now();
    const table = parseHtmlTable(`<table>${rows.join("")}</table>`, { maxCells: 3000 })!;
    expect(table.cells.length).toBe(1500);
    expect(table.truncated).toBe(true);
    expect(parseHtmlTable("<table><tr><td>" + "<".repeat(100_000))).not.toBeNull();
    expect(parseHtmlTable("<table" + " a".repeat(100_000))).toBeNull();
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("decodes character references", () => {
    expect(decodeEntities("&aring;&#248;&#xE6;&nbsp;&bogus;&#0;")).toBe("åøæ &bogus;�");
  });
});

describe("what a paste holds", () => {
  it("prefers the HTML's table, then text with tabs, and takes neither from plain text", () => {
    const html = "<table><tr><td>a</td><td>b</td></tr></table>";
    expect(tabularStrings(pastedTable({ html, text: "x\ty" })!)).toEqual([["a", "b"]]);
    expect(tabularStrings(pastedTable({ html: "<b>no</b>", text: "x\ty" })!)).toEqual([
      ["x", "y"],
    ]);
    expect(pastedTable({ html: null, text: "just text\nlines" })).toBeNull();
    expect(cellString(pastedTable({ html: null, text: "a\tb\n" })!.cells[0]![1]!)).toBe(
      "b",
    );
  });
});
