// SPDX-License-Identifier: GPL-3.0-or-later

// Compares what browser engines made of the test set of texts (the JSON that
// text-layout.ts reports, one file per engine), for
// docs/adr/NNNN-same-text-everywhere.md. The first file is the reference;
// every other is compared with it:
//
//     node --conditions=@galatsa/source bench/src/text-compare.ts \
//       chromium.json editor-firefox.json webkitgtk.json
//
// - Breaks: cases (one text, family, look and width) and lines whose first
//   characters differ from the reference's; cases with another number of
//   lines (and so another height).
// - Fragments that both engines put on the same line with the same text:
//   how much their widths and left edges differ, relative and in em.
// - Stretch: how much this engine's canvas would have to stretch a fragment
//   to draw it at the reference's width (the reference's width divided by
//   this engine's measureText of the same text), which is what drawing
//   another engine's stored layout asks of it.
// - Baselines: the first line's baseline below its top, per family.

import { readFileSync } from "node:fs";
import type { MeasuredCase, TextLayoutReport } from "./text-layout.ts";

export interface Stats {
  readonly n: number;
  readonly median: number;
  readonly p95: number;
  readonly max: number;
}

export function stats(values: readonly number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number): number =>
    sorted.length === 0
      ? 0
      : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  return {
    n: sorted.length,
    median: at(0.5),
    p95: at(0.95),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

export interface Comparison {
  readonly cases: number;
  readonly casesBrokenElsewhere: number;
  readonly casesOtherLineCount: number;
  readonly lines: number;
  readonly linesBrokenElsewhere: number;
  /** |Δwidth| / width of fragments with the same text on the same line. */
  readonly widthRel: Stats;
  /** |Δwidth| in em. */
  readonly widthEm: Stats;
  /** |Δx| in em. */
  readonly xEm: Stats;
  /** |reference width / this engine's canvas width − 1|. */
  readonly stretch: Stats;
  /** |Δheight| in em, of cases with the same number of lines. */
  readonly heightEm: Stats;
  /** Keys of the cases broken elsewhere, for reading. */
  readonly examples: readonly string[];
}

const EM = 1000;

export function compare(ref: TextLayoutReport, other: TextLayoutReport): Comparison {
  let cases = 0;
  let casesBrokenElsewhere = 0;
  let casesOtherLineCount = 0;
  let lines = 0;
  let linesBrokenElsewhere = 0;
  const widthRel: number[] = [];
  const widthEm: number[] = [];
  const xEm: number[] = [];
  const stretch: number[] = [];
  const heightEm: number[] = [];
  const examples: string[] = [];
  for (const [key, a] of Object.entries(ref.cases)) {
    const b: MeasuredCase | undefined = other.cases[key];
    if (b === undefined) continue;
    cases++;
    const startsA = a.lines.map((l) => l[0]);
    const startsB = new Set(b.lines.map((l) => l[0]));
    const elsewhere = startsA.filter((s) => !startsB.has(s)).length;
    lines += startsA.length;
    linesBrokenElsewhere += elsewhere;
    if (elsewhere > 0 || a.lines.length !== b.lines.length) {
      casesBrokenElsewhere++;
      if (examples.length < 12) examples.push(key);
    }
    if (a.lines.length !== b.lines.length) casesOtherLineCount++;
    else heightEm.push(Math.abs(a.h - b.h) / EM);
    for (let i = 0; i < a.lines.length; i++) {
      const la = a.lines[i]!;
      const lb = b.lines[i];
      if (lb === undefined || lb[0] !== la[0]) continue;
      // Same start: compare fragments with the same text, in order.
      const next = a.lines[i + 1]?.[0];
      const nextB = b.lines[i + 1]?.[0];
      if (next !== nextB) continue;
      la[3].forEach((fa, j) => {
        const fb = lb[3][j];
        if (fb === undefined || fb[0] !== fa[0] || !(fa[2] > 0)) return;
        widthRel.push(Math.abs(fb[2] - fa[2]) / fa[2]);
        widthEm.push(Math.abs(fb[2] - fa[2]) / EM);
        xEm.push(Math.abs(fb[1] - fa[1]) / EM);
        if (fb[3] > 0) stretch.push(Math.abs(fa[2] / fb[3] - 1));
      });
    }
  }
  return {
    cases,
    casesBrokenElsewhere,
    casesOtherLineCount,
    lines,
    linesBrokenElsewhere,
    widthRel: stats(widthRel),
    widthEm: stats(widthEm),
    xEm: stats(xEm),
    stretch: stats(stretch),
    heightEm: stats(heightEm),
    examples,
  };
}

/** Within one engine: |DOM width / canvas width − 1| of every fragment. */
export function canvasAgainstDom(report: TextLayoutReport): Stats {
  const out: number[] = [];
  for (const c of Object.values(report.cases))
    for (const line of c.lines)
      for (const f of line[3])
        if (f[2] > 0 && f[3] > 0) out.push(Math.abs(f[2] / f[3] - 1));
  return stats(out);
}

/** The first line's baseline below its top, in em, per family. */
export function baselines(report: TextLayoutReport): Record<string, number[]> {
  const out: Record<string, Set<number>> = {};
  for (const [key, c] of Object.entries(report.cases)) {
    const family = key.split("/")[1]!;
    const line = c.lines[0];
    if (line === undefined) continue;
    (out[family] ??= new Set()).add(Math.round(line[2] - line[1]) / EM);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].sort()]));
}

const pct = (v: number): string => `${(v * 100).toFixed(3)} %`;
const em = (v: number): string => `${v.toFixed(4)} em`;
const show = (s: Stats, f: (v: number) => string): string =>
  `median ${f(s.median)}, 95 % ${f(s.p95)}, max ${f(s.max)} (n ${s.n})`;

function main(files: readonly string[]): void {
  const reports = files.map(
    (file) => JSON.parse(readFileSync(file, "utf8")) as TextLayoutReport,
  );
  const [ref, ...others] = reports;
  if (ref === undefined) throw new Error("No files");
  console.log(`Reference: ${files[0]} (${ref.engine})`);
  for (const [i, r] of reports.entries()) {
    console.log(`\n${files[i]}: ${r.engine}`);
    console.log(`  canvas against DOM, same engine: ${show(canvasAgainstDom(r), pct)}`);
    console.log(`  first baseline below top: ${JSON.stringify(baselines(r))}`);
  }
  for (const [i, other] of others.entries()) {
    const c = compare(ref, other);
    console.log(`\n${files[i + 1]} against ${files[0]}:`);
    console.log(
      `  cases broken elsewhere: ${c.casesBrokenElsewhere} of ${c.cases} (${pct(c.casesBrokenElsewhere / c.cases)}); ` +
        `with another number of lines: ${c.casesOtherLineCount}`,
    );
    console.log(
      `  lines starting elsewhere: ${c.linesBrokenElsewhere} of ${c.lines} (${pct(c.linesBrokenElsewhere / c.lines)})`,
    );
    console.log(`  fragment width, relative: ${show(c.widthRel, pct)}`);
    console.log(`  fragment width: ${show(c.widthEm, em)}`);
    console.log(`  fragment left edge: ${show(c.xEm, em)}`);
    console.log(`  stretch to draw the reference's width: ${show(c.stretch, pct)}`);
    console.log(`  height, same number of lines: ${show(c.heightEm, em)}`);
    console.log(`  examples: ${c.examples.join(", ")}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
