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

import type { ElementId, Point } from "@galatsa/core";
import type {
  DrawContext,
  ToolDefinition,
  ToolHandler,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import { contextIn, drawingParent, pointIn } from "@galatsa/extension-select";
import { lookOfArea, styleOfArea } from "./areas.ts";
import { drawShape } from "./draw.ts";
import { shapeLabel, type ShapeKind } from "./kind.ts";
import { isCourse } from "./kinds/course.ts";
import { NODES_KEY } from "./kinds/path.ts";
import { newShapeData, readShape, type KindTable, type ShapeStyle } from "./model.ts";
import {
  fitNodes,
  nodesJson,
  smoothPoint,
  type NodePoint,
  type SubPath,
} from "./nodes.ts";
import {
  ANGLE_STEP,
  CLICK_SLOP,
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

/** A point of the drawing, in the space of the frame it goes in. */
type PenPoint = NodePoint;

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
  points: readonly PenPoint[],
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
function through(points: readonly PenPoint[]): readonly PenPoint[] {
  if (points.length < 3) return points;
  const run: SubPath = { closed: false, points };
  return points.map((p, i) =>
    p.in === undefined && p.out === undefined ? smoothPoint(run, i) : p,
  );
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
  /** The points so far, and the frame they go in. */
  let points: PenPoint[] = [];
  let parent: ElementId | null = null;
  /** The point being put down while the button is held, and where the press was. */
  let press: { at: Point; screen: Point; dragged: boolean } | null = null;
  /** Where the pointer is, in `parent`, for the line to it. */
  let hover: Point | null = null;
  /** How an area looks where the drawing began; null where nothing there says how. */
  let look: Partial<ShapeStyle> | null = null;

  const at = (event: ToolPointerEvent): Point => pointIn(services().scene, event, parent);
  const near = (a: Point, b: Point): boolean =>
    Math.hypot(a.x - b.x, a.y - b.y) * zoom() <= PEN_HIT_PX;

  const reset = (): void => {
    points = [];
    press = null;
    hover = null;
    session.requestOverlay();
  };

  const finish = (ends: boolean): void => {
    const closed = ends || closes;
    // Two points are no area.
    const isNothing =
      closes && points.length < 3 && !points.some((p) => p.in !== undefined);
    const shape = isNothing
      ? undefined
      : penShape(course ? through(points) : points, closed, parent, kind.kind);
    const isArea = closed && look !== null;
    reset();
    if (shape !== undefined)
      session.run(insertCommand, {
        ...shape,
        style: isArea ? look! : newStyleAt(kind, zoom()),
        ...(isArea ? { area: true } : {}),
      } satisfies InsertShapeArgs);
    session.done();
  };

  /** Where a point being put down goes, from the press, with Shift. */
  const placed = (point: Point, shift: boolean): Point => {
    const last = points[points.length - 1];
    return shift && last !== undefined ? snapAngle(last, point) : point;
  };

  return {
    pointerDown(event) {
      if (event.button !== 0) return;
      if (points.length === 0) {
        const env = session.environment();
        parent = drawingParent(env.doc, env.services, event);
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
      if (!course && points.length >= 2 && near(point, points[0]!)) return finish(true);
      if (points.length >= 2 && near(point, points[points.length - 1]!))
        return finish(false);
      // A double click to begin with is one point.
      if (course && points.length === 1 && near(point, points[0]!)) return;
      const p = placed(point, event.modifiers.shift);
      press = { at: p, screen: event.screen, dragged: false };
      points.push({ x: p.x, y: p.y });
      session.requestOverlay();
    },
    pointerMove(event) {
      const point = at(event);
      hover = placed(point, event.modifiers.shift);
      if (press !== null) {
        const moved = Math.hypot(
          event.screen.x - press.screen.x,
          event.screen.y - press.screen.y,
        );
        if (press.dragged || moved >= CLICK_SLOP) {
          press.dragged = true;
          const p = press.at;
          // The handle out follows the pointer; the one in mirrors it.
          points[points.length - 1] = {
            x: p.x,
            y: p.y,
            in: { x: 2 * p.x - point.x, y: 2 * p.y - point.y },
            out: { x: point.x, y: point.y },
          };
        }
      }
      session.requestOverlay();
    },
    pointerUp() {
      press = null;
      session.requestOverlay();
    },
    pointerCancel() {
      press = null;
      session.requestOverlay();
    },
    keyDown(event) {
      switch (event.key) {
        case "Escape":
          if (points.length === 0) return false;
          reset();
          return true;
        case "Enter":
          if (points.length === 0) return false;
          finish(false);
          return true;
        case "Backspace":
          if (points.length === 0 || press !== null) return false;
          points.pop();
          session.requestOverlay();
          return true;
        default:
          return false;
      }
    },
    ownsPress: () => points.length > 0,
    drawOverlay(ctx, inSpace) {
      if (points.length === 0) return;
      const z = zoom();
      contextIn(ctx, inSpace, services().scene, parent, (c) => {
        drawDrawing(c, table, typeId, kind, points, hover, z, closes ? look : null);
      });
    },
    stop: reset,
    drawing: () => points.length > 0,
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

/** The shape drawn so far in its real style, the line on to the pointer, and the points. */
function drawDrawing(
  ctx: DrawContext,
  table: KindTable,
  typeId: string,
  kind: ShapeKind,
  points: readonly PenPoint[],
  hover: Point | null,
  zoom: number,
  area: Partial<ShapeStyle> | null,
): void {
  const px = 1 / zoom;
  const course = isCourse(kind);
  // A course and an area are drawn on to the pointer, as a click there would make them.
  const isOn = course || area !== null;
  const drawn =
    hover === null || !isOn ? points : [...points, { x: hover.x, y: hover.y }];
  const shape = penShape(
    course ? through(drawn) : drawn,
    area !== null && drawn.length > 2,
    null,
    kind.kind,
  );
  if (shape !== undefined) {
    const style = area ?? newStyleAt(kind, zoom);
    const model = readShape(
      table,
      { ...newShapeData(table, kind.kind, style), ...shape.params },
      () => {},
    );
    ctx.withOffset(shape.x, shape.y, () => drawShape(table, typeId, model, ctx, shape));
  }
  const last = points[points.length - 1]!;
  if (hover !== null && !isOn) {
    const line = ctx.createPath();
    line.moveTo(last.x, last.y);
    if (last.out !== undefined)
      line.bezierCurveTo(last.out.x, last.out.y, hover.x, hover.y, hover.x, hover.y);
    else line.lineTo(hover.x, hover.y);
    ctx.stroke(line, { color: ACCENT, width: px, dash: [4 * px, 3 * px] });
  }
  if (last.in !== undefined && last.out !== undefined) {
    const handles = ctx.createPath();
    handles.moveTo(last.in.x, last.in.y);
    handles.lineTo(last.out.x, last.out.y);
    ctx.stroke(handles, { color: ACCENT, width: px });
  }
  points.forEach((p, i) => {
    const half = (POINT_PX / 2) * px;
    const mark = ctx.createPath();
    mark.rect(p.x - half, p.y - half, 2 * half, 2 * half);
    ctx.fill(mark, i === 0 ? ACCENT : "#ffffff");
    ctx.stroke(mark, { color: ACCENT, width: px });
  });
}
