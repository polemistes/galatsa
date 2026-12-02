// SPDX-License-Identifier: GPL-3.0-or-later

// The program's font files for exporters (`ExportContext.fonts`, since
// F2-03): read from the page's own `@font-face` rules, which load the fonts
// the program ships (`@galatsa/renderer/fonts.css`, docs/adr/0011), so that
// an exporter gets the same files the canvas draws with, wherever the build
// put them. Only WOFF2 files: the web edition keeps those for use without a
// network (docs/adr/0027), and every browser the program runs in reads them.
// See docs/adr/0035-html-export.md.

import type { FontFile, ProgramFonts } from "@galatsa/extension-api/editing";

/** What of a style sheet is read here (a document's `CSSStyleSheet`). */
interface SheetLike {
  readonly href: string | null;
  readonly cssRules: ArrayLike<RuleLike>;
}

/** What of a CSS rule is read here. */
interface RuleLike {
  /** A `@font-face` rule's descriptors. */
  readonly style?: { getPropertyValue(name: string): string };
  /** An `@import` rule's sheet. */
  readonly styleSheet?: SheetLike | null;
  /** A grouping rule's rules (`@media`, `@supports`, `@layer`). */
  readonly cssRules?: ArrayLike<RuleLike>;
  readonly cssText?: string;
}

/** A face as a `@font-face` rule describes it, with the file's address. */
export interface FontFaceSource {
  readonly family: string;
  readonly weight: string;
  readonly style: string;
  readonly unicodeRange?: string;
  readonly url: string;
}

/** CSS's font-weight as a number ("bold" is 700, "normal" 400). */
function weightOf(value: string): string {
  const v = value.trim();
  if (v === "" || v === "normal") return "400";
  if (v === "bold") return "700";
  return v;
}

/** The address of the WOFF2 file in a `src` descriptor, resolved, or null. */
export function woff2Url(src: string, base: string): string | null {
  for (const part of src.split(/,(?![^(]*\))/)) {
    const url = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/.exec(part);
    if (url === null) continue;
    const address = url[1] ?? url[2] ?? url[3] ?? "";
    const format = /format\(\s*["']?([^"')]+)["']?\s*\)/.exec(part)?.[1];
    if (
      format === "woff2" ||
      (format === undefined && /\.woff2(?:[?#]|$)/.test(address))
    ) {
      try {
        return new URL(address, base).href;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The faces of the `@font-face` rules in style sheets, through imports and groups. */
export function fontFaceSources(
  sheets: ArrayLike<SheetLike>,
  base: string,
): FontFaceSource[] {
  const out: FontFaceSource[] = [];
  const seen = new Set<SheetLike>();
  const visit = (rules: ArrayLike<RuleLike>, sheetBase: string): void => {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i]!;
      if (rule.styleSheet) visitSheet(rule.styleSheet, sheetBase);
      else if (rule.style && /^\s*@font-face/i.test(rule.cssText ?? "")) {
        const get = (name: string): string => rule.style!.getPropertyValue(name).trim();
        const url = woff2Url(get("src"), sheetBase);
        const family = get("font-family").replace(/^["']|["']$/g, "");
        if (url === null || family === "") continue;
        const range = get("unicode-range");
        out.push({
          family,
          weight: weightOf(get("font-weight")),
          style: get("font-style") === "italic" ? "italic" : "normal",
          ...(range !== "" ? { unicodeRange: range } : {}),
          url,
        });
      } else if (rule.cssRules) visit(rule.cssRules, sheetBase);
    }
  };
  const visitSheet = (sheet: SheetLike, parentBase: string): void => {
    if (seen.has(sheet)) return;
    seen.add(sheet);
    const sheetBase = sheet.href ?? parentBase;
    let rules: ArrayLike<RuleLike>;
    try {
      rules = sheet.cssRules;
    } catch {
      return; // A sheet of another origin: its rules cannot be read.
    }
    visit(rules, sheetBase);
  };
  for (let i = 0; i < sheets.length; i++) visitSheet(sheets[i]!, base);
  return out;
}

/** The fonts of a page, read from its style sheets when an exporter asks. */
export function pageFonts(
  doc: Pick<Document, "styleSheets" | "baseURI">,
  load: (url: string) => Promise<Uint8Array> = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The font file ${url} could not be read.`);
    return new Uint8Array(await response.arrayBuffer());
  },
): ProgramFonts {
  return {
    files() {
      const sources = fontFaceSources(
        doc.styleSheets as unknown as ArrayLike<SheetLike>,
        doc.baseURI,
      );
      const byUrl = new Map<string, FontFile>();
      for (const source of sources) {
        if (byUrl.has(source.url)) continue;
        byUrl.set(source.url, {
          family: source.family,
          weight: source.weight,
          style: source.style,
          ...(source.unicodeRange !== undefined
            ? { unicodeRange: source.unicodeRange }
            : {}),
          mediaType: "font/woff2",
          bytes: () => load(source.url),
        });
      }
      return Promise.resolve([...byUrl.values()]);
    },
  };
}
