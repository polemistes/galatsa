// SPDX-License-Identifier: GPL-3.0-or-later

// The tables of a PowerPoint file (docs/adr/0056; ECMA-376 part 1, 21.1.3):
// a graphic frame holding a:tbl, with its columns' widths, its rows' least
// heights, its cells' text, fills and alignment, and its merged cells. How a
// cell looks comes from the table's style (ppt/tableStyles.xml, by id: its
// whole table, banded rows and columns, and first and last rows and columns,
// as the table turns them on), and over that from the cell's own properties.
//
// PowerPoint's default style, "Medium Style 2 - Accent 1", is not always
// written into the file. It is built in here, as LibreOffice has it
// (oox/source/drawingml/table/predefined-table-styles.cxx).

import { parseXml, type XmlElement } from "@galatsa/extension-svg/xml";
import { attr, boolAttr, child, children, intAttr, local } from "./package.ts";
import { readFill, readLine, readStyleRef, type StyleLoss } from "./style.ts";
import {
  readParagraphs,
  type LevelStyle,
  type ListStyle,
  type TextParagraph,
} from "./text.ts";
import type { ColorContext } from "./theme.ts";

export interface TableCell {
  readonly paragraphs: readonly TextParagraph[];
  /** "#rrggbb" (or with alpha), or null for none. */
  readonly fill: string | null;
  /** "t", "ctr" or "b". */
  readonly anchor: string;
}

export interface TableBorder {
  readonly color: string;
  /** EMU. */
  readonly width: number;
}

export interface ReadTable {
  /** The columns' widths, in EMU. */
  readonly cols: readonly number[];
  /** The rows' heights, in EMU. */
  readonly rows: readonly number[];
  /** Row by row, a cell for every column; the cells a merge covers are empty. */
  readonly cells: readonly (readonly TableCell[])[];
  readonly merges: readonly { row: number; col: number; rows: number; cols: number }[];
  /** The border most cells have, or null where most have none. */
  readonly border: TableBorder | null;
  /** The table's borders were of several looks. */
  readonly mixedBorders: boolean;
  /** The table names a style the file does not have. */
  readonly missingStyle: boolean;
}

/** The id of PowerPoint's default table style, Medium Style 2 - Accent 1. */
export const DEFAULT_TABLE_STYLE = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";

const SOLID = (color: string, tint?: number) =>
  `<a:solidFill><a:schemeClr val="${color}">${tint === undefined ? "" : `<a:tint val="${tint}"/>`}</a:schemeClr></a:solidFill>`;
const LINE = (w: number) => `<a:ln w="${w}">${SOLID("lt1")}</a:ln>`;
const EDGE_PART = (accent: string) =>
  `<a:tcTxStyle><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:tcBdr/><a:fill>${SOLID(accent)}</a:fill></a:tcStyle>`;

/** Medium Style 2 in one accent, as LibreOffice's predefined styles have it. */
function mediumStyle2(id: string, accent: string): string {
  const borders = ["left", "right", "top", "bottom", "insideH", "insideV"]
    .map((side) => `<a:${side}>${LINE(12700)}</a:${side}>`)
    .join("");
  return `<a:tblStyle xmlns:a="a" styleId="${id}">
<a:wholeTbl><a:tcTxStyle><a:schemeClr val="dk1"/></a:tcTxStyle><a:tcStyle><a:tcBdr>${borders}</a:tcBdr><a:fill>${SOLID(accent, 20000)}</a:fill></a:tcStyle></a:wholeTbl>
<a:band1H><a:tcStyle><a:tcBdr/><a:fill>${SOLID(accent, 40000)}</a:fill></a:tcStyle></a:band1H>
<a:band1V><a:tcStyle><a:tcBdr/><a:fill>${SOLID(accent, 40000)}</a:fill></a:tcStyle></a:band1V>
<a:lastCol>${EDGE_PART(accent)}</a:lastCol>
<a:firstCol>${EDGE_PART(accent)}</a:firstCol>
<a:lastRow><a:tcTxStyle><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:tcBdr><a:top>${LINE(12700)}</a:top></a:tcBdr><a:fill>${SOLID(accent)}</a:fill></a:tcStyle></a:lastRow>
<a:firstRow><a:tcTxStyle><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:tcBdr><a:bottom>${LINE(12700)}</a:bottom></a:tcBdr><a:fill>${SOLID(accent)}</a:fill></a:tcStyle></a:firstRow>
</a:tblStyle>`;
}

let builtIn: XmlElement | null | undefined;

/** The built-in default style. */
function defaultStyle(): XmlElement | null {
  if (builtIn === undefined)
    builtIn = parseXml(mediumStyle2(DEFAULT_TABLE_STYLE, "accent1")).root;
  return builtIn;
}

/** The style of a table, by its id, from the file's table styles or the built-in default. */
export function findTableStyle(
  styles: XmlElement | null,
  id: string | undefined,
): { style: XmlElement | null; missing: boolean } {
  const wanted = id ?? attr(styles, "def");
  if (wanted === undefined) return { style: null, missing: false };
  for (const style of styles === null ? [] : children(styles, "tblStyle"))
    if (attr(style, "styleId") === wanted) return { style, missing: false };
  if (wanted === DEFAULT_TABLE_STYLE) return { style: defaultStyle(), missing: false };
  return { style: null, missing: id !== undefined };
}

type Side = "left" | "right" | "top" | "bottom";

/** What one part of a table style sets for a cell. */
interface PartLook {
  text: LevelStyle;
  fill?: string | null;
  borders: Partial<Record<Side, TableBorder | null>>;
}

/** A border line of a style or a cell: its look, or null where it draws none. */
function border(
  line: XmlElement | null,
  colors: ColorContext,
  lose: (l: StyleLoss) => void,
): TableBorder | null | undefined {
  if (line === null) return undefined;
  const ln =
    local(line) === "ln" || local(line).startsWith("ln") ? line : child(line, "ln");
  if (ln === null) {
    const ref = readStyleRef(child(line, "lnRef"), colors);
    if (ref === null) return undefined;
    const read = readLine(null, ref, colors, lose);
    return read.color === null ? null : { color: read.color, width: read.width };
  }
  const read = readLine(ln, null, colors, lose);
  return read.color === null || read.width <= 0
    ? null
    : { color: read.color, width: read.width };
}

/**
 * The look of one part of a style for a cell at the table's edges: its side
 * borders, and the inside ones where the cell is not at that edge.
 */
function partLook(
  part: XmlElement | null,
  edges: Record<Side, boolean>,
  colors: ColorContext,
  lose: (l: StyleLoss) => void,
): PartLook | null {
  if (part === null) return null;
  const txt = child(part, "tcTxStyle");
  const text: { -readonly [K in keyof LevelStyle]: LevelStyle[K] } = {};
  if (txt !== null) {
    const b = attr(txt, "b");
    const i = attr(txt, "i");
    if (b === "on" || b === "off") text.bold = b === "on";
    if (i === "on" || i === "off") text.italic = i === "on";
    const color = children(txt).find(
      (c) => local(c) !== "fontRef" && local(c) !== "font",
    );
    const fontRefColor = children(child(txt, "fontRef") ?? txt)[0];
    const chosen = color ?? (child(txt, "fontRef") !== null ? fontRefColor : undefined);
    if (chosen !== undefined) text.color = chosen;
  }
  const style = child(part, "tcStyle");
  const look: PartLook = { text, borders: {} };
  const fillHolder = child(style, "fill");
  if (fillHolder !== null) {
    const read = readFill(fillHolder, colors, lose);
    if (read.fill !== undefined)
      look.fill =
        read.fill === null
          ? null
          : typeof read.fill === "string"
            ? read.fill
            : read.fill.from;
  } else {
    const ref = readStyleRef(child(style, "fillRef"), colors);
    if (ref !== null) look.fill = ref.color ?? null;
  }
  const bdr = child(style, "tcBdr");
  const sides: [Side, string, string][] = [
    ["left", "left", "insideV"],
    ["right", "right", "insideV"],
    ["top", "top", "insideH"],
    ["bottom", "bottom", "insideH"],
  ];
  for (const [side, outer, inner] of sides) {
    const line = border(child(bdr, edges[side] ? outer : inner), colors, lose);
    if (line !== undefined) look.borders[side] = line;
  }
  return look;
}

const NO_LEVELS = (layer: LevelStyle): ListStyle =>
  Array.from({ length: 9 }, () => layer);

/** Reads a table (a:tbl) with the file's table styles. */
export function readTable(
  tbl: XmlElement,
  styles: XmlElement | null,
  inherited: ListStyle,
  colors: ColorContext,
  lose: (l: StyleLoss) => void,
): ReadTable | null {
  const grid = child(tbl, "tblGrid");
  const cols = (grid === null ? [] : children(grid, "gridCol")).map((c) =>
    Math.max(0, intAttr(c, "w") ?? 0),
  );
  const trs = children(tbl, "tr");
  if (cols.length === 0 || trs.length === 0) return null;
  const props = child(tbl, "tblPr");
  const on = (name: string) => boolAttr(props, name) === true;
  const id = child(props, "tableStyleId");
  const found = findTableStyle(
    styles,
    id === null ? undefined : id.children.join("").trim() || undefined,
  );
  const style = found.style;
  const firstRow = on("firstRow");
  const lastRow = on("lastRow");
  const firstCol = on("firstCol");
  const lastCol = on("lastCol");
  const bandRow = on("bandRow");
  const bandCol = on("bandCol");
  const tableFill = readFill(props, colors, lose).fill;

  const rowCount = trs.length;
  const colCount = cols.length;
  const rows: number[] = [];
  const cells: TableCell[][] = [];
  const merges: { row: number; col: number; rows: number; cols: number }[] = [];
  const borderCounts = new Map<string, { border: TableBorder | null; n: number }>();
  const count = (b: TableBorder | null) => {
    const key = b === null ? "none" : `${b.color}/${b.width}`;
    const known = borderCounts.get(key);
    if (known !== undefined) known.n++;
    else borderCounts.set(key, { border: b, n: 1 });
  };

  trs.forEach((tr, r) => {
    rows.push(Math.max(0, intAttr(tr, "h") ?? 0));
    const row: TableCell[] = [];
    const tcs = children(tr, "tc");
    for (let c = 0; c < colCount; c++) {
      const tc = tcs[c];
      const edges = {
        left: c === 0,
        right: c === colCount - 1,
        top: r === 0,
        bottom: r === rowCount - 1,
      };
      // The style's parts that apply to this cell, weakest first.
      const parts: string[] = ["wholeTbl"];
      const bodyRow = r - (firstRow ? 1 : 0);
      const bodyCol = c - (firstCol ? 1 : 0);
      if (bandCol && bodyCol >= 0) parts.push(bodyCol % 2 === 0 ? "band1V" : "band2V");
      if (bandRow && bodyRow >= 0) parts.push(bodyRow % 2 === 0 ? "band1H" : "band2H");
      if (firstCol && c === 0) parts.push("firstCol");
      if (lastCol && c === colCount - 1) parts.push("lastCol");
      if (lastRow && r === rowCount - 1) parts.push("lastRow");
      if (firstRow && r === 0) parts.push("firstRow");
      const text: { -readonly [K in keyof LevelStyle]: LevelStyle[K] } = {};
      let fill: string | null =
        tableFill == null
          ? null
          : typeof tableFill === "string"
            ? tableFill
            : tableFill.from;
      const borders: Partial<Record<Side, TableBorder | null>> = {};
      for (const name of parts) {
        const look = partLook(child(style, name), edges, colors, lose);
        if (look === null) continue;
        Object.assign(text, look.text);
        if (look.fill !== undefined) fill = look.fill;
        Object.assign(borders, look.borders);
      }
      const tcPr = child(tc, "tcPr");
      const own = readFill(tcPr, colors, lose).fill;
      if (own !== undefined)
        fill = own === null ? null : typeof own === "string" ? own : own.from;
      for (const [side, name] of [
        ["left", "lnL"],
        ["right", "lnR"],
        ["top", "lnT"],
        ["bottom", "lnB"],
      ] as const) {
        const line = border(child(tcPr, name), colors, lose);
        if (line !== undefined) borders[side] = line;
      }
      for (const side of ["left", "right", "top", "bottom"] as const)
        count(borders[side] ?? null);
      const covered = boolAttr(tc, "hMerge") === true || boolAttr(tc, "vMerge") === true;
      const span = Math.max(1, intAttr(tc, "gridSpan") ?? 1);
      const down = Math.max(1, intAttr(tc, "rowSpan") ?? 1);
      if (!covered && (span > 1 || down > 1))
        merges.push({
          row: r,
          col: c,
          rows: Math.min(down, rowCount - r),
          cols: Math.min(span, colCount - c),
        });
      const body = child(tc, "txBody");
      row.push({
        paragraphs:
          covered || body === null
            ? []
            : readParagraphs(body, [NO_LEVELS(text), inherited], 1, {
                colors,
                varied: () => lose("variants"),
              }),
        fill,
        anchor: attr(tcPr, "anchor") ?? "t",
      });
    }
    cells.push(row);
  });

  // The border most cell sides have stands for the table's.
  const ranked = [...borderCounts.values()].sort((a, b) => b.n - a.n);
  const visible = ranked.filter((b) => b.border !== null);
  return {
    cols,
    rows,
    cells,
    merges,
    border: ranked[0]?.border ?? null,
    mixedBorders: visible.length > 1,
    missingStyle: found.missing,
  };
}
