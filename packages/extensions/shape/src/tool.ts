// SPDX-License-Identifier: GPL-3.0-or-later

// The drawing tool of a shape kind: while the user drags, the overlay shows
// the shape as it will be made, in its real style; on release one command
// makes it (one undo step); Escape cancels without writing anything. The
// shape goes into the frame the drag starts in, and its corners snap to the
// other elements there, with guides (docs/adr/0025).

import type { ElementId, Json, Point } from "@galatsa/core";
import type {
  ToolDefinition,
  ToolHandler,
  ToolKeyEvent,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import {
  contextIn,
  drawGuides,
  drawingParent,
  guidesFor,
  pointIn,
  snapDistances,
  snapping,
  snapTargets,
  snapValue,
  type Guide,
  type SnapTargets,
} from "@galatsa/extension-select";
import { Resolver } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import { resolveEnds } from "./connect.ts";
import { drawShape, placedContext } from "./draw.ts";
import { drawFastening, fasteningUnder, type Over } from "./end-handles.ts";
import { drawSpot, GroundLines } from "./ground-lines.ts";
import { endsOf, fastenWrites, type Fastening } from "./kinds/ends.ts";
import type { ShapeKind } from "./kind.ts";
import {
  MAX_LENGTH,
  newShapeData,
  readShape,
  type KindTable,
  type ShapeModel,
  type ShapeStyle,
} from "./model.ts";

/** Arguments of the insert command. */
export interface InsertShapeArgs {
  readonly kind: string;
  /** Top-left corner of the unrotated box, in the parent's space. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Rotation about the box centre, in radians (default 0). */
  readonly rot?: number;
  readonly parent?: string | null;
  /** Style values over the defaults. */
  readonly style?: Partial<ShapeStyle>;
  /** Values of the kind's parameters over their defaults (a free shape's points). */
  readonly params?: Readonly<Record<string, Json>>;
  /**
   * A closed free shape that is an area of what it is drawn on (a map): under what
   * else lies there, with the look areas have there (areas.ts). `style` goes before it.
   */
  readonly area?: boolean;
}

/** Outline width of a new shape, in screen pixels at the zoom it is drawn at. */
export const STROKE_PIXELS = 2;

/** The length, in world units, that is `pixels` long on screen at `zoom`. */
function lengthAt(pixels: number, zoom: number): number {
  const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  return Math.min(MAX_LENGTH, pixels / z);
}

/** The outline width, in world units, that is STROKE_PIXELS wide on screen at `zoom`. */
export function strokeWidthAt(zoom: number): number {
  return lengthAt(STROKE_PIXELS, zoom);
}

/**
 * The lengths of the style a new shape of `kind` gets at `zoom`: the outline
 * width, and the kind's own default lengths (ShapeKind.defaults), as many
 * world units as they are screen pixels at zoom 1.
 */
export function newStyleAt(kind: ShapeKind, zoom: number): Partial<ShapeStyle> {
  const { strokeWidth, cornerRadius } = kind.defaults ?? {};
  return {
    strokeWidth:
      strokeWidth !== undefined ? lengthAt(strokeWidth, zoom) : strokeWidthAt(zoom),
    ...(cornerRadius !== undefined ? { cornerRadius: lengthAt(cornerRadius, zoom) } : {}),
  };
}

/** Size of a shape made by a click without dragging, in screen pixels. */
export const CLICK_SIZE = 100;
/** A drag shorter than this many screen pixels counts as a click. */
export const CLICK_SLOP = 3;
/** Shift keeps a line's angle to multiples of this. */
export const ANGLE_STEP = Math.PI / 12;

const TAU = 2 * Math.PI;

/** A rotation in [0, 2π). */
export function normalizeRotation(rot: number): number {
  const r = ((rot % TAU) + TAU) % TAU;
  return r === TAU ? 0 : r;
}

type Placed = Omit<InsertShapeArgs, "kind" | "parent">;

/** The box a drag from `a` to `b` describes: Shift for a square, Alt to draw from the centre. */
export function dragBox(
  a: Point,
  b: Point,
  square: boolean,
  fromCentre: boolean,
): Placed {
  let w = Math.abs(b.x - a.x);
  let h = Math.abs(b.y - a.y);
  if (square) w = h = Math.max(w, h);
  if (fromCentre) return { x: a.x - w, y: a.y - h, w: 2 * w, h: 2 * h, rot: 0 };
  return { x: b.x < a.x ? a.x - w : a.x, y: b.y < a.y ? a.y - h : a.y, w, h, rot: 0 };
}

/**
 * The line a drag from `a` to `b` describes: a box as long as the drag and 0
 * high, centred between the two points and turned in the drag's direction.
 * With `snap`, the angle is kept to multiples of ANGLE_STEP.
 */
export function dragLine(a: Point, b: Point, snap: boolean): Placed {
  let length = Math.hypot(b.x - a.x, b.y - a.y);
  let angle = Math.atan2(b.y - a.y, b.x - a.x);
  if (snap) angle = Math.round(angle / ANGLE_STEP) * ANGLE_STEP;
  if (!(length > 0)) length = 0;
  const cx = a.x + (Math.cos(angle) * length) / 2;
  const cy = a.y + (Math.sin(angle) * length) / 2;
  return { x: cx - length / 2, y: cy, w: length, h: 0, rot: normalizeRotation(angle) };
}

/**
 * The shape a click at `at` makes: CLICK_SIZE screen pixels across at `zoom`
 * pixels per unit, with the parameters of its ends where the kind has ends of
 * its own.
 */
export function clickShape(
  kind: ShapeKind,
  at: Point,
  zoom: number,
): Placed & { params?: Readonly<Record<string, Json>> } {
  const size = CLICK_SIZE / (zoom > 0 && Number.isFinite(zoom) ? zoom : 1);
  if (kind.ends !== undefined)
    return kind.ends.place(
      { x: at.x - size / 2, y: at.y },
      { x: at.x + size / 2, y: at.y },
      { rot: 0, h: 0 },
    );
  if (kind.drawing === "line")
    return { x: at.x - size / 2, y: at.y, w: size, h: 0, rot: 0 };
  return { x: at.x - size / 2, y: at.y - size / 2, w: size, h: size, rot: 0 };
}

function zoomOf(session: ToolSession): number {
  try {
    return session.environment().services.camera.get().zoom;
  } catch {
    return 1;
  }
}

/**
 * A drag of a drawing tool, worked out in the space of the frame it started
 * in (where the shape goes), from the pointer in the camera's space, so it is
 * exact at any zoom (docs/adr/0010, 0025).
 */
interface Drag {
  readonly start: ToolPointerEvent;
  /** What the line's start is fastened to, and its end (kinds drawn from point to point). */
  readonly fromOver: Over | null;
  toOver: Over | null;
  /** The line's end is on a line or a place of what it is drawn on. */
  isOnSpot: boolean;
  readonly parent: ElementId | null;
  /** What the corners snap to (docs/adr/0025); null with guides off. */
  readonly targets: SnapTargets | null;
  /** Where the drag started, in `parent`, snapped. */
  readonly from: Point;
  current: ToolPointerEvent;
  /** Where the pointer is, in `parent`, snapped. */
  to: Point;
  guides: readonly Guide[];
}

/** The drawing tool of `kind`, which runs `insertCommand` with InsertShapeArgs. */
export function shapeTool(
  table: KindTable,
  typeId: string,
  kind: ShapeKind,
  insertCommand: string,
): ToolDefinition {
  // The preview is drawn with the style a new shape gets at the zoom.
  const modelAt = (zoom: number): ShapeModel =>
    readShape(table, newShapeData(table, kind.kind, newStyleAt(kind, zoom)), () => {});
  const line = kind.drawing === "line";
  return {
    name: kind.kind,
    label: kind.label,
    ...(kind.description !== undefined ? { description: kind.description } : {}),
    ...(kind.icon !== undefined ? { icon: kind.icon } : {}),
    ...(kind.shortcut !== undefined ? { shortcuts: [kind.shortcut] } : {}),
    quick: kind.quick ?? true,
    group: "shapes",
    cursor: "crosshair",
    commands: [insertCommand],
    start(session): ToolHandler {
      const services = () => session.environment().services;
      let drag: Drag | null = null;
      /** The lines and places a line's ends go to (docs/adr/0085); none for a shape drawn as a box. */
      const lines = new GroundLines(session, () => session.requestOverlay());
      /** Before the press: where on one of them the pointer is, and in which container. */
      let hover: { readonly at: Point; readonly parent: ElementId | null } | null = null;
      const spotAt = (event: ToolPointerEvent, at: Point): Point | null => {
        if (!line || event.modifiers.shift || !snapping(services(), event.modifiers))
          return null;
        const near = lines.near(at, snapDistances(zoomOf(session)).tolerance);
        // It goes from town to town: before the river the town lies by.
        return (near.find(({ kind }) => kind === "place") ?? near[0])?.at ?? null;
      };

      const ends = endsOf(kind);
      /** The box, and for a line the parameters of its fastened ends and of its kind. */
      const placed = (d: Drag): Placed & { params?: Readonly<Record<string, Json>> } => {
        const { shift, alt } = d.current.modifiers;
        if (!line || ends === undefined) return dragBox(d.from, d.to, shift, alt);
        const drawn = dragLine(d.from, d.to, shift);
        if (d.fromOver === null && d.toOver === null && kind.ends === undefined)
          return drawn;
        // The end of the drag, with the angle kept to steps when Shift is held.
        const c = Math.cos(drawn.rot ?? 0);
        const sn = Math.sin(drawn.rot ?? 0);
        const to = shift
          ? { x: d.from.x + c * drawn.w, y: d.from.y + sn * drawn.w }
          : d.to;
        const over = [d.fromOver, d.toOver] as const;
        const fast = over.map((o) => (o === null ? null : { el: o.id, at: o.at })) as [
          Fastening | null,
          Fastening | null,
        ];
        const resolved = resolveEnds([d.from, to], fast, [
          d.fromOver?.box,
          d.toOver?.box,
        ]);
        // Alt bends a new curved line to the other side.
        const p = ends.place(resolved.points[0], resolved.points[1], {
          rot: 0,
          h: 0,
          flip: alt,
        });
        return {
          x: p.x,
          y: p.y,
          w: p.w,
          h: p.h,
          rot: p.rot,
          params: {
            ...p.params,
            ...fastenWrites(0, fast[0]),
            ...fastenWrites(1, fast[1]),
          },
        };
      };
      /** What an end of a line being drawn would be fastened to at a pointer event. */
      const overAt = (event: ToolPointerEvent, parent: ElementId | null): Over | null => {
        if (!line || ends === undefined) return null;
        const env = session.environment();
        return fasteningUnder(
          session,
          table,
          { id: "", parent },
          event,
          new Resolver(yLookup(env.doc)),
        );
      };

      const moved = (d: Drag): number =>
        Math.hypot(
          d.current.screen.x - d.start.screen.x,
          d.current.screen.y - d.start.screen.y,
        );

      /** Follows the pointer: the far corner (or the line's end) snaps where guides allow. */
      const follow = (d: Drag, event: ToolPointerEvent): void => {
        d.current = event;
        d.toOver = overAt(event, d.parent);
        const s = services();
        let to = pointIn(s.scene, event, d.parent);
        let guides: Guide[] = [];
        const spot = d.toOver === null ? spotAt(event, to) : null;
        d.isOnSpot = spot !== null;
        // A line held to its angle steps (Shift) does not snap.
        if (spot !== null) to = spot;
        else if (
          d.targets !== null &&
          snapping(s, event.modifiers) &&
          !(line && event.modifiers.shift)
        ) {
          const { tolerance, epsilon } = snapDistances(zoomOf(session));
          const sized = (from: number) =>
            line ? undefined : { from, scale: event.modifiers.alt ? 2 : 1 };
          to = {
            x: to.x + snapValue(to.x, "x", d.targets, tolerance, sized(d.from.x)),
            y: to.y + snapValue(to.y, "y", d.targets, tolerance, sized(d.from.y)),
          };
          d.to = to;
          const p = placed(d);
          guides = guidesFor(
            line ? { x: to.x, y: to.y, w: 0, h: 0 } : { x: p.x, y: p.y, w: p.w, h: p.h },
            d.targets,
            epsilon,
            line ? {} : { sizes: { x: true, y: true } },
          );
        }
        d.to = to;
        d.guides = guides;
        session.requestOverlay();
      };

      const reset = (): void => {
        if (drag === null) return;
        drag = null;
        session.requestOverlay();
      };

      /** A modifier pressed or let go: the drag follows it without waiting for the pointer. */
      const modifiersChanged = (event: ToolKeyEvent): boolean => {
        const d = drag;
        if (d === null || !MODIFIER_KEYS.has(event.key)) return false;
        follow(d, { ...d.current, modifiers: event.modifiers });
        return false;
      };

      return {
        pointerDown(event) {
          if (event.button !== 0) return;
          const env = session.environment();
          const s = env.services;
          // Into the frame on top under the press that can take it, or the canvas.
          const parent = drawingParent(env.doc, s, event);
          const targets = s.guides.enabled() ? snapTargets(env.doc, s, parent, []) : null;
          let from = pointIn(s.scene, event, parent);
          const fromOver = overAt(event, parent);
          hover = null;
          if (line) lines.open(parent);
          const spot = fromOver === null ? spotAt(event, from) : null;
          if (spot !== null) from = spot;
          else if (targets !== null && snapping(s, event.modifiers)) {
            const { tolerance } = snapDistances(zoomOf(session));
            from = {
              x: from.x + snapValue(from.x, "x", targets, tolerance),
              y: from.y + snapValue(from.y, "y", targets, tolerance),
            };
          }
          drag = {
            start: event,
            fromOver,
            toOver: null,
            isOnSpot: false,
            parent,
            targets,
            from,
            current: event,
            to: from,
            guides: [],
          };
          session.requestOverlay();
        },
        pointerMove(event) {
          if (drag !== null) return follow(drag, event);
          if (!line) return;
          const parent = lines.hover(event);
          const at = spotAt(event, pointIn(services().scene, event, parent));
          if (at === null && hover === null) return;
          hover = at === null ? null : { at, parent };
          session.requestOverlay();
        },
        pointerUp(event) {
          const d = drag;
          if (d === null) return;
          follow(d, event);
          reset();
          const zoom = zoomOf(session);
          const made: Placed & { params?: Readonly<Record<string, Json>> } =
            moved(d) < CLICK_SLOP ? clickShape(kind, d.from, zoom) : placed(d);
          const { params, ...box } = made;
          session.run(insertCommand, {
            kind: kind.kind,
            ...box,
            parent: d.parent,
            style: newStyleAt(kind, zoom),
            ...(params !== undefined ? { params } : {}),
          } satisfies InsertShapeArgs);
          session.done();
        },
        pointerCancel: reset,
        keyDown(event) {
          if (event.key !== "Escape") return modifiersChanged(event);
          if (drag === null) return false;
          reset();
          return true;
        },
        keyUp: modifiersChanged,
        drawOverlay(ctx, inSpace) {
          const d = drag;
          if (d === null && hover !== null) {
            const { at, parent } = hover;
            contextIn(ctx, inSpace, services().scene, parent, (c) =>
              drawSpot(c, at, zoomOf(session)),
            );
          }
          if (d === null || moved(d) < CLICK_SLOP) return;
          const p = placed(d);
          const rot = p.rot ?? 0;
          const zoom = zoomOf(session);
          // The kind draws in its box, turned about the box centre; the
          // overlay only translates. In the space of the frame it goes in.
          const cx = p.x + p.w / 2;
          const cy = p.y + p.h / 2;
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          contextIn(ctx, inSpace, services().scene, d.parent, (c) => {
            const placedCtx = placedContext(c, {
              rot,
              dx: cx - (cos * p.w) / 2 + (sin * p.h) / 2,
              dy: cy - (sin * p.w) / 2 - (cos * p.h) / 2,
            });
            const model = modelAt(zoom);
            drawShape(
              table,
              typeId,
              p.params !== undefined
                ? { ...model, params: { ...model.params, ...p.params } }
                : model,
              placedCtx,
              { w: p.w, h: p.h },
            );
            drawGuides(c, d.guides, zoom);
            if (d.fromOver !== null) drawFastening(c, d.fromOver, zoom);
            if (d.toOver !== null) drawFastening(c, d.toOver, zoom);
            if (d.isOnSpot) drawSpot(c, d.to, zoom);
          });
        },
        stop() {
          reset();
          hover = null;
          lines.close();
        },
      };
    },
  };
}

/** Keys whose press or release changes what a drag does. */
export const MODIFIER_KEYS = new Set(["Control", "Meta", "Shift", "Alt"]);
