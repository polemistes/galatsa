// SPDX-License-Identifier: GPL-3.0-or-later

// The handles on a line's two ends (docs/adr/0063), which the selection tool
// shows instead of the box's. Dragging one moves that end; let go on an
// element, the end is fastened to it, at the middle of the side facing the
// other end, or at the middle of a side the pointer is near. The element is
// marked while the end is over it. Mod held down fastens nothing, as it
// stops snapping elsewhere.

import { Resolver, type ElementId, type Point } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type {
  DrawContext,
  ElementHandles,
  HandleDrag,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import { contextIn, pointIn } from "@galatsa/extension-select";
import {
  endsNow,
  isLineShape,
  lineState,
  planMoveEnd,
  SIDE_POINTS,
  targetBox,
  type LineState,
  type MoveEndArgs,
  type PlacedBox,
} from "./connect.ts";
import { boxToParent, endsOf, fastenWrites, type EndAt } from "./kinds/ends.ts";
import type { KindTable, ShapeModel } from "./model.ts";

/** How near (screen pixels) the pointer must be to the middle of a side to fasten there. */
export const SIDE_REACH = 10;
/** How near (screen pixels) the pointer must be to an element to fasten to it. */
const PICK = 4;
const MARK = "#2563eb";

/** Where an end would be fastened, while it is dragged. */
export interface Over {
  readonly id: ElementId;
  readonly box: PlacedBox;
  readonly at: EndAt | null;
}

/**
 * The element under the pointer that an end of `line` may be fastened to,
 * with the middle of a side if the pointer is near one; null for none, and
 * with Mod held down.
 */
export function fasteningUnder(
  session: Pick<ToolSession, "environment">,
  table: KindTable,
  line: { readonly id: ElementId; readonly parent: ElementId | null },
  event: ToolPointerEvent,
  r: Resolver,
): Over | null {
  if (event.modifiers.mod) return null;
  const env = session.environment();
  const zoom = env.services.camera.get().zoom;
  const k = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  const hit = env.services.scene.elementAt(event.world, PICK / k, { except: [line.id] });
  if (hit === null) return null;
  const box = targetBox(r, hit, line.parent, line.id, (id) =>
    isLineShape(env, r, table, id),
  );
  if (box === undefined) return null;
  const p = pointIn(env.services.scene, event, line.parent);
  let at: EndAt | null = null;
  for (const side of SIDE_POINTS) {
    const s = boxToParent(box, { x: side[0] * box.w, y: side[1] * box.h });
    if (Math.hypot(s.x - p.x, s.y - p.y) <= SIDE_REACH / k) at = side;
  }
  return { id: hit, box, at };
}

/** Marks the element an end is over: its box, the middles of its sides, the one chosen filled. */
export function drawFastening(ctx: DrawContext, over: Over, zoom: number): void {
  const k = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  const corners = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].map(([u, v]) => boxToParent(over.box, { x: u! * over.box.w, y: v! * over.box.h }));
  const outline = ctx.createPath();
  corners.forEach((c, i) =>
    i === 0 ? outline.moveTo(c.x, c.y) : outline.lineTo(c.x, c.y),
  );
  outline.closePath();
  ctx.stroke(outline, { color: MARK, width: 2 / k });
  for (const side of SIDE_POINTS) {
    const s = boxToParent(over.box, { x: side[0] * over.box.w, y: side[1] * over.box.h });
    const dot = ctx.createPath();
    dot.arc(s.x, s.y, 4 / k, 0, 2 * Math.PI);
    const chosen = over.at !== null && over.at[0] === side[0] && over.at[1] === side[1];
    ctx.fill(dot, chosen ? MARK : "#ffffff");
    ctx.stroke(dot, { color: MARK, width: 1.5 / k });
  }
}

/** The handles of a line's ends, for the shape type's `handles`. */
export function endHandles(
  table: KindTable,
  moveEnd: string,
): (
  model: ShapeModel,
  box: { readonly w: number; readonly h: number },
) => ElementHandles | null {
  return (model, box) => {
    const kind = table.kinds.get(model.kind);
    const ends = kind && endsOf(kind);
    if (ends === undefined) return null;
    return {
      points: ends.at(box.w, box.h, model.params),
      drag: (session, id, index, event) =>
        dragEnd(session, table, moveEnd, id, index === 0 ? 0 : 1, event),
    };
  };
}

function dragEnd(
  session: ToolSession,
  table: KindTable,
  moveEnd: string,
  id: ElementId,
  end: 0 | 1,
  start: ToolPointerEvent,
): HandleDrag {
  const env = session.environment();
  const r = new Resolver(yLookup(env.doc));
  const line: LineState | undefined = lineState(env, r, table, id);
  const none: HandleDrag = { move() {}, end() {}, cancel() {} };
  if (line === undefined) return none;
  const gesture = session.gesture();
  // The end follows the pointer from where it was taken.
  const grabbed = pointIn(env.services.scene, start, line.parent);
  const was = endsNow(line.kind, line.model, line.box)[end];
  const offset = { x: was.x - grabbed.x, y: was.y - grabbed.y };
  let over: Over | null = null;
  let args: MoveEndArgs | null = null;
  const zoom = () => session.environment().services.camera.get().zoom;

  const follow = (event: ToolPointerEvent): void => {
    const s = session.environment().services;
    const at = pointIn(s.scene, event, line.parent);
    const p: Point = { x: at.x + offset.x, y: at.y + offset.y };
    over = fasteningUnder(session, table, line, event, r);
    let plan =
      over !== null
        ? planMoveEnd(env, r, table, line, {
            end,
            x: p.x,
            y: p.y,
            to: over.id,
            at: over.at,
          })
        : undefined;
    if (plan === undefined) {
      over = null;
      plan = planMoveEnd(env, r, table, line, { end, x: p.x, y: p.y, to: null });
    }
    if (plan === undefined) return;
    args = { id, end, x: p.x, y: p.y, to: over?.id ?? null, at: over?.at ?? null };
    const { place, fast } = plan;
    gesture.preview({
      [id]: {
        x: place.x,
        y: place.y,
        w: place.w,
        h: place.h,
        rot: place.rot,
        data: {
          ...place.params,
          ...fastenWrites(0, fast[0]),
          ...fastenWrites(1, fast[1]),
        },
      },
    });
    session.requestOverlay();
  };

  return {
    move: follow,
    end(event) {
      follow(event);
      over = null;
      session.requestOverlay();
      if (args === null) gesture.cancel();
      else gesture.commit(moveEnd, args);
    },
    cancel() {
      over = null;
      gesture.cancel();
      session.requestOverlay();
    },
    drawOverlay(ctx, inSpace) {
      const o = over;
      if (o === null) return;
      contextIn(ctx, inSpace, session.environment().services.scene, line.parent, (c) =>
        drawFastening(c, o, zoom()),
      );
    },
  };
}
