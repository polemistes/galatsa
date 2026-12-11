// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0
// i18n-ignore-file: styles and element structure for laying text out; no text users read.

// The browser's text layout (docs/adr/0011-text.md): rich text is laid out in
// a hidden element at REFERENCE_SIZE (`domScale`), and the lines, their baselines and where
// each run starts on a line are read back with ranges. The in-place editing
// element (text-edit.ts) is built by the same function with the same styles
// and scaled to the screen, so the browser breaks its lines exactly where the
// canvas does: one layout for drawing and editing (docs/adr/0004).
//
// The browser gives Unicode line breaking, grapheme clusters and the bundled
// fonts' real metrics without a layout library. Lines are found by a binary
// search over grapheme clusters (a line ends where the next cluster's box is a
// line lower), so laying out a paragraph reads a few rectangles per line.

import type { TextContent, TextStyle } from "@galatsa/extension-api";
import { cssFamily, type FontFamilies, type FontWaiter } from "./fonts.ts";
import {
  fontPrefix,
  fragmentRanges,
  hasSizedRuns,
  lineSize,
  lineText,
  LIST_GAP_EM,
  LIST_INDENT_EM,
  paragraphStyle,
  paragraphText,
  parseRichText,
  runSize,
  type Paragraph,
  type RichText,
} from "./rich-text.ts";
import {
  lineHeightOf,
  REFERENCE_SIZE,
  RichTextLayout,
  type LayoutFragment,
  type Line,
} from "./text.ts";

/** Class of an editing element's root (its list markers are styled by it). */
export const EDIT_CLASS = "galatsa-text-edit";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The largest font size a browser is trusted to draw at, in CSS pixels:
 * Firefox draws text no larger than 2000 pixels, however large its font
 * size (measured, 2026-12-11), while its layout keeps the size it was given.
 */
const LARGEST_DOM_SIZE = 2000;

/**
 * CSS pixels per unit of the text's own size, for the hidden layout element
 * and the editing element alike: REFERENCE_SIZE pixels to the em of the
 * text's style, less where a paragraph or characters larger than twice that
 * (docs/adr/next-character-sizes.md) would pass LARGEST_DOM_SIZE.
 */
export function domScale(rich: RichText, style: TextStyle): number {
  let largest = style.fontSize;
  for (const paragraph of rich.paragraphs) {
    const ps = paragraphStyle(style, paragraph);
    largest = Math.max(largest, ps.fontSize);
    for (const run of paragraph.runs)
      largest = Math.max(largest, runSize(ps.fontSize, run));
  }
  return Math.min(REFERENCE_SIZE / style.fontSize, LARGEST_DOM_SIZE / largest);
}

/**
 * Styles a text root for a style and a box width. Everything that affects
 * layout is set explicitly, so page styles cannot change it, and the hidden
 * layout element and the editing element get the same.
 */
/** A colour shown as it is. */
function plainColor(color: string): string {
  return color;
}

export function styleTextRoot(
  root: HTMLElement,
  style: TextStyle,
  width: number,
  /** CSS pixels per unit of size (`domScale`). */
  px: number,
  families: FontFamilies,
  /** The colour to show for a colour of the text: a colour of the palette looked up (docs/adr/0059). */
  color: (color: string) => string = plainColor,
): void {
  const lh = lineHeightOf(style) * px;
  const s = root.style;
  s.cssText = "all: initial";
  Object.assign(s, {
    display: "block",
    position: "absolute",
    left: "0",
    top: "0",
    boxSizing: "content-box",
    width: `${width * px}px`,
    margin: "0",
    padding: "0",
    border: "0",
    fontFamily: cssFamily(families, style.fontFamily),
    fontSize: `${style.fontSize * px}px`,
    fontWeight: style.bold ? "700" : "400",
    fontStyle: style.italic ? "italic" : "normal",
    lineHeight: `${lh}px`,
    color: color(style.color),
    textAlign: style.align,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    wordBreak: "normal",
    lineBreak: "auto",
    hyphens: "manual",
    fontKerning: "normal",
    fontVariantLigatures: "normal",
    fontSynthesis: "weight style",
    letterSpacing: "normal",
    wordSpacing: "normal",
    textTransform: "none",
    textIndent: "0",
    direction: "ltr",
    tabSize: "4",
    transformOrigin: "0 0",
  });
  s.setProperty("-webkit-text-size-adjust", "none");
  s.setProperty("text-size-adjust", "none");
}

/**
 * Styles a paragraph's block in its own style (docs/adr/0057), relative to
 * the root's: its family, size, line height, weight, slant, colour and
 * alignment. A paragraph in the text's style takes them from the root.
 */
function styleParagraph(
  block: HTMLElement,
  ps: TextStyle,
  k: number,
  families: FontFamilies,
  color: (color: string) => string,
): void {
  Object.assign(block.style, {
    fontFamily: cssFamily(families, ps.fontFamily),
    fontSize: `${ps.fontSize * k}px`,
    lineHeight: `${lineHeightOf(ps) * k}px`,
    fontWeight: ps.bold ? "700" : "400",
    fontStyle: ps.italic ? "italic" : "normal",
    color: color(ps.color),
    textAlign: ps.align,
  });
}

/**
 * Fills `root` with the paragraphs of `rich`: a block per paragraph, a span
 * per run, a line break in an empty paragraph. A paragraph of its own style
 * is styled as it says. List paragraphs are indented, and carry their marker
 * in `data-marker` (the editing element shows it; the canvas draws its
 * own). With `baselines`, each paragraph starts with an empty inline block
 * whose bottom is the first line's baseline.
 */
export function fillTextRoot(
  root: HTMLElement,
  rich: RichText,
  style: TextStyle,
  /** As for `styleTextRoot`. */
  px: number,
  baselines: boolean,
  families: FontFamilies,
  /** As for `styleTextRoot`. */
  color: (color: string) => string = plainColor,
): void {
  const doc = root.ownerDocument;
  root.replaceChildren();
  for (const paragraph of rich.paragraphs) {
    const ps = paragraphStyle(style, paragraph);
    const block = doc.createElement("div");
    block.style.cssText = "display: block; margin: 0; padding: 0; position: relative";
    if (ps !== style) styleParagraph(block, ps, px, families, color);
    // Characters with a size of their own (docs/adr/next-character-sizes.md):
    // each run has its size and a line height in proportion, and the block
    // none, with the font of its smallest run, so that a line is as tall as
    // its largest characters need and no taller.
    const sized = hasSizedRuns(paragraph);
    const ref = ps.fontSize * px;
    const lineRatio = lineHeightOf(ps) / ps.fontSize;
    if (sized) {
      let smallest = Infinity;
      for (const run of paragraph.runs) smallest = Math.min(smallest, runSize(ref, run));
      block.style.fontSize = `${smallest}px`;
      block.style.lineHeight = "0";
      block.dataset["sized"] = "";
      block.style.setProperty("--galatsa-marker-size", `${ref}px`);
      block.style.setProperty("--galatsa-marker-line", `${ref * lineRatio}px`);
    }
    if (paragraph.list !== null) {
      // In em of the paragraph's own size: the root's is the text's.
      block.style.paddingLeft = sized
        ? `${LIST_INDENT_EM * ref}px`
        : `${LIST_INDENT_EM}em`;
      block.dataset["marker"] = paragraph.marker ?? "";
    }
    if (baselines) {
      const probe = doc.createElement("span");
      probe.style.cssText =
        "display: inline-block; width: 0; height: 0; margin: 0; padding: 0; vertical-align: baseline";
      probe.dataset["probe"] = "";
      block.append(probe);
    }
    for (const run of paragraph.runs) {
      const span = doc.createElement("span");
      const prefix = fontPrefix(ps, run);
      span.style.fontWeight = prefix.includes("700") ? "700" : "400";
      span.style.fontStyle = prefix.startsWith("italic") ? "italic" : "normal";
      if (run.color !== null) span.style.color = color(run.color);
      if (run.underline) span.style.textDecoration = "underline";
      if (sized) {
        const size = runSize(ref, run);
        span.style.fontSize = `${size}px`;
        span.style.lineHeight = `${size * lineRatio}px`;
      }
      // A tab is shown as a space: the canvas draws it as one (fillText), and
      // the browser would widen it to a tab stop.
      span.textContent = run.text.replace(/\t/g, " ");
      block.append(span);
    }
    if (paragraph.length === 0) block.append(doc.createElement("br"));
    root.append(block);
  }
}

/** The stylesheet of editing elements: list markers in the indent. */
export function ensureEditStyles(doc: Document): void {
  if (doc.getElementById("galatsa-text-edit-styles") !== null) return;
  const sheet = doc.createElement("style");
  sheet.id = "galatsa-text-edit-styles";
  const width = LIST_INDENT_EM - LIST_GAP_EM;
  sheet.textContent =
    `.${EDIT_CLASS} > div[data-marker]::before { content: attr(data-marker); ` +
    `position: absolute; left: 0; width: ${width}em; text-align: right; ` +
    `font-weight: inherit; font-style: inherit; white-space: pre; }` +
    // A paragraph with characters of their own size has no font size and
    // line height of its own: its marker has the paragraph's.
    `.${EDIT_CLASS} > div[data-sized][data-marker]::before { ` +
    `font-size: var(--galatsa-marker-size); line-height: var(--galatsa-marker-line); }`;
  (doc.head ?? doc.documentElement).append(sheet);
}

/** The fonts a text needs, as CSS font strings at the reference size. */
export function fontsOf(
  rich: RichText,
  style: TextStyle,
  families: FontFamilies,
): string[] {
  const fonts = new Set<string>([
    `${fontPrefix(style)}${REFERENCE_SIZE}px ${cssFamily(families, style.fontFamily)}`,
  ]);
  for (const p of rich.paragraphs) {
    const ps = paragraphStyle(style, p);
    const family = cssFamily(families, ps.fontFamily);
    fonts.add(`${fontPrefix(ps)}${REFERENCE_SIZE}px ${family}`);
    for (const run of p.runs)
      fonts.add(`${fontPrefix(ps, run)}${REFERENCE_SIZE}px ${family}`);
  }
  return [...fonts];
}

interface Cluster {
  /** The text node and the cluster's place in it. */
  readonly node: Text;
  readonly start: number;
  readonly end: number;
  readonly run: number;
  readonly text: string;
  /** Index of its first character in the content. */
  readonly index: number;
}

/** The clusters of a paragraph block, run by run (a cluster never spans runs). */
function clustersOf(block: HTMLElement, paragraph: Paragraph): Cluster[] {
  const out: Cluster[] = [];
  const spans = [...block.children].filter(
    (el): el is HTMLElement =>
      el.tagName === "SPAN" && (el as HTMLElement).dataset["probe"] === undefined,
  );
  let offset = paragraph.start;
  paragraph.runs.forEach((run, r) => {
    const node = spans[r]?.firstChild;
    const at = offset;
    offset += run.text.length;
    if (!(node instanceof Text)) return;
    for (const { segment, index } of graphemes.segment(run.text))
      out.push({
        node,
        start: index,
        end: index + segment.length,
        run: r,
        text: segment,
        index: at + index,
      });
  });
  return out;
}

/** Lays text out in the browser. One per document; reuses its hidden element. */
export class DomTextEngine {
  readonly #doc: Document;
  readonly #families: FontFamilies;
  readonly #fonts: FontWaiter;
  #host: HTMLElement | null = null;
  #root: HTMLElement | null = null;
  readonly #range: Range;

  constructor(doc: Document, families: FontFamilies, fonts: FontWaiter) {
    this.#doc = doc;
    this.#families = families;
    this.#fonts = fonts;
    this.#range = doc.createRange();
  }

  #element(): HTMLElement {
    if (this.#root !== null && this.#root.isConnected) return this.#root;
    const doc = this.#doc;
    const host = doc.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText =
      "all: initial; position: fixed; left: 0; top: 0; width: 0; height: 0; " +
      "overflow: hidden; visibility: hidden; pointer-events: none; z-index: -1";
    const root = doc.createElement("div");
    host.append(root);
    (doc.body ?? doc.documentElement).append(host);
    this.#host = host;
    this.#root = root;
    return root;
  }

  layout(content: TextContent, style: TextStyle, width: number): RichTextLayout {
    const rich = parseRichText(content);
    let all = "";
    for (const p of rich.paragraphs) all += paragraphText(p);
    const ready = this.#fonts.ready(
      fontsOf(rich, style, this.#families),
      all.slice(0, 4096) || " ",
    );
    const root = this.#element();
    const px = domScale(rich, style);
    styleTextRoot(root, style, width, px, this.#families);
    fillTextRoot(root, rich, style, px, true, this.#families);
    const scale = 1 / px;
    const origin = root.getBoundingClientRect();
    const range = this.#range;
    const rectOf = (c: Cluster): DOMRect => {
      range.setStart(c.node, c.start);
      range.setEnd(c.node, c.end);
      return range.getBoundingClientRect();
    };
    const lines: Line[] = [];
    const blocks = [...root.children] as HTMLElement[];
    rich.paragraphs.forEach((paragraph, p) => {
      if (hasSizedRuns(paragraph)) {
        lines.push(
          ...this.#sizedLines(paragraph, blocks[p]!, style, origin, px, rectOf, ready),
        );
        return;
      }
      // The paragraph's own style (docs/adr/0057); sizes here are the
      // root's CSS pixels, `ref` per em of the paragraph.
      const ps = paragraphStyle(style, paragraph);
      const family = cssFamily(this.#families, ps.fontFamily);
      const ref = ps.fontSize * px;
      const lh = lineHeightOf(ps) * px;
      const lineColor = ps === style ? null : ps.color;
      const block = blocks[p]!;
      const box = block.getBoundingClientRect();
      const probe = block.querySelector<HTMLElement>("[data-probe]");
      const baseline0 =
        (probe?.getBoundingClientRect().bottom ?? box.top + lh * 0.8) - origin.top;
      const clusters = clustersOf(block, paragraph);
      // Line starts, by binary search on the clusters' tops.
      const tops: number[] = [];
      const starts: number[] = [];
      let at = 0;
      while (at < clusters.length) {
        const top = rectOf(clusters[at]!).top;
        starts.push(at);
        tops.push(top);
        let lo = at + 1;
        let hi = clusters.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (rectOf(clusters[mid]!).top < top + lh / 2) lo = mid + 1;
          else hi = mid;
        }
        at = lo;
      }
      if (starts.length === 0) {
        starts.push(0);
        tops.push(box.top);
      }
      // Lines are lh apart when the block is as tall as its lines; otherwise
      // (a fallback font made a line taller) follow the clusters' tops.
      const uniform = Math.abs(box.height - starts.length * lh) < 0.5;
      const indent = paragraph.list !== null ? LIST_INDENT_EM * ref : 0;
      // The cluster that holds a character, for measuring a fragment's ends.
      const clusterAt = (index: number): Cluster => {
        let lo = 0;
        let hi = clusters.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (clusters[mid]!.index <= index) lo = mid;
          else hi = mid - 1;
        }
        return clusters[lo]!;
      };
      const end = paragraph.start + paragraph.length;
      starts.forEach((first, k) => {
        const start = clusters[first]?.index ?? paragraph.start;
        const next = starts[k + 1];
        const stop = next === undefined ? end : clusters[next]!.index;
        const offset = uniform ? k * lh : tops[k]! - tops[0]!;
        const top = box.top - origin.top + offset;
        const fragments: LayoutFragment[] = [];
        let left = Infinity;
        let right = -Infinity;
        // Drawn from its first visible character to its last: spaces around
        // it are not drawn, and are not measured, so the first glyph stands
        // exactly where the browser put it.
        for (const range of fragmentRanges(paragraph, start, stop)) {
          const x0 = rectOf(clusterAt(range.from)).left - origin.left;
          const x1 = rectOf(clusterAt(range.to - 1)).right - origin.left;
          const runStyle = paragraph.runs[range.run]!;
          fragments.push({
            text: range.text,
            x: x0 * scale,
            width: (x1 - x0) * scale,
            prefix: fontPrefix(ps, runStyle),
            family,
            fontSize: ps.fontSize,
            color: runStyle.color,
            underline: runStyle.underline,
            link: runStyle.link,
          });
          left = Math.min(left, x0);
          right = Math.max(right, x1);
        }
        const text = lineText(paragraph, start, stop);
        if (!(right > left)) left = right = indent;
        const marker =
          k === 0 && paragraph.marker !== null
            ? this.#marker(paragraph.marker, ps, family, scale, ref)
            : null;
        lines.push({
          start,
          top: top * scale,
          height: lh * scale,
          baseline: (baseline0 + offset) * scale,
          x: left * scale,
          width: (right - left) * scale,
          fragments,
          marker,
          text,
          fontSize: ps.fontSize,
          color: lineColor,
        });
      });
    });
    const height = root.getBoundingClientRect().height * scale;
    root.replaceChildren();
    return new RichTextLayout({
      lines,
      width,
      height,
      fontSize: style.fontSize,
      color: style.color,
      provisional: !ready,
    });
  }

  /**
   * A list marker, right-aligned in the indent, measured in the browser too:
   * in its paragraph's style, `ref` reference pixels to the em.
   */
  #marker(
    text: string,
    style: TextStyle,
    family: string,
    scale: number,
    ref: number,
  ): LayoutFragment {
    const doc = this.#doc;
    const span = doc.createElement("span");
    const prefix = fontPrefix(style);
    span.style.cssText = `all: initial; position: absolute; white-space: pre; font: ${prefix}${ref}px ${family}`;
    span.textContent = text;
    this.#host!.append(span);
    const width = span.getBoundingClientRect().width;
    span.remove();
    const right = (LIST_INDENT_EM - LIST_GAP_EM) * ref;
    return {
      text,
      x: (right - width) * scale,
      width: width * scale,
      prefix,
      family,
      fontSize: style.fontSize,
      color: null,
      underline: false,
      link: null,
    };
  }

  /** The ascent of each font, per pixel of its size (`#ascent`). */
  readonly #ascents = new Map<string, number>();

  /**
   * How far above its baseline the text of a font begins, per pixel of
   * its size, as the browser's ranges give a character's box: measured once
   * per font, at the reference size, and kept once its fonts have loaded.
   */
  #ascent(font: string, ready: boolean): number {
    const known = this.#ascents.get(font);
    if (known !== undefined) return known;
    const doc = this.#doc;
    const box = doc.createElement("div");
    box.style.cssText = `all: initial; position: absolute; white-space: pre; line-height: normal; font: ${font}`;
    const probe = doc.createElement("span");
    probe.style.cssText =
      "display: inline-block; width: 0; height: 0; margin: 0; padding: 0; vertical-align: baseline";
    const text = doc.createTextNode("x");
    box.append(probe, text);
    this.#host!.append(box);
    const range = this.#range;
    range.setStart(text, 0);
    range.setEnd(text, 1);
    const ratio =
      (probe.getBoundingClientRect().bottom - range.getBoundingClientRect().top) /
      REFERENCE_SIZE;
    box.remove();
    const out = Number.isFinite(ratio) && ratio > 0 ? ratio : 0.8;
    if (ready) this.#ascents.set(font, out);
    return out;
  }

  /**
   * The lines of a paragraph whose characters have sizes of their own
   * (docs/adr/next-character-sizes.md). Each line is as tall as its largest
   * characters need (the line height in proportion to their size), so lines
   * are not evenly spaced: a line ends where the next character's baseline
   * (its box's top and its font's ascent) is lower, and the lines follow
   * each other, each with its baseline as far down as its largest
   * characters reach. Where the block is not as tall as that (a fallback
   * font made a line taller), the characters' baselines place the lines.
   */
  #sizedLines(
    paragraph: Paragraph,
    block: HTMLElement,
    style: TextStyle,
    origin: DOMRect,
    px: number,
    rectOf: (c: Cluster) => DOMRect,
    ready: boolean,
  ): Line[] {
    const scale = 1 / px;
    const ps = paragraphStyle(style, paragraph);
    const family = cssFamily(this.#families, ps.fontFamily);
    const ref = ps.fontSize * px;
    const lineRatio = lineHeightOf(ps) / ps.fontSize;
    const lineColor = ps === style ? null : ps.color;
    const box = block.getBoundingClientRect();
    const probe = block.querySelector<HTMLElement>("[data-probe]");
    const clusters = clustersOf(block, paragraph);
    const sizes = paragraph.runs.map((run) => runSize(ref, run));
    const ascents = paragraph.runs.map((run) =>
      this.#ascent(`${fontPrefix(ps, run)}${REFERENCE_SIZE}px ${family}`, ready),
    );
    const baselineOf = (c: Cluster): number =>
      rectOf(c).top + ascents[c.run]! * sizes[c.run]!;
    // Line starts, by binary search on the clusters' baselines.
    const starts: number[] = [];
    const baselines: number[] = [];
    let at = 0;
    while (at < clusters.length) {
      const first = clusters[at]!;
      const base =
        at === 0 && probe !== null
          ? probe.getBoundingClientRect().bottom
          : baselineOf(first);
      starts.push(at);
      baselines.push(base);
      let lo = at + 1;
      let hi = clusters.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const c = clusters[mid]!;
        if (baselineOf(c) < base + 0.3 * lineRatio * sizes[c.run]!) lo = mid + 1;
        else hi = mid;
      }
      at = lo;
    }
    const end = paragraph.start + paragraph.length;
    const ranges = starts.map((first, k) => {
      const start = clusters[first]!.index;
      const next = starts[k + 1];
      return { start, stop: next === undefined ? end : clusters[next]!.index };
    });
    const largest = ranges.map((r) => lineSize(paragraph, ref, r.start, r.stop));
    const heights = largest.map((size) => size * lineRatio);
    // Where the baseline stands in a line, per pixel of its largest size.
    const below = (baselines[0]! - box.top) / largest[0]!;
    const total = heights.reduce((a, b) => a + b, 0);
    const uniform = Math.abs(box.height - total) < 0.5;
    const indent = paragraph.list !== null ? LIST_INDENT_EM * ref : 0;
    const clusterAt = (index: number): Cluster => {
      let lo = 0;
      let hi = clusters.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (clusters[mid]!.index <= index) lo = mid;
        else hi = mid - 1;
      }
      return clusters[lo]!;
    };
    const lines: Line[] = [];
    let top = box.top;
    ranges.forEach(({ start, stop }, k) => {
      const baseline = uniform ? top + below * largest[k]! : baselines[k]!;
      const lineTop = uniform ? top : baseline - below * largest[k]!;
      top += heights[k]!;
      const fragments: LayoutFragment[] = [];
      let left = Infinity;
      let right = -Infinity;
      for (const range of fragmentRanges(paragraph, start, stop)) {
        const x0 = rectOf(clusterAt(range.from)).left - origin.left;
        const x1 = rectOf(clusterAt(range.to - 1)).right - origin.left;
        const run = paragraph.runs[range.run]!;
        fragments.push({
          text: range.text,
          x: x0 * scale,
          width: (x1 - x0) * scale,
          prefix: fontPrefix(ps, run),
          family,
          fontSize: runSize(ps.fontSize, run),
          color: run.color,
          underline: run.underline,
          link: run.link,
        });
        left = Math.min(left, x0);
        right = Math.max(right, x1);
      }
      if (!(right > left)) left = right = indent;
      const marker =
        k === 0 && paragraph.marker !== null
          ? this.#marker(paragraph.marker, ps, family, scale, ref)
          : null;
      lines.push({
        start,
        top: (lineTop - origin.top) * scale,
        height: heights[k]! * scale,
        baseline: (baseline - origin.top) * scale,
        x: left * scale,
        width: (right - left) * scale,
        fragments,
        marker,
        text: lineText(paragraph, start, stop),
        fontSize: largest[k]! * scale,
        color: lineColor,
      });
    });
    return lines;
  }

  dispose(): void {
    this.#host?.remove();
    this.#host = null;
    this.#root = null;
  }
}
