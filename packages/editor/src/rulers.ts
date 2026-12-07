// SPDX-License-Identifier: GPL-3.0-or-later

// The rulers' arithmetic (docs/adr/0060-rulers-guides-and-grid.md): which
// ticks a ruler shows, where on screen, with which numbers, and the step of
// the grid, at any zoom. Plain functions of the camera's own space (the
// frame the camera is anchored in, docs/adr/0009, or the root), whose
// numbers are small near the view at any zoom, so they are exact deep in a
// frame far from the root. The editor turns them into a model of what to
// paint (editor.ts), and the page paints it (ruler-view.ts).

/** How wide a ruler is across, in CSS pixels. */
export const RULER_SIZE = 20;
/** The least room between two numbered ticks, in CSS pixels. */
const LABEL_GAP_MIN = 64;
/** The least room between two small ticks, in CSS pixels. */
const MINOR_GAP_MIN = 5;
/** The least room between two lines of the grid, in CSS pixels. */
const GRID_GAP_MIN = 16;
/** About how wide a character of a ruler's number is, in CSS pixels (10 px type). */
const CHAR_WIDTH = 6.2;
/** Room around a number, in CSS pixels. */
const LABEL_PAD = 10;
/** More ticks than this on one ruler are not drawn (a ruler is at most a few thousand pixels). */
const MAX_TICKS = 4000;

/** A tick of a ruler. */
export interface RulerTick {
  /** Where it is along the ruler, in CSS pixels from the canvas's left or top edge. */
  readonly screen: number;
  /** 2: numbered; 1: halfway between two numbers; 0: small. */
  readonly level: 0 | 1 | 2;
  /** The number at a numbered tick. */
  readonly label?: string;
}

/** The steps of a ruler at a zoom, in units of the space. */
export interface RulerSteps {
  /** Between numbered ticks. */
  readonly major: number;
  /** Between small ticks; equal to `major` when there are none between. */
  readonly minor: number;
  /** How many small steps make a numbered one (an integer of at least 1). */
  readonly per: number;
}

/** The step of 1, 2 or 5 times a power of ten that is at least `least` (> 0). */
export function niceStep(least: number): number {
  if (!(least > 0) || !Number.isFinite(least)) return 1;
  const k = Math.floor(Math.log10(least));
  for (let e = k - 1; e <= k + 1; e++)
    for (const m of [1, 2, 5]) {
      const step = power(m, e);
      if (step >= least * (1 - 1e-12)) return step;
    }
  return power(1, k + 2);
}

/** m × 10^e, written so that a negative power is a division (0.1, not 0.1000…01). */
function power(m: number, e: number): number {
  return e >= 0 ? m * 10 ** e : m / 10 ** -e;
}

/** The leading digit of a step of 1, 2 or 5 times a power of ten. */
function leading(step: number): 1 | 2 | 5 {
  const m = Math.round(step / 10 ** Math.floor(Math.log10(step) + 1e-9));
  return m === 2 ? 2 : m === 5 ? 5 : 1;
}

/** The divisions of a step into smaller nice steps, smallest first: how many of them make it. */
function divisions(step: number): number[] {
  switch (leading(step)) {
    case 1:
      return [10, 5, 2];
    case 2:
      return [10, 4, 2];
    case 5:
      return [10, 5];
  }
}

/** Decimals a number of the step needs: none for 1 and up, one for 0.5, five for 2e-5. */
export function decimalsOf(step: number): number {
  return Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
}

/** Writes the numbers of a ruler in the user's language, with no more decimals than its step has. */
export function numberWriter(locale: string, step: number): (value: number) => string {
  const digits = decimalsOf(step);
  const format = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
  return (value) => format.format(Math.abs(value) < step / 2 ? 0 : value);
}

/**
 * The steps of a ruler at `zoom` (CSS pixels per unit) over the values
 * `from` to `to`: numbered ticks far enough apart that their numbers fit
 * (`write` gives a number's text), small ticks where they are at least a few
 * pixels apart.
 */
export function rulerSteps(
  zoom: number,
  from: number,
  to: number,
  write: (step: number) => (value: number) => string = (step) => numberWriter("en", step),
): RulerSteps {
  let major = niceStep(LABEL_GAP_MIN / zoom);
  for (let tries = 0; tries < 12; tries++) {
    const text = write(major);
    const widest = Math.max(
      text(Math.floor(from / major) * major).length,
      text(Math.ceil(to / major) * major).length,
    );
    if (widest * CHAR_WIDTH + LABEL_PAD <= major * zoom) break;
    major = niceStep(major * 1.5);
  }
  for (const per of divisions(major))
    if ((major / per) * zoom >= MINOR_GAP_MIN) return { major, minor: major / per, per };
  return { major, minor: major, per: 1 };
}

/**
 * The step of the grid at `zoom`: the smallest division of the ruler's
 * plain numbered step whose lines are at least GRID_GAP_MIN pixels apart, so
 * that the grid's lines meet the ruler's numbers.
 */
export function gridStep(zoom: number): number {
  const major = niceStep(LABEL_GAP_MIN / zoom);
  for (const per of divisions(major))
    if ((major / per) * zoom >= GRID_GAP_MIN) return major / per;
  return major;
}

/**
 * The ticks of one ruler `length` CSS pixels long, where a value v of the
 * camera's space is at `(v − centre) × zoom + length / 2` on screen.
 */
export function rulerTicks(
  centre: number,
  zoom: number,
  length: number,
  write: (step: number) => (value: number) => string,
): RulerTick[] {
  if (!(zoom > 0) || !Number.isFinite(zoom) || !(length > 0)) return [];
  const from = centre - length / 2 / zoom;
  const to = centre + length / 2 / zoom;
  const steps = rulerSteps(zoom, from, to, write);
  const text = write(steps.major);
  const first = Math.ceil(from / steps.minor);
  const last = Math.floor(to / steps.minor);
  if (!Number.isFinite(first) || last - first > MAX_TICKS) return [];
  const out: RulerTick[] = [];
  for (let k = first; k <= last; k++) {
    const value = k * steps.minor;
    const screen = (value - centre) * zoom + length / 2;
    const r = ((k % steps.per) + steps.per) % steps.per;
    if (r === 0) out.push({ screen, level: 2, label: text(value) });
    else if (steps.per % 2 === 0 && r === steps.per / 2) out.push({ screen, level: 1 });
    else out.push({ screen, level: 0 });
  }
  return out;
}
