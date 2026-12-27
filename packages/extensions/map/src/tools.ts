// SPDX-License-Identifier: GPL-3.0-or-later

// The map's two tools (docs/adr/0074-inserting-a-map.md). "Map", in the
// toolbar's Insert menu: a drag draws the frame of a new map, a click makes one
// of 16 to 9 about the point, and a place looked up in the panel makes one in
// the middle of what is seen. Then the second takes over, which "Change the
// view" picks as well: the frame stands still, a drag moves the world in it,
// the wheel and two fingers zoom about the pointer, and Enter or a click
// outside is the end. What is chosen is held in chooser.ts.

import type { ElementId, Point } from "@galatsa/core";
import type {
  DrawContext,
  ToolDefinition,
  ToolPointerEvent,
  ToolSession,
  ToolViewPoint,
} from "@galatsa/extension-api/editing";
import { drawingParent, pointIn } from "@galatsa/extension-select";
import { Chooser, newRect, type MapBox } from "./chooser.ts";
import { MAP_COMMANDS } from "./commands.ts";
import type { At, Look, Place } from "./make/look.ts";
import { mapLabel } from "./view.ts";

/** A drag shorter than this many screen pixels counts as a click. */
const CLICK_SLOP = 3;
const ACCENT = "#2563eb";
/** What is not the map is dimmed while its view is chosen. */
const DIM = "#0f172a59";
/** How far an arrow key moves the world, as a share of the map; with Shift, finely. */
const STEP = 0.1;
const FINE_STEP = 0.01;
const ZOOM_STEP = 1.25;

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

interface Draw {
  readonly start: ToolPointerEvent;
  readonly parent: ElementId | null;
  readonly from: Point;
  to: Point;
  moved: boolean;
}

/** Told when a letter is typed on the canvas while a map's view is chosen: it belongs in the search field. */
let typed: ((text: string) => void) | null = null;

/** The panel's search field takes what is typed on the canvas. */
export function onTyped(listener: (text: string) => void): () => void {
  typed = listener;
  return () => {
    if (typed === listener) typed = null;
  };
}

/** A letter or a digit, typed with no more than Shift: the beginning of a place's name. */
export function isTyped(
  key: string,
  modifiers: { mod: boolean; ctrl: boolean; meta: boolean; alt: boolean },
): boolean {
  return (
    [...key].length === 1 &&
    /[\p{Letter}\p{Number}]/u.test(key) &&
    !(modifiers.mod || modifiers.ctrl || modifiers.meta || modifiers.alt)
  );
}

export const newMapTool: ToolDefinition = {
  name: "new-map",
  label: mapLabel("tool"),
  description: mapLabel("tool.description"),
  icon: "map",
  quick: true,
  group: "insert",
  insert: true,
  cursor: "crosshair",
  commands: [MAP_COMMANDS.new],
  start(session) {
    const services = () => session.environment().services;
    const chooser = Chooser.open(session, true)!;
    let draw: Draw | null = null;
    return {
      pointerDown(event) {
        if (event.button !== 0) return;
        const env = session.environment();
        const parent = drawingParent(env.doc, env.services, event);
        const from = pointIn(env.services.scene, event, parent);
        draw = { start: event, parent, from, to: from, moved: false };
      },
      pointerMove(event) {
        if (draw === null) return;
        draw.to = pointIn(services().scene, event, draw.parent);
        draw.moved ||=
          Math.hypot(
            event.screen.x - draw.start.screen.x,
            event.screen.y - draw.start.screen.y,
          ) > CLICK_SLOP;
        session.requestOverlay();
      },
      pointerUp() {
        if (draw === null) return;
        const { from, to, parent, moved } = draw;
        draw = null;
        const w = Math.abs(to.x - from.x);
        const h = Math.abs(to.y - from.y);
        chooser.create(
          moved && w > 0 && h > 0
            ? {
                rect: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w, h },
                parent,
              }
            : newRect(session, { parent, ...from }),
        );
      },
      pointerCancel() {
        draw = null;
        session.requestOverlay();
      },
      keyDown(event) {
        if (event.key === "Escape") {
          if (draw === null) chooser.cancel();
          draw = null;
          session.requestOverlay();
          return true;
        }
        if (!isTyped(event.key, event.modifiers) || typed === null) return false;
        typed(event.key);
        return true;
      },
      drawOverlay(ctx, inSpace) {
        const d = draw;
        if (d === null || !d.moved) return;
        const c = inSpace?.(d.parent) ?? ctx;
        const px = 1 / (c.scale > 0 ? c.scale : 1);
        const path = c.createPath();
        path.rect(
          Math.min(d.from.x, d.to.x),
          Math.min(d.from.y, d.to.y),
          Math.abs(d.to.x - d.from.x),
          Math.abs(d.to.y - d.from.y),
        );
        c.stroke(path, { color: ACCENT, width: px, dash: [4 * px, 3 * px] });
      },
      stop() {
        draw = null;
        chooser.close();
      },
    };
  },
};

/** A point of the canvas on the map: in widths of the map from its corner. */
function onMap(
  session: ToolSession,
  box: MapBox,
  at: Pick<ToolViewPoint, "world"> & Partial<ToolViewPoint>,
): At {
  const { scene } = session.environment().services;
  const point = pointIn(scene, at as ToolPointerEvent, box.space);
  const dx = point.x - (box.x + box.w / 2);
  const dy = point.y - (box.y + box.h / 2);
  const cos = Math.cos(box.rot);
  const sin = Math.sin(box.rot);
  return [
    0.5 + (dx * cos + dy * sin) / box.w,
    (box.h / 2 + (dy * cos - dx * sin)) / box.w,
  ];
}

const isInside = ([x, y]: At, aspect: number): boolean =>
  x >= 0 && x <= 1 && y >= 0 && y <= aspect;

export const viewTool: ToolDefinition = {
  name: "view",
  label: mapLabel("change-view"),
  quick: true,
  unlisted: true,
  cursor: "grab",
  commands: [MAP_COMMANDS.setView],
  start(session) {
    const chooser = Chooser.open(session, false);
    if (chooser === null) {
      session.done();
      return {};
    }
    /** What the pointer holds, and where the world was when it took it. */
    let held: { readonly place: Place | null; at: At; readonly before: Look } | null =
      null;
    /** The map as it is, or null: it was deleted, or an undo took it back, and the tool is done. */
    const boxOrDone = (): MapBox | null => {
      const box = chooser.box();
      if (box === null) session.done();
      return box;
    };
    return {
      pointerDown(event) {
        const box = boxOrDone();
        if (event.button !== 0 || box === null) return;
        const at = onMap(session, box, event);
        if (!isInside(at, box.h / box.w)) {
          chooser.finish();
          return;
        }
        held = { place: chooser.placeAt(at), at, before: chooser.look };
        chooser.hold(true);
        session.setCursor("grabbing");
      },
      pointerMove(event) {
        const box = chooser.box();
        if (box === null) return;
        const at = onMap(session, box, event);
        if (held === null) {
          session.setCursor(isInside(at, box.h / box.w) ? "grab" : "default");
          return;
        }
        // Taken hold of off the globe, or before the world could be moved: it
        // follows as a sheet of paper does.
        if (held.place !== null) chooser.moveTo(held.place, at);
        else chooser.pan(held.at[0] - at[0], ((held.at[1] - at[1]) * box.w) / box.h);
        held.at = at;
      },
      pointerUp() {
        if (held === null) return;
        held = null;
        chooser.hold(false);
        session.setCursor("grab");
      },
      pointerCancel() {
        // The first of two fingers, or the press was taken: as it was.
        if (held !== null) chooser.restore(held.before);
        held = null;
        chooser.hold(false);
        session.setCursor("grab");
      },
      moveView({ from, to, factor }) {
        const box = chooser.box();
        if (box === null) return false;
        const at = onMap(session, box, from);
        if (!isInside(at, box.h / box.w)) return false;
        chooser.pinch(at, onMap(session, box, to), factor);
        return true;
      },
      keyDown({ key, modifiers }) {
        if (key === "Escape") {
          if (held !== null) {
            chooser.restore(held.before);
            held = null;
            chooser.hold(false);
          } else chooser.cancel();
          return true;
        }
        if (modifiers.mod || modifiers.ctrl || modifiers.meta || modifiers.alt)
          return false;
        if (key === "Enter") {
          chooser.finish();
          return true;
        }
        const arrow = ARROWS[key];
        if (arrow !== undefined) {
          const step = modifiers.shift ? FINE_STEP : STEP;
          chooser.pan(arrow[0] * step, arrow[1] * step);
          return true;
        }
        if (key === "+" || key === "=") chooser.zoom(ZOOM_STEP);
        else if (key === "-" || key === "_") chooser.zoom(1 / ZOOM_STEP);
        else if (isTyped(key, modifiers) && typed !== null) typed(key);
        else return false;
        return true;
      },
      drawOverlay(ctx, inSpace) {
        const box = boxOrDone();
        if (box !== null) dim(session, inSpace?.(box.space) ?? ctx, box);
      },
      settle: () => chooser.settle(),
      stop() {
        held = null;
        chooser.close();
      },
    };
  },
};

/** Dims all that is seen of the canvas but the map, and outlines the map. */
function dim(session: ToolSession, ctx: DrawContext, box: MapBox): void {
  const { camera, scene } = session.environment().services;
  const seen = camera.viewport();
  const shift = scene.offset(null, box.space);
  const map = ctx.createPath();
  const corners = (
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
  ).map(([u, v]) => {
    const [x, y] = [(u * box.w) / 2, (v * box.h) / 2];
    const cos = Math.cos(box.rot);
    const sin = Math.sin(box.rot);
    return {
      x: box.x + box.w / 2 + x * cos - y * sin,
      y: box.y + box.h / 2 + x * sin + y * cos,
    };
  });
  const outline = (path: typeof map, points: readonly Point[]): void => {
    for (const [i, { x, y }] of points.entries())
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    path.closePath();
  };
  const around = ctx.createPath();
  const [x0, y0] = [seen.x + shift.x, seen.y + shift.y];
  const [x1, y1] = [x0 + seen.w, y0 + seen.h];
  outline(around, [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]);
  // The other way round: a hole.
  outline(around, [...corners].reverse());
  ctx.fill(around, DIM);
  outline(map, corners);
  ctx.stroke(map, { color: ACCENT, width: 2 / ctx.scale });
}
