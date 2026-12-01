// SPDX-License-Identifier: GPL-3.0-or-later

// The frame tool (docs/adr/0014-stacking-and-frames.md): a drag draws a new
// frame, in the innermost frame under the point where the drag starts, and
// what lies wholly inside the drawn rectangle there goes into it. A click
// makes a frame of a set size on screen (16:9) with its corner at the point.
// The new frame is selected and the selection tool comes back. One undo step.
// Its corners snap to the other elements in the frame it is drawn in, with
// guides (docs/adr/0025).

import { Resolver, type ElementId, type Point, type Rect } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type {
  DrawContext,
  ToolHandler,
  ToolKeyEvent,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import {
  contextIn,
  drawGuides,
  drawingParent,
  pointIn,
  snapDistances,
  snapping,
  snapTargets,
} from "./guides.ts";
import { guidesFor, snapValue, type Guide, type SnapTargets } from "./snap.ts";

/** A press that moves less than this (CSS pixels) is a click. */
const CLICK = 3;
/** The size of a frame made with a click, in CSS pixels on screen. */
export const CLICK_FRAME = { w: 480, h: 270 } as const;
const COLOR = "#2563eb";

function rectOf(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

function inside(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

export function startFrameTool(session: ToolSession): ToolHandler {
  const services = () => session.environment().services;
  const zoom = (): number => services().camera.get().zoom;
  /**
   * The drag in progress, in the space of the frame it started in (where the
   * new frame goes), from the pointer in the camera's space, so it is exact
   * at any zoom; its corners snap to what is there (docs/adr/0025).
   */
  let drag: {
    readonly start: ToolPointerEvent;
    readonly parent: ElementId | null;
    readonly targets: SnapTargets | null;
    /** Where it started, in `parent`, snapped. */
    readonly from: Point;
    /** Where the pointer is, in `parent`, snapped. */
    to: Point;
    last: ToolPointerEvent;
    guides: readonly Guide[];
  } | null = null;

  const follow = (event: ToolPointerEvent): void => {
    const d = drag!;
    d.last = event;
    const s = services();
    let to = pointIn(s.scene, event, d.parent);
    let guides: Guide[] = [];
    if (d.targets !== null && snapping(s, event.modifiers)) {
      const { tolerance, epsilon } = snapDistances(zoom());
      to = {
        x:
          to.x + snapValue(to.x, "x", d.targets, tolerance, { from: d.from.x, scale: 1 }),
        y:
          to.y + snapValue(to.y, "y", d.targets, tolerance, { from: d.from.y, scale: 1 }),
      };
      guides = guidesFor(rectOf(d.from, to), d.targets, epsilon, {
        sizes: { x: true, y: true },
      });
    }
    d.to = to;
    d.guides = guides;
    session.requestOverlay();
  };

  const finish = (event: ToolPointerEvent): void => {
    follow(event);
    const d = drag!;
    drag = null;
    session.requestOverlay();
    const still =
      Math.hypot(event.screen.x - d.start.screen.x, event.screen.y - d.start.screen.y) <
      CLICK;
    const k = zoom();
    const { parent } = d;
    // The rectangle in the parent's space, and what lies wholly inside it there.
    const rect = still
      ? { x: d.from.x, y: d.from.y, w: CLICK_FRAME.w / k, h: CLICK_FRAME.h / k }
      : rectOf(d.from, d.to);
    if (!(rect.w > 0) || !(rect.h > 0)) return;
    const r = new Resolver(yLookup(session.environment().doc));
    const ids: ElementId[] = still
      ? []
      : r.logicalChildren(parent).filter((id) => {
          if (r.isLocked(id)) return false;
          const b = r.boundsIn(id, parent);
          return b !== null && inside(rect, b);
        });
    const outcome = session.run(BASICS.frame, {
      rect,
      parent,
      ...(ids.length > 0 ? { ids } : {}),
    });
    if (outcome.ok) session.done();
  };

  /** A modifier pressed or let go: the drag follows it without waiting for the pointer. */
  const modifiersChanged = (event: ToolKeyEvent): void => {
    if (drag !== null && MODIFIER_KEYS.has(event.key))
      follow({ ...drag.last, modifiers: event.modifiers });
  };

  return {
    pointerDown(event) {
      if (event.button !== 0) return;
      const s = services();
      const parent = drawingParent(session.environment().doc, s, event);
      const targets = s.guides.enabled()
        ? snapTargets(session.environment().doc, s, parent, [])
        : null;
      let from = pointIn(s.scene, event, parent);
      if (targets !== null && snapping(s, event.modifiers)) {
        const { tolerance } = snapDistances(zoom());
        from = {
          x: from.x + snapValue(from.x, "x", targets, tolerance),
          y: from.y + snapValue(from.y, "y", targets, tolerance),
        };
      }
      drag = { start: event, parent, targets, from, to: from, last: event, guides: [] };
    },
    pointerMove(event) {
      if (drag === null) return;
      follow(event);
    },
    pointerUp(event) {
      if (drag === null) return;
      finish(event);
    },
    pointerCancel() {
      drag = null;
      session.requestOverlay();
    },
    keyDown(event) {
      if (event.key !== "Escape") {
        modifiersChanged(event);
        return false;
      }
      if (drag !== null) {
        drag = null;
        session.requestOverlay();
      } else session.done();
      return true;
    },
    keyUp(event) {
      modifiersChanged(event);
      return false;
    },
    drawOverlay(ctx: DrawContext, inSpace?: (space: ElementId | null) => DrawContext) {
      const d = drag;
      if (d === null) return;
      const k = zoom();
      const px = 1 / k;
      const r = rectOf(d.from, d.to);
      contextIn(ctx, inSpace, services().scene, d.parent, (c) => {
        const path = c.createPath();
        path.rect(r.x, r.y, r.w, r.h);
        c.stroke(path, { color: COLOR, width: px, dash: [6 * px, 4 * px] });
        drawGuides(c, d.guides, k);
      });
    },
    stop() {
      drag = null;
    },
  } satisfies ToolHandler & {
    drawOverlay(
      ctx: DrawContext,
      inSpace?: (space: ElementId | null) => DrawContext,
    ): void;
  };
}

/** Keys whose press or release changes what a drag does. */
const MODIFIER_KEYS = new Set(["Control", "Meta", "Shift", "Alt"]);
