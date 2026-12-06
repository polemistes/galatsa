// SPDX-License-Identifier: GPL-3.0-or-later

// The outline of a PowerPoint shape (docs/adr/0056): a preset geometry
// (prstGeom, ECMA-376 part 1, 20.1.9.18) becomes one of our shape kinds where
// one draws the same, with its adjustments as the kind's parameters, or
// points written here for a few common ones; a custom geometry (custGeom,
// 20.1.9.8) becomes a free shape, its guides worked out by the formula
// language of 20.1.9.11. A preset none of these covers is drawn as a
// rectangle, and the report names it.
//
// Points are in the shape's box (EMU, from its top-left corner, unturned and
// unflipped); the caller flips and fits them.

import type { Json } from "@galatsa/core";
import type { XmlElement } from "@galatsa/extension-svg/xml";
import { attr, child, children, intAttr, local } from "./package.ts";

/** A point of a run, with the handles of the curves into and out of it. */
export interface RunPoint {
  x: number;
  y: number;
  in?: { x: number; y: number };
  out?: { x: number; y: number };
}

export interface Run {
  closed: boolean;
  points: RunPoint[];
}

/** One of our kinds: its parameters, a corner radius in EMU, and quarter turns clockwise. */
export interface KindGeometry {
  readonly type: "kind";
  readonly kind: string;
  readonly params: Readonly<Record<string, Json>>;
  readonly cornerRadius: number;
  /** The kind is drawn turned by this many quarter turns, in a box with its sides swapped for odd turns. */
  readonly turns: 0 | 1 | 2 | 3;
}

export interface PathGeometry {
  readonly type: "path";
  readonly runs: readonly Run[];
}

export type Geometry = KindGeometry | PathGeometry;

/** A shape's geometry, and the preset it stood in for where it is drawn as a rectangle. */
export interface ReadGeometry {
  readonly geometry: Geometry;
  readonly unknown?: string;
}

const kind = (
  name: string,
  params: Record<string, Json> = {},
  turns: 0 | 1 | 2 | 3 = 0,
  cornerRadius = 0,
): KindGeometry => ({ type: "kind", kind: name, params, cornerRadius, turns });

const RECT = kind("rect");

// ---------------------------------------------------------------------------
// Building runs
// ---------------------------------------------------------------------------

/** Builds runs of points, as a canvas path is built. */
export class RunBuilder {
  readonly runs: Run[] = [];
  #run: Run | null = null;

  moveTo(x: number, y: number): void {
    this.#run = { closed: false, points: [{ x, y }] };
    this.runs.push(this.#run);
  }

  #current(): Run {
    if (this.#run === null) this.moveTo(0, 0);
    return this.#run!;
  }

  #last(): RunPoint {
    const run = this.#current();
    return run.points[run.points.length - 1]!;
  }

  lineTo(x: number, y: number): void {
    this.#current().points.push({ x, y });
  }

  cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.#last().out = { x: x1, y: y1 };
    this.#current().points.push({ x, y, in: { x: x2, y: y2 } });
  }

  quadTo(x1: number, y1: number, x: number, y: number): void {
    const p = this.#last();
    this.cubicTo(
      p.x + ((x1 - p.x) * 2) / 3,
      p.y + ((y1 - p.y) * 2) / 3,
      x + ((x1 - x) * 2) / 3,
      y + ((y1 - y) * 2) / 3,
      x,
      y,
    );
  }

  /**
   * An arc of an ellipse of radii `wr` and `hr` from the current point, which
   * lies on it at the angle `start`, sweeping `sweep` (radians, clockwise on
   * the screen). The angles are the ones seen from the ellipse's centre, not
   * the ellipse's parameter, as DrawingML has them.
   */
  arcTo(wr: number, hr: number, start: number, sweep: number): void {
    const p = this.#last();
    const param = (a: number) => Math.atan2(wr * Math.sin(a), hr * Math.cos(a));
    const t0 = param(start);
    let t1 = param(start + sweep);
    if (Math.abs(sweep) >= 2 * Math.PI - 1e-9) t1 = t0 + Math.sign(sweep) * 2 * Math.PI;
    else if (sweep > 0) while (t1 <= t0) t1 += 2 * Math.PI;
    else if (sweep < 0) while (t1 >= t0) t1 -= 2 * Math.PI;
    else return;
    const cx = p.x - wr * Math.cos(t0);
    const cy = p.y - hr * Math.sin(t0);
    const pieces = Math.max(1, Math.ceil(Math.abs(t1 - t0) / (Math.PI / 2) - 1e-9));
    const step = (t1 - t0) / pieces;
    const k = (4 / 3) * Math.tan(step / 4);
    for (let i = 0; i < pieces; i++) {
      const a = t0 + i * step;
      const b = a + step;
      this.cubicTo(
        cx + wr * (Math.cos(a) - k * Math.sin(a)),
        cy + hr * (Math.sin(a) + k * Math.cos(a)),
        cx + wr * (Math.cos(b) + k * Math.sin(b)),
        cy + hr * (Math.sin(b) - k * Math.cos(b)),
        cx + wr * Math.cos(b),
        cy + hr * Math.sin(b),
      );
    }
  }

  close(): void {
    const run = this.#run;
    if (run === null) return;
    run.closed = true;
    // The closing point is the first one again: drop it, the run closes itself.
    const first = run.points[0]!;
    const last = run.points[run.points.length - 1]!;
    if (run.points.length > 1 && near(first, last)) {
      run.points.pop();
      if (last.in !== undefined) first.in = last.in;
    }
    this.#run = null;
  }

  polygon(points: readonly (readonly [number, number])[]): void {
    points.forEach(([x, y], i) => (i === 0 ? this.moveTo(x, y) : this.lineTo(x, y)));
    this.close();
  }
}

function near(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
}

// ---------------------------------------------------------------------------
// The formula language of guides (ECMA-376 part 1, 20.1.9.11)
// ---------------------------------------------------------------------------

/** 60 000ths of a degree to radians. */
const ANGLE = Math.PI / 180 / 60000;

/** The guides every geometry has, for a box of `w` by `h`. */
function builtIns(w: number, h: number): Map<string, number> {
  const ss = Math.min(w, h);
  const out = new Map<string, number>([
    ["w", w],
    ["h", h],
    ["l", 0],
    ["t", 0],
    ["r", w],
    ["b", h],
    ["hc", w / 2],
    ["vc", h / 2],
    ["ss", ss],
    ["ls", Math.max(w, h)],
    ["cd2", 10800000],
    ["cd4", 5400000],
    ["cd8", 2700000],
    ["3cd4", 16200000],
    ["3cd8", 8100000],
    ["5cd8", 13500000],
    ["7cd8", 18900000],
  ]);
  for (const n of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) {
    out.set(`wd${n}`, w / n);
    out.set(`hd${n}`, h / n);
    out.set(`ssd${n}`, ss / n);
  }
  out.set("hd5", h / 5);
  return out;
}

/** Works out guides in order; a guide that cannot be read is 0. */
export function evaluateGuides(
  lists: readonly (XmlElement | null)[],
  w: number,
  h: number,
): Map<string, number> {
  const values = builtIns(w, h);
  const arg = (token: string | undefined): number => {
    if (token === undefined) return 0;
    const known = values.get(token);
    if (known !== undefined) return known;
    const n = Number(token);
    return Number.isFinite(n) ? n : 0;
  };
  for (const list of lists) {
    for (const gd of list === null ? [] : children(list, "gd")) {
      const name = attr(gd, "name");
      const formula = (attr(gd, "fmla") ?? "").trim().split(/\s+/);
      if (name === undefined) continue;
      const [op, ...rest] = formula;
      const [x, y, z] = [arg(rest[0]), arg(rest[1]), arg(rest[2])];
      let v: number;
      switch (op) {
        case "*/":
          v = z === 0 ? 0 : (x * y) / z;
          break;
        case "+-":
          v = x + y - z;
          break;
        case "+/":
          v = z === 0 ? 0 : (x + y) / z;
          break;
        case "?:":
          v = x > 0 ? y : z;
          break;
        case "abs":
          v = Math.abs(x);
          break;
        case "at2":
          v = Math.atan2(y, x) / ANGLE;
          break;
        case "cat2":
          v = x * Math.cos(Math.atan2(z, y));
          break;
        case "cos":
          v = x * Math.cos(y * ANGLE);
          break;
        case "max":
          v = Math.max(x, y);
          break;
        case "min":
          v = Math.min(x, y);
          break;
        case "mod":
          v = Math.sqrt(x * x + y * y + z * z);
          break;
        case "pin":
          v = y < x ? x : y > z ? z : y;
          break;
        case "sat2":
          v = x * Math.sin(Math.atan2(z, y));
          break;
        case "sin":
          v = x * Math.sin(y * ANGLE);
          break;
        case "sqrt":
          v = Math.sqrt(Math.max(0, x));
          break;
        case "tan":
          v = x * Math.tan(y * ANGLE);
          break;
        case "val":
          v = x;
          break;
        default:
          v = 0;
      }
      values.set(name, Number.isFinite(v) ? v : 0);
    }
  }
  return values;
}

/** The runs of a custom geometry's paths, in a box of `w` by `h`. */
export function customRuns(geometry: XmlElement, w: number, h: number): Run[] {
  const guides = evaluateGuides(
    [child(geometry, "avLst"), child(geometry, "gdLst")],
    w,
    h,
  );
  const value = (token: string | undefined): number => {
    if (token === undefined) return 0;
    const known = guides.get(token);
    if (known !== undefined) return known;
    const n = Number(token);
    return Number.isFinite(n) ? n : 0;
  };
  const builder = new RunBuilder();
  const list = child(geometry, "pathLst");
  for (const path of list === null ? [] : children(list, "path")) {
    // A path has its own units where it says so; they are stretched over the box.
    const pw = intAttr(path, "w");
    const ph = intAttr(path, "h");
    const sx = pw !== undefined && pw > 0 ? w / pw : 1;
    const sy = ph !== undefined && ph > 0 ? h / ph : 1;
    const pt = (element: XmlElement | undefined): [number, number] => [
      value(attr(element, "x")) * sx,
      value(attr(element, "y")) * sy,
    ];
    for (const command of children(path)) {
      const points = children(command, "pt");
      switch (local(command)) {
        case "moveTo":
          builder.moveTo(...pt(points[0]));
          break;
        case "lnTo":
          builder.lineTo(...pt(points[0]));
          break;
        case "cubicBezTo":
          builder.cubicTo(...pt(points[0]), ...pt(points[1]), ...pt(points[2]));
          break;
        case "quadBezTo":
          builder.quadTo(...pt(points[0]), ...pt(points[1]));
          break;
        case "arcTo":
          builder.arcTo(
            value(attr(command, "wR")) * sx,
            value(attr(command, "hR")) * sy,
            value(attr(command, "stAng")) * ANGLE,
            value(attr(command, "swAng")) * ANGLE,
          );
          break;
        case "close":
          builder.close();
          break;
        default:
          break;
      }
    }
  }
  return builder.runs.filter((run) => run.points.length > 1);
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

/**
 * The adjustments of a preset (avLst): each "adj" name to its value, in
 * 100 000ths, with the preset's default where the file gives none.
 */
function adjustments(geometry: XmlElement): (name: string, fallback: number) => number {
  const given = new Map<string, number>();
  const list = child(geometry, "avLst");
  for (const gd of list === null ? [] : children(list, "gd")) {
    const name = attr(gd, "name");
    const [op, v] = (attr(gd, "fmla") ?? "").trim().split(/\s+/);
    const n = Number(v);
    if (name !== undefined && op === "val" && Number.isFinite(n)) given.set(name, n);
  }
  return (name, fallback) => given.get(name) ?? fallback;
}

/**
 * The inner radius of PowerPoint's stars by default, as 100 000ths of half
 * the box (adj): written from memory of the presets, so that a star without
 * its own adjustment has about the right points.
 */
const STAR_INNER: { readonly [n: number]: number } = {
  4: 12500,
  5: 19098,
  6: 28868,
  7: 34601,
  8: 37500,
  10: 42533,
  12: 37500,
  16: 37500,
  24: 37500,
  32: 37500,
};

const share = (v: number) => v / 100000;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** A preset drawn as points written here. */
function points(build: (b: RunBuilder) => void): PathGeometry {
  const builder = new RunBuilder();
  build(builder);
  return { type: "path", runs: builder.runs };
}

/** The geometry of a preset, in a box of `w` by `h` (EMU); undefined for one not covered. */
function preset(
  name: string,
  geometry: XmlElement,
  w: number,
  h: number,
): Geometry | undefined {
  const adj = adjustments(geometry);
  const ss = Math.min(w, h);
  switch (name) {
    case "rect":
    case "flowChartProcess":
      return RECT;
    case "roundRect":
      return kind("rect", {}, 0, ss * share(clamp(adj("adj", 16667), 0, 50000)));
    case "flowChartAlternateProcess":
      return kind("rect", {}, 0, ss / 6);
    case "flowChartTerminator":
      return kind("rect", {}, 0, ss / 2);
    case "ellipse":
    case "flowChartConnector":
      return kind("ellipse");
    case "triangle":
    case "flowChartExtract":
      return kind("triangle", { apexX: clamp(share(adj("adj", 50000)), 0, 1) });
    case "flowChartMerge":
      return kind("triangle", { apexX: 0.5 }, 2);
    case "rtTriangle":
      return kind("triangle", { apexX: 0 });
    case "parallelogram":
      return w > 0
        ? kind("parallelogram", {
            slant: clamp(
              (ss * share(clamp(adj("adj", 25000), 0, 100000 * (w / ss)))) / w,
              0,
              1,
            ),
          })
        : RECT;
    case "flowChartInputOutput":
      return kind("parallelogram", { slant: 0.2 });
    case "pentagon":
      return kind("polygon", { sides: 5 });
    case "heptagon":
      return kind("polygon", { sides: 7 });
    case "decagon":
      return kind("polygon", { sides: 10 });
    case "dodecagon":
      return kind("polygon", { sides: 12 });
    case "star4":
    case "star5":
    case "star6":
    case "star7":
    case "star8":
    case "star10":
    case "star12":
    case "star16":
    case "star24":
    case "star32": {
      const tips = Number(name.slice(4));
      return kind("star", {
        tips,
        innerRadius: clamp(adj("adj", STAR_INNER[tips]!) / 50000, 0.05, 1),
      });
    }
    case "plus":
    case "flowChartSummingJunction": {
      if (name !== "plus") return kind("ellipse");
      const inset = ss * share(clamp(adj("adj", 25000), 0, 50000));
      // Our cross has arms of one width; PowerPoint's are as wide as the box less the insets.
      if (Math.abs(w - h) <= ss * 0.01)
        return kind("cross", { armWidth: clamp(1 - (2 * inset) / ss, 0.05, 1) });
      return points((b) =>
        b.polygon([
          [inset, 0],
          [w - inset, 0],
          [w - inset, inset],
          [w, inset],
          [w, h - inset],
          [w - inset, h - inset],
          [w - inset, h],
          [inset, h],
          [inset, h - inset],
          [0, h - inset],
          [0, inset],
          [inset, inset],
        ]),
      );
    }
    case "rightArrow":
    case "leftArrow":
    case "upArrow":
    case "downArrow": {
      // Along the arrow: its length and its thickness.
      const across = name === "upArrow" || name === "downArrow";
      const length = across ? h : w;
      const thick = across ? w : h;
      const head = (Math.min(length, thick) * share(adj("adj2", 50000))) / (length || 1);
      const turns = { rightArrow: 0, downArrow: 1, leftArrow: 2, upArrow: 3 } as const;
      return kind(
        "block-arrow",
        {
          headLength: clamp(head, 0, 1),
          shaftWidth: clamp(share(adj("adj1", 50000)), 0, 1),
        },
        turns[name],
      );
    }
    case "cloud":
    case "cloudCallout":
      return kind("cloud");
    case "wedgeRectCallout":
    case "wedgeRoundRectCallout":
      return kind(
        "speech-bubble",
        {
          tailX: clamp(0.5 + share(adj("adj1", -20833)), -1, 2),
          tailY: clamp(0.5 + share(adj("adj2", 62500)), -1, 2),
        },
        0,
        name === "wedgeRoundRectCallout" ? ss * share(adj("adj3", 16667)) : 0,
      );
    case "leftBracket":
      return kind("bracket", { bracket: "square" });
    case "rightBracket":
      return kind("bracket", { bracket: "square" }, 2);
    case "leftBrace":
      return kind("bracket", {
        bracket: "curly",
        pointY: clamp(share(adj("adj2", 50000)), 0.1, 0.9),
      });
    case "rightBrace":
      return kind(
        "bracket",
        { bracket: "curly", pointY: clamp(1 - share(adj("adj2", 50000)), 0.1, 0.9) },
        2,
      );
    case "diamond":
    case "flowChartDecision":
      return points((b) =>
        b.polygon([
          [w / 2, 0],
          [w, h / 2],
          [w / 2, h],
          [0, h / 2],
        ]),
      );
    case "trapezoid": {
      const x = ss * share(clamp(adj("adj", 25000), 0, 50000 * (w / ss)));
      return points((b) =>
        b.polygon([
          [0, h],
          [x, 0],
          [w - x, 0],
          [w, h],
        ]),
      );
    }
    case "flowChartManualOperation":
      return points((b) =>
        b.polygon([
          [0, 0],
          [w, 0],
          [w * 0.8, h],
          [w * 0.2, h],
        ]),
      );
    case "hexagon": {
      const x = ss * share(clamp(adj("adj", 25000), 0, 50000 * (w / ss)));
      return points((b) =>
        b.polygon([
          [x, 0],
          [w - x, 0],
          [w, h / 2],
          [w - x, h],
          [x, h],
          [0, h / 2],
        ]),
      );
    }
    case "flowChartPreparation":
      return points((b) =>
        b.polygon([
          [w / 5, 0],
          [(w * 4) / 5, 0],
          [w, h / 2],
          [(w * 4) / 5, h],
          [w / 5, h],
          [0, h / 2],
        ]),
      );
    case "octagon": {
      const x = ss * share(clamp(adj("adj", 29289), 0, 50000));
      return points((b) =>
        b.polygon([
          [x, 0],
          [w - x, 0],
          [w, x],
          [w, h - x],
          [w - x, h],
          [x, h],
          [0, h - x],
          [0, x],
        ]),
      );
    }
    case "chevron":
    case "homePlate": {
      const x = Math.min(w, ss * share(clamp(adj("adj", 50000), 0, 100000 * (w / ss))));
      return points((b) =>
        b.polygon(
          name === "chevron"
            ? [
                [0, 0],
                [w - x, 0],
                [w, h / 2],
                [w - x, h],
                [0, h],
                [x, h / 2],
              ]
            : [
                [0, 0],
                [w - x, 0],
                [w, h / 2],
                [w - x, h],
                [0, h],
              ],
        ),
      );
    }
    case "snip1Rect": {
      const x = ss * share(clamp(adj("adj", 16667), 0, 50000));
      return points((b) =>
        b.polygon([
          [0, 0],
          [w - x, 0],
          [w, x],
          [w, h],
          [0, h],
        ]),
      );
    }
    case "leftRightArrow": {
      const half = (h * share(clamp(adj("adj1", 50000), 0, 100000))) / 2;
      const x = Math.min(w / 2, ss * share(adj("adj2", 50000)));
      return points((b) =>
        b.polygon([
          [0, h / 2],
          [x, 0],
          [x, h / 2 - half],
          [w - x, h / 2 - half],
          [w - x, 0],
          [w, h / 2],
          [w - x, h],
          [w - x, h / 2 + half],
          [x, h / 2 + half],
          [x, h],
        ]),
      );
    }
    case "upDownArrow": {
      const half = (w * share(clamp(adj("adj1", 50000), 0, 100000))) / 2;
      const y = Math.min(h / 2, ss * share(adj("adj2", 50000)));
      return points((b) =>
        b.polygon([
          [w / 2, 0],
          [w, y],
          [w / 2 + half, y],
          [w / 2 + half, h - y],
          [w, h - y],
          [w / 2, h],
          [0, h - y],
          [w / 2 - half, h - y],
          [w / 2 - half, y],
          [0, y],
        ]),
      );
    }
    case "donut": {
      const t = ss * share(clamp(adj("adj", 25000), 0, 50000));
      return points((b) => {
        b.moveTo(0, h / 2);
        b.arcTo(w / 2, h / 2, Math.PI, 2 * Math.PI);
        b.close();
        b.moveTo(t, h / 2);
        b.arcTo(w / 2 - t, h / 2 - t, Math.PI, -2 * Math.PI);
        b.close();
      });
    }
    case "frame": {
      const t = ss * share(clamp(adj("adj1", 12500), 0, 50000));
      return points((b) => {
        b.polygon([
          [0, 0],
          [w, 0],
          [w, h],
          [0, h],
        ]);
        b.polygon([
          [t, t],
          [t, h - t],
          [w - t, h - t],
          [w - t, t],
        ]);
      });
    }
    case "can":
    case "flowChartMagneticDisk": {
      const ry =
        name === "can" ? (ss * share(clamp(adj("adj", 25000), 0, 50000))) / 2 : h / 6;
      return points((b) => {
        b.moveTo(0, ry);
        b.arcTo(w / 2, ry, Math.PI, Math.PI);
        b.lineTo(w, h - ry);
        b.arcTo(w / 2, ry, 0, Math.PI);
        b.close();
        b.moveTo(0, ry);
        b.arcTo(w / 2, ry, Math.PI, -Math.PI);
      });
    }
    case "flowChartDocument":
      return points((b) => {
        b.moveTo(0, 0);
        b.lineTo(w, 0);
        b.lineTo(w, h * 0.83);
        b.cubicTo(w * 0.67, h * 0.75, w * 0.33, h * 1.05, 0, h * 0.93);
        b.close();
      });
    default:
      return undefined;
  }
}

/** Whether a preset is a line: drawn from corner to corner of its box, never filled. */
export function isLinePreset(name: string): boolean {
  return (
    name === "line" ||
    name === "lineInv" ||
    name.startsWith("straightConnector") ||
    name.startsWith("bentConnector") ||
    name.startsWith("curvedConnector")
  );
}

/**
 * The runs of a line preset in a box of `w` by `h`: from the top-left corner
 * to the bottom-right one (from the bottom-left for lineInv), bent or curved
 * as the connector is.
 */
export function lineRuns(
  name: string,
  geometry: XmlElement | null,
  w: number,
  h: number,
): Run[] {
  const adj = geometry === null ? () => 50000 : adjustments(geometry);
  const b = new RunBuilder();
  if (name === "lineInv") {
    b.moveTo(0, h);
    b.lineTo(w, 0);
  } else if (name === "bentConnector2") {
    b.moveTo(0, 0);
    b.lineTo(w, 0);
    b.lineTo(w, h);
  } else if (name.startsWith("bentConnector")) {
    const x = w * share(adj("adj1", 50000));
    b.moveTo(0, 0);
    b.lineTo(x, 0);
    b.lineTo(x, h);
    b.lineTo(w, h);
  } else if (name === "curvedConnector2") {
    b.moveTo(0, 0);
    b.cubicTo(w / 2, 0, w, h / 2, w, h);
  } else if (name.startsWith("curvedConnector")) {
    const x = w * share(adj("adj1", 50000));
    b.moveTo(0, 0);
    b.cubicTo(x / 2, 0, x, h / 4, x, h / 2);
    b.cubicTo(x, (h * 3) / 4, (x + w) / 2, h, w, h);
  } else {
    b.moveTo(0, 0);
    b.lineTo(w, h);
  }
  return b.runs;
}

/** The geometry of a shape's properties (spPr): its preset or custom outline, a rectangle without either. */
export function readGeometry(
  spPr: XmlElement | null,
  w: number,
  h: number,
): ReadGeometry {
  const custom = child(spPr, "custGeom");
  if (custom !== null) {
    const runs = customRuns(custom, w, h);
    return runs.length > 0 ? { geometry: { type: "path", runs } } : { geometry: RECT };
  }
  const prst = child(spPr, "prstGeom");
  if (prst === null) return { geometry: RECT };
  const name = attr(prst, "prst") ?? "rect";
  const known = preset(name, prst, w, h);
  return known !== undefined ? { geometry: known } : { geometry: RECT, unknown: name };
}
