// SPDX-License-Identifier: GPL-3.0-or-later

// Editing the path on the canvas (docs/adr/0020): a tool of its own. It
// shows the slides of the path shown as numbered rectangles in the
// presentation's screen format (picture.ts), with a line through them, a
// numbered mark at each centre and a "+" in the middle of each line.
//
// - A click on a frame or an element puts a slide that follows it last in
//   the path (nothing when the last slide follows it already).
// - A drag from the small "+" by a mark, or from the "+" on a line, to a
//   frame or an element puts a new slide right after that mark's slide.
// - A drag of a mark to another frame or element makes its slide follow
//   that; a drag of a mark out onto empty canvas, at least 48 pixels, takes
//   the slide out of the path (the slide stays).
// - A free area is moved by its edge and resized by its corners, keeping the
//   screen's shape. A free area not in the path is dashed, without a
//   number: a click on its edge puts it back last, Delete with the pointer
//   on it deletes it when no path uses it.
// - A drag elsewhere moves the canvas; the wheel and the space bar work as
//   with any tool. Escape ends.
//
// Every change runs a command: one undo step each. The tool writes nothing
// itself.

import type { ElementId, Point, Rect } from "@galatsa/core";
import { messageKey } from "@galatsa/extension-api";
import type {
  Cursor,
  DrawContext,
  ToolDefinition,
  ToolHandler,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import { ROUTES, ROUTES_PANEL } from "./commands.ts";
import { routesMessages } from "./messages/index.ts";
import { readRoutes, routesUsing } from "./model.ts";
import {
  pathPicture,
  type PathPicture,
  type PictureArea,
  type PictureSlide,
} from "./picture.ts";
import { choose } from "./state.ts";

const LINE = "#7c3aed";
const CHOSEN = "#db2777";
const OUTSIDE = "#64748b";
const TARGET = "#059669";
const REMOVE = "#dc2626";
/** Radius of a numbered mark, in CSS pixels. */
export const MARK = 11;
/** Radius of a "+" handle, on a line or by a mark. */
export const PLUS = 8;
/** How far the "+" by a mark stands from its centre, to the right. */
export const KNOB_OFFSET = MARK + PLUS + 4;
/** How far below the last a mark that would fall on another is drawn, in CSS pixels. */
export const STACK_STEP = 2 * MARK + 6;
/** How far aside a slide's number is moved from another at the same corner, in CSS pixels. */
const TAG_STEP = 28;
/** How near the edge of a free area a press takes the area, in CSS pixels. */
const EDGE = 6;
/** Size of a corner handle of a free area, in CSS pixels. */
const CORNER = 8;
/** A press that moves less than this (CSS pixels) is a click. */
const CLICK = 4;
/** How far from an element a click still hits it, in CSS pixels. */
const PICK = 4;
/**
 * How far a mark must be dragged out onto empty canvas before letting go
 * takes its slide out of the path, in CSS pixels: a slip does not.
 */
export const REMOVE_DISTANCE = 48;
/** The smallest side a free area can be given with a corner, in CSS pixels. */
const MIN_AREA = 16;

/** What is under the pointer. */
export type PathTarget =
  | { readonly kind: "knob"; readonly slide: number }
  | { readonly kind: "mark"; readonly slide: number }
  | { readonly kind: "plus"; readonly slide: number }
  | {
      readonly kind: "corner";
      readonly slide: number;
      readonly u: 0 | 1;
      readonly v: 0 | 1;
    }
  | { readonly kind: "edge"; readonly slide: number }
  | { readonly kind: "outside"; readonly area: number }
  | { readonly kind: "element"; readonly id: ElementId }
  | { readonly kind: "empty" };

type Drag =
  | {
      /** A mark, a "+" by a mark or on a line: dragged to an element. */
      readonly kind: "mark" | "knob" | "plus";
      readonly start: ToolPointerEvent;
      readonly slide: PictureSlide;
      /** Where the drag comes from, in root space. */
      readonly from: Point;
      at: Point;
      moving: boolean;
      /** The frame or element under the pointer that letting go would use. */
      target: ElementId | null;
      /** A mark over the element its slide follows already: letting go does nothing. */
      own: boolean;
    }
  | {
      readonly kind: "move" | "corner";
      readonly start: ToolPointerEvent;
      readonly slide: PictureSlide;
      readonly u: 0 | 1;
      readonly v: 0 | 1;
      moving: boolean;
      /** The area as it would be now, in root space. */
      shown: Rect;
    }
  | {
      /** A press elsewhere: a click acts on what was pressed, a drag moves the canvas. */
      readonly kind: "press";
      readonly start: ToolPointerEvent;
      readonly target: PathTarget;
      last: Point;
      moving: boolean;
    };

function label(key: Parameters<typeof messageKey<typeof routesMessages>>[1]) {
  return messageKey(routesMessages, key);
}

/**
 * Where a slide's numbered mark stands, at a zoom (CSS pixels per root
 * unit): at the centre of what it shows, and a step lower for each slide
 * before it with the same centre, so that marks that would fall together
 * can all be seen and reached.
 */
export function markPoint(slide: PictureSlide, zoom: number): Point {
  return { x: slide.centre.x, y: slide.centre.y + (slide.stack * STACK_STEP) / zoom };
}

/** Midpoint of the line from slide `i`'s mark to the next one's. */
export function plusPoint(picture: PathPicture, i: number, zoom: number): Point | null {
  const a = picture.slides[i];
  const b = picture.slides[i + 1];
  if (a === undefined || b === undefined) return null;
  const pa = markPoint(a, zoom);
  const pb = markPoint(b, zoom);
  return { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
}

/** Where the "+" by a mark stands, at a zoom. */
export function knobPoint(slide: PictureSlide, zoom: number): Point {
  const at = markPoint(slide, zoom);
  return { x: at.x + KNOB_OFFSET / zoom, y: at.y };
}

/**
 * How far a mark has been dragged, in CSS pixels at the zoom now: from where
 * its mark stood to the pointer. The same measure decides what is drawn and
 * what letting go does.
 */
export function dragDistance(from: Point, at: Point, zoom: number): number {
  return Math.hypot(at.x - from.x, at.y - from.y) * zoom;
}

function near(a: Point, b: Point, radius: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= radius;
}

/** Whether a point is within `d` of the edge of a rectangle (inside or out). */
function onEdge(rect: Rect, p: Point, d: number): boolean {
  const inX = p.x >= rect.x - d && p.x <= rect.x + rect.w + d;
  const inY = p.y >= rect.y - d && p.y <= rect.y + rect.h + d;
  if (!inX || !inY) return false;
  return (
    Math.abs(p.x - rect.x) <= d ||
    Math.abs(p.x - rect.x - rect.w) <= d ||
    Math.abs(p.y - rect.y) <= d ||
    Math.abs(p.y - rect.y - rect.h) <= d
  );
}

/** The corner (u, v) of a rectangle: 0 is the left or top, 1 the right or bottom. */
function cornerOf(rect: Rect, u: 0 | 1, v: 0 | 1): Point {
  return { x: rect.x + u * rect.w, y: rect.y + v * rect.h };
}

/**
 * What is under a point in root space, for a picture at a zoom: the knob of
 * the hovered or the last mark, a mark (the later on top), a "+" on a line, a
 * corner or the edge of a free area of the path, the edge of a free area not
 * in it, an element, or empty canvas.
 */
export function targetAt(
  picture: PathPicture,
  point: Point,
  zoom: number,
  knobs: ReadonlySet<number>,
  elementAt: (point: Point, tolerance: number) => ElementId | null,
): PathTarget {
  const px = 1 / zoom;
  const slides = picture.slides;
  for (let i = slides.length - 1; i >= 0; i--)
    if (knobs.has(i) && near(point, knobPoint(slides[i]!, zoom), (PLUS + 2) * px))
      return { kind: "knob", slide: i };
  for (let i = slides.length - 1; i >= 0; i--)
    if (near(point, markPoint(slides[i]!, zoom), (MARK + 2) * px))
      return { kind: "mark", slide: i };
  for (let i = slides.length - 2; i >= 0; i--) {
    const at = plusPoint(picture, i, zoom);
    if (at !== null && near(point, at, (PLUS + 2) * px))
      return { kind: "plus", slide: i };
  }
  for (let i = slides.length - 1; i >= 0; i--) {
    const slide = slides[i]!;
    if (slide.kind !== "rect") continue;
    for (const u of [0, 1] as const)
      for (const v of [0, 1] as const)
        if (near(point, cornerOf(slide.shown, u, v), CORNER * px))
          return { kind: "corner", slide: i, u, v };
  }
  for (let i = slides.length - 1; i >= 0; i--) {
    const slide = slides[i]!;
    if (slide.kind === "rect" && onEdge(slide.shown, point, EDGE * px))
      return { kind: "edge", slide: i };
  }
  for (let i = picture.outside.length - 1; i >= 0; i--)
    if (onEdge(picture.outside[i]!.shown, point, EDGE * px))
      return { kind: "outside", area: i };
  const id = elementAt(point, PICK * px);
  return id !== null ? { kind: "element", id } : { kind: "empty" };
}

/** The rectangle a free area's corner gives, the opposite corner fixed, keeping the shape. */
export function resized(
  shown: Rect,
  u: 0 | 1,
  v: 0 | 1,
  pointer: Point,
  aspect: number,
  min: number,
): Rect {
  const anchor = cornerOf(shown, u === 0 ? 1 : 0, v === 0 ? 1 : 0);
  const dx = Math.abs(pointer.x - anchor.x);
  const dy = Math.abs(pointer.y - anchor.y);
  const w = Math.max(min, dx, dy * aspect);
  const h = w / aspect;
  return {
    x: u === 0 ? anchor.x - w : anchor.x,
    y: v === 0 ? anchor.y - h : anchor.y,
    w,
    h,
  };
}

/** The documents where the path has been edited on the canvas: the help is shown once in each. */
const hinted = new WeakSet<object>();

export function startPathTool(session: ToolSession): ToolHandler {
  const services = () => session.environment().services;
  const doc = () => session.environment().doc;
  const zoom = (): number => services().camera.get().zoom;
  let drag: Drag | null = null;
  let hovered: PathTarget = { kind: "empty" };
  let cursor: Cursor = "grab";

  // The path panel holds the mode's buttons; the selection is not shown here.
  if (!services().panels.isOpen(ROUTES_PANEL)) services().panels.open(ROUTES_PANEL);
  services().selection.set([]);
  // How it works, in the editor's message, the first time in a document.
  if (!hinted.has(doc())) {
    hinted.add(doc());
    services().notices.show(label("edit-path.hint"));
  }

  const setCursor = (next: Cursor): void => {
    if (next === cursor) return;
    cursor = next;
    session.setCursor(next);
  };

  /** The marks that show their "+": the last one, and the one under the pointer. */
  const knobs = (picture: PathPicture): Set<number> => {
    const out = new Set<number>();
    if (picture.slides.length > 0) out.add(picture.slides.length - 1);
    if (hovered.kind === "mark" || hovered.kind === "knob") out.add(hovered.slide);
    return out;
  };

  const elementAt = (point: Point, tolerance: number): ElementId | null =>
    services().scene.elementAt(point, tolerance);

  const targetFor = (point: Point): PathTarget => {
    const picture = pathPicture(doc());
    return targetAt(picture, point, zoom(), knobs(picture), elementAt);
  };

  const cursorFor = (target: PathTarget): Cursor => {
    switch (target.kind) {
      case "knob":
      case "mark":
      case "plus":
      case "outside":
      case "element":
        return "pointer";
      case "edge":
        return "move";
      case "corner":
        return target.u === target.v ? "nwse-resize" : "nesw-resize";
      case "empty":
        return "grab";
    }
  };

  /**
   * Where the pointer was last, on screen: what a key acts on is worked out
   * there again, with the camera as it is then (a wheel may have zoomed).
   */
  let pointerAt: Point | null = null;

  /** A point on screen in root space, with the camera as it is now. */
  const worldOf = (screen: Point): Point => {
    const shown = services().camera.viewport();
    const k = zoom();
    return { x: shown.x + screen.x / k, y: shown.y + screen.y / k };
  };

  /** Nothing selected while the path is edited: the selection is not shown here. */
  const clearSelection = (): void => {
    if (services().selection.get().length > 0) services().selection.set([]);
  };

  /** Delete with the pointer on a free area that is not in the path: deleted, if no path uses it. */
  const deleteAreaUnderPointer = (): void => {
    // From the document as it is now: another user may have changed it.
    const under = pointerAt === null ? null : targetFor(worldOf(pointerAt));
    if (under?.kind !== "outside") return;
    const area: PictureArea | undefined = pathPicture(doc()).outside[under.area];
    if (area === undefined) return;
    const used = routesUsing(readRoutes(doc()), area.stop).length;
    if (used > 0) services().notices.show(label("stop.in-use"), { count: used });
    else session.run(ROUTES.deleteStop, { stop: area.stop });
    hovered = { kind: "empty" };
  };

  const hover = (event: ToolPointerEvent): void => {
    pointerAt = event.screen;
    const next = targetFor(event.world);
    if (JSON.stringify(next) !== JSON.stringify(hovered)) {
      hovered = next;
      session.requestOverlay();
    }
    setCursor(cursorFor(next));
  };

  const far = (event: ToolPointerEvent, start: ToolPointerEvent): number =>
    Math.hypot(event.screen.x - start.screen.x, event.screen.y - start.screen.y);

  /** The last entry of the path shown (also one that shows nothing): what a slide put last comes after. */
  const lastEntry = (picture: PathPicture): string | undefined =>
    picture.lastEntry ?? undefined;

  const place = (picture: PathPicture, after: string | undefined) => ({
    ...(picture.route !== null ? { route: picture.route } : {}),
    ...(after !== undefined ? { after } : {}),
  });

  /** A click on an element: a slide that follows it, last in the path. */
  const addLast = (id: ElementId): void => {
    const picture = pathPicture(doc());
    if (picture.lastFollows === id) return;
    session.run(ROUTES.addStopsFromElements, {
      ids: [id],
      ...place(picture, lastEntry(picture)),
    });
  };

  const click = (target: PathTarget): void => {
    const picture = pathPicture(doc());
    switch (target.kind) {
      case "mark":
      case "knob":
      case "edge":
      case "corner": {
        const slide = picture.slides[target.slide];
        if (slide !== undefined && picture.route !== null)
          choose(doc(), { route: picture.route, entry: slide.entry });
        return;
      }
      case "outside": {
        const area = picture.outside[target.area];
        if (area !== undefined)
          session.run(ROUTES.addVisit, {
            stop: area.stop,
            ...place(picture, lastEntry(picture)),
          });
        return;
      }
      case "element":
        addLast(target.id);
        return;
      default:
        return;
    }
  };

  /** Ends a drag of a mark or a "+": what it was dropped on decides. */
  const dropLink = (
    d: Extract<Drag, { kind: "mark" | "knob" | "plus" }>,
    event: ToolPointerEvent,
  ): void => {
    const picture = pathPicture(doc());
    const route = picture.route;
    if (d.kind === "mark") {
      if (d.target !== null) {
        session.run(ROUTES.pointStopAt, { stop: d.slide.stop, element: d.target });
        return;
      }
      if (
        route !== null &&
        !d.own &&
        dragDistance(d.from, event.world, zoom()) >= REMOVE_DISTANCE
      )
        session.run(ROUTES.removeVisit, { route, entry: d.slide.entry });
      return;
    }
    if (d.target === null) return;
    session.run(ROUTES.addStopsFromElements, {
      ids: [d.target],
      ...place(picture, d.slide.entry),
    });
  };

  /** Ends a move or a resize of a free area: its new rectangle, in its own space. */
  const dropArea = (d: Extract<Drag, { kind: "move" | "corner" }>): void => {
    const slide = d.slide;
    // From root space to the area's own: the same offset as its region has.
    const dx = slide.region.rect.x - slide.world.x;
    const dy = slide.region.rect.y - slide.world.y;
    let rect: Rect;
    if (d.kind === "move") {
      const mx = d.shown.x - slide.shown.x;
      const my = d.shown.y - slide.shown.y;
      rect = {
        ...slide.region.rect,
        x: slide.region.rect.x + mx,
        y: slide.region.rect.y + my,
      };
    } else rect = { x: d.shown.x + dx, y: d.shown.y + dy, w: d.shown.w, h: d.shown.h };
    session.run(ROUTES.setStopArea, { stop: slide.stop, ...rect });
  };

  const follow = (d: Drag, event: ToolPointerEvent): void => {
    if (!d.moving) {
      if (far(event, d.start) < CLICK) return;
      d.moving = true;
    }
    switch (d.kind) {
      case "mark":
      case "knob":
      case "plus": {
        d.at = event.world;
        const under = elementAt(event.world, PICK / zoom());
        // A mark over what its slide follows already: nothing to point it at.
        d.own = d.kind === "mark" && under !== null && under === d.slide.element;
        d.target = d.own ? null : under;
        setCursor(
          d.target !== null ? "pointer" : d.kind === "mark" ? "move" : "crosshair",
        );
        break;
      }
      case "move": {
        const dx = event.world.x - d.start.world.x;
        const dy = event.world.y - d.start.world.y;
        d.shown = { ...d.slide.shown, x: d.slide.shown.x + dx, y: d.slide.shown.y + dy };
        break;
      }
      case "corner":
        d.shown = resized(
          d.slide.shown,
          d.u,
          d.v,
          event.world,
          pathPicture(doc()).aspect,
          MIN_AREA / zoom(),
        );
        break;
      case "press": {
        setCursor("grabbing");
        const dx = event.screen.x - d.last.x;
        const dy = event.screen.y - d.last.y;
        d.last = event.screen;
        if (dx === 0 && dy === 0) return;
        const camera = services().camera;
        const view = camera.get();
        camera.set({
          ...view,
          cx: view.cx - dx / view.zoom,
          cy: view.cy - dy / view.zoom,
        });
        return;
      }
    }
    session.requestOverlay();
  };

  const cancel = (): void => {
    if (drag === null) return;
    drag = null;
    session.requestOverlay();
  };

  const handler: ToolHandler & { drawOverlay(ctx: DrawContext): void } = {
    pointerDown(event) {
      clearSelection();
      pointerAt = event.screen;
      if (event.button !== 0) return;
      const picture = pathPicture(doc());
      const target = targetAt(picture, event.world, zoom(), knobs(picture), elementAt);
      hovered = target;
      switch (target.kind) {
        case "mark":
        case "knob":
        case "plus": {
          const slide = picture.slides[target.slide]!;
          const from =
            target.kind === "plus"
              ? plusPoint(picture, target.slide, zoom())!
              : target.kind === "knob"
                ? knobPoint(slide, zoom())
                : markPoint(slide, zoom());
          drag = {
            kind: target.kind,
            start: event,
            slide,
            from,
            at: event.world,
            moving: false,
            target: null,
            own: false,
          };
          return;
        }
        case "edge":
        case "corner": {
          const slide = picture.slides[target.slide]!;
          drag = {
            kind: target.kind === "edge" ? "move" : "corner",
            start: event,
            slide,
            u: target.kind === "corner" ? target.u : 0,
            v: target.kind === "corner" ? target.v : 0,
            moving: false,
            shown: slide.shown,
          };
          return;
        }
        default:
          drag = {
            kind: "press",
            start: event,
            target,
            last: event.screen,
            moving: false,
          };
      }
    },

    pointerMove(event) {
      if (drag === null) hover(event);
      else follow(drag, event);
    },

    pointerUp(event) {
      const d = drag;
      if (d === null) return;
      follow(d, event);
      drag = null;
      session.requestOverlay();
      if (!d.moving) {
        if (d.kind === "press") click(d.target);
        else if (
          d.kind === "mark" ||
          d.kind === "knob" ||
          d.kind === "move" ||
          d.kind === "corner"
        )
          click(
            d.kind === "mark" || d.kind === "knob"
              ? { kind: "mark", slide: pathPicture(doc()).slides.indexOf(d.slide) }
              : { kind: "edge", slide: pathPicture(doc()).slides.indexOf(d.slide) },
          );
      } else if (d.kind === "mark" || d.kind === "knob" || d.kind === "plus")
        dropLink(d, event);
      else if (d.kind === "move" || d.kind === "corner") dropArea(d);
      hover(event);
    },

    pointerCancel() {
      cancel();
    },

    keyDown(event) {
      // Nothing is selected here: keys that act on the selection (Delete,
      // a cut, a copy) find none, also after a right click selected something.
      clearSelection();
      if (event.key === "Escape") {
        if (drag !== null) cancel();
        else session.done();
        return true;
      }
      // Select all would select what is not shown here.
      if (event.modifiers.mod && event.key.toLowerCase() === "a") return true;
      if (event.key === "Delete" || event.key === "Backspace") {
        if (drag === null) deleteAreaUnderPointer();
        return true;
      }
      return false;
    },

    ownsPress() {
      // Everything here is the tool's: a double click makes no text.
      return true;
    },

    dismiss() {
      cancel();
    },

    stop() {
      drag = null;
    },

    drawOverlay(ctx) {
      drawPicture(
        ctx,
        pathPicture(doc()),
        zoom(),
        knobs(pathPicture(doc())),
        drag,
        hovered,
        services().scene.bounds.bind(services().scene),
      );
    },
  };
  session.setCursor(cursor);
  return handler;
}

/** Draws the path as the tool shows it, with what a drag does. */
function drawPicture(
  ctx: DrawContext,
  picture: PathPicture,
  zoom: number,
  knobs: ReadonlySet<number>,
  drag: Drag | null,
  hovered: PathTarget,
  bounds: (id: ElementId) => Rect | null,
): void {
  const px = 1 / zoom;
  const text = (value: string, x: number, y: number, width: number, size: number) => {
    const layout = ctx.layoutText(
      value,
      {
        fontFamily: "system-ui, sans-serif",
        fontSize: size * px,
        color: "#ffffff",
        align: "center",
        bold: true,
      },
      width,
    );
    ctx.drawText(layout, x - width / 2, y - layout.height / 2);
  };
  const plus = (at: Point, color: string) => {
    const disc = ctx.createPath();
    disc.arc(at.x, at.y, PLUS * px, 0, Math.PI * 2);
    ctx.fill(disc, "#ffffff");
    ctx.stroke(disc, { color, width: 1.5 * px });
    const cross = ctx.createPath();
    cross.moveTo(at.x - 4 * px, at.y);
    cross.lineTo(at.x + 4 * px, at.y);
    cross.moveTo(at.x, at.y - 4 * px);
    cross.lineTo(at.x, at.y + 4 * px);
    ctx.stroke(cross, { color, width: 1.5 * px, cap: "round" });
  };
  const outline = (rect: Rect, color: string, width: number, dash?: number[]) => {
    const path = ctx.createPath();
    path.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.stroke(path, dash ? { color, width, dash } : { color, width });
  };

  // Free areas that are not in the path: dashed, no number.
  picture.outside.forEach((area, i) => {
    const on = hovered.kind === "outside" && hovered.area === i;
    outline(area.shown, on ? LINE : OUTSIDE, (on ? 2 : 1) * px, [5 * px, 4 * px]);
  });

  const slides = picture.slides;
  slides.forEach((slide, i) => {
    const color = i === picture.chosen ? CHOSEN : LINE;
    const moving =
      drag !== null &&
      (drag.kind === "move" || drag.kind === "corner") &&
      drag.slide === slide &&
      drag.moving;
    outline(slide.shown, color, (i === picture.chosen ? 2.5 : 1.5) * px);
    if (moving) outline(drag.shown, color, 2 * px, [6 * px, 4 * px]);
    // The number at the top-left corner of the rectangle, moved aside where
    // another slide's number stands there.
    const tag = ctx.createPath();
    const w = (String(slide.number).length * 7 + 10) * px;
    const tx = slide.shown.x + slide.tagStack * TAG_STEP * px;
    tag.rect(tx, slide.shown.y, w, 18 * px);
    ctx.fill(tag, color);
    text(String(slide.number), tx + w / 2, slide.shown.y + 9 * px, w, 11);
    if (slide.kind === "rect")
      for (const u of [0, 1] as const)
        for (const v of [0, 1] as const) {
          const c = cornerOf(slide.shown, u, v);
          const handle = ctx.createPath();
          handle.rect(c.x - 4 * px, c.y - 4 * px, 8 * px, 8 * px);
          ctx.fill(handle, "#ffffff");
          ctx.stroke(handle, { color, width: 1.5 * px });
        }
  });

  // The line through the marks, in playing order.
  if (slides.length > 1) {
    const line = ctx.createPath();
    slides.forEach((slide, i) => {
      const at = markPoint(slide, zoom);
      if (i === 0) line.moveTo(at.x, at.y);
      else line.lineTo(at.x, at.y);
    });
    ctx.stroke(line, { color: LINE, width: 2 * px, join: "round", cap: "round" });
    for (let i = 0; i < slides.length - 1; i++) plus(plusPoint(picture, i, zoom)!, LINE);
  }

  // What a drag does: the element it lands on, the line to the pointer.
  if (
    drag !== null &&
    (drag.kind === "mark" || drag.kind === "knob" || drag.kind === "plus") &&
    drag.moving
  ) {
    if (drag.target !== null) {
      const box = bounds(drag.target);
      if (box !== null) outline(box, TARGET, 3 * px);
    }
    const removing =
      drag.kind === "mark" &&
      drag.target === null &&
      !drag.own &&
      dragDistance(drag.from, drag.at, zoom) >= REMOVE_DISTANCE;
    const color = drag.target !== null ? TARGET : removing ? REMOVE : LINE;
    const link = ctx.createPath();
    link.moveTo(drag.from.x, drag.from.y);
    link.lineTo(drag.at.x, drag.at.y);
    ctx.stroke(link, { color, width: 2 * px, dash: [6 * px, 4 * px], cap: "round" });
    if (drag.kind === "mark") {
      const ghost = ctx.createPath();
      ghost.arc(drag.at.x, drag.at.y, MARK * px, 0, Math.PI * 2);
      ctx.fill(ghost, color);
      if (removing) {
        // A cross: let go, and the slide is out of the path.
        const cross = ctx.createPath();
        const r = 5 * px;
        cross.moveTo(drag.at.x - r, drag.at.y - r);
        cross.lineTo(drag.at.x + r, drag.at.y + r);
        cross.moveTo(drag.at.x + r, drag.at.y - r);
        cross.lineTo(drag.at.x - r, drag.at.y + r);
        ctx.stroke(cross, { color: "#ffffff", width: 2 * px, cap: "round" });
      } else text(String(drag.slide.number), drag.at.x, drag.at.y, 2 * MARK * px, 11);
    } else plus(drag.at, color);
  }

  // The numbered marks, the later on top, with the "+" by the last and the hovered one.
  slides.forEach((slide, i) => {
    const color = i === picture.chosen ? CHOSEN : LINE;
    const centre = markPoint(slide, zoom);
    const mark = ctx.createPath();
    mark.arc(centre.x, centre.y, MARK * px, 0, Math.PI * 2);
    ctx.fill(mark, color);
    text(String(slide.number), centre.x, centre.y, 2 * MARK * px, 11);
    if (knobs.has(i)) {
      const at = knobPoint(slide, zoom);
      const stem = ctx.createPath();
      stem.moveTo(centre.x + MARK * px, centre.y);
      stem.lineTo(at.x - PLUS * px, at.y);
      ctx.stroke(stem, { color, width: 1.5 * px });
      plus(at, color);
    }
  });
}

export const pathTool: ToolDefinition = {
  name: "edit-path",
  label: label("edit-path"),
  description: label("edit-path.description"),
  icon: "route-edit",
  shortcuts: ["p"],
  quick: true,
  group: "path",
  cursor: "grab",
  commands: [
    ROUTES.addVisit,
    ROUTES.addStopsFromElements,
    ROUTES.pointStopAt,
    ROUTES.setStopArea,
    ROUTES.removeVisit,
    ROUTES.deleteStop,
  ],
  start: startPathTool,
};
