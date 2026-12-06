// SPDX-License-Identifier: GPL-3.0-or-later

// The geometry of SVG (docs/adr/0054): affine transforms and the
// `transform` attribute, path data (`d`) read into runs of points with the
// handles of cubic curves, and the basic shapes (rect, circle, ellipse,
// line, polyline, polygon) as such runs. Quadratic curves and arcs become
// cubic curves, as in SVG 1.1's implementation notes
// (https://www.w3.org/TR/SVG11/implnote.html#ArcImplementationNotes).

import {
  IDENTITY,
  multiply,
  rotate,
  scale,
  translate,
  type Matrix,
  type Run,
  type XY,
} from "./matrix.ts";

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

/** The numbers in a list ("10, 20 30"), as SVG writes them. */
export function numbers(text: string): number[] {
  return (text.match(NUMBER) ?? []).map(Number).filter(Number.isFinite);
}

/** A `transform` attribute; null when it cannot be read (the element is then not drawn, as in browsers). */
export function parseTransform(text: string): Matrix | null {
  let m: Matrix = IDENTITY;
  const re = /\s*,?\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gy;
  let at = 0;
  const source = text.trim();
  while (at < source.length) {
    re.lastIndex = at;
    const found = re.exec(source);
    if (found === null) return null;
    at = re.lastIndex;
    const v = numbers(found[2]!);
    let t: Matrix;
    switch (found[1]) {
      case "matrix":
        if (v.length !== 6) return null;
        t = [v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!];
        break;
      case "translate":
        if (v.length < 1 || v.length > 2) return null;
        t = translate(v[0]!, v[1] ?? 0);
        break;
      case "scale":
        if (v.length < 1 || v.length > 2) return null;
        t = scale(v[0]!, v[1] ?? v[0]!);
        break;
      case "rotate": {
        if (v.length !== 1 && v.length !== 3) return null;
        const r = rotate((v[0]! * Math.PI) / 180);
        t =
          v.length === 3
            ? multiply(translate(v[1]!, v[2]!), multiply(r, translate(-v[1]!, -v[2]!)))
            : r;
        break;
      }
      case "skewX":
        if (v.length !== 1) return null;
        t = [1, 0, Math.tan((v[0]! * Math.PI) / 180), 1, 0, 0];
        break;
      default:
        if (v.length !== 1) return null;
        t = [1, Math.tan((v[0]! * Math.PI) / 180), 0, 1, 0, 0];
    }
    m = multiply(m, t);
  }
  return m;
}

/** Builds runs from moves, lines, cubics and closes. */
class RunBuilder {
  readonly runs: Run[] = [];
  #points: { x: number; y: number; in?: XY; out?: XY }[] = [];

  move(p: XY): void {
    this.#finish(false);
    this.#points = [{ x: p.x, y: p.y }];
  }

  line(p: XY): void {
    if (this.#points.length === 0) this.#points.push({ x: p.x, y: p.y });
    else this.#points.push({ x: p.x, y: p.y });
  }

  cubic(c1: XY, c2: XY, p: XY): void {
    const last = this.#points[this.#points.length - 1];
    if (last === undefined) return;
    last.out = c1;
    this.#points.push({ x: p.x, y: p.y, in: c2 });
  }

  close(): void {
    this.#finish(true);
  }

  end(): Run[] {
    this.#finish(false);
    return this.runs;
  }

  #finish(closed: boolean): void {
    const points = this.#points;
    this.#points = [];
    if (points.length === 0) return;
    if (closed && points.length > 1) {
      // A last point on the first is the same point: its curve's handle goes there.
      const first = points[0]!;
      const last = points[points.length - 1]!;
      if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) {
        points.pop();
        if (last.in !== undefined) first.in = last.in;
      }
    }
    this.runs.push({ closed, points });
  }
}

/** The cubic curves of an arc of an ellipse, in SVG's endpoint form (1.1, appendix F.6). */
function arcCubics(
  from: XY,
  rxIn: number,
  ryIn: number,
  angle: number,
  large: boolean,
  sweep: boolean,
  to: XY,
): [XY, XY, XY][] {
  if (from.x === to.x && from.y === to.y) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [[from, to, to]];
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from.x - to.x) / 2;
  const dy = (from.y - to.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from.x + to.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (from.y + to.y) / 2;
  const angleOf = (ux: number, uy: number, vx: number, vy: number): number => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angleOf(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angleOf(
    (x1 - cx1) / rx,
    (y1 - cy1) / ry,
    (-x1 - cx1) / rx,
    (-y1 - cy1) / ry,
  );
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  else if (sweep && delta < 0) delta += 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / parts;
  const t = (4 / 3) * Math.tan(step / 4);
  const point = (theta: number): XY => {
    const ex = rx * Math.cos(theta);
    const ey = ry * Math.sin(theta);
    return { x: cx + cos * ex - sin * ey, y: cy + sin * ex + cos * ey };
  };
  const derivative = (theta: number): XY => {
    const ex = -rx * Math.sin(theta);
    const ey = ry * Math.cos(theta);
    return { x: cos * ex - sin * ey, y: sin * ex + cos * ey };
  };
  const out: [XY, XY, XY][] = [];
  for (let i = 0; i < parts; i++) {
    const a0 = theta1 + i * step;
    const a1 = a0 + step;
    const p0 = point(a0);
    const p1 = i === parts - 1 ? to : point(a1);
    const d0 = derivative(a0);
    const d1 = derivative(a1);
    out.push([
      { x: p0.x + t * d0.x, y: p0.y + t * d0.y },
      { x: p1.x - t * d1.x, y: p1.y - t * d1.y },
      p1,
    ]);
  }
  return out;
}

/**
 * Path data read into runs, in the element's own units. An error ends the
 * path there, and what came before is kept, as SVG says
 * (https://www.w3.org/TR/SVG2/paths.html#PathDataErrorHandling).
 */
export function parsePathData(d: string): Run[] {
  const b = new RunBuilder();
  // Anything else than commands, numbers and separators is an error token, which ends the path.
  const tokens =
    d.match(/[MmZzLlHhVvCcSsQqTtAa]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[^\s,]/g) ??
    [];
  // A path starts with a move; one that does not is an error from the start.
  if (tokens[0] !== "M" && tokens[0] !== "m") return [];
  let i = 0;
  let cmd = "";
  let cur: XY = { x: 0, y: 0 };
  let start: XY = { x: 0, y: 0 };
  let lastCubic: XY | null = null;
  let lastQuad: XY | null = null;
  let open = false;
  const num = (): number | null => {
    const t = tokens[i];
    if (t === undefined || /[a-zA-Z]/.test(t)) return null;
    const n = Number(t);
    if (!Number.isFinite(n)) return null;
    i++;
    return Number(t);
  };
  // Arc flags may be written without separators ("a1 1 0 00 10 10").
  const flag = (): boolean | null => {
    const t = tokens[i];
    if (t === undefined) return null;
    if (t === "0" || t === "1") {
      i++;
      return t === "1";
    }
    if (/^[01]/.test(t)) {
      tokens[i] = t.slice(1);
      return t[0] === "1";
    }
    return null;
  };
  outer: while (i < tokens.length) {
    const t = tokens[i]!;
    if (/[a-zA-Z]/.test(t)) {
      cmd = t;
      i++;
    } else if (cmd === "") break;
    else if (cmd === "M") cmd = "L";
    else if (cmd === "m") cmd = "l";
    const rel = cmd === cmd.toLowerCase();
    const at = (x: number, y: number): XY =>
      rel ? { x: cur.x + x, y: cur.y + y } : { x, y };
    const upper = cmd.toUpperCase();
    if (upper !== "M" && !open && upper !== "Z") {
      // Drawing after a close starts again where the run started.
      b.move(start);
      open = true;
    }
    switch (upper) {
      case "M": {
        const x = num();
        const y = num();
        if (x === null || y === null) break outer;
        cur = at(x, y);
        start = cur;
        b.move(cur);
        open = true;
        lastCubic = lastQuad = null;
        continue;
      }
      case "Z":
        if (open) b.close();
        open = false;
        cur = start;
        lastCubic = lastQuad = null;
        // Z takes no numbers: a number after it repeats nothing.
        if (i < tokens.length && !/[a-zA-Z]/.test(tokens[i]!)) break outer;
        continue;
      case "L": {
        const x = num();
        const y = num();
        if (x === null || y === null) break outer;
        cur = at(x, y);
        b.line(cur);
        lastCubic = lastQuad = null;
        continue;
      }
      case "H": {
        const x = num();
        if (x === null) break outer;
        cur = { x: rel ? cur.x + x : x, y: cur.y };
        b.line(cur);
        lastCubic = lastQuad = null;
        continue;
      }
      case "V": {
        const y = num();
        if (y === null) break outer;
        cur = { x: cur.x, y: rel ? cur.y + y : y };
        b.line(cur);
        lastCubic = lastQuad = null;
        continue;
      }
      case "C":
      case "S": {
        let c1: XY;
        if (upper === "C") {
          const x1 = num();
          const y1 = num();
          if (x1 === null || y1 === null) break outer;
          c1 = at(x1, y1);
        } else
          c1 = lastCubic
            ? { x: 2 * cur.x - lastCubic.x, y: 2 * cur.y - lastCubic.y }
            : cur;
        const x2 = num();
        const y2 = num();
        const x = num();
        const y = num();
        if (x2 === null || y2 === null || x === null || y === null) break outer;
        const c2 = at(x2, y2);
        const p = at(x, y);
        b.cubic(c1, c2, p);
        cur = p;
        lastCubic = c2;
        lastQuad = null;
        continue;
      }
      case "Q":
      case "T": {
        let q: XY;
        if (upper === "Q") {
          const x1 = num();
          const y1 = num();
          if (x1 === null || y1 === null) break outer;
          q = at(x1, y1);
        } else
          q = lastQuad ? { x: 2 * cur.x - lastQuad.x, y: 2 * cur.y - lastQuad.y } : cur;
        const x = num();
        const y = num();
        if (x === null || y === null) break outer;
        const p = at(x, y);
        b.cubic(
          { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) },
          { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) },
          p,
        );
        cur = p;
        lastQuad = q;
        lastCubic = null;
        continue;
      }
      case "A": {
        const rx = num();
        const ry = num();
        const angle = num();
        const large = flag();
        const sweep = flag();
        const x = num();
        const y = num();
        if (
          rx === null ||
          ry === null ||
          angle === null ||
          large === null ||
          sweep === null ||
          x === null ||
          y === null
        )
          break outer;
        const p = at(x, y);
        for (const [c1, c2, end] of arcCubics(cur, rx, ry, angle, large, sweep, p)) {
          if (c1 === cur && c2 === p) b.line(p);
          else b.cubic(c1, c2, end);
        }
        cur = p;
        lastCubic = lastQuad = null;
        continue;
      }
      default:
        break outer;
    }
  }
  return b.end();
}

/** Kappa: the handle length of a quarter circle as a cubic, for radius 1. */
const KAPPA = (4 / 3) * (Math.SQRT2 - 1);

/** An ellipse as four cubic curves, clockwise from the right. */
export function ellipseRun(cx: number, cy: number, rx: number, ry: number): Run {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    closed: true,
    points: [
      {
        x: cx + rx,
        y: cy,
        in: { x: cx + rx, y: cy - ky },
        out: { x: cx + rx, y: cy + ky },
      },
      {
        x: cx,
        y: cy + ry,
        in: { x: cx + kx, y: cy + ry },
        out: { x: cx - kx, y: cy + ry },
      },
      {
        x: cx - rx,
        y: cy,
        in: { x: cx - rx, y: cy + ky },
        out: { x: cx - rx, y: cy - ky },
      },
      {
        x: cx,
        y: cy - ry,
        in: { x: cx - kx, y: cy - ry },
        out: { x: cx + kx, y: cy - ry },
      },
    ],
  };
}

/** A rectangle, with rounded corners of radii rx and ry (already fitted), clockwise. */
export function rectRun(
  x: number,
  y: number,
  w: number,
  h: number,
  rx: number,
  ry: number,
): Run {
  if (rx <= 0 || ry <= 0)
    return {
      closed: true,
      points: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    };
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const r = x + w;
  const bt = y + h;
  return {
    closed: true,
    points: [
      { x: x + rx, y, in: { x: x + rx - kx, y } },
      { x: r - rx, y, out: { x: r - rx + kx, y } },
      { x: r, y: y + ry, in: { x: r, y: y + ry - ky } },
      { x: r, y: bt - ry, out: { x: r, y: bt - ry + ky } },
      { x: r - rx, y: bt, in: { x: r - rx + kx, y: bt } },
      { x: x + rx, y: bt, out: { x: x + rx - kx, y: bt } },
      { x, y: bt - ry, in: { x, y: bt - ry + ky } },
      { x, y: y + ry, out: { x, y: y + ry - ky } },
    ],
  };
}

/** Points of a `points` attribute (polyline, polygon); an odd last number is dropped, as SVG says. */
export function pointList(text: string): XY[] {
  const v = numbers(text);
  const out: XY[] = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push({ x: v[i]!, y: v[i + 1]! });
  return out;
}

/** A run backwards: the same outline, drawn the other way. */
export function reverseRun(run: Run): Run {
  const points = [...run.points].reverse().map((p) => ({
    x: p.x,
    y: p.y,
    ...(p.out !== undefined ? { in: p.out } : {}),
    ...(p.in !== undefined ? { out: p.in } : {}),
  }));
  return { closed: run.closed, points };
}

/** A run as a polygon: each curve in eight straight steps. */
function polygon(run: Run): XY[] {
  const out: XY[] = [];
  const n = run.points.length;
  const segments = run.closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const p0 = run.points[i]!;
    const p3 = run.points[(i + 1) % n]!;
    out.push({ x: p0.x, y: p0.y });
    if (p0.out === undefined && p3.in === undefined) continue;
    const c1 = p0.out ?? p0;
    const c2 = p3.in ?? p3;
    for (let k = 1; k < 8; k++) {
      const t = k / 8;
      const u = 1 - t;
      out.push({
        x:
          u * u * u * p0.x +
          3 * u * u * t * c1.x +
          3 * u * t * t * c2.x +
          t * t * t * p3.x,
        y:
          u * u * u * p0.y +
          3 * u * u * t * c1.y +
          3 * u * t * t * c2.y +
          t * t * t * p3.y,
      });
    }
  }
  if (!run.closed && n > 0) out.push(run.points[n - 1]!);
  return out;
}

function area(poly: readonly XY[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function inside(p: XY, poly: readonly XY[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      hit = !hit;
  }
  return hit;
}

/**
 * Runs filled by the even-odd rule, turned so that the nonzero rule (which
 * shapes fill by) fills the same: each closed run goes the way its depth
 * says, the outermost one way, a hole in it the other, an island in the hole
 * the first way again. Exact for runs that do not cross each other or
 * themselves, which is how drawings with holes are made; `exact` is false
 * where runs cross.
 */
export function evenOddAsNonzero(runs: readonly Run[]): { runs: Run[]; exact: boolean } {
  const closed = runs.map((run) =>
    run.closed && run.points.length > 2 ? polygon(run) : null,
  );
  let exact = true;
  const out = runs.map((run, i) => {
    const poly = closed[i];
    if (poly === null || poly === undefined) return run;
    let depth = 0;
    let crossing = false;
    closed.forEach((other, j) => {
      if (j === i || other === null || other === undefined) return;
      const counts = poly.map((p) => inside(p, other));
      const all = counts.every(Boolean);
      if (all) depth++;
      else if (counts.some(Boolean)) crossing = true;
    });
    if (crossing) exact = false;
    const want = depth % 2 === 0 ? 1 : -1;
    return Math.sign(area(poly)) === want || area(poly) === 0 ? run : reverseRun(run);
  });
  return { runs: out, exact };
}
