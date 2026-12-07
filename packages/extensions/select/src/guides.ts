// SPDX-License-Identifier: GPL-3.0-or-later

// Guides while dragging (docs/adr/0025-guides-and-snapping.md): what a drag
// snaps to, worked out once when it starts, in the local space of the
// container the dragged elements are in, and the lines drawn over the canvas.
// The selection tool, the frame tool and the shape tools use it. The
// arithmetic is in snap.ts.

import {
  PRECISION_BUDGET,
  Resolver,
  type ElementId,
  type Point,
  type Rect,
} from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type {
  DrawContext,
  EditorServices,
  Modifiers,
  SceneQuery,
  SpacePoint,
  ToolPointerEvent,
} from "@galatsa/extension-api/editing";
import { insideFrameShape, isBackground } from "@galatsa/extension-api/editing";
import {
  frameAt,
  frameIds,
  frameShapeOf,
  isFrame,
  openFrames,
} from "@galatsa/extension-basics";
import type * as Y from "yjs";
import type { Guide, SnapTargets } from "./snap.ts";

/** How near (CSS pixels on screen, at any zoom) a dragged edge comes before it snaps. */
export const SNAP_DISTANCE = 6;
/** Values this close (CSS pixels) count as the same when guides are shown. */
const SAME = 1e-3;
/** The colour of guides: apart from the blue of the selection. */
export const GUIDE_COLOR = "#e11d48";
/** The ticks at the ends of a spacing or a size, and how far a size stands from its edge (CSS px). */
const TICK = 4;
const SIZE_OFFSET = 8;

/**
 * Whether a drag snaps now: guides are on (the user's setting) and Mod (Ctrl,
 * Cmd on macOS) is not held.
 */
export function snapping(services: EditorServices, modifiers: Modifiers): boolean {
  return !modifiers.mod && services.guides.enabled();
}

/** The snapping distance and the distance counted as equal, in units of any space at `zoom`. */
export function snapDistances(zoom: number): { tolerance: number; epsilon: number } {
  const k = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  return { tolerance: SNAP_DISTANCE / k, epsilon: SAME / k };
}

/**
 * A pointer event's position in the local space of `space` (a container, or
 * null for the root). Through the camera's own space (`local`), so it is
 * exact at any zoom; from root space when an event has no `local` (built by
 * hand in a test).
 */
export function pointIn(
  scene: Pick<SceneQuery, "offset">,
  event: ToolPointerEvent,
  space: ElementId | null,
): Point {
  const from = event.local ?? { space: null, x: event.world.x, y: event.world.y };
  const d = scene.offset(from.space, space);
  return { x: from.x + d.x, y: from.y + d.y };
}

/**
 * The frame on top at a press, as `topFrameAt` finds it (the frontmost open
 * frame whose shape holds the press, where clipping frames around it let it
 * be seen), but with the press carried into each frame's own space from the
 * camera's (`at`, in the camera's space, as `ToolPointerEvent.local`), so it
 * is exact deep in a frame far from the root, where root space cannot tell
 * one frame from another.
 */
export function frameAtExactly(
  doc: Y.Doc,
  scene: Pick<SceneQuery, "offset">,
  at: SpacePoint,
): ElementId | null {
  const r = new Resolver(yLookup(doc));
  /** Whether the frame's shape holds the press, in its own space. */
  const holds = (id: ElementId): boolean => {
    const size = r.get(id)?.size;
    if (size === undefined) return false;
    const d = scene.offset(at.space, id);
    const p = { x: at.x + d.x, y: at.y + d.y };
    const style = frameShapeOf(doc, id).ellipse ? "ellipse" : "none";
    return insideFrameShape(style, size.w, size.h, p.x, p.y);
  };
  const frames = openFrames(doc, r, frameIds(doc));
  for (let i = frames.length - 1; i >= 0; i--) {
    const id = frames[i]!.id;
    if (!holds(id)) continue;
    let seen = true;
    for (let at = r.parentOf(id); at !== null && seen; at = r.parentOf(at))
      if (isFrame(r, at) && !r.isGone(at) && frameShapeOf(doc, at).clip) seen = holds(at);
    if (seen) return id;
  }
  return null;
}

/**
 * The container something drawn from a press goes into (docs/adr/0025):
 *
 * - the frame on top at the press that can take it, found in root space
 *   (`frameAt`) where root space is precise enough, and otherwise (deep in a
 *   frame far from the root, beyond the precision budget of docs/adr/0001
 *   section 7) in each frame's own space;
 * - but only where what is on top at the press (locked elements too) is that
 *   frame or something in it, so that what is drawn is never hidden under
 *   something that lies over the frame. Elsewhere it goes into the container
 *   of what is on top there when that is a frame that can take it, or on top
 *   of the canvas.
 */
export function drawingParent(
  doc: Y.Doc,
  services: EditorServices,
  event: ToolPointerEvent,
): ElementId | null {
  const zoom = services.camera.get().zoom;
  const far = Math.max(Math.abs(event.world.x), Math.abs(event.world.y)) * zoom;
  const frame =
    event.local !== undefined && far > PRECISION_BUDGET
      ? frameAtExactly(doc, services.scene, event.local)
      : frameAt(doc, event.world);
  const hit = services.scene.elementAt(event.world, 0, { locked: true });
  if (hit === null) return frame;
  const r = new Resolver(yLookup(doc));
  if (frame !== null && r.isWithin(hit, frame)) return frame;
  const container = r.logicalParentOf(hit);
  return isFrame(r, container) && !r.isGone(container) && !r.isLocked(container)
    ? container
    : null;
}

/** What is on screen, in the local space of `space`. */
export function viewIn(services: EditorServices, space: ElementId | null): Rect {
  const camera = services.camera.get();
  const { w, h } = services.camera.viewport();
  const d = services.scene.offset(camera.space, space);
  return { x: camera.cx + d.x - w / 2, y: camera.cy + d.y - h / 2, w, h };
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

/**
 * What elements dragged in `space` snap to, in that space: the other
 * elements in it (as the user sees them: a group is one) that are on screen,
 * and the box of the frame when `space` is one (a group, the only other
 * container, has no box of its own); not backgrounds, which count as empty
 * canvas. Then the user's own guides and the grid, as the editor gives them
 * (docs/adr/0060). `exclude`: the dragged elements.
 */
export function snapTargets(
  doc: Y.Doc,
  services: EditorServices,
  space: ElementId | null,
  exclude: Iterable<ElementId>,
): SnapTargets {
  const scene = services.scene;
  const skip = new Set(exclude);
  const view = viewIn(services, space);
  const rects: Rect[] = [];
  for (const id of scene.children(space)) {
    // Backgrounds count as empty canvas (docs/adr/0021).
    if (skip.has(id) || isBackground({ doc }, id)) continue;
    const b = scene.boundsIn(id, space);
    if (b !== null && intersects(b, view)) rects.push(b);
  }
  const at = space === null ? null : scene.placement(space);
  const frame =
    at !== null && at.w > 0 && at.h > 0 ? { x: 0, y: 0, w: at.w, h: at.h } : null;
  // The user's own guides and the grid (docs/adr/0060), where the editor has them.
  const lines = services.guides.lines?.(space);
  const grid = services.guides.grid?.(space) ?? null;
  return { rects, frame, ...(lines === undefined ? {} : { lines }), grid };
}

/**
 * Draws guides through `ctx`, a context in the space they were computed in,
 * at `zoom` CSS pixels per unit.
 */
export function drawGuides(
  ctx: DrawContext,
  guides: readonly Guide[],
  zoom: number,
): void {
  if (guides.length === 0) return;
  const px = 1 / (zoom > 0 && Number.isFinite(zoom) ? zoom : 1);
  const path = ctx.createPath();
  // A segment along an axis: for "x" from (a, c) to (b, c), in (x, y).
  const segment = (axis: "x" | "y", a: number, b: number, c: number): void => {
    if (axis === "x") {
      path.moveTo(a, c);
      path.lineTo(b, c);
    } else {
      path.moveTo(c, a);
      path.lineTo(c, b);
    }
  };
  for (const g of guides) {
    if (g.kind === "line") {
      // Across the axis: x = at, from y = from to y = to.
      segment(g.axis === "x" ? "y" : "x", g.from, g.to, g.at);
      continue;
    }
    const c = g.kind === "size" ? g.at + SIZE_OFFSET * px : g.at;
    segment(g.axis, g.from, g.to, c);
    const t = TICK * px;
    segment(g.axis === "x" ? "y" : "x", c - t, c + t, g.from);
    segment(g.axis === "x" ? "y" : "x", c - t, c + t, g.to);
  }
  ctx.stroke(path, { color: GUIDE_COLOR, width: px });
}

/**
 * A drawing context in `space`: from the editor's `inSpace` where it gives
 * one; otherwise root space moved to the space's origin, which is exact only
 * near the root (events built by hand in tests).
 */
export function contextIn(
  ctx: DrawContext,
  inSpace: ((space: ElementId | null) => DrawContext) | undefined,
  scene: Pick<SceneQuery, "offset">,
  space: ElementId | null,
  draw: (ctx: DrawContext) => void,
): void {
  if (inSpace !== undefined) {
    draw(inSpace(space));
    return;
  }
  const d = scene.offset(space, null);
  ctx.withOffset(d.x, d.y, () => draw(ctx));
}
