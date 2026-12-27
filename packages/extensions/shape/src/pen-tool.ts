// SPDX-License-Identifier: GPL-3.0-or-later

// The pen tool (docs/adr/0053): draws a free shape point by point. A click
// puts a corner, a drag puts a smooth point whose handles follow the drag
// (the curve leaves the point the way the pointer went). Shift keeps the
// line from the last point to steps of 15 degrees. A click on the first
// point closes the shape and finishes it; a click on the last point (a
// double click) or Enter finishes it open. Backspace takes the last point
// back, Escape drops the whole drawing. Nothing is written until the shape
// is finished; then one insert command makes it, one undo step. The shape
// goes into the frame the first click is in, placed from the pointer in
// that frame's own space, so it is exact at any zoom.

import { Resolver, type ElementId, type Json, type Point } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type {
  DrawContext,
  ToolDefinition,
  ToolHandler,
  ToolKeyEvent,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import {
  contextIn,
  drawingParent,
  pointIn,
  snapDistances,
} from "@galatsa/extension-select";
import { lookOfArea, styleOfArea } from "./areas.ts";
import { resolveEnds } from "./connect.ts";
import { drawShape } from "./draw.ts";
import { drawFastening, fasteningUnder } from "./end-handles.ts";
import { drawSpot, GroundLines, inSteps, sparse, thinnedWays } from "./ground-lines.ts";
import { shapeLabel, type ShapeKind } from "./kind.ts";
import { isCourse } from "./kinds/course.ts";
import { fastenWrites, type Fastening } from "./kinds/ends.ts";
import { NODES_KEY } from "./kinds/path.ts";
import {
  areOnLines,
  closed,
  layNext,
  pointsOf,
  type Closed,
  type Laid,
  type Put,
} from "./laid.ts";
import { newShapeData, readShape, type KindTable, type ShapeStyle } from "./model.ts";
import {
  fitNodes,
  MAX_POINTS,
  nodesJson,
  smoothPoint,
  type NodePoint,
  type NodeXY,
  type SubPath,
} from "./nodes.ts";
import {
  ANGLE_STEP,
  CLICK_SLOP,
  MODIFIER_KEYS,
  newStyleAt,
  shapeTool,
  type InsertShapeArgs,
} from "./tool.ts";

export const PEN_TOOL_NAME = "pen";

/** A press this close to the first or last point, in CSS pixels, is on it. */
export const PEN_HIT_PX = 8;
/** Points are drawn this many CSS pixels across. */
const POINT_PX = 7;
const ACCENT = "#2563eb";
/** A line that follows nothing, though both its ends are on lines. */
const APART = "#b45309";

/** Where a point goes from the last one, with Shift held to steps of ANGLE_STEP. */
function snapAngle(from: Point, to: Point): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const angle =
    Math.round(Math.atan2(to.y - from.y, to.x - from.x) / ANGLE_STEP) * ANGLE_STEP;
  return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
}

/**
 * The insert arguments for points in a frame's space (`parent`): the box
 * fitted to them, the points as fractions of it. Undefined for fewer than
 * two points. `kind` is a kind with points of its own.
 */
export function penShape(
  points: readonly NodePoint[],
  closed: boolean,
  parent: ElementId | null,
  kind = "path",
): Omit<InsertShapeArgs, "style"> | undefined {
  if (points.length < 2) return undefined;
  const run: SubPath = { closed, points };
  const fitted = fitNodes([run], { x: 0, y: 0, w: 0, h: 0, rot: 0 });
  if (fitted === null) return undefined;
  return {
    kind,
    ...fitted.box,
    parent,
    params: { [NODES_KEY]: nodesJson(fitted.nodes) },
  };
}

/** Points with a smooth line through them: handles at the points that have none. */
function through(points: readonly NodePoint[]): readonly NodePoint[] {
  if (points.length < 3) return points;
  const run: SubPath = { closed: false, points };
  return points.map((p, i) =>
    p.in === undefined && p.out === undefined ? smoothPoint(run, i) : p,
  );
}

/** How long the steps are that a front line follows a border in, in widths of its line. */
const STEP = 3;

/**
 * A front line is as wide as a small fjord: it goes along a coast and not into every
 * cove, where its teeth would lie over each other. An area has every point.
 */
function coarse(laid: readonly Laid[], width: number): readonly Laid[] {
  return laid.map((one, i) =>
    one.way === null
      ? one
      : { ...one, way: inSteps([laid[i - 1]!.at, ...one.way, one.at], STEP * width) },
  );
}

/**
 * The points of a front line whose ends are put on elements: they stand on those, as
 * a line's ends do (docs/adr/0063). Not an end that follows something else there.
 */
function fastened(
  laid: readonly Laid[],
  points: readonly NodePoint[],
): {
  readonly points: readonly NodePoint[];
  /** The parameters that fasten the ends. */
  readonly fast?: Readonly<Record<string, Json>>;
} {
  const [first, last] = [laid[0]!, laid.at(-1)!];
  const over = [
    laid[1]?.way == null ? first.put.over : null,
    last.way === null && last !== first ? last.put.over : null,
  ] as const;
  if (points.length < 2 || (over[0] === null && over[1] === null)) return { points };
  const fast = over.map((o): Fastening | null =>
    o === null ? null : { el: o.id, at: o.at },
  ) as [Fastening | null, Fastening | null];
  const ends = resolveEnds([points[0]!, points.at(-1)!], fast, [
    over[0]?.box,
    over[1]?.box,
  ]).points;
  const moved = (p: NodePoint, to: Point): NodePoint => {
    const by = (q: NodeXY): NodeXY => ({ x: q.x + to.x - p.x, y: q.y + to.y - p.y });
    return {
      ...to,
      ...(p.in === undefined ? {} : { in: by(p.in) }),
      ...(p.out === undefined ? {} : { out: by(p.out) }),
    };
  };
  return {
    points: points.map((p, i) =>
      i === 0 ? moved(p, ends[0]) : i === points.length - 1 ? moved(p, ends[1]) : p,
    ),
    fast: { ...fastenWrites(0, fast[0]), ...fastenWrites(1, fast[1]) },
  };
}

/** The most points a drawing is made with; the rest is for the edge of the world, where a map cuts it. */
const MOST = MAX_POINTS * 0.95;

/** A drawing with ways of fewer points, where there are more than a shape can have. */
function withFewerPoints({ laid, way }: Closed): Closed {
  const [first, last] = [laid[0], laid.at(-1)];
  if (first === undefined || last === undefined) return { laid, way };
  /** The ways with their ends, which stay. */
  const ways = laid.flatMap((one, i) =>
    one.way === null ? [] : [[laid[i - 1]!.at, ...one.way, one.at]],
  );
  if (way !== null) ways.push([last.at, ...way, first.at]);
  const room = MOST - laid.length;
  const thin = thinnedWays(ways, room).map((points) => points.slice(1, -1));
  let next = 0;
  return {
    laid: laid.map((one) => (one.way === null ? one : { ...one, way: thin[next++]! })),
    way: way === null ? null : thin[next]!,
  };
}

/** The pen tool, which runs `insertCommand` with InsertShapeArgs. */
export function penTool(
  table: KindTable,
  typeId: string,
  insertCommand: string,
): ToolDefinition {
  const kind = table.kinds.get("path")!;
  return {
    name: PEN_TOOL_NAME,
    label: shapeLabel("pen"),
    description: shapeLabel("pen.description"),
    shortcuts: ["d"],
    quick: false,
    group: "shapes",
    cursor: "crosshair",
    commands: [insertCommand],
    start: (session) => penHandler(session, table, typeId, insertCommand, kind),
  };
}

/** A pen's handler, which also says whether a drawing is under way. */
export interface PenHandler extends ToolHandler {
  drawing(): boolean;
}

/** What a click would make: the drawing with the point that comes, and what closes it. */
interface Next extends Closed {
  /** The pointer is on the first point: a click closes the shape and ends the drawing. */
  readonly isClosing: boolean;
}

/**
 * What the pen does with the pointer and the keys, drawing a free shape or
 * the line of a course. A course (a front line) is never closed, and goes
 * smoothly through the points that are clicked. With `closes`, it draws an area:
 * whatever ends it closes it.
 */
export function penHandler(
  session: ToolSession,
  table: KindTable,
  typeId: string,
  insertCommand: string,
  kind: ShapeKind,
  { closes = false }: { readonly closes?: boolean } = {},
): PenHandler {
  const course = isCourse(kind);
  const services = () => session.environment().services;
  const zoom = (): number => {
    const z = services().camera.get().zoom;
    return z > 0 && Number.isFinite(z) ? z : 1;
  };
  /** The points as they were put down, and where they came to be; and the frame they go in. */
  let puts: Put[] = [];
  let laid: readonly Laid[] = [];
  /** `laid` as it was before each of them, which can move the one before it to a line. */
  let before: (readonly Laid[])[] = [];
  let parent: ElementId | null = null;
  /** The point being put down while the button is held, and where the press was. */
  let press: { screen: Point; dragged: boolean } | null = null;
  /** Where the pointer is, for the line to it. */
  let hover: ToolPointerEvent | null = null;
  /** How an area looks where the drawing began; null where nothing there says how. */
  let look: Partial<ShapeStyle> | null = null;
  /** Which way is wanted to the next point, and which to close the shape. */
  let turn = 0;
  let closingTurn = 0;
  let next: Next | null = null;

  /** Puts a point down. */
  const add = (put: Put): void => {
    puts.push(put);
    before.push(laid);
    laid = layNext(laid, put, lines);
  };
  // The lines may come when something is drawn already: then it goes to them.
  const lines = new GroundLines(session, () => {
    const again = puts;
    [puts, before, laid] = [[], [], []];
    again.forEach(add);
    changed();
  });
  const at = (event: ToolPointerEvent): Point => pointIn(services().scene, event, parent);
  const near = (a: Point, b: Point): boolean =>
    Math.hypot(a.x - b.x, a.y - b.y) * zoom() <= PEN_HIT_PX;
  /** Whether a press is on a point: where it was put, or where it came to be. */
  const isOn = (point: Point, one: Laid | undefined): boolean =>
    one !== undefined && (near(point, one.at) || near(point, one.put.at));

  /** A point as a press of `event` puts it down. */
  const putAt = (event: ToolPointerEvent, way = turn): Put => {
    const point = at(event);
    const last = laid.at(-1);
    const { shift, mod } = event.modifiers;
    const env = session.environment();
    const over =
      course && !shift
        ? fasteningUnder(
            session,
            table,
            { id: "", parent },
            event,
            new Resolver(yLookup(env.doc)),
          )
        : null;
    return {
      // With Shift it keeps its angle, and goes to nothing.
      at: shift && last !== undefined ? snapAngle(last.at, point) : point,
      reach: mod || (shift && last !== undefined) ? 0 : snapDistances(zoom()).tolerance,
      turn: way,
      over,
    };
  };

  /** What a click where the pointer is would make: worked out when something it depends on changes. */
  const changed = (): void => {
    next = null;
    if (hover !== null && press === null) {
      const point = at(hover);
      const isClosing = !course && laid.length >= 2 && isOn(point, laid[0]);
      const put = putAt(hover);
      // Asked for also where nothing more is put: what is said of the lines is of here and now.
      if (isClosing) lines.near(put.at, put.reach);
      const more = isClosing ? laid : layNext(laid, put, lines);
      const { laid: ends, way } =
        isClosing || closes
          ? closed(more, closingTurn, lines)
          : { laid: more, way: null };
      next = { laid: ends, way, isClosing };
    }
    session.requestOverlay();
  };

  const reset = (): void => {
    puts = [];
    before = [];
    laid = [];
    press = null;
    hover = null;
    next = null;
    turn = 0;
    closingTurn = 0;
    session.requestOverlay();
  };

  /** A modifier pressed or let go: what is shown follows it without waiting for the pointer. */
  const modifiersChanged = ({ key, modifiers }: ToolKeyEvent): boolean => {
    if (hover === null || !MODIFIER_KEYS.has(key)) return false;
    hover = { ...hover, modifiers };
    changed();
    return false;
  };

  const finish = (ends: boolean): void => {
    const isClosed = ends || closes;
    const style = newStyleAt(kind, zoom());
    const whole = isClosed
      ? closed(laid, closingTurn, lines)
      : { laid: course ? coarse(laid, style.strokeWidth!) : laid, way: null };
    const { laid: all, way } = withFewerPoints(whole);
    const drawn = pointsOf(all, way);
    // Two points are no area.
    const isNothing =
      closes && drawn.length < 3 && !drawn.some((p) => p.in !== undefined);
    const { points, fast } = course
      ? fastened(all, through(drawn))
      : { points: drawn, fast: undefined };
    const shape = isNothing ? undefined : penShape(points, isClosed, parent, kind.kind);
    const isArea = isClosed && look !== null;
    reset();
    lines.close();
    if (shape !== undefined) {
      const insert = (params: InsertShapeArgs["params"]): boolean =>
        session.run(insertCommand, {
          ...shape,
          params: { ...shape.params, ...params },
          style: isArea ? look! : style,
          ...(isArea ? { area: true } : {}),
        } satisfies InsertShapeArgs).ok;
      // What an end was put on may be gone by now, by another user: then without it.
      if (!insert(fast) && fast !== undefined) insert({});
    }
    session.done();
  };

  return {
    pointerDown(event) {
      if (event.button !== 0) return;
      hover = event;
      if (laid.length === 0) {
        const env = session.environment();
        parent = drawingParent(env.doc, env.services, event);
        lines.open(parent);
        const { x, y } = at(event);
        const from = { x, y, w: 0, h: 0 };
        const found = course
          ? null
          : lookOfArea(
              { ...env, extensions: session.extensions },
              table,
              typeId,
              parent,
              from,
            );
        look = found === null ? null : styleOfArea(found);
      }
      const point = at(event);
      if (!course && laid.length >= 2 && isOn(point, laid[0])) return finish(true);
      if (laid.length >= 2 && isOn(point, laid.at(-1))) return finish(false);
      // A double click to begin with is one point.
      if (course && laid.length === 1 && isOn(point, laid[0])) return;
      add(putAt(event));
      press = { screen: event.screen, dragged: false };
      turn = 0;
      next = null;
      session.requestOverlay();
    },
    pointerMove(event) {
      hover = event;
      if (laid.length === 0) parent = lines.hover(event);
      if (press !== null) {
        const moved = Math.hypot(
          event.screen.x - press.screen.x,
          event.screen.y - press.screen.y,
        );
        if (press.dragged || moved >= CLICK_SLOP) {
          press.dragged = true;
          // The handle out follows the pointer; the one in mirrors it.
          const out = at(event);
          const { at: p, ...put } = puts.at(-1)!;
          const into = { x: 2 * p.x - out.x, y: 2 * p.y - out.y };
          puts[puts.length - 1] = { ...put, at: p, in: into, out };
          laid = [...laid.slice(0, -1), { ...laid.at(-1)!, put: puts.at(-1)! }];
        }
      }
      changed();
    },
    pointerUp() {
      press = null;
      changed();
    },
    pointerCancel() {
      press = null;
      changed();
    },
    keyDown(event) {
      switch (event.key) {
        case "Escape":
          if (laid.length === 0) return false;
          reset();
          return true;
        case "Enter":
          if (laid.length === 0) return false;
          finish(false);
          return true;
        case "Backspace":
          if (laid.length === 0 || press !== null) return false;
          puts.pop();
          laid = before.pop()!;
          turn = 0;
          changed();
          return true;
        case "Tab": {
          if (laid.length === 0) return false;
          // The way to the pointer, or, where it follows nothing, the one that closes the shape.
          const [first, last] = [next?.laid[0], next?.laid.at(-1)];
          if (next?.isClosing !== true && areOnLines(laid.at(-1), last)) turn++;
          else if (areOnLines(first, last)) closingTurn++;
          changed();
          return true;
        }
        default:
          return modifiersChanged(event);
      }
    },
    keyUp: modifiersChanged,
    ownsPress: () => laid.length > 0,
    drawOverlay(ctx, inSpace) {
      const spot = next?.isClosing === true ? undefined : next?.laid.at(-1);
      const isOnSpot = spot !== undefined && spot.spots.length > 0;
      const over = spot === undefined || spot.way !== null ? null : spot.put.over;
      if (laid.length === 0 && !isOnSpot && over === null) return;
      const z = zoom();
      contextIn(ctx, inSpace, services().scene, parent, (c) => {
        if (laid.length > 0)
          drawDrawing(
            c,
            {
              table,
              typeId,
              kind,
              laid,
              next,
              area: closes || next?.isClosing === true ? look : null,
            },
            z,
          );
        if (over !== null) drawFastening(c, over, z);
        else if (isOnSpot) drawSpot(c, spot.at, z);
      });
    },
    stop() {
      reset();
      lines.close();
    },
    drawing: () => laid.length > 0,
  };
}

/**
 * The drawing tool of a kind drawn point by point (`pointByPoint`): a drag
 * draws it from end to end, as other lines are; a click puts its first point,
 * and the pen goes on from there.
 */
export function pointByPointTool(
  table: KindTable,
  typeId: string,
  kind: ShapeKind,
  insertCommand: string,
): ToolDefinition {
  const line = shapeTool(table, typeId, kind, insertCommand);
  return {
    ...line,
    start(session): ToolHandler {
      const drag = line.start(session);
      const pen = penHandler(session, table, typeId, insertCommand, kind);
      const now = (): ToolHandler => (pen.drawing() ? pen : drag);
      /** The press of a drag, until it is let go. */
      let press: ToolPointerEvent | null = null;
      return {
        pointerDown(event) {
          if (!pen.drawing() && event.button === 0) press = event;
          now().pointerDown?.(event);
        },
        pointerMove: (event) => now().pointerMove?.(event),
        pointerUp(event) {
          const from = press;
          press = null;
          const moved =
            from === null
              ? Infinity
              : Math.hypot(
                  event.screen.x - from.screen.x,
                  event.screen.y - from.screen.y,
                );
          if (from === null || moved >= CLICK_SLOP) {
            now().pointerUp?.(event);
            return;
          }
          drag.pointerCancel?.();
          pen.pointerDown?.(from);
          pen.pointerUp?.(event);
        },
        pointerCancel() {
          press = null;
          now().pointerCancel?.();
        },
        keyDown(event) {
          // Escape during the drag: its release is not a click.
          if (event.key === "Escape") press = null;
          return now().keyDown?.(event) ?? false;
        },
        keyUp: (event) => now().keyUp?.(event) ?? false,
        ownsPress: () => pen.drawing(),
        drawOverlay: (ctx, inSpace) => now().drawOverlay?.(ctx, inSpace),
        stop() {
          press = null;
          drag.stop?.();
          pen.stop?.();
        },
      };
    },
  };
}

/** What `drawDrawing` draws. */
interface Drawing {
  readonly table: KindTable;
  readonly typeId: string;
  readonly kind: ShapeKind;
  readonly laid: readonly Laid[];
  readonly next: Next | null;
  /** The style of an area, where one is drawn. */
  readonly area: Partial<ShapeStyle> | null;
}

/** The shape drawn so far in its real style, the line on to the pointer, and the points. */
function drawDrawing(
  ctx: DrawContext,
  { table, typeId, kind, laid, next, area }: Drawing,
  zoom: number,
): void {
  const px = 1 / zoom;
  const course = isCourse(kind);
  const isClosed = area !== null || next?.isClosing === true;
  const more = next?.laid.at(-1);
  // The next point can move the one before it to the line that is followed.
  const now = next === null ? laid : next.isClosing ? next.laid : next.laid.slice(0, -1);
  // A course and an area are drawn on to the pointer, as a click there would make them.
  const isOn = course || area !== null;
  const style = area ?? newStyleAt(kind, zoom);
  const all = isOn ? (next?.laid ?? laid) : now;
  const shown = course ? coarse(all, style.strokeWidth!) : all;
  const seen = (way: readonly Point[] | null): readonly Point[] | null =>
    way === null ? null : sparse(way, px);
  const drawn = pointsOf(
    shown.map((one) => ({ ...one, way: seen(one.way) })),
    isClosed ? seen(next?.way ?? null) : null,
  );
  const shape = penShape(
    course ? fastened(shown, through(drawn)).points : drawn,
    isClosed && drawn.length > 2,
    null,
    kind.kind,
  );
  if (shape !== undefined) {
    const model = readShape(
      table,
      { ...newShapeData(table, kind.kind, style), ...shape.params },
      () => {},
    );
    ctx.withOffset(shape.x, shape.y, () => drawShape(table, typeId, model, ctx, shape));
  }
  const last = now.at(-1)!;
  if (next !== null && !next.isClosing && more !== undefined && (!isOn || more.isApart)) {
    const line = ctx.createPath();
    const { x, y } = more.at;
    const { out } = pointsOf(now).at(-1)!;
    line.moveTo(last.at.x, last.at.y);
    if (more.way !== null) for (const p of seen(more.way)!) line.lineTo(p.x, p.y);
    if (more.way === null && out !== undefined)
      line.bezierCurveTo(out.x, out.y, x, y, x, y);
    else line.lineTo(x, y);
    // Dashed where it goes straight, and in another colour where it follows nothing though both ends are on lines.
    ctx.stroke(line, {
      color: more.isApart ? APART : ACCENT,
      width: (more.isApart || more.way !== null ? 2 : 1) * px,
      ...(more.way === null ? { dash: [4 * px, 3 * px] } : {}),
    });
  }
  const { in: into, out } = pointsOf(now).at(-1)!;
  if (into !== undefined && out !== undefined) {
    const handles = ctx.createPath();
    handles.moveTo(into.x, into.y);
    handles.lineTo(out.x, out.y);
    ctx.stroke(handles, { color: ACCENT, width: px });
  }
  now.forEach(({ at: p }, i) => {
    const half = (POINT_PX / 2) * px;
    const mark = ctx.createPath();
    mark.rect(p.x - half, p.y - half, 2 * half, 2 * half);
    ctx.fill(mark, i === 0 ? ACCENT : "#ffffff");
    ctx.stroke(mark, { color: ACCENT, width: px });
  });
}
