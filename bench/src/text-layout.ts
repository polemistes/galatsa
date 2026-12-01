// SPDX-License-Identifier: GPL-3.0-or-later

// A page that lays out the test set of texts (text-samples.ts) with the
// renderer's browser layout (DomTextEngine, docs/adr/0011-text.md) and
// reports the lines, so that what different browser engines make of the
// same text can be compared (text-compare.ts, docs/adr/0032-same-text-everywhere.md).
// Used by tests/e2e/text-layout-measure.spec.ts and
// tests/e2e/webkitgtk/text_layout_measure.py; not part of the benchmark.
//
// For each case, in reference pixels (the layout's REFERENCE_SIZE, 1,000 per
// em): the height, and per line its first character, top, baseline and its
// fragments (text, left edge, width as the browser placed them, and the width
// the canvas's measureText gives the same text at the reference size).

/// <reference types="vite/client" />
import "@galatsa/renderer/fonts.css";
import {
  BUNDLED_FAMILIES,
  DomTextEngine,
  REFERENCE_SIZE,
  documentFontWaiter,
} from "@galatsa/renderer";
import type { TextContent } from "@galatsa/extension-api";
import {
  SAMPLE_FAMILIES,
  SAMPLE_FONT_SIZE,
  TEXT_SAMPLES,
  sampleCases,
} from "./text-samples.ts";

/** A fragment: text, left edge, width, and the canvas's width for its text. */
export type MeasuredFragment = [string, number, number, number];
/** A line: first character, top, baseline, fragments (its marker first, if any). */
export type MeasuredLine = [number, number, number, MeasuredFragment[]];

export interface MeasuredCase {
  readonly h: number;
  readonly lines: MeasuredLine[];
}

export interface TextLayoutReport {
  readonly engine: string;
  readonly provisional: number;
  readonly ms: number;
  readonly cases: { readonly [key: string]: MeasuredCase };
}

declare global {
  interface Window {
    galatsaTextLayout?: TextLayoutReport | { readonly error: string };
  }
}

const round = (v: number): number => Math.round(v * 100) / 100;

async function loadFonts(): Promise<void> {
  let all = "";
  for (const s of TEXT_SAMPLES) for (const op of s.delta) all += op.insert;
  all += "•0123456789.";
  const chars = [...new Set(all)].join("");
  const loads: Promise<unknown>[] = [];
  for (const name of SAMPLE_FAMILIES)
    for (const prefix of ["400 ", "700 ", "italic 400 ", "italic 700 "])
      loads.push(document.fonts.load(`${prefix}16px ${BUNDLED_FAMILIES[name]!}`, chars));
  await Promise.all(loads);
  await document.fonts.ready;
}

async function measure(): Promise<TextLayoutReport> {
  await loadFonts();
  const engine = new DomTextEngine(
    document,
    BUNDLED_FAMILIES,
    documentFontWaiter(document.fonts, () => {}),
  );
  const canvas = document.createElement("canvas").getContext("2d")!;
  const k = REFERENCE_SIZE / SAMPLE_FONT_SIZE;
  const cases: Record<string, MeasuredCase> = {};
  let provisional = 0;
  const started = performance.now();
  for (const c of sampleCases()) {
    const content = { $y: "text", delta: c.sample.delta } as unknown as TextContent;
    const layout = engine.layout(
      content,
      {
        fontFamily: c.family,
        fontSize: SAMPLE_FONT_SIZE,
        color: "#000000",
        align: "left",
        lineHeight: 1.2,
        bold: c.bold,
        italic: c.italic,
      },
      c.width,
    );
    if (layout.provisional) provisional++;
    cases[c.key] = {
      h: round(layout.height * k),
      lines: layout.lines.map((line): MeasuredLine => {
        const fragments = line.marker ? [line.marker, ...line.fragments] : line.fragments;
        return [
          line.start,
          round(line.top * k),
          round(line.baseline * k),
          fragments.map((f): MeasuredFragment => {
            canvas.font = `${f.prefix}${REFERENCE_SIZE}px ${f.family}`;
            return [
              f.text,
              round(f.x * k),
              round(f.width * k),
              round(canvas.measureText(f.text).width),
            ];
          }),
        ];
      }),
    };
  }
  engine.dispose();
  return {
    engine: navigator.userAgent,
    provisional,
    ms: Math.round(performance.now() - started),
    cases,
  };
}

measure().then(
  (report) => {
    window.galatsaTextLayout = report;
  },
  (error: unknown) => {
    window.galatsaTextLayout = { error: String(error) };
  },
);
