// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// @galatsa/extension-chart/view: the viewing part of the chart extension,
// what the renderer and the player need to draw charts. Nothing reachable
// from here imports editing code, Yjs or the document's operations.
//
// A chart is worked out as marks (rectangles, lines, dots, slices, texts) by
// a pure function of the model and the box, `chartMarks`, and then drawn.
// Every text is one line placed by a point it is anchored at (its start, its
// middle or its end), never by its measured width, so no placement depends
// on how a browser engine measures text (docs/adr/0032). Where room is
// shared among texts (the categories' labels, the legend), it is shared by
// the number of characters, and each text is clipped to its share.

import {
  DEFAULT_PALETTE,
  EXTENSION_API_VERSION,
  defineElementView,
  defineViewExtension,
  messageKey,
  resolveColor,
  type DrawContext,
  type FillColor,
  type Label,
} from "@galatsa/extension-api";
import type { Rect } from "@galatsa/core";
import type { BundleKey } from "@galatsa/i18n";
import {
  LINE_HEIGHT,
  STYLE_SETTING_PREFIX,
  styleSettingsOf,
  styleOf,
} from "@galatsa/extension-text/view";
import { chartMessages } from "./messages/index.ts";
import {
  MAX_LABEL,
  autoColor,
  drawnKind,
  formatNumber,
  readChart,
  seriesColor,
  type ChartModel,
} from "./model.ts";

export * from "./model.ts";
export { chartMessages } from "./messages/index.ts";

export function chartLabel(key: BundleKey<typeof chartMessages>): Label {
  return messageKey(chartMessages, key);
}

/** The settings of the palette's colours, which the automatic colours follow. */
export const PALETTE_SETTING_PREFIX = "core.palette.";

// ---------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Mark =
  | {
      readonly kind: "rect";
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly color: string;
    }
  | {
      readonly kind: "line";
      readonly points: readonly Point[];
      readonly color: string;
      readonly width: number;
      readonly opacity: number;
    }
  | {
      readonly kind: "dot";
      readonly x: number;
      readonly y: number;
      readonly r: number;
      readonly color: string;
    }
  | {
      readonly kind: "slice";
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly from: number;
      readonly to: number;
      readonly color: string;
      readonly edge: number;
    }
  | {
      readonly kind: "ring";
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly color: string;
      readonly width: number;
    }
  | {
      readonly kind: "text";
      readonly text: string;
      /** The point the text is anchored at: its start, middle or end, and its top. */
      readonly x: number;
      readonly y: number;
      readonly anchor: "left" | "center" | "right";
      readonly size: number;
      readonly bold: boolean;
      readonly color: string;
      /** The text is clipped to it, where its room is shared with others. */
      readonly clip: Rect | null;
      /** Which text this is, for the renderer's layouts (TextLayoutOptions.part). */
      readonly part: string;
    }
  | { readonly kind: "clip"; readonly rect: Rect; readonly marks: readonly Mark[] };

export interface ChartMarks {
  readonly marks: readonly Mark[];
  /** Where the bars, lines or the pie are. */
  readonly plot: Rect;
  /** The value axis's steps, low to high (none for a pie). */
  readonly ticks: readonly number[];
  /** Every how many categories a label is written (1: every one). */
  readonly labelEvery: number;
  /** How many of the legend's entries are shown (the rest did not fit). */
  readonly legendShown: number;
}

/** Text size of the labels, the legend and the values, as a part of the style's size. */
export const LABEL_SIZE = 0.8;
/** Text size of the title, as a part of the style's size. */
export const TITLE_SIZE = 1.2;
/**
 * How wide a character is taken to be, as a part of the text's size, where
 * room is shared among texts by their length. Generous for the sans fonts
 * (about half the size on average), so that a text rarely needs its clip.
 */
export const CHAR_WIDTH = 0.6;
/** The part of the slot a group of bars takes. */
export const BAR_GROUP = 0.7;
/** The most steps the value axis has; below it, the steps are about two lines apart. */
export const MAX_TICKS = 10;
/** Up to this many categories, a line chart marks each value with a dot. */
export const DOTS_UP_TO = 50;

/** The relative luminance of a colour "#rrggbb" (WCAG 2), 1 where it is not one. */
function luminance(color: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color);
  if (m === null) return 1;
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/**
 * The colour of text on a fill: white on a dark fill, the chart's text
 * colour on a light one, whichever stands out more. Colours of the palette
 * (docs/adr/0059) are looked up in `palette` to tell.
 */
export function textOn(
  fill: string,
  text: string,
  palette: readonly FillColor[] = DEFAULT_PALETTE,
): string {
  const l = luminance(resolveColor(fill, palette));
  const contrast = (a: number, b: number) =>
    (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return contrast(l, 1) >= contrast(l, luminance(resolveColor(text, palette)))
    ? "#ffffff"
    : text;
}

/** One line of a label: line breaks in it are spaces. */
function oneLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ");
}

/** The width a text is taken to have at a size, by its length (see CHAR_WIDTH). */
export function estimatedWidth(text: string, size: number): number {
  let chars = 0;
  for (const _ of text) chars++;
  return chars * CHAR_WIDTH * size;
}

/** A step for a range of `raw` per step: 1, 2 or 5 times a power of ten, at least `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const f = raw / base;
  const nice = f <= 1 + 1e-9 ? 1 : f <= 2 + 1e-9 ? 2 : f <= 5 + 1e-9 ? 5 : 10;
  return nice * base;
}

/** The decimals a step's multiples need. */
function stepDecimals(step: number): number {
  return Math.max(0, Math.min(20, -Math.floor(Math.log10(step) + 1e-9)));
}

export interface ValueRange {
  readonly lo: number;
  readonly hi: number;
  readonly step: number;
  readonly ticks: readonly number[];
}

/**
 * The value axis: from the lowest to the highest value (or stacked sum),
 * with 0 in it, ends rounded out to the steps where they are automatic, or
 * the ends set; about `target` steps. With no values, 0 to 1.
 */
export function valueRange(model: ChartModel, target: number): ValueRange {
  let lo = 0;
  let hi = 0;
  let any = false;
  if (model.stacked) {
    for (const cat of model.categories) {
      let pos = 0;
      let neg = 0;
      for (const s of model.series) {
        const v = s.values.get(cat.id);
        if (v === undefined) continue;
        any = true;
        if (v >= 0) pos += v;
        else neg += v;
      }
      hi = Math.max(hi, pos);
      lo = Math.min(lo, neg);
    }
  } else {
    for (const s of model.series)
      for (const cat of model.categories) {
        const v = s.values.get(cat.id);
        if (v === undefined) continue;
        any = true;
        hi = Math.max(hi, v);
        lo = Math.min(lo, v);
      }
  }
  if (!any || lo === hi) {
    lo = Math.min(lo, 0);
    hi = lo + Math.max(1, Math.abs(lo));
  }
  let { axisMin, axisMax } = model;
  const setLo = axisMin ?? lo;
  const setHi = axisMax ?? hi;
  if (!(setLo < setHi)) {
    axisMin = null;
    axisMax = null;
  } else {
    lo = setLo;
    hi = setHi;
  }
  const step = niceStep((hi - lo) / Math.max(1, target));
  if (axisMin === null) lo = Math.floor(lo / step + 1e-9) * step;
  if (axisMax === null) hi = Math.ceil(hi / step - 1e-9) * step;
  const decimals = stepDecimals(step);
  const ticks: number[] = [];
  const first = Math.ceil(lo / step - 1e-9);
  for (let k = first; ticks.length <= MAX_TICKS * 2; k++) {
    const v = Number((k * step).toFixed(decimals));
    if (v > hi + step * 1e-9) break;
    ticks.push(v === 0 ? 0 : v);
  }
  return { lo, hi, step, ticks };
}

/**
 * The marks of a chart in a box of `w` by `h`: everything it draws, where
 * it goes. Pure: the model and the box decide it all.
 */
export function chartMarks(model: ChartModel, w: number, h: number): ChartMarks {
  const f = model.look.fontSize;
  const color = model.look.color;
  const label = f * LABEL_SIZE;
  const line = label * LINE_HEIGHT;
  const pad = f * 0.5;
  const marks: Mark[] = [];
  const text = (
    part: string,
    value: string,
    x: number,
    y: number,
    anchor: "left" | "center" | "right",
    size = label,
    clip: Rect | null = null,
    bold = false,
  ): void => {
    const t = oneLine(value);
    if (t === "") return;
    marks.push({ kind: "text", text: t, x, y, anchor, size, bold, color, clip, part });
  };

  let top = pad;
  let bottom = h - pad;
  const left = pad;
  const right = w - pad;

  if (model.title !== "") {
    const size = f * TITLE_SIZE;
    text("title", model.title, w / 2, top, "center", size, null, true);
    top += size * LINE_HEIGHT + pad / 2;
  }

  const kind = drawnKind(model);
  const pie = kind === "pie";

  // The legend, at the bottom: the series (a pie's categories), in columns
  // as wide as the longest entry is taken to be.
  let legendShown = 0;
  const entries = pie
    ? model.categories.map((c, i) => ({
        id: c.id,
        name: c.label,
        color: autoColor(model, i),
      }))
    : model.series.map((s, i) => ({
        id: s.id,
        name: s.name,
        color: seriesColor(model, i),
      }));
  if (model.legend && entries.length > 0 && right > left) {
    const swatch = label * 0.8;
    const gap = label * 0.4;
    const spacing = label * 1.2;
    const width = right - left;
    let colW = 0;
    for (const e of entries)
      colW = Math.max(
        colW,
        swatch + gap + estimatedWidth(oneLine(e.name), label) + spacing,
      );
    colW = Math.min(width, colW);
    const cols = Math.max(1, Math.min(entries.length, Math.floor(width / colW)));
    const rows = Math.ceil(entries.length / cols);
    const maxRows = Math.max(1, Math.floor(((bottom - top) * 0.35) / line));
    const shownRows = Math.min(rows, maxRows);
    legendShown = Math.min(entries.length, shownRows * cols);
    const legendTop = bottom - shownRows * line;
    const x0 = left + (width - cols * colW) / 2;
    for (let i = 0; i < legendShown; i++) {
      const e = entries[i]!;
      const x = x0 + (i % cols) * colW;
      const y = legendTop + Math.floor(i / cols) * line;
      marks.push({
        kind: "rect",
        x,
        y: y + (line - swatch) / 2,
        w: swatch,
        h: swatch,
        color: e.color,
      });
      const tx = x + swatch + gap;
      text(
        `legend:${e.id}`,
        e.name,
        tx,
        y + (line - label * LINE_HEIGHT) / 2,
        "left",
        label,
        {
          x: tx,
          y,
          w: Math.max(0, colW - swatch - gap - spacing / 2),
          h: line,
        },
      );
    }
    bottom = legendTop - pad / 2;
  }

  if (pie)
    return pieMarks(
      model,
      marks,
      { x: left, y: top, w: right - left, h: bottom - top },
      legendShown,
    );

  // Bars and lines: the value axis at the left, the categories under.
  // With the values written, room over the highest bar (and under the
  // lowest) for its value.
  const room = model.valueLabels ? label * 0.9 * LINE_HEIGHT : 0;
  const plotBottom = bottom - line - pad * 0.3 - room;
  const plotTop = top + Math.max(line / 2, room);
  const plotH = Math.max(0, plotBottom - plotTop);
  const target = Math.max(2, Math.min(MAX_TICKS, Math.floor(plotH / (line * 2))));
  const range = valueRange(model, target);
  // The steps' values with the decimals the steps need (the format's
  // decimals are for the values themselves).
  const tickDecimals = stepDecimals(range.step);
  const tickLabels = range.ticks.map((t) =>
    formatNumber(t, model.numberFormat, tickDecimals),
  );
  let labelW = 0;
  for (const t of tickLabels) labelW = Math.max(labelW, estimatedWidth(t, label));
  const plotLeft = Math.min(right, left + labelW + pad * 0.6);
  const plotW = Math.max(0, right - plotLeft);
  const plot = { x: plotLeft, y: plotTop, w: plotW, h: plotH };
  const span = range.hi - range.lo;
  const yOf = (v: number): number => plotBottom - ((v - range.lo) / span) * plotH;
  const clamp = (v: number): number => Math.min(range.hi, Math.max(range.lo, v));

  // The steps: a line across at each where asked for, and its value.
  range.ticks.forEach((t, i) => {
    const y = yOf(t);
    if (model.gridlines && t !== 0)
      marks.push({
        kind: "line",
        points: [
          { x: plotLeft, y },
          { x: plotLeft + plotW, y },
        ],
        color,
        width: f * 0.03,
        opacity: 0.15,
      });
    text(`tick:${i}`, tickLabels[i]!, plotLeft - pad * 0.4, y - line / 2, "right");
  });

  const n = model.categories.length;
  const slot = plotW / Math.max(1, n);

  // The categories' labels: every k-th, so that each has the room its length needs.
  let longest = 0;
  for (const c of model.categories)
    longest = Math.max(longest, estimatedWidth(oneLine(c.label), label));
  const every = slot > 0 ? Math.max(1, Math.ceil((longest + label * 0.5) / slot)) : 1;
  model.categories.forEach((c, i) => {
    if (i % every !== 0) return;
    const cx = plotLeft + (i + 0.5) * slot;
    const y = plotBottom + pad * 0.3;
    text(`cat:${c.id}`, c.label, cx, y, "center", label, {
      x: cx - (every * slot) / 2,
      y,
      w: every * slot,
      h: line,
    });
  });

  const inside: Mark[] = [];
  const values: Mark[] = [];
  const valueSize = label * 0.9;
  const valueLine = valueSize * LINE_HEIGHT;
  // The values' texts go over the bars and lines, after them.
  const valueText = (
    part: string,
    v: number,
    x: number,
    y: number,
    on: string | null = null,
  ): void => {
    if (!model.valueLabels) return;
    values.push({
      kind: "text",
      text: formatNumber(v, model.numberFormat),
      x,
      y,
      anchor: "center",
      size: valueSize,
      bold: false,
      color: on === null ? color : textOn(on, color, model.palette),
      clip: null,
      part,
    });
  };

  if (kind === "bar") {
    const group = slot * BAR_GROUP;
    const count = Math.max(1, model.series.length);
    const bw = model.stacked ? group : group / count;
    model.categories.forEach((c, i) => {
      const x0 = plotLeft + i * slot + (slot - group) / 2;
      let pos = 0;
      let neg = 0;
      model.series.forEach((s, j) => {
        const v = s.values.get(c.id);
        if (v === undefined) return;
        let from = 0;
        let to = v;
        if (model.stacked) {
          from = v >= 0 ? pos : neg;
          to = from + v;
          if (v >= 0) pos = to;
          else neg = to;
        }
        const x = model.stacked ? x0 : x0 + j * bw;
        const y1 = yOf(clamp(from));
        const y2 = yOf(clamp(to));
        const y = Math.min(y1, y2);
        const hh = Math.abs(y2 - y1);
        if (hh > 0)
          inside.push({ kind: "rect", x, y, w: bw, h: hh, color: seriesColor(model, j) });
        const part = `value:${s.id}:${c.id}`;
        if (model.stacked)
          valueText(
            part,
            v,
            x + bw / 2,
            (y1 + y2) / 2 - valueLine / 2,
            seriesColor(model, j),
          );
        else valueText(part, v, x + bw / 2, v >= 0 ? y2 - valueLine : y2);
      });
    });
  } else {
    // Lines: a point in the middle of each category's slot, broken where a value is missing.
    const width = f * 0.12;
    const acc = new Array<number>(n).fill(0);
    model.series.forEach((s, j) => {
      const c = seriesColor(model, j);
      let run: Point[] = [];
      const runs: Point[][] = [];
      model.categories.forEach((cat, i) => {
        const v = s.values.get(cat.id);
        if (v === undefined) {
          if (run.length > 0) runs.push(run);
          run = [];
          return;
        }
        const total = model.stacked ? (acc[i] = acc[i]! + v) : v;
        const p = { x: plotLeft + (i + 0.5) * slot, y: yOf(total) };
        run.push(p);
        if (n <= DOTS_UP_TO)
          inside.push({ kind: "dot", x: p.x, y: p.y, r: width * 1.5, color: c });
        valueText(`value:${s.id}:${cat.id}`, v, p.x, p.y - valueLine - width);
      });
      if (run.length > 0) runs.push(run);
      for (const r of runs) {
        if (r.length > 1)
          inside.unshift({ kind: "line", points: r, color: c, width, opacity: 1 });
        else if (n > DOTS_UP_TO)
          inside.push({ kind: "dot", x: r[0]!.x, y: r[0]!.y, r: width * 1.5, color: c });
      }
    });
  }

  marks.push({ kind: "clip", rect: plot, marks: inside });
  // The zero line (the axis's foot), over the bars.
  const zero = yOf(clamp(0));
  marks.push({
    kind: "line",
    points: [
      { x: plotLeft, y: zero },
      { x: plotLeft + plotW, y: zero },
    ],
    color,
    width: f * 0.05,
    opacity: 0.6,
  });
  marks.push(...values);
  return { marks, plot, ticks: range.ticks, labelEvery: every, legendShown };
}

/** A pie of the first series: a slice for each category above 0, from the top, clockwise. */
function pieMarks(
  model: ChartModel,
  marks: Mark[],
  area: Rect,
  legendShown: number,
): ChartMarks {
  const f = model.look.fontSize;
  const r = Math.max(0, (Math.min(area.w, area.h) / 2) * 0.95);
  const cx = area.x + area.w / 2;
  const cy = area.y + area.h / 2;
  const plot = { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r };
  const first = model.series[0];
  const slices: { id: string; v: number; color: string }[] = [];
  let total = 0;
  model.categories.forEach((c, i) => {
    const v = first?.values.get(c.id);
    if (v === undefined || !(v > 0)) return;
    slices.push({ id: c.id, v, color: autoColor(model, i) });
    total += v;
  });
  if (!(total > 0) || !Number.isFinite(total)) {
    marks.push({ kind: "ring", cx, cy, r, color: model.look.color, width: f * 0.05 });
    return { marks, plot, ticks: [], labelEvery: 1, legendShown };
  }
  const label = f * LABEL_SIZE * 0.9;
  let a = -Math.PI / 2;
  const labels: Mark[] = [];
  for (const s of slices) {
    const to = a + (s.v / total) * 2 * Math.PI;
    marks.push({ kind: "slice", cx, cy, r, from: a, to, color: s.color, edge: f * 0.04 });
    if (model.valueLabels) {
      const mid = (a + to) / 2;
      const t = formatNumber(s.v, model.numberFormat);
      labels.push({
        kind: "text",
        text: t,
        x: cx + Math.cos(mid) * r * 0.65,
        y: cy + Math.sin(mid) * r * 0.65 - (label * LINE_HEIGHT) / 2,
        anchor: "center",
        size: label,
        bold: false,
        color: textOn(s.color, model.look.color, model.palette),
        clip: null,
        part: `value:${first!.id}:${s.id}`,
      });
    }
    a = to;
  }
  marks.push(...labels);
  return { marks, plot, ticks: [], labelEvery: 1, legendShown };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function drawMarks(model: ChartModel, marks: readonly Mark[], ctx: DrawContext): void {
  const base = styleOf(model.look);
  for (const m of marks) {
    switch (m.kind) {
      case "rect": {
        const p = ctx.createPath();
        p.rect(m.x, m.y, m.w, m.h);
        ctx.fill(p, m.color);
        break;
      }
      case "line": {
        const p = ctx.createPath();
        m.points.forEach((pt, i) =>
          i === 0 ? p.moveTo(pt.x, pt.y) : p.lineTo(pt.x, pt.y),
        );
        const stroke = () =>
          ctx.stroke(p, { color: m.color, width: m.width, join: "round", cap: "round" });
        if (m.opacity < 1) ctx.withOpacity(m.opacity, stroke);
        else stroke();
        break;
      }
      case "dot": {
        const p = ctx.createPath();
        p.arc(m.x, m.y, m.r, 0, 2 * Math.PI);
        p.closePath();
        ctx.fill(p, m.color);
        break;
      }
      case "slice": {
        const p = ctx.createPath();
        p.moveTo(m.cx, m.cy);
        p.arc(m.cx, m.cy, m.r, m.from, m.to);
        p.closePath();
        ctx.fill(p, m.color);
        if (m.edge > 0) ctx.stroke(p, { color: "#ffffff", width: m.edge, join: "round" });
        break;
      }
      case "ring": {
        const p = ctx.createPath();
        p.arc(m.cx, m.cy, m.r, 0, 2 * Math.PI);
        p.closePath();
        ctx.withOpacity(0.4, () => ctx.stroke(p, { color: m.color, width: m.width }));
        break;
      }
      case "text": {
        // As wide as any label can be, so it is never broken: the text is
        // placed by its anchor, not by its measured width.
        const wide = m.size * (MAX_LABEL + 10);
        const layout = ctx.layoutText(
          m.text,
          {
            ...base,
            fontSize: m.size,
            color: m.color,
            bold: m.bold,
            italic: false,
            align: m.anchor,
          },
          wide,
          { part: m.part },
        );
        const x =
          m.anchor === "left" ? m.x : m.anchor === "center" ? m.x - wide / 2 : m.x - wide;
        if (m.clip === null) ctx.drawText(layout, x, m.y);
        else {
          const clip = ctx.createPath();
          clip.rect(m.clip.x, m.clip.y, m.clip.w, m.clip.h);
          ctx.withClip(clip, () => ctx.drawText(layout, x, m.y));
        }
        break;
      }
      case "clip": {
        const clip = ctx.createPath();
        clip.rect(m.rect.x, m.rect.y, m.rect.w, m.rect.h);
        ctx.withClip(clip, () => drawMarks(model, m.marks, ctx));
        break;
      }
    }
  }
}

export const chartView = defineElementView<ChartModel>({
  name: "chart",
  label: chartLabel("name"),
  typeVersion: 1,
  // The texts use the presentation's text styles (docs/adr/0023), and the
  // automatic colours its palette.
  settings: [STYLE_SETTING_PREFIX, PALETTE_SETTING_PREFIX],
  settingsOf: (model) => [...styleSettingsOf(model.style), PALETTE_SETTING_PREFIX],
  read: (data, _typeVersion, report, settings) => readChart(data, report, settings),
  draw(model, ctx, box) {
    drawMarks(model, chartMarks(model, box.w, box.h).marks, ctx);
  },
  // For a screen reader: the title, then each category with its values.
  text(model) {
    const lines: string[] = [];
    if (model.title !== "") lines.push(oneLine(model.title));
    lines.push(["", ...model.series.map((s) => oneLine(s.name))].join("\t"));
    for (const c of model.categories) {
      const cells = [oneLine(c.label)];
      for (const s of model.series) {
        const v = s.values.get(c.id);
        cells.push(v === undefined ? "" : formatNumber(v, model.numberFormat));
      }
      lines.push(cells.join("\t"));
    }
    return lines.join("\n");
  },
});

export const chartViewExtension = defineViewExtension({
  id: "galatsa.chart",
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [chartMessages],
  elementTypes: [chartView],
});
