// SPDX-License-Identifier: GPL-3.0-or-later

// The point tool (docs/adr/0053), in advanced mode: edits the points of the
// selected free shape, or of a curved arrow or a front line, whose points
// are the line they go along (docs/adr/0076). A shape of another kind that is
// selected when the tool is picked is made a free shape first (one undo step).
//
// - A press on a point picks it (Shift adds or takes it away); a drag moves
//   the picked points with their handles.
// - The handles of the picked points are shown; a drag of one moves it, and
//   the handle on the other side of a smooth point turns with it (Alt moves
//   it alone, which makes the point a corner).
// - A double click on a point makes it a corner (no handles) or smooth.
// - A click on an edge puts a point there, without changing the outline.
// - Delete or Backspace removes the picked points; removing all of them
//   deletes the shape. Ctrl+A picks every point.
// - A press on another free shape edits that one; a press on empty canvas,
//   Enter, or Escape with nothing picked ends the tool.
//
// Each change is one command (one undo step); a drag previews it first. The
// pointer is taken in the shape's parent space from the camera's, so points
// move exactly at any zoom, deep in a frame far from the root.

import type { ElementId, Point } from "@galatsa/core";
import {
  elementFacts,
  readData,
  type DrawContext,
  type ElementPlacement,
  type Gesture,
  type ToolDefinition,
  type ToolHandler,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import { contextIn, pointIn } from "@galatsa/extension-select";
import { nodesEditable, nodesRewrite } from "./convert.ts";
import { shapeLabel, type ShapeKind } from "./kind.ts";
import { NODES_KEY } from "./kinds/path.ts";
import { hitShape } from "./draw.ts";
import { readShape, type KindTable, type ShapeModel } from "./model.ts";
import {
  cornerPoint,
  insertPoint,
  isSmooth,
  nearestOnSegment,
  nodesToLocal,
  removePoints,
  segmentCount,
  segmentOf,
  smoothPoint,
  type NodePoint,
  type NodeXY,
  type PathNodes,
  type PointRef,
  type SubPath,
} from "./nodes.ts";
import { CLICK_SLOP } from "./tool.ts";

export const POINT_TOOL_NAME = "points";

/** Points and handles are this many CSS pixels across, and hit this far around. */
const POINT_PX = 7;
const HANDLE_PX = 6;
const HIT_PX = 6;
/** Two presses this close in time (ms) on one point are a double click. */
const DOUBLE_CLICK_MS = 500;
const ACCENT = "#2563eb";

/** The commands the point tool runs. */
export interface PointToolCommands {
  /** `{ id, nodes }`: new points in the box's local units. */
  readonly setNodes: string;
  /** `{ ids }`: makes shapes free shapes. */
  readonly toPath: string;
  /** `{ ids }`: deletes elements (when every point is removed). */
  readonly remove: string;
}

/** A shape being edited: where it is, and its points in its box's local units. */
interface Target {
  readonly id: ElementId;
  readonly kind: ShapeKind;
  readonly model: ShapeModel;
  readonly placement: ElementPlacement;
  readonly nodes: SubPath[];
}

/** What a press is on. */
type Hit =
  | { readonly kind: "point"; readonly ref: PointRef }
  | { readonly kind: "handle"; readonly ref: PointRef; readonly side: "in" | "out" }
  | {
      readonly kind: "edge";
      readonly run: number;
      readonly index: number;
      readonly t: number;
    };

const key = (ref: PointRef): string => `${ref.run}:${ref.index}`;

/** From the parent's space to the box's local units, and back. */
function frame(p: ElementPlacement) {
  const cos = Math.cos(p.rot);
  const sin = Math.sin(p.rot);
  const cx = p.x + p.w / 2;
  const cy = p.y + p.h / 2;
  return {
    toLocal(q: Point): NodeXY {
      const dx = q.x - cx;
      const dy = q.y - cy;
      return { x: dx * cos + dy * sin + p.w / 2, y: -dx * sin + dy * cos + p.h / 2 };
    },
    toParent(q: NodeXY): Point {
      const dx = q.x - p.w / 2;
      const dy = q.y - p.h / 2;
      return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
    },
  };
}

/** Points moved by (dx, dy) in local units, their handles with them. */
function movePoints(
  nodes: readonly SubPath[],
  picked: ReadonlySet<string>,
  dx: number,
  dy: number,
): SubPath[] {
  const by = (q: NodeXY): NodeXY => ({ x: q.x + dx, y: q.y + dy });
  return nodes.map((run, r) => ({
    ...run,
    points: run.points.map((p, i) =>
      picked.has(`${r}:${i}`)
        ? {
            ...by(p),
            ...(p.in !== undefined ? { in: by(p.in) } : {}),
            ...(p.out !== undefined ? { out: by(p.out) } : {}),
          }
        : p,
    ),
  }));
}

/**
 * A handle moved to `to`: on a smooth point (unless `alone`) the handle on
 * the other side turns to stay opposite, keeping its length.
 */
function moveHandle(
  nodes: readonly SubPath[],
  ref: PointRef,
  side: "in" | "out",
  to: NodeXY,
  alone: boolean,
): SubPath[] {
  return nodes.map((run, r) => {
    if (r !== ref.run) return run;
    const points = [...run.points];
    const p = points[ref.index]!;
    const other = side === "in" ? "out" : "in";
    const next: { x: number; y: number; in?: NodeXY; out?: NodeXY } = {
      ...p,
      [side]: to,
    };
    const opposite = p[other];
    if (!alone && opposite !== undefined && isSmooth(p)) {
      const length = Math.hypot(opposite.x - p.x, opposite.y - p.y);
      const dx = p.x - to.x;
      const dy = p.y - to.y;
      const d = Math.hypot(dx, dy);
      if (d > 0) next[other] = { x: p.x + (dx / d) * length, y: p.y + (dy / d) * length };
    }
    points[ref.index] = next;
    return { ...run, points };
  });
}

/** The point tool, which runs the given commands. */
export function pointTool(
  table: KindTable,
  typeId: string,
  commands: PointToolCommands,
): ToolDefinition {
  return {
    name: POINT_TOOL_NAME,
    label: shapeLabel("points"),
    description: shapeLabel("points.description"),
    shortcuts: ["e"],
    quick: false,
    cursor: "default",
    commands: [commands.setNodes, commands.toPath],
    start(session: ToolSession): ToolHandler {
      const services = () => session.environment().services;
      const zoom = (): number => {
        const z = services().camera.get().zoom;
        return z > 0 && Number.isFinite(z) ? z : 1;
      };

      /** The shape with points `id` as it is now, or null if it is not one the tool can edit. */
      const targetOf = (id: ElementId): Target | null => {
        const env = session.environment();
        try {
          if (elementFacts(env, id).type !== typeId) return null;
          if (!session.extensions.capabilities(elementFacts(env, id)).editContent)
            return null;
          const data = readData(env, id);
          const model = readShape(table, data, () => {});
          const kind = table.kinds.get(model.kind);
          if (kind === undefined || !nodesEditable(data, kind)) return null;
          const placement = env.services.scene.placement(id);
          if (placement === null) return null;
          const nodes = model.params[NODES_KEY] as PathNodes;
          return {
            id,
            kind,
            model,
            placement,
            nodes: nodesToLocal(nodes, placement.w, placement.h),
          };
        } catch {
          return null;
        }
      };

      // A shape of another kind selected when the tool is picked is made free.
      let editing: ElementId | null = null;
      {
        const ids = services().selection.get();
        if (ids.length === 1) {
          const id = ids[0]!;
          if (targetOf(id) === null && session.isEnabled(commands.toPath, { ids: [id] }))
            session.run(commands.toPath, { ids: [id] });
          if (targetOf(id) !== null) editing = id;
        }
      }
      const target = (): Target | null => (editing === null ? null : targetOf(editing));

      let picked = new Set<string>();
      let drag: {
        readonly hit: Hit | null;
        readonly start: ToolPointerEvent;
        readonly from: NodeXY;
        readonly target: Target;
        moved: boolean;
        gesture: Gesture | null;
        nodes: SubPath[] | null;
      } | null = null;
      let lastClick: { key: string; t: number } | null = null;

      const local = (t: Target, event: ToolPointerEvent): NodeXY =>
        frame(t.placement).toLocal(pointIn(services().scene, event, t.placement.parent));

      /** What a point in local units is on: a picked point's handle, a point, an edge. */
      const hitAt = (t: Target, at: NodeXY): Hit | null => {
        const reach = HIT_PX / zoom();
        let best: Hit | null = null;
        let bestD = reach;
        const consider = (hit: Hit, q: NodeXY): void => {
          const d = Math.hypot(q.x - at.x, q.y - at.y);
          if (d <= bestD) {
            bestD = d;
            best = hit;
          }
        };
        t.nodes.forEach((run, r) =>
          run.points.forEach((p, i) => {
            if (!picked.has(`${r}:${i}`)) return;
            if (p.in)
              consider({ kind: "handle", ref: { run: r, index: i }, side: "in" }, p.in);
            if (p.out)
              consider({ kind: "handle", ref: { run: r, index: i }, side: "out" }, p.out);
          }),
        );
        if (best !== null) return best;
        t.nodes.forEach((run, r) =>
          run.points.forEach((p, i) =>
            consider({ kind: "point", ref: { run: r, index: i } }, p),
          ),
        );
        if (best !== null) return best;
        t.nodes.forEach((run, r) => {
          for (let i = 0; i < segmentCount(run); i += 1) {
            const near = nearestOnSegment(segmentOf(run, i)!, at);
            if (near.distance <= bestD) {
              bestD = near.distance;
              best = { kind: "edge", run: r, index: i, t: near.t };
            }
          }
        });
        return best;
      };

      /** Runs the points command for new points of the target; false if refused. */
      const write = (t: Target, nodes: SubPath[]): boolean =>
        session.run(commands.setNodes, { id: t.id, nodes }).ok;

      /** The preview of new points: the box fitted to them, as the command will write it. */
      const preview = (t: Target, nodes: SubPath[]) => {
        const rewrite = nodesRewrite(nodes, t.placement, t.kind);
        if (rewrite === undefined) return null;
        return {
          [t.id]: {
            x: rewrite.box.x,
            y: rewrite.box.y,
            w: rewrite.box.w,
            h: rewrite.box.h,
            data: rewrite.writes,
          },
        };
      };

      const endDrag = (): void => {
        if (drag?.gesture?.active) drag.gesture.cancel();
        drag = null;
      };

      const removePicked = (): boolean => {
        const t = target();
        if (t === null || picked.size === 0) return false;
        const refs = [...picked].map((k) => {
          const [run, index] = k.split(":").map(Number);
          return { run: run!, index: index! };
        });
        const rest = removePoints(t.nodes, refs);
        picked = new Set();
        if (rest.length === 0) {
          session.run(commands.remove, { ids: [t.id] });
          session.done();
          return true;
        }
        write(t, rest);
        session.requestOverlay();
        return true;
      };

      return {
        pointerDown(event) {
          if (event.button !== 0) return;
          const t = target();
          const at = t === null ? null : local(t, event);
          const hit = t === null ? null : hitAt(t, at!);
          if (t === null || hit === null) {
            // A press on the shape being edited, off its points, lets them go.
            if (
              t !== null &&
              hitShape(table, t.model, at!, t.placement, HIT_PX / zoom())
            ) {
              if (!event.modifiers.shift) picked = new Set();
              session.requestOverlay();
              return;
            }
            // Another free shape under the press is edited instead; else the tool ends.
            const env = session.environment();
            const other = env.services.scene.elementAt(event.world, HIT_PX / zoom());
            const next = other === null ? null : targetOf(other);
            if (next === null) {
              session.done();
              return;
            }
            editing = next.id;
            env.services.selection.set([next.id]);
            picked = new Set();
            session.requestOverlay();
            return;
          }
          if (hit.kind === "point") {
            const k = key(hit.ref);
            const now = Date.now();
            if (
              lastClick !== null &&
              lastClick.key === k &&
              now - lastClick.t <= DOUBLE_CLICK_MS
            ) {
              // A double click: a corner becomes smooth, a smooth point a corner.
              lastClick = null;
              const run = t.nodes[hit.ref.run]!;
              const p = run.points[hit.ref.index]!;
              const turned: NodePoint =
                p.in !== undefined || p.out !== undefined
                  ? cornerPoint(p)
                  : smoothPoint(run, hit.ref.index);
              const nodes = t.nodes.map((rn, r) =>
                r !== hit.ref.run
                  ? rn
                  : {
                      ...rn,
                      points: rn.points.map((q, i) => (i === hit.ref.index ? turned : q)),
                    },
              );
              write(t, nodes);
              picked = new Set([k]);
              session.requestOverlay();
              return;
            }
            lastClick = { key: k, t: now };
            if (event.modifiers.shift) {
              if (picked.has(k)) picked.delete(k);
              else picked.add(k);
            } else if (!picked.has(k)) picked = new Set([k]);
          } else lastClick = null;
          drag = {
            hit,
            start: event,
            from: local(t, event),
            target: t,
            moved: false,
            gesture: null,
            nodes: null,
          };
          session.requestOverlay();
        },
        pointerMove(event) {
          const d = drag;
          if (d === null || d.hit === null || d.hit.kind === "edge") return;
          const moved = Math.hypot(
            event.screen.x - d.start.screen.x,
            event.screen.y - d.start.screen.y,
          );
          if (!d.moved && moved < CLICK_SLOP) return;
          d.moved = true;
          const at = local(d.target, event);
          let nodes: SubPath[];
          if (d.hit.kind === "point") {
            // A press on a point picked with Shift just now, and taken away, moves nothing.
            if (!picked.has(key(d.hit.ref))) return;
            nodes = movePoints(d.target.nodes, picked, at.x - d.from.x, at.y - d.from.y);
          } else
            nodes = moveHandle(
              d.target.nodes,
              d.hit.ref,
              d.hit.side,
              at,
              event.modifiers.alt,
            );
          const changes = preview(d.target, nodes);
          if (changes === null) return;
          d.gesture ??= session.gesture();
          d.gesture.preview(changes);
          d.nodes = nodes;
          session.requestOverlay();
        },
        pointerUp(event) {
          const d = drag;
          if (d === null) return;
          drag = null;
          if (d.moved && d.nodes !== null && d.gesture !== null) {
            d.gesture.commit(commands.setNodes, { id: d.target.id, nodes: d.nodes });
          } else {
            d.gesture?.cancel();
            if (d.hit?.kind === "edge") {
              // A click on an edge puts a point there.
              const nodes = insertPoint(d.target.nodes, d.hit.run, d.hit.index, d.hit.t);
              if (write(d.target, nodes))
                picked = new Set([key({ run: d.hit.run, index: d.hit.index + 1 })]);
            } else if (d.hit?.kind === "point" && !event.modifiers.shift)
              picked = new Set([key(d.hit.ref)]);
          }
          session.requestOverlay();
        },
        pointerCancel() {
          endDrag();
          session.requestOverlay();
        },
        keyDown(event) {
          switch (event.key) {
            case "Escape":
              if (drag !== null) {
                endDrag();
                session.requestOverlay();
                return true;
              }
              if (picked.size > 0) {
                picked = new Set();
                session.requestOverlay();
                return true;
              }
              session.done();
              return true;
            case "Enter":
              session.done();
              return true;
            case "Delete":
            case "Backspace":
              return removePicked();
            case "a":
            case "A": {
              if (!event.modifiers.mod) return false;
              const t = target();
              if (t === null) return false;
              picked = new Set(
                t.nodes.flatMap((run, r) => run.points.map((_, i) => `${r}:${i}`)),
              );
              session.requestOverlay();
              return true;
            }
            default:
              return false;
          }
        },
        ownsPress(event) {
          const t = target();
          return t !== null && hitAt(t, local(t, event)) !== null;
        },
        drawOverlay(ctx, inSpace) {
          const d = drag;
          const t = d?.target ?? target();
          if (t === null) return;
          const nodes = d?.nodes ?? t.nodes;
          contextIn(ctx, inSpace, services().scene, t.placement.parent, (c) =>
            drawPoints(c, t.placement, nodes, picked, zoom()),
          );
        },
        stop() {
          endDrag();
          picked = new Set();
        },
      };
    },
  };
}

/** The outline, the points (squares for corners, circles for smooth ones) and the picked points' handles. */
function drawPoints(
  ctx: DrawContext,
  placement: ElementPlacement,
  nodes: readonly SubPath[],
  picked: ReadonlySet<string>,
  zoom: number,
): void {
  const px = 1 / zoom;
  const { toParent } = frame(placement);
  const outline = ctx.createPath();
  for (const run of nodes) {
    const n = run.points.length;
    if (n === 0) continue;
    const first = toParent(run.points[0]!);
    outline.moveTo(first.x, first.y);
    const segment = (a: NodePoint, b: NodePoint): void => {
      const to = toParent(b);
      if (a.out === undefined && b.in === undefined) outline.lineTo(to.x, to.y);
      else {
        const c1 = toParent(a.out ?? a);
        const c2 = toParent(b.in ?? b);
        outline.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y);
      }
    };
    for (let i = 1; i < n; i += 1) segment(run.points[i - 1]!, run.points[i]!);
    if (run.closed && n > 1) {
      segment(run.points[n - 1]!, run.points[0]!);
      outline.closePath();
    }
  }
  ctx.stroke(outline, { color: ACCENT, width: px });
  const dot = (q: Point, size: number, round: boolean, filled: boolean): void => {
    const half = (size / 2) * px;
    const mark = ctx.createPath();
    if (round) mark.arc(q.x, q.y, half, 0, 2 * Math.PI);
    else mark.rect(q.x - half, q.y - half, 2 * half, 2 * half);
    ctx.fill(mark, filled ? ACCENT : "#ffffff");
    ctx.stroke(mark, { color: ACCENT, width: px });
  };
  nodes.forEach((run, r) =>
    run.points.forEach((p, i) => {
      if (!picked.has(`${r}:${i}`)) return;
      const at = toParent(p);
      for (const handle of [p.in, p.out]) {
        if (handle === undefined) continue;
        const h = toParent(handle);
        const line = ctx.createPath();
        line.moveTo(at.x, at.y);
        line.lineTo(h.x, h.y);
        ctx.stroke(line, { color: ACCENT, width: px });
        dot(h, HANDLE_PX, true, false);
      }
    }),
  );
  nodes.forEach((run, r) =>
    run.points.forEach((p, i) =>
      dot(toParent(p), POINT_PX, isSmooth(p), picked.has(`${r}:${i}`)),
    ),
  );
}
