// SPDX-License-Identifier: GPL-3.0-or-later

// The pen, the highlighter and the eraser (docs/adr/0062).
//
// The pen and the highlighter draw a stroke from press to release: every
// position the pointer passed, the ones the browser folded into one event
// too (`ToolPointerEvent.samples`), in the space of the frame the press is
// in, so a stroke is exact at any zoom. While it is drawn, the overlay shows
// the line as it will be (smoothed the same way); when the pen is lifted the
// line is simplified to within a quarter of a pixel and inserted as one
// element, one undo step. The tool stays, for the next stroke.
//
// The eraser removes every stroke its path touches, as one undo step when it
// is lifted; until then the strokes it touched are shown faded.

import type { ElementId, Point } from "@galatsa/core";
import { capabilitiesOf, elementFacts, readData } from "@galatsa/extension-api/editing";
import type {
  CommandEnvironment,
  DrawContext,
  Gesture,
  ToolDefinition,
  ToolHandler,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import { contextIn, drawingParent, pointIn } from "@galatsa/extension-select";
import {
  cachedLine,
  drawLine,
  finishedLine,
  fitStroke,
  rawLine,
  simplifiedIndices,
  sweepTouches,
  type Line,
} from "./geometry.ts";
import {
  MAX_POINTS,
  MAX_WIDTH,
  POINT_VALUES,
  STROKE_TYPE,
  readStroke,
  type StrokeKind,
} from "./model.ts";
import { toolOptions, type DrawingTool } from "./options.ts";
import { freehandLabel } from "./view.ts";

/** The group the three tools stand in, in the toolbar. */
export const DRAWING_GROUP = "freehand";

/** A stroke is simplified to within this many screen pixels when the pen is lifted. */
export const SIMPLIFY_PX = 0.25;

/** Positions closer than this many screen pixels to the last one are not kept while drawing. */
const MIN_STEP_PX = 0.2;

/** The colour strokes the eraser touched are shown in until it is lifted. */
const ERASED_PREVIEW = "#94a3b880";

/** What the insert command takes: a stroke's box in a container's space, and its data. */
export interface InsertStrokeArgs {
  readonly parent: ElementId | null;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Flat x, y, pressure; x and y fractions of the box. */
  readonly points: readonly number[];
  readonly color: string;
  readonly width: number;
  readonly kind: StrokeKind;
  readonly smoothing: number;
}

const zoomOf = (env: CommandEnvironment): number => {
  const z = env.services.camera.get().zoom;
  return z > 0 && Number.isFinite(z) ? z : 1;
};

/**
 * The stroke a drawn line makes (flat x, y, pressure in a container's
 * space): simplified to within `tolerance`, harder if it still has more
 * than MAX_POINTS, and fitted in a box. Null for nothing to insert.
 */
export function strokeOf(
  drawn: readonly number[],
  width: number,
  kind: StrokeKind,
  tolerance: number,
): { x: number; y: number; w: number; h: number; points: number[] } | null {
  const line = rawLine(drawn, width, kind);
  let indices = simplifiedIndices(line, tolerance);
  for (let t = tolerance * 2; indices.length > MAX_POINTS; t *= 2)
    indices = simplifiedIndices(line, t);
  const kept: number[] = [];
  let radius = 0;
  for (const i of indices) {
    kept.push(
      drawn[i * POINT_VALUES]!,
      drawn[i * POINT_VALUES + 1]!,
      drawn[i * POINT_VALUES + 2]!,
    );
    radius = Math.max(radius, line.rs[i]!);
  }
  return fitStroke(kept, radius);
}

/** The pen or the highlighter, which runs `insertCommand` with InsertStrokeArgs. */
export function drawingTool(
  tool: "pen" | "highlighter",
  insertCommand: string,
  shortcut: string,
): ToolDefinition {
  const kind: StrokeKind = tool === "pen" ? "pen" : "highlight";
  return {
    name: tool,
    label: freehandLabel(tool),
    description: freehandLabel(`${tool}.description`),
    icon: tool === "pen" ? "freehand" : "highlighter",
    shortcuts: [shortcut],
    quick: true,
    group: DRAWING_GROUP,
    folded: true,
    cursor: "crosshair",
    commands: [insertCommand],
    start(session: ToolSession): ToolHandler {
      /** The stroke being drawn: flat x, y, pressure in `parent`'s space. */
      let drawn: number[] | null = null;
      let parent: ElementId | null = null;
      let zoom = 1;
      let style = { color: "#000000", width: 1, smoothing: 0, pressure: true };
      let usePressure = false;

      const add = (event: Pick<ToolPointerEvent, "local" | "world">, p: number): void => {
        if (drawn === null) return;
        const env = session.environment();
        const at = pointIn(env.services.scene, event as ToolPointerEvent, parent);
        const n = drawn.length;
        const pressure = usePressure ? p : 0.5;
        if (n >= POINT_VALUES) {
          const dx = at.x - drawn[n - POINT_VALUES]!;
          const dy = at.y - drawn[n - POINT_VALUES + 1]!;
          if (Math.hypot(dx, dy) * zoom < MIN_STEP_PX) {
            // Not moved: the pressure changes, though.
            drawn[n - 1] = Math.max(drawn[n - 1]!, pressure);
            return;
          }
        }
        drawn.push(at.x, at.y, pressure);
      };

      const addEvent = (event: ToolPointerEvent): void => {
        for (const s of event.samples ?? []) add(s, s.pressure);
        add(event, event.pressure);
        session.requestOverlay();
      };

      const reset = (): void => {
        drawn = null;
        session.requestOverlay();
      };

      return {
        pointerDown(event) {
          if (event.button !== 0) return;
          const env = session.environment();
          zoom = zoomOf(env);
          const options = toolOptions(env.services.settings, tool);
          style = {
            color: options.color,
            width: Math.min(MAX_WIDTH, options.width / zoom),
            smoothing: options.smoothing,
            pressure: options.pressure,
          };
          usePressure = kind === "pen" && options.pressure && event.pointerType === "pen";
          parent = drawingParent(env.doc, env.services, event);
          drawn = [];
          addEvent(event);
        },
        pointerMove(event) {
          if (drawn === null) return;
          addEvent(event);
        },
        pointerUp(event) {
          if (drawn === null) return;
          addEvent(event);
          const stroke = strokeOf(drawn, style.width, kind, SIMPLIFY_PX / zoom);
          const into = parent;
          reset();
          if (stroke === null) return;
          session.run(insertCommand, {
            parent: into,
            ...stroke,
            color: style.color,
            width: style.width,
            kind,
            smoothing: style.smoothing,
          } satisfies InsertStrokeArgs);
        },
        pointerCancel: reset,
        keyDown(event) {
          if (event.key !== "Escape" || drawn === null) return false;
          reset();
          return true;
        },
        // Every press is the pen's: a quick second stroke is not a double click.
        ownsPress: () => true,
        drawOverlay(ctx, inSpace) {
          if (drawn === null || drawn.length === 0) return;
          const line = finishedLine(
            rawLine(drawn, style.width, kind),
            style.width,
            style.smoothing,
          );
          const scene = session.environment().services.scene;
          contextIn(ctx, inSpace, scene, parent, (c) =>
            drawLine(c, line, style.color, kind),
          );
        },
        stop: reset,
      };
    },
  };
}

/** A stroke the eraser may remove, and its line in the box it was read for. */
interface Candidate {
  readonly id: ElementId;
  readonly parent: ElementId | null;
  /** The box: corner in the parent's space, size, rotation. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
  readonly line: Line;
}

/** A point of a container's space in a box's own unturned units. */
function inBox(c: Candidate, p: Point): Point {
  const cx = c.x + c.w / 2;
  const cy = c.y + c.h / 2;
  const dx = p.x - cx;
  const dy = p.y - cy;
  if (c.rot === 0) return { x: dx + c.w / 2, y: dy + c.h / 2 };
  const cos = Math.cos(-c.rot);
  const sin = Math.sin(-c.rot);
  return { x: dx * cos - dy * sin + c.w / 2, y: dx * sin + dy * cos + c.h / 2 };
}

/** The strokes on screen the user may remove, read once per press. */
function candidates(
  env: CommandEnvironment,
  extensions: ToolSession["extensions"],
): Candidate[] {
  const out: Candidate[] = [];
  const ctx = { doc: env.doc, extensions };
  for (const id of env.services.scene.visible()) {
    try {
      if (elementFacts(ctx, id).type !== STROKE_TYPE) continue;
      if (!capabilitiesOf(ctx as never, id).editContent) continue;
    } catch {
      continue;
    }
    const placed = env.services.scene.placement(id);
    if (placed === null || !(placed.w > 0) || !(placed.h > 0)) continue;
    const model = readStroke(readData(ctx, id), () => {});
    out.push({
      id,
      parent: placed.parent,
      x: placed.x,
      y: placed.y,
      w: placed.w,
      h: placed.h,
      rot: placed.rot,
      line: cachedLine(model, placed.w, placed.h),
    });
  }
  return out;
}

/** The eraser, which runs `eraseCommand` with `{ ids }`. */
export function eraserTool(eraseCommand: string, shortcut: string): ToolDefinition {
  return {
    name: "eraser",
    label: freehandLabel("eraser"),
    description: freehandLabel("eraser.description"),
    icon: "eraser",
    shortcuts: [shortcut],
    quick: true,
    group: DRAWING_GROUP,
    folded: true,
    cursor: "crosshair",
    commands: [eraseCommand],
    start(session: ToolSession): ToolHandler {
      let gesture: Gesture | null = null;
      let strokes: Candidate[] = [];
      const touched = new Set<ElementId>();
      /** The last position, in the camera's space and as an event, for the next segment. */
      let last: Pick<ToolPointerEvent, "local" | "world"> | null = null;
      /** Where the pointer is, for the eraser's circle. */
      let hover: Pick<ToolPointerEvent, "local" | "world"> | null = null;
      let radius = 0;

      const radiusPx = (): number =>
        toolOptions(session.environment().services.settings, "eraser").width / 2;

      const sweep = (to: Pick<ToolPointerEvent, "local" | "world">): void => {
        const from = last ?? to;
        last = to;
        const scene = session.environment().services.scene;
        let more = false;
        for (const c of strokes) {
          if (touched.has(c.id)) continue;
          const a = inBox(c, pointIn(scene, from as ToolPointerEvent, c.parent));
          const b = inBox(c, pointIn(scene, to as ToolPointerEvent, c.parent));
          if (sweepTouches(c.line, a, b, radius)) {
            touched.add(c.id);
            more = true;
          }
        }
        if (more && gesture !== null) {
          const changes: { [id: ElementId]: { data: { color: string } } } = {};
          for (const id of touched) changes[id] = { data: { color: ERASED_PREVIEW } };
          gesture.preview(changes);
        }
      };

      const end = (): void => {
        gesture?.cancel();
        gesture = null;
        touched.clear();
        strokes = [];
        last = null;
      };

      return {
        pointerDown(event) {
          if (event.button !== 0) return;
          const env = session.environment();
          radius = radiusPx() / zoomOf(env);
          strokes = candidates(env, session.extensions);
          touched.clear();
          last = null;
          gesture = session.gesture();
          hover = event;
          sweep(event);
          session.requestOverlay();
        },
        pointerMove(event) {
          hover = event;
          if (gesture !== null) {
            for (const s of event.samples ?? []) sweep(s);
            sweep(event);
          }
          session.requestOverlay();
        },
        pointerUp(event) {
          if (gesture === null) return;
          sweep(event);
          const ids = [...touched];
          const g = gesture;
          gesture = null;
          if (ids.length > 0) g.commit(eraseCommand, { ids });
          else g.cancel();
          end();
        },
        pointerCancel: end,
        keyDown(event) {
          if (event.key !== "Escape" || gesture === null) return false;
          end();
          session.requestOverlay();
          return true;
        },
        ownsPress: () => true,
        drawOverlay(ctx, inSpace) {
          if (hover === null) return;
          const env = session.environment();
          const zoom = zoomOf(env);
          const r = radiusPx() / zoom;
          const local = hover.local ?? { space: null, ...hover.world };
          contextIn(ctx, inSpace, env.services.scene, local.space, (c: DrawContext) => {
            const path = c.createPath();
            path.moveTo(local.x + r, local.y);
            path.arc(local.x, local.y, r, 0, 2 * Math.PI);
            path.closePath();
            c.stroke(path, { color: "#ffffff", width: 3 / zoom });
            c.stroke(path, { color: "#334155", width: 1 / zoom });
          });
        },
        stop() {
          end();
          hover = null;
          session.requestOverlay();
        },
      };
    },
  };
}

export type { DrawingTool };
