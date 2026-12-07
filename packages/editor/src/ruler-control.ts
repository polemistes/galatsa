// SPDX-License-Identifier: GPL-3.0-or-later

// The rulers, the user's own guides and the grid on the canvas
// (docs/adr/0060-rulers-guides-and-grid.md), in advanced mode:
//
// - the rulers along the top and left of the canvas, in the units of the
//   frame the camera is in (docs/adr/0009), with the origin at its corner:
//   the editor gives their model (`model`), the page paints it
//   (ruler-view.ts);
// - a press on a ruler drags out a new guide into that frame (the top ruler
//   a horizontal one, the left a vertical one); with the selection tool, a
//   press on a guide drags it; let go over its ruler (or off the canvas) it
//   is removed. Each is one undo step, made when the pointer is let go. The
//   guide lands on the ruler's small ticks, or, with Mod held, exactly under
//   the pointer;
// - the guides of every frame on screen (across its box) and of the canvas
//   (across the view), and the grid, drawn over the canvas;
// - what elements snap to (`lines`, `grid`), for the guide service.
//
// Everything is worked out in a container's own space through the offsets
// between spaces (as the camera does), so it is exact deep in a frame far
// from the root. Nothing here is drawn in the presentation, the thumbnails or
// an export: it is the editor's overlay.

import type { CameraView, ElementId, Point, Rect } from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import type {
  CommandOutcome,
  Cursor,
  DrawContext,
  GuideGrid,
  GuideLines,
  Modifiers,
  SpacePoint,
} from "@galatsa/extension-api/editing";
import type { LiveResolver } from "@galatsa/core";
import * as Y from "yjs";
import {
  ADD_HORIZONTAL_GUIDE,
  ADD_VERTICAL_GUIDE,
  MOVE_GUIDE,
  REMOVE_GUIDE,
} from "./background.ts";
import {
  GUIDE_PREFIX,
  canHoldGuides,
  guidesOf,
  type GuideAxis,
  type RulerGuide,
} from "./ruler-guides.ts";
import {
  RULER_SIZE,
  gridStep,
  numberWriter,
  rulerSteps,
  rulerTicks,
  type RulerTick,
} from "./rulers.ts";

/** The colour of the user's own guides: apart from the red of snapping and the blue of the selection. */
export const RULER_GUIDE_COLOR = "#0891b2";
/** The colour of the grid's lines. */
export const GRID_COLOR = "rgba(100, 116, 139, 0.25)";
/** How near (CSS pixels) a press must be to a guide to take it. */
export const GUIDE_REACH = 4;
/** How far (CSS pixels) the pointer goes before a press on a guide moves it: a click leaves it be. */
const CLICK_SLOP = 3;

/** What the editor gives the rulers. */
export interface RulerHost {
  readonly doc: Y.Doc;
  readonly live: LiveResolver;
  /** Whether the rulers (and the guides) show: advanced mode and the user's setting. */
  rulersShown(): boolean;
  /** Whether the grid shows. */
  gridShown(): boolean;
  /** Whether guides and snapping are on (docs/adr/0025). */
  snapping(): boolean;
  camera(): CameraView;
  /** The canvas's size, in CSS pixels. */
  screen(): { readonly width: number; readonly height: number };
  /** The offset between two spaces as the user sees them (with the preview). */
  offset(from: ElementId | null, to: ElementId | null): Point;
  /** A point on screen in the camera's space. */
  pointAt(screen: Point): SpacePoint;
  /** The bounds of an element in a space, as the user sees it. */
  boundsIn(id: ElementId, space: ElementId | null): Rect | null;
  /** The selected elements. */
  selection(): readonly ElementId[];
  /** Whether the selection tool is the current tool (only it takes guides on the canvas). */
  selecting(): boolean;
  run(command: string, args: unknown): CommandOutcome<unknown>;
  invalidate(): void;
  cursorChanged(): void;
  locale(): string;
}

/** A guide on screen. */
export interface ShownGuide extends RulerGuide {
  /** The frame it belongs to, or null for the canvas. */
  readonly space: ElementId | null;
  /** Where it is on screen across its axis, in CSS pixels: x for axis "x", y for "y". */
  readonly screen: number;
  /** Where it runs along, on screen: from and to (y for axis "x", x for "y"). */
  readonly from: number;
  readonly to: number;
  /** Whether it can be taken (its frame can be changed). */
  readonly open: boolean;
}

/** What the page paints on the rulers. */
export interface RulerModel {
  /** How wide the rulers are across, in CSS pixels. */
  readonly size: number;
  /** The ticks of the top ruler (screen x) and of the left one (screen y). */
  readonly top: readonly RulerTick[];
  readonly left: readonly RulerTick[];
  /** The selection's extent on each ruler, in CSS pixels, or null. */
  readonly selection: {
    readonly x: readonly [number, number];
    readonly y: readonly [number, number];
  } | null;
  /** The guides on screen, marked on their ruler. */
  readonly guides: readonly { readonly axis: GuideAxis; readonly screen: number }[];
}

interface Drag {
  readonly axis: GuideAxis;
  readonly space: ElementId | null;
  /** The guide being moved; null for a new one. */
  readonly id: string | null;
  /** Whether it may be made or moved (its frame can hold guides). */
  readonly allowed: boolean;
  /** Its place now in the space's local units, and on screen. */
  at: number | null;
  screen: number | null;
  /** Let go here, it would be removed (or, new, not made). */
  away: boolean;
  /** Where the press was, and whether the pointer has gone further than a click's slop since. */
  readonly from: Point;
  moved: boolean;
}

function inScreen(p: Point, size: { width: number; height: number }): boolean {
  return p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height;
}

export class RulerControl {
  readonly #host: RulerHost;
  #drag: Drag | null = null;
  /** Whether the press now down is the rulers' (a ruler's corner takes one and does nothing). */
  #pressed = false;
  #cursor: Cursor | null = null;
  /** The frames that have guides, found again after each change of the document. */
  #spaces: ElementId[] | null = null;
  readonly #off: () => void;

  constructor(host: RulerHost) {
    this.#host = host;
    const changed = (): void => {
      this.#spaces = null;
    };
    host.doc.on("update", changed);
    this.#off = () => host.doc.off("update", changed);
  }

  dispose(): void {
    this.#off();
  }

  /** The cursor over a guide or a ruler, while it applies; null otherwise. */
  get cursor(): Cursor | null {
    return this.#cursor;
  }

  /** Whether the rulers have the press now down (a guide is being dragged). */
  get dragging(): boolean {
    return this.#pressed;
  }

  // -------------------------------------------------------------------------
  // The guides
  // -------------------------------------------------------------------------

  /** The frames that have guides (not gone). */
  #frames(): ElementId[] {
    if (this.#spaces === null) {
      const out: ElementId[] = [];
      for (const [id, record] of roots(this.#host.doc).elements.entries()) {
        if (!(record instanceof Y.Map) || record.get("type") !== "core/frame") continue;
        const ext: unknown = record.get("ext");
        if (!(ext instanceof Y.Map)) continue;
        for (const key of (ext as Y.Map<unknown>).keys())
          if (key.startsWith(GUIDE_PREFIX)) {
            out.push(id);
            break;
          }
      }
      this.#spaces = out;
    }
    return this.#spaces.filter((id) => !this.#host.live.isGone(id));
  }

  /** The nearest frame at or above a container (the frame whose guides it snaps to), or null. */
  #frameOf(space: ElementId | null): ElementId | null {
    const live = this.#host.live;
    for (let at = space; at !== null; at = live.logicalParentOf(at))
      if (live.get(at)?.type === "core/frame") return at;
    return null;
  }

  /** A guide's place in its own space's local units. */
  #placeOf(space: ElementId | null, guide: RulerGuide): number | null {
    if (space === null) return guide.at;
    const size = this.#host.live.get(space)?.size;
    if (size === undefined) return null;
    return guide.at * (guide.axis === "x" ? size.w : size.h);
  }

  /** Where a space's local point (0, 0) is on screen, and the zoom. */
  #projection(space: ElementId | null): { ox: number; oy: number; zoom: number } {
    const camera = this.#host.camera();
    const { width, height } = this.#host.screen();
    const d = this.#host.offset(space, camera.space);
    return {
      ox: (d.x - camera.cx) * camera.zoom + width / 2,
      oy: (d.y - camera.cy) * camera.zoom + height / 2,
      zoom: camera.zoom,
    };
  }

  /** The guides on screen: of the canvas, and of every frame on screen, across its box. */
  shown(): ShownGuide[] {
    if (!this.#host.rulersShown()) return [];
    const { width, height } = this.#host.screen();
    const out: ShownGuide[] = [];
    const moving = this.#drag?.id ?? null;
    const add = (space: ElementId | null): void => {
      const guides = guidesOf(this.#host.doc, space);
      if (guides.length === 0) return;
      const p = this.#projection(space);
      const size = space === null ? null : this.#host.live.get(space)?.size;
      if (space !== null && size === undefined) return;
      const open = canHoldGuides(this.#host.doc, space);
      // The frame's box on screen; the whole view for the canvas.
      const box =
        size === null || size === undefined
          ? { x0: 0, y0: 0, x1: width, y1: height }
          : {
              x0: p.ox,
              y0: p.oy,
              x1: p.ox + size.w * p.zoom,
              y1: p.oy + size.h * p.zoom,
            };
      if (box.x1 < 0 || box.y1 < 0 || box.x0 > width || box.y0 > height) return;
      for (const guide of guides) {
        if (guide.id === moving && this.#drag?.space === space) continue;
        const at = this.#placeOf(space, guide);
        if (at === null) continue;
        const screen = guide.axis === "x" ? p.ox + at * p.zoom : p.oy + at * p.zoom;
        const limit = guide.axis === "x" ? width : height;
        if (screen < -1 || screen > limit + 1) continue;
        const [from, to] =
          guide.axis === "x"
            ? [Math.max(0, box.y0), Math.min(height, box.y1)]
            : [Math.max(0, box.x0), Math.min(width, box.x1)];
        out.push({ ...guide, space, screen, from, to, open });
      }
    };
    add(null);
    for (const id of this.#frames()) add(id);
    return out;
  }

  /**
   * The places of the guides elements in `space` snap to, in its local
   * units: those of the frame it is in, or of the canvas. None while they
   * are not shown, or while guides are off.
   */
  lines(space: ElementId | null): GuideLines {
    if (!this.#host.rulersShown() || !this.#host.snapping()) return { x: [], y: [] };
    const frame = this.#frameOf(space);
    const guides = guidesOf(this.#host.doc, frame);
    if (guides.length === 0) return { x: [], y: [] };
    const d = this.#host.offset(frame, space);
    const x: number[] = [];
    const y: number[] = [];
    for (const guide of guides) {
      const at = this.#placeOf(frame, guide);
      if (at === null) continue;
      if (guide.axis === "x") x.push(at + d.x);
      else y.push(at + d.y);
    }
    return { x, y };
  }

  /** The grid in `space`'s local units, or null while it is not shown. */
  grid(space: ElementId | null): GuideGrid | null {
    if (!this.#host.gridShown()) return null;
    const camera = this.#host.camera();
    const step = gridStep(camera.zoom);
    const d = this.#host.offset(camera.space, space);
    // A line nearest the space's origin, so that the numbers stay small.
    return {
      step,
      x: d.x - Math.round(d.x / step) * step,
      y: d.y - Math.round(d.y / step) * step,
    };
  }

  // -------------------------------------------------------------------------
  // The rulers
  // -------------------------------------------------------------------------

  /** What the rulers show now; null while they are hidden. */
  model(): RulerModel | null {
    if (!this.#host.rulersShown()) return null;
    const camera = this.#host.camera();
    const { width, height } = this.#host.screen();
    const locale = this.#host.locale();
    const write = (step: number) => numberWriter(locale, step);
    // The rulers start after the corner they share, but count from the canvas's edge.
    const top = rulerTicks(camera.cx, camera.zoom, width, write).filter(
      (t) => t.screen >= RULER_SIZE,
    );
    const left = rulerTicks(camera.cy, camera.zoom, height, write).filter(
      (t) => t.screen >= RULER_SIZE,
    );
    let selection: RulerModel["selection"] = null;
    let box: Rect | null = null;
    for (const id of this.#host.selection()) {
      const b = this.#host.boundsIn(id, camera.space);
      if (b === null) continue;
      box =
        box === null
          ? b
          : {
              x: Math.min(box.x, b.x),
              y: Math.min(box.y, b.y),
              w: Math.max(box.x + box.w, b.x + b.w) - Math.min(box.x, b.x),
              h: Math.max(box.y + box.h, b.y + b.h) - Math.min(box.y, b.y),
            };
    }
    if (box !== null) {
      const sx = (v: number) => (v - camera.cx) * camera.zoom + width / 2;
      const sy = (v: number) => (v - camera.cy) * camera.zoom + height / 2;
      selection = {
        x: [sx(box.x), sx(box.x + box.w)],
        y: [sy(box.y), sy(box.y + box.h)],
      };
    }
    const guides = this.shown().map((g) => ({ axis: g.axis, screen: g.screen }));
    const drag = this.#drag;
    if (drag !== null && drag.screen !== null && !drag.away)
      guides.push({ axis: drag.axis, screen: drag.screen });
    return { size: RULER_SIZE, top, left, selection, guides };
  }

  /** Which ruler a point on screen is on: "top", "left", "corner", or null. */
  rulerAt(p: Point): "top" | "left" | "corner" | null {
    if (!this.#host.rulersShown()) return null;
    const top = p.y >= 0 && p.y < RULER_SIZE;
    const left = p.x >= 0 && p.x < RULER_SIZE;
    if (top && left) return "corner";
    if (top) return "top";
    if (left) return "left";
    return null;
  }

  /** The guide that can be taken at a point on screen, the nearest within reach. */
  guideAt(p: Point): ShownGuide | null {
    let best: ShownGuide | null = null;
    let distance = GUIDE_REACH;
    for (const guide of this.shown()) {
      if (!guide.open) continue;
      const [across, along] = guide.axis === "x" ? [p.x, p.y] : [p.y, p.x];
      if (along < guide.from - GUIDE_REACH || along > guide.to + GUIDE_REACH) continue;
      const d = Math.abs(across - guide.screen);
      if (d <= distance) {
        best = guide;
        distance = d;
      }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // The pointer
  // -------------------------------------------------------------------------

  #setCursor(cursor: Cursor | null): void {
    if (cursor === this.#cursor) return;
    this.#cursor = cursor;
    this.#host.cursorChanged();
  }

  /** The pointer moves with no button down: the cursor over a guide or a ruler. */
  hover(p: Point): void {
    if (this.#drag !== null) return;
    if (this.rulerAt(p) !== null) {
      this.#setCursor("default");
      return;
    }
    const guide = this.#host.selecting() ? this.guideAt(p) : null;
    this.#setCursor(
      guide === null ? null : guide.axis === "x" ? "ew-resize" : "ns-resize",
    );
  }

  /**
   * A press: on a ruler (a new guide, or nothing in the corner), or with the
   * selection tool on a guide (moving it). True when the rulers take it.
   */
  down(p: Point, button: number): boolean {
    this.#drag = null;
    this.#pressed = false;
    const ruler = this.rulerAt(p);
    if (ruler === null) {
      if (button !== 0 || !this.#host.selecting()) return false;
      const guide = this.guideAt(p);
      if (guide === null) return false;
      this.#pressed = true;
      this.#drag = {
        axis: guide.axis,
        space: guide.space,
        id: guide.id,
        allowed: true,
        at: null,
        screen: guide.screen,
        away: false,
        from: p,
        moved: false,
      };
      this.#host.invalidate();
      return true;
    }
    this.#pressed = true;
    if (button !== 0 || ruler === "corner") return true;
    const space = this.#host.camera().space;
    const allowed = canHoldGuides(this.#host.doc, space);
    this.#drag = {
      axis: ruler === "top" ? "y" : "x",
      space,
      id: null,
      allowed,
      at: null,
      screen: null,
      away: true,
      from: p,
      moved: false,
    };
    this.#setCursor(
      allowed ? (ruler === "top" ? "ns-resize" : "ew-resize") : "not-allowed",
    );
    return true;
  }

  /** The pointer moves during a press the rulers took. True when they took it. */
  move(p: Point, modifiers: Modifiers): boolean {
    if (!this.#pressed) return false;
    const drag = this.#drag;
    if (drag === null || !drag.allowed) return true;
    if (!drag.moved) {
      if (Math.hypot(p.x - drag.from.x, p.y - drag.from.y) < CLICK_SLOP) return true;
      drag.moved = true;
    }
    const size = this.#host.screen();
    const ruler = this.rulerAt(p);
    drag.away =
      !inScreen(p, size) ||
      ruler === "corner" ||
      (drag.axis === "y" ? ruler === "top" : ruler === "left");
    const camera = this.#host.camera();
    const local = this.#host.pointAt(p);
    // In the camera's space: on the ruler's small ticks, or exact with Mod.
    let v = drag.axis === "x" ? local.x : local.y;
    if (!modifiers.mod) {
      const half = (drag.axis === "x" ? size.width : size.height) / 2 / camera.zoom;
      const centre = drag.axis === "x" ? camera.cx : camera.cy;
      const steps = rulerSteps(camera.zoom, centre - half, centre + half, (step) =>
        numberWriter(this.#host.locale(), step),
      );
      v = Math.round(v / steps.minor) * steps.minor;
    }
    const d = this.#host.offset(local.space, drag.space);
    drag.at = v + (drag.axis === "x" ? d.x : d.y);
    const p0 = this.#projection(drag.space);
    drag.screen =
      drag.axis === "x" ? p0.ox + drag.at * p0.zoom : p0.oy + drag.at * p0.zoom;
    this.#setCursor(drag.axis === "x" ? "ew-resize" : "ns-resize");
    this.#host.invalidate();
    return true;
  }

  /** The pointer is let go: the guide is made, moved or removed, as one undo step. */
  up(p: Point, modifiers: Modifiers): boolean {
    if (!this.#pressed) return false;
    const drag = this.#drag;
    this.move(p, modifiers);
    this.#pressed = false;
    this.#drag = null;
    if (drag === null) return true;
    this.hover(p);
    this.#host.invalidate();
    if (!drag.allowed) return true;
    if (drag.id === null) {
      if (drag.away || drag.at === null) return true;
      this.#host.run(drag.axis === "x" ? ADD_VERTICAL_GUIDE : ADD_HORIZONTAL_GUIDE, {
        space: drag.space,
        at: drag.at,
      });
    } else if (drag.away) {
      this.#host.run(REMOVE_GUIDE, { space: drag.space, id: drag.id });
    } else if (drag.at !== null) {
      this.#host.run(MOVE_GUIDE, { space: drag.space, id: drag.id, at: drag.at });
    }
    return true;
  }

  /** The press is cancelled: nothing is made or changed. True when the rulers had it. */
  cancel(): boolean {
    if (!this.#pressed) return false;
    this.#pressed = false;
    this.#drag = null;
    this.#setCursor(null);
    this.#host.invalidate();
    return true;
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  /** The grid, in screen space (CSS pixels): under everything else of the overlay. */
  drawGrid(ctx: DrawContext): void {
    if (!this.#host.gridShown()) return;
    const camera = this.#host.camera();
    const { width, height } = this.#host.screen();
    const step = gridStep(camera.zoom);
    const px = 1 / ctx.scale;
    const path = ctx.createPath();
    const lines = (centre: number, length: number, across: number, x: boolean): void => {
      const first = Math.ceil((centre - length / 2 / camera.zoom) / step);
      const last = Math.floor((centre + length / 2 / camera.zoom) / step);
      if (last - first > 2000) return;
      for (let k = first; k <= last; k++) {
        const s =
          (Math.floor(((k * step - centre) * camera.zoom + length / 2) * ctx.scale) +
            0.5) *
          px;
        if (x) {
          path.moveTo(s, 0);
          path.lineTo(s, across);
        } else {
          path.moveTo(0, s);
          path.lineTo(across, s);
        }
      }
    };
    lines(camera.cx, width, height, true);
    lines(camera.cy, height, width, false);
    ctx.stroke(path, { color: GRID_COLOR, width: px });
  }

  /** The guides, in screen space (CSS pixels), and the one being dragged. */
  drawGuides(ctx: DrawContext): void {
    const shown = this.shown();
    const drag = this.#drag;
    if (shown.length === 0 && (drag === null || drag.screen === null)) return;
    const px = 1 / ctx.scale;
    // On the middle of a device pixel, so that a line one pixel wide is sharp.
    const sharp = (v: number): number => (Math.floor(v * ctx.scale) + 0.5) * px;
    const path = ctx.createPath();
    for (const g of shown) {
      const at = sharp(g.screen);
      if (g.axis === "x") {
        path.moveTo(at, g.from);
        path.lineTo(at, g.to);
      } else {
        path.moveTo(g.from, at);
        path.lineTo(g.to, at);
      }
    }
    ctx.stroke(path, { color: RULER_GUIDE_COLOR, width: px });
    if (drag !== null && drag.screen !== null) {
      const { width, height } = this.#host.screen();
      const line = ctx.createPath();
      const at = sharp(drag.screen);
      if (drag.axis === "x") {
        line.moveTo(at, 0);
        line.lineTo(at, height);
      } else {
        line.moveTo(0, at);
        line.lineTo(width, at);
      }
      ctx.stroke(line, {
        color: RULER_GUIDE_COLOR,
        width: px,
        ...(drag.away ? { dash: [4 * px, 4 * px] } : {}),
      });
    }
  }
}
