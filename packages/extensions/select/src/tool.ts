// SPDX-License-Identifier: GPL-3.0-or-later

// The selection tool (docs/adr/0008-selection.md), written against the editor
// services and the basics' commands like any extension:
//
// - Click selects (the outermost group, as the editor's hit test decides);
//   Shift-click adds or removes; a click on empty canvas clears the selection.
//   Locked elements are passed over.
// - A drag on empty canvas moves the canvas. With Shift it draws a band that
//   selects what it touches, in addition to the selection. On a touch screen
//   (or with a pen), a finger held still on empty canvas for HOLD_MS shows
//   that the band is ready, and a drag then draws it, replacing the selection.
// - Dragging the selection moves it; Shift keeps the move horizontal or
//   vertical. Corner handles scale with proportions kept (Alt: about the
//   centre; Shift: a free resize of a single element); side handles resize a
//   single element along one axis; the handle above the box rotates (Shift: in
//   steps of 15 degrees).
// - A drag previews its result through a gesture and ends in one command: one
//   undo step, nothing written before it ends. Escape cancels it.
// - A handle is shown only where its command would be accepted, so locked
//   elements get none, elements of a missing extension can be moved but not
//   scaled, and groups and frames are not rotated.
// - Arrow keys nudge the selection by one screen pixel (Shift: ten); Escape
//   with nothing to cancel clears the selection.
// - Frames (docs/adr/0014-stacking-and-frames.md): a frame's name above it
//   takes the frame; a click on its background selects it. A drag on the
//   background of a frame that is not selected moves the canvas, as on empty
//   canvas; once the frame is selected, a drag there moves it. With Shift
//   (or held still), a drag on its background draws a band among what is in
//   it. A drag of the selection let go over a frame moves it into the frame,
//   and let go outside its frame moves it out.
// - A padlock (docs/adr/0019): a click on a locked element clears the
//   selection and shows a small padlock by it, at its upper right corner
//   (kept on screen); a click on the padlock, or Enter, unlocks the element, as one
//   undo step, and selects it. A press anywhere else, a context menu,
//   Escape, a change of the selection or editing a text hides it. Where the element is locked by a locked
//   container, the padlock is the container's.
// - Guides (docs/adr/0025): a move, a resize and a scaling snap to the
//   edges and centres of the other elements in the same container that are
//   on screen, and of its frame, to equal spacings and to equal sizes, and
//   show why with lines. Worked out in the container's own space, from the
//   pointer in the camera's space (`local`), so they are exact at any zoom.
//   Mod held during the drag turns them off; the user's setting turns them
//   off altogether.
// - Parts (docs/adr/0078-layers-colours-and-disputed-areas.md): a click on the
//   one element that is selected already picks the part of it that is there,
//   where its type has any (the countries of a map); with Shift, one more. A
//   drag moves the element as ever. Escape lets go of them first, and Delete
//   is for them, not for the element.

import { Resolver, type ElementId, type Point, type Rect } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import {
  elementHandles,
  fillPreview,
  LockedError,
  planScale,
  type ElementHandles,
  type HandleDrag,
  type Cursor,
  isBackground,
  type DrawContext,
  type ElementPlacement,
  type ElementPreview,
  type Gesture,
  type PreviewChanges,
  type SceneQuery,
  type ToolHandler,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import { BASICS, isFrame } from "@galatsa/extension-basics";
import {
  contextIn,
  drawGuides,
  pointIn,
  snapDistances,
  snapping,
  snapTargets,
} from "./guides.ts";
import {
  dropBox,
  dropInto,
  labelAt,
  planDrop,
  shownFrames,
  type DropPlan,
  type ShownFrame,
} from "./frames.ts";
import {
  dragPicked,
  drawPicked,
  dropPicked,
  isOnMovable,
  nudgePicked,
  pickUnder,
  removePicked,
  selectedPickable,
  type PartDrag,
} from "./parts.ts";
import {
  CORNERS,
  SIDES,
  angleAbout,
  boxFromRect,
  fromBox,
  handleAt,
  handlePoint,
  insideBox,
  normalizeAngle,
  resizeCursor,
  resizedBox,
  scaleFactor,
  snapAngle,
  union,
  type Box,
  type Handle,
} from "./geometry.ts";
import {
  guidesFor,
  snapMove,
  snapScale,
  snapValue,
  type Guide,
  type SnapTargets,
} from "./snap.ts";

// Distances in CSS pixels on screen, whatever the zoom.
/** A press that moves less than this is a click. */
export const CLICK_SLOP = 3;
/** The same for a finger or a pen, which are never quite still. */
export const TOUCH_SLOP = 8;
/** A finger or a pen held this long (ms) on empty canvas makes a drag draw a band. */
export const HOLD_MS = 500;
/** The radius of the ring that shows the band is ready, on screen. */
const HOLD_RING = 22;
/** The radius of the padlock's disc, on screen. */
export const PADLOCK_RADIUS = 14;
/** How far the padlock stands out from the element's corner, and from the canvas's edge, on screen. */
export const PADLOCK_GAP = 6;
/** How far from an element a click still hits it. */
const PICK = 4;
/** The side of a drawn handle. */
export const HANDLE_SIZE = 8;
/** How far from a handle's centre a press still takes it. */
export const HANDLE_REACH = 7;
/** How far above the box the rotation handle stands. */
export const ROTATE_LIFT = 24;
/**
 * Handles stand on the box enlarged to at least this size on screen in each
 * direction: on a small or flat box (a line) they stand outside it, so a
 * press on the element itself moves it.
 */
export const HANDLE_FRAME_MIN = 28;
/** The smallest size a resize or scaling leaves, on screen. */
const MIN_SIZE = 2;
/** Rotation steps with Shift. */
export const ROTATE_STEP = Math.PI / 12;
/** Arrow keys nudge by this much, with Shift by ten times as much. */
const NUDGE = 1;
/**
 * A selection that starts with its centre outside its frame leaves it once
 * the centre has moved half its larger side, and at least this far (CSS px).
 */
const DROP_REACH = 24;

/** Timers: every place the editor runs has them, but this package's types do not name them. */
const timers = globalThis as unknown as {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
};

const COLOR = "#2563eb";
const HANDLE_FILL = "#ffffff";
const PADLOCK_INK = "#334155";

/** The selection as the handles see it, worked out once per selection and document state. */
interface Frame {
  readonly ids: readonly ElementId[];
  readonly box: Box;
  /** The selected element when one element with a size (not a group) is selected. */
  readonly single: { readonly id: ElementId; readonly at: ElementPlacement } | null;
  readonly move: boolean;
  readonly scale: boolean;
  readonly resize: boolean;
  readonly rotate: boolean;
  /**
   * The handles of the single element's own (docs/adr/0063): a line's ends,
   * with where they stand in root space. Null when it has none.
   */
  readonly own: {
    readonly id: ElementId;
    readonly handles: ElementHandles;
    readonly points: readonly Point[];
  } | null;
}

export interface Placed {
  readonly id: ElementId;
  readonly at: ElementPlacement;
}

/**
 * Where a drag of the selection is worked out: the local space of the
 * container of what is dragged, which is exact at any zoom.
 */
interface DragSpace {
  readonly space: ElementId | null;
  /** The pointer where the drag started, in `space`. */
  readonly from: Point;
  /** The box of what is dragged when the drag started, in `space` (unturned). */
  readonly box: Rect;
  /** What it snaps to; null where it does not snap (a turned element). */
  readonly targets: SnapTargets | null;
}

type Drag =
  | {
      readonly kind: "move";
      readonly start: ToolPointerEvent;
      readonly items: readonly Placed[];
      readonly ids: readonly ElementId[];
      /** A selected element that was clicked: a click without a move selects it alone. */
      readonly clicked: ElementId | null;
      /** The press was on the one element that was selected before it: a click picks a part of it. */
      readonly picks: boolean;
      gesture: Gesture | null;
      offset: Point;
      /** Where the selection can go, worked out when the drag starts. */
      plan: DropPlan | null;
      /** The container a drop here moves them into; undefined: they stay where they are. */
      target: ElementId | null | undefined;
      /** Set when the press becomes a drag. */
      space: DragSpace | null;
    }
  | {
      readonly kind: "band";
      readonly start: ToolPointerEvent;
      current: Point;
      readonly add: boolean;
      /**
       * A band drawn with Shift from a frame's background selects among what
       * is in the frame, adding to the selection; a Shift-click there (no
       * drag) adds or removes the frame.
       */
      readonly within?: ElementId;
      /**
       * The band came from a finger held still: it replaces the selection,
       * and let go without a drag, the press is a click.
       */
      readonly held?: boolean;
    }
  | {
      /** A press on empty canvas (or an unselected frame's background): a drag moves the canvas. */
      readonly kind: "pan";
      readonly start: ToolPointerEvent;
      /** Where the pointer was when the canvas was last moved, on screen. */
      last: Point;
      /** The press has moved far enough to be a drag. */
      moving: boolean;
      /** The frame whose background was pressed: a click selects it. Null: a click clears the selection. */
      readonly frame: ElementId | null;
      /** A finger or pen that may be held still: the timer that turns the press into a band. */
      hold: unknown;
    }
  | {
      readonly kind: "corner";
      readonly start: ToolPointerEvent;
      readonly gesture: Gesture;
      readonly frame: Frame;
      readonly space: DragSpace;
      readonly handle: { readonly u: -1 | 1; readonly v: -1 | 1 };
      /** What the pointer does now: scale the selection, or resize the one element (Shift). */
      result:
        | { readonly kind: "scale"; readonly anchor: Point; readonly factor: number }
        | { readonly kind: "resize"; readonly args: ResizeResult }
        | null;
    }
  | {
      readonly kind: "side";
      readonly start: ToolPointerEvent;
      readonly gesture: Gesture;
      readonly frame: Frame;
      readonly space: DragSpace;
      readonly handle: { readonly u: -1 | 0 | 1; readonly v: -1 | 0 | 1 };
      result: ResizeResult | null;
    }
  | {
      /** A handle of the element's own: the drag is its type's. */
      readonly kind: "own";
      readonly start: ToolPointerEvent;
      readonly handle: HandleDrag;
    }
  | {
      /** A part that was picked and can be moved by itself: a name on a map. */
      readonly kind: "part";
      readonly start: ToolPointerEvent;
      readonly part: PartDrag;
      /** The press has become a drag. */
      moving: boolean;
    }
  | {
      readonly kind: "rotate";
      readonly start: ToolPointerEvent;
      readonly gesture: Gesture;
      readonly frame: Frame;
      readonly items: readonly Placed[];
      readonly pivot: Point;
      readonly from: number;
      by: number;
    };

/** A resize of the one selected element: the command's arguments. */
interface ResizeResult {
  readonly id: ElementId;
  readonly w: number;
  readonly h: number;
  /** The new corner in the space of the container the user sees it in. */
  readonly x: number;
  readonly y: number;
  /** The same corner in the element's own parent space (a dissolved group's, say), for the preview. */
  readonly px: number;
  readonly py: number;
}

function bandRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

function touches(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

/** The resize command's arguments. */
function resizeArgs(r: ResizeResult) {
  return { id: r.id, w: r.w, h: r.h, x: r.x, y: r.y };
}

/**
 * The box of a selection, as its handles stand on it: the element's own box,
 * turned with it, when one element with a size is selected; otherwise the
 * union of the bounds, unturned. With the element when it is one; null when
 * nothing selected is there.
 */
export function selectionBox(
  scene: Pick<SceneQuery, "placement" | "bounds">,
  ids: readonly ElementId[],
): {
  readonly box: Box;
  readonly single: Placed | null;
  readonly items: Placed[];
} | null {
  const items: Placed[] = [];
  for (const id of ids) {
    const at = scene.placement(id);
    if (at !== null) items.push({ id, at });
  }
  if (items.length === 0) return null;
  const only = items.length === 1 ? items[0]! : null;
  if (only !== null && (only.at.w > 0 || only.at.h > 0)) {
    const at = only.at;
    return {
      box: {
        cx: at.worldX + at.w / 2,
        cy: at.worldY + at.h / 2,
        w: at.w,
        h: at.h,
        rot: at.rot,
      },
      single: only,
      items,
    };
  }
  const rect = union(
    items.map((item) => scene.bounds(item.id)).filter((b): b is Rect => b !== null),
  );
  return rect === null ? null : { box: boxFromRect(rect), single: null, items };
}

/** The box the handles stand on: the selection's, at least HANDLE_FRAME_MIN on screen. */
export function handleFrameOf(box: Box, zoom: number): Box {
  const least = HANDLE_FRAME_MIN / zoom;
  return { ...box, w: Math.max(box.w, least), h: Math.max(box.h, least) };
}

/**
 * Every place a handle of a selection box can stand, in root space: the
 * corners, the sides and the rotation handle, whichever the selection has.
 * What stands near the selection (its toolbar) keeps clear of them.
 */
export function handlePoints(box: Box, zoom: number): Point[] {
  const around = handleFrameOf(box, zoom);
  return [...CORNERS, ...SIDES, { kind: "rotate" } as const].map((handle) =>
    handlePoint(around, handle, ROTATE_LIFT / zoom),
  );
}

/**
 * The element to unlock for a locked one: the outermost that is locked
 * itself, from the element up through its containers (unlock refuses an
 * element in a locked container). Null when nothing there is locked itself.
 */
export function lockOwner(r: Resolver, id: ElementId): ElementId | null {
  let owner: ElementId | null = null;
  for (let at: ElementId | null = id; at !== null; at = r.logicalParentOf(at))
    if (r.get(at)?.locked === true) owner = at;
  return owner;
}

/**
 * Where the padlock of an element stands (its centre, root space): beyond the
 * upper right corner of its bounds, kept inside the view (`view`, root space)
 * by PADLOCK_GAP and its radius, so it is seen also when the corner is not.
 */
export function padlockCentre(bounds: Rect, view: Rect, zoom: number): Point {
  const reach = (PADLOCK_GAP + PADLOCK_RADIUS) / zoom;
  const clamp = (v: number, lo: number, hi: number): number =>
    lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
  return {
    x: clamp(bounds.x + bounds.w + reach, view.x + reach, view.x + view.w - reach),
    y: clamp(bounds.y - reach, view.y + reach, view.y + view.h - reach),
  };
}

/** The ids that are not inside another of them (a preview of both would move the inner one twice). */
function outermost(r: Resolver, ids: readonly ElementId[]): ElementId[] {
  const chosen = new Set(ids);
  return ids.filter((id) => {
    for (let at = r.parentOf(id); at !== null; at = r.parentOf(at))
      if (chosen.has(at)) return false;
    return true;
  });
}

export function startSelectTool(session: ToolSession): ToolHandler {
  const env = () => session.environment();
  const services = () => env().services;
  /** CSS pixels per root unit. */
  const zoom = (): number => services().camera.get().zoom;
  const resolver = (): Resolver => new Resolver(yLookup(env().doc));

  // The frame is worked out again when the selection, the document or the mode changes.
  const doc = env().doc;
  let docVersion = 0;
  const bump = (): void => {
    docVersion++;
  };
  doc.on("update", bump);
  let cached: {
    readonly selection: readonly ElementId[];
    readonly doc: number;
    readonly mode: string;
    /** What handles of an element's own were asked for with (`ElementBox.viewHeight`). */
    readonly viewHeight: number;
    readonly frame: Frame | null;
  } | null = null;

  const computeFrame = (): Frame | null => {
    const { scene, selection } = services();
    const found = selectionBox(scene, selection.get());
    if (found === null) return null;
    const { box, single } = found;
    const ids = found.items.map((item) => item.id);
    const centre = { x: box.cx, y: box.cy };
    const move = session.isEnabled(BASICS.move, { ids, dx: 1, dy: 0 });
    return {
      ids,
      box,
      single,
      own: move && single !== null ? ownHandles(single) : null,
      move,
      scale: session.isEnabled(BASICS.scale, { ids, anchor: centre, factor: 2 }),
      resize:
        single !== null &&
        session.isEnabled(BASICS.resize, {
          id: single.id,
          w: single.at.w,
          h: single.at.h,
        }),
      rotate: session.isEnabled(
        BASICS.rotate,
        single !== null ? { ids, by: 1 } : { ids, by: 1, about: centre },
      ),
    };
  };

  /** The single element's own handles, where they stand in root space. */
  const ownHandles = (single: Placed): Frame["own"] => {
    const { at } = single;
    const handles = elementHandles(
      { doc: env().doc, extensions: session.extensions },
      single.id,
      { w: at.w, h: at.h, viewHeight: services().camera.viewport().h },
    );
    if (handles === null) return null;
    const c = Math.cos(at.rot);
    const s = Math.sin(at.rot);
    const points = handles.points.map((p) => {
      const dx = p.x - at.w / 2;
      const dy = p.y - at.h / 2;
      return {
        x: at.worldX + at.w / 2 + c * dx - s * dy,
        y: at.worldY + at.h / 2 + s * dx + c * dy,
      };
    });
    return { id: single.id, handles, points };
  };

  /** The index of the element's own handle under a point, or -1. */
  const ownHandleUnder = (f: Frame, p: Point): number => {
    if (f.own === null) return -1;
    const reach = HANDLE_REACH / zoom();
    let best = -1;
    let nearest = Infinity;
    f.own.points.forEach((at, i) => {
      const d = Math.hypot(at.x - p.x, at.y - p.y);
      if (d <= reach && d < nearest) {
        best = i;
        nearest = d;
      }
    });
    return best;
  };

  const frame = (): Frame | null => {
    const selection = services().selection.get();
    const mode = services().mode.get();
    const viewHeight = services().camera.viewport().h;
    if (
      cached === null ||
      cached.selection !== selection ||
      cached.doc !== docVersion ||
      cached.mode !== mode ||
      (cached.viewHeight !== viewHeight && (cached.frame?.own ?? null) !== null)
    )
      cached = { selection, doc: docVersion, mode, viewHeight, frame: computeFrame() };
    return cached.frame;
  };

  /** The handles a frame offers. */
  const handlesOf = (f: Frame): Handle[] => {
    const out: Handle[] = [];
    // An element with handles of its own has only those, unless they say so.
    if (f.own !== null && f.own.handles.box !== true) return out;
    if (f.scale) out.push(...CORNERS);
    // The handle frame is at least HANDLE_FRAME_MIN on screen, so side
    // handles never crowd the corners.
    if (f.resize) out.push(...SIDES);
    if (f.rotate) out.push({ kind: "rotate" });
    return out;
  };

  /** The box the handles stand on: the selection's, at least HANDLE_FRAME_MIN on screen. */
  const handleFrame = (f: Frame): Box => handleFrameOf(f.box, zoom());

  const handleUnder = (f: Frame, p: Point): Handle | null => {
    const k = zoom();
    return handleAt(handleFrame(f), handlesOf(f), p, HANDLE_REACH / k, ROTATE_LIFT / k);
  };

  const placed = (ids: readonly ElementId[]): Placed[] => {
    const scene = services().scene;
    const out: Placed[] = [];
    for (const id of ids) {
      const at = scene.placement(id);
      if (at !== null) out.push({ id, at });
    }
    return out;
  };

  let drag: Drag | null = null;
  let cursor: Cursor | null = null;
  /** The guides of the drag in progress, in the space they were worked out in. */
  let guides: {
    readonly space: ElementId | null;
    readonly list: readonly Guide[];
  } | null = null;
  /** The last pointer event of the drag in progress: a modifier key follows it again. */
  let lastEvent: ToolPointerEvent | null = null;

  const showGuides = (space: ElementId | null, list: readonly Guide[]): void => {
    if (list.length === 0 && (guides === null || guides.list.length === 0)) {
      guides = null;
      return;
    }
    guides = list.length === 0 ? null : { space, list };
    session.requestOverlay();
  };

  /**
   * The space a drag of `ids` is worked out in: the container of the first
   * (as the user sees it), the pointer and their box there, and what they
   * snap to when `snaps` (a box that is not turned).
   */
  const dragSpace = (
    start: ToolPointerEvent,
    ids: readonly ElementId[],
    snaps: boolean,
  ): DragSpace => {
    const scene = services().scene;
    const space = ids.length > 0 ? resolver().logicalParentOf(ids[0]!) : null;
    const box = union(
      ids.map((id) => scene.boundsIn(id, space)).filter((b): b is Rect => b !== null),
    ) ?? { ...pointIn(scene, start, space), w: 0, h: 0 };
    return {
      space,
      from: pointIn(services().scene, start, space),
      box,
      targets: snaps ? snapTargets(doc, services(), space, ids) : null,
    };
  };

  /** How far the pointer has moved since the drag started, in the drag's space. */
  const movedBy = (s: DragSpace, event: ToolPointerEvent): Point => {
    const p = pointIn(services().scene, event, s.space);
    return { x: p.x - s.from.x, y: p.y - s.from.y };
  };

  /**
   * The padlock shown by a locked element after a click on it, while the
   * selection is the one it was shown with.
   */
  let padlock: {
    readonly id: ElementId;
    readonly selection: readonly ElementId[];
  } | null = null;

  /** The padlock's centre in root space, or null when none is shown (or it no longer applies). */
  const padlockAt = (): Point | null => {
    if (padlock === null) return null;
    const s = services();
    const bounds = s.scene.bounds(padlock.id);
    if (
      s.selection.get() !== padlock.selection ||
      s.text.current() !== null ||
      bounds === null ||
      !session.isEnabled(BASICS.unlock, { ids: [padlock.id] })
    ) {
      padlock = null;
      return null;
    }
    return padlockCentre(bounds, s.camera.viewport(), zoom());
  };

  const onPadlock = (p: Point): boolean => {
    const at = padlockAt();
    return at !== null && Math.hypot(p.x - at.x, p.y - at.y) <= PADLOCK_RADIUS / zoom();
  };

  const hidePadlock = (): void => {
    if (padlock === null) return;
    padlock = null;
    session.requestOverlay();
  };

  /**
   * A click at a point (root space): on a locked element (one the click
   * passed over), the selection is cleared and its padlock shown. True if so.
   */
  const showPadlock = (p: Point): boolean => {
    const s = services();
    const hit = s.scene.elementAt(p, PICK / zoom(), { locked: true });
    if (hit === null) return false;
    const r = resolver();
    if (!r.isLocked(hit)) return false;
    const owner = lockOwner(r, hit);
    if (owner === null || !session.isEnabled(BASICS.unlock, { ids: [owner] }))
      return false;
    s.selection.set([]);
    padlock = { id: owner, selection: s.selection.get() };
    session.requestOverlay();
    return true;
  };
  const setCursor = (next: Cursor): void => {
    if (next === cursor) return;
    cursor = next;
    session.setCursor(next);
  };

  /** Stops the timer of a press that may still be held. */
  const unhold = (d: Drag | null): void => {
    if (d?.kind !== "pan" || d.hold === null) return;
    timers.clearTimeout(d.hold);
    d.hold = null;
  };

  const endDrag = (cancel: boolean): void => {
    const d = drag;
    drag = null;
    guides = null;
    lastEvent = null;
    unhold(d);
    if (d !== null && cancel) {
      if (d.kind === "own") d.handle.cancel();
      else if (d.kind === "part") d.part.cancel();
      else if (d.kind !== "band" && d.kind !== "pan") d.gesture?.cancel();
    }
    session.requestOverlay();
  };

  /** How far a press may move and still be a click. */
  const slop = (event: ToolPointerEvent): number =>
    event.pointerType === "mouse" ? CLICK_SLOP : TOUCH_SLOP;

  // -------------------------------------------------------------------------
  // Starting a drag
  // -------------------------------------------------------------------------

  const startHandle = (event: ToolPointerEvent, f: Frame, handle: Handle): void => {
    const gesture = session.gesture();
    if (handle.kind === "corner" || handle.kind === "side") {
      // A turned element does not snap: its edges are not along the axes.
      const space = dragSpace(
        event,
        f.ids,
        f.box.rot === 0 && services().guides.enabled(),
      );
      drag =
        handle.kind === "corner"
          ? {
              kind: "corner",
              start: event,
              gesture,
              frame: f,
              space,
              handle,
              result: null,
            }
          : {
              kind: "side",
              start: event,
              gesture,
              frame: f,
              space,
              handle,
              result: null,
            };
    } else {
      const pivot = { x: f.box.cx, y: f.box.cy };
      drag = {
        kind: "rotate",
        start: event,
        gesture,
        frame: f,
        items: placed(f.ids),
        pivot,
        from: angleAbout(pivot, event.world),
        by: 0,
      };
      setCursor("grabbing");
    }
  };

  const startMove = (
    event: ToolPointerEvent,
    ids: readonly ElementId[],
    clicked: ElementId | null,
    picks = false,
  ): void => {
    const moving = outermost(resolver(), ids);
    drag = {
      kind: "move",
      start: event,
      items: placed(moving),
      ids,
      clicked,
      picks,
      gesture: null,
      offset: { x: 0, y: 0 },
      plan: null,
      target: undefined,
      space: null,
    };
  };

  /**
   * A press that moves the canvas when it is dragged. A finger or pen held
   * still instead draws a band once HOLD_MS has passed.
   */
  const startPan = (event: ToolPointerEvent, frame: ElementId | null): void => {
    const d: Extract<Drag, { kind: "pan" }> = {
      kind: "pan",
      start: event,
      last: event.screen,
      moving: false,
      frame,
      hold: null,
    };
    if (event.pointerType !== "mouse")
      d.hold = timers.setTimeout(() => {
        d.hold = null;
        if (drag !== d || d.moving) return;
        drag = {
          kind: "band",
          start: d.start,
          current: d.start.world,
          add: false,
          held: true,
          ...(frame !== null ? { within: frame } : {}),
        };
        session.requestOverlay();
      }, HOLD_MS);
    drag = d;
  };

  // The frames on screen, for their names, worked out again when the
  // document or the camera changes.
  let shown: {
    readonly doc: number;
    readonly camera: unknown;
    readonly frames: readonly ShownFrame[];
  } | null = null;
  const framesShown = (): readonly ShownFrame[] => {
    const camera = services().camera.get();
    if (shown === null || shown.doc !== docVersion || shown.camera !== camera)
      shown = { doc: docVersion, camera, frames: shownFrames(services(), doc) };
    return shown.frames;
  };

  /**
   * The frame whose name is under a point, where nothing but a frame's
   * background (or nothing) is hit there: an element on top of a name wins.
   */
  const nameUnder = (point: Point, hit: ElementId | null): ElementId | null => {
    const r = resolver();
    if (hit !== null && !isFrame(r, hit)) return null;
    const id = labelAt(doc, framesShown(), point, zoom());
    return id === null || r.isLocked(id) ? null : id;
  };

  // -------------------------------------------------------------------------
  // Following the pointer
  // -------------------------------------------------------------------------

  const moveTo = (d: Extract<Drag, { kind: "move" }>, event: ToolPointerEvent): void => {
    const far = Math.hypot(
      event.screen.x - d.start.screen.x,
      event.screen.y - d.start.screen.y,
    );
    if (d.gesture === null) {
      if (far < CLICK_SLOP) return;
      d.gesture = session.gesture();
      const scene = services().scene;
      const bounds = union(
        d.items.map((i) => scene.bounds(i.id)).filter((b): b is Rect => b !== null),
      );
      if (bounds !== null)
        d.plan = planDrop(
          doc,
          d.items.map((item) => item.id),
          bounds,
          DROP_REACH / zoom(),
        );
      setCursor("move");
      d.space = dragSpace(
        d.start,
        d.items.map((item) => item.id),
        services().guides.enabled(),
      );
    }
    const s = d.space!;
    let { x: dx, y: dy } = movedBy(s, event);
    let axes = { x: true, y: true };
    if (event.modifiers.shift) {
      if (Math.abs(dx) >= Math.abs(dy)) {
        dy = 0;
        axes = { x: true, y: false };
      } else {
        dx = 0;
        axes = { x: false, y: true };
      }
    }
    if (s.targets !== null && snapping(services(), event.modifiers)) {
      const { tolerance, epsilon } = snapDistances(zoom());
      const at = { ...s.box, x: s.box.x + dx, y: s.box.y + dy };
      const snap = snapMove(at, s.targets, tolerance, axes);
      dx += snap.dx;
      dy += snap.dy;
      showGuides(
        s.space,
        guidesFor({ ...s.box, x: s.box.x + dx, y: s.box.y + dy }, s.targets, epsilon),
      );
    } else showGuides(s.space, []);
    d.offset = { x: dx, y: dy };
    // Let go here, the selection stays in its frame unless its centre,
    // moved by the same offset (Shift's lock included), clearly lands
    // elsewhere (docs/adr/0014, dropInto).
    const into =
      d.plan === null
        ? undefined
        : dropInto(d.plan, { x: d.plan.start.x + dx, y: d.plan.start.y + dy });
    if (into !== d.target) {
      d.target = into;
      session.requestOverlay();
    }
    const changes: Record<ElementId, { x: number; y: number }> = {};
    for (const { id, at } of d.items) changes[id] = { x: at.x + dx, y: at.y + dy };
    d.gesture.preview(changes);
  };

  /** Moves the canvas with the pointer, once the press is a drag. */
  const panTo = (d: Extract<Drag, { kind: "pan" }>, event: ToolPointerEvent): void => {
    if (!d.moving) {
      const far = Math.hypot(
        event.screen.x - d.start.screen.x,
        event.screen.y - d.start.screen.y,
      );
      if (far < slop(d.start)) return;
      d.moving = true;
      unhold(d);
      setCursor("grabbing");
    }
    const dx = event.screen.x - d.last.x;
    const dy = event.screen.y - d.last.y;
    d.last = event.screen;
    if (dx === 0 && dy === 0) return;
    const camera = services().camera;
    const view = camera.get();
    camera.set({ ...view, cx: view.cx - dx / view.zoom, cy: view.cy - dy / view.zoom });
  };

  const scaleTo = (
    d: Extract<Drag, { kind: "corner" }>,
    event: ToolPointerEvent,
  ): void => {
    const f = d.frame;
    const { u, v } = d.handle;
    const moved = movedBy(d.space, event);
    if (event.modifiers.shift && f.resize && f.single !== null) {
      const args = snappedResize(d.space, f, u, v, moved, event);
      d.result = { kind: "resize", args };
      d.gesture.preview(resizePreview(args));
      return;
    }
    const corner = fromBox(f.box, { x: (u * f.box.w) / 2, y: (v * f.box.h) / 2 });
    const anchor = event.modifiers.alt
      ? { x: f.box.cx, y: f.box.cy }
      : fromBox(f.box, { x: (-u * f.box.w) / 2, y: (-v * f.box.h) / 2 });
    const longest = Math.max(f.box.w, f.box.h);
    const min = longest > 0 ? MIN_SIZE / zoom() / longest : 1e-9;
    // The corner follows the pointer from where it was taken.
    const to = { x: corner.x + moved.x, y: corner.y + moved.y };
    let factor = scaleFactor(anchor, corner, to, min);
    // Snapped in the drag's space, about the same anchor there.
    const targets = d.space.targets;
    if (targets !== null && snapping(services(), event.modifiers)) {
      const { tolerance, epsilon } = snapDistances(zoom());
      const b = d.space.box;
      const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      const local = event.modifiers.alt
        ? c
        : { x: c.x - (u * b.w) / 2, y: c.y - (v * b.h) / 2 };
      factor = snapScale(b, local, factor, targets, tolerance, min);
      const scaled = {
        x: local.x + (b.x - local.x) * factor,
        y: local.y + (b.y - local.y) * factor,
        w: b.w * factor,
        h: b.h * factor,
      };
      showGuides(
        d.space.space,
        guidesFor(scaled, targets, epsilon, { sizes: { x: true, y: true } }),
      );
    } else showGuides(d.space.space, []);
    d.result = { kind: "scale", anchor, factor };
    let steps;
    try {
      steps = planScale(
        { doc: env().doc, extensions: session.extensions },
        f.ids,
        anchor,
        factor,
      );
    } catch (error) {
      if (error instanceof LockedError) return;
      throw error;
    }
    const changes: Record<ElementId, { x: number; y: number; w?: number; h?: number }> =
      {};
    for (const step of steps)
      changes[step.id] =
        step.w !== undefined && step.h !== undefined
          ? { x: step.x, y: step.y, w: step.w, h: step.h }
          : { x: step.x, y: step.y };
    d.gesture.preview(changes);
  };

  /**
   * The resize of the one selected element that the pointer asks for, moved
   * by `moved` since the drag started; with `alt`, about the centre.
   */
  const resizeTo = (
    f: Frame,
    u: -1 | 0 | 1,
    v: -1 | 0 | 1,
    moved: Point,
    alt: boolean,
  ): ResizeResult => {
    const single = f.single!;
    // The handle follows the pointer from where it was taken.
    const handle = fromBox(f.box, { x: (u * f.box.w) / 2, y: (v * f.box.h) / 2 });
    const next = resizedBox(
      f.box,
      u,
      v,
      { x: handle.x + moved.x, y: handle.y + moved.y },
      MIN_SIZE / zoom(),
      alt,
    );
    // The stored corner is that of the unturned box, in the parent's space;
    // the box turns about its centre, so the corner follows the centre.
    const x = single.at.x + (next.cx - f.box.cx) - (next.w - f.box.w) / 2;
    const y = single.at.y + (next.cy - f.box.cy) - (next.h - f.box.h) / 2;
    // The command takes the corner in the space of the container the user
    // sees the element in (not a dissolved group it is stored in).
    const r = resolver();
    const d = r.offset(r.parentOf(single.id), r.logicalParentOf(single.id));
    return { id: single.id, w: next.w, h: next.h, x: x + d.x, y: y + d.y, px: x, py: y };
  };

  /**
   * A resize that snaps: the dragged edges of an element that is not turned
   * go to the targets' edges and centres, or give it a target's width or
   * height. `args.x`, `args.y` are in the space of the container the user
   * sees it in, the drag's space.
   */
  const snappedResize = (
    s: DragSpace,
    f: Frame,
    u: -1 | 0 | 1,
    v: -1 | 0 | 1,
    moved: Point,
    event: ToolPointerEvent,
  ): ResizeResult => {
    const alt = event.modifiers.alt;
    const args = resizeTo(f, u, v, moved, alt);
    const targets = s.targets;
    if (targets === null || !snapping(services(), event.modifiers)) {
      showGuides(s.space, []);
      return args;
    }
    const { tolerance, epsilon } = snapDistances(zoom());
    // The dragged edge along an axis, and the edge (or centre) that stays.
    const correction = (axis: "x" | "y", side: -1 | 0 | 1): number => {
      if (side === 0) return 0;
      const start = axis === "x" ? args.x : args.y;
      const length = axis === "x" ? args.w : args.h;
      const edge = side > 0 ? start + length : start;
      const from = alt ? start + length / 2 : side > 0 ? start : start + length;
      return snapValue(edge, axis, targets, tolerance, { from, scale: alt ? 2 : 1 });
    };
    const cx = correction("x", u);
    const cy = correction("y", v);
    const snapped =
      cx === 0 && cy === 0
        ? args
        : resizeTo(f, u, v, { x: moved.x + cx, y: moved.y + cy }, alt);
    showGuides(
      s.space,
      guidesFor(
        { x: snapped.x, y: snapped.y, w: snapped.w, h: snapped.h },
        targets,
        epsilon,
        { sizes: { x: u !== 0, y: v !== 0 } },
      ),
    );
    return snapped;
  };

  /** The preview of a resize: the corner in the element's own parent space. */
  const resizePreview = (args: ResizeResult): PreviewChanges => {
    const changes: { [id: ElementId]: ElementPreview } = {
      [args.id]: { x: args.px, y: args.py, w: args.w, h: args.h },
    };
    // What is in a frame stays where it is on the canvas when the frame's
    // corner moves, as the resize command keeps it (docs/adr/0014).
    const r = resolver();
    if (isFrame(r, args.id)) {
      const was = r.localPosition(args.id);
      const dx = args.px - was.x;
      const dy = args.py - was.y;
      if (dx !== 0 || dy !== 0)
        for (const child of r.children(args.id)) {
          const at = r.localPosition(child);
          changes[child] = { x: at.x - dx, y: at.y - dy };
        }
      // What fills the frame (a map) has all of it meanwhile too (docs/adr/0074).
      const env = { doc: session.environment().doc, extensions: session.extensions };
      Object.assign(
        changes,
        fillPreview(env, args.id, { w: args.w, h: args.h }, { x: dx, y: dy }),
      );
    }
    return changes;
  };

  const rotateTo = (
    d: Extract<Drag, { kind: "rotate" }>,
    event: ToolPointerEvent,
  ): void => {
    let by = normalizeAngle(angleAbout(d.pivot, event.world) - d.from);
    const single = d.frame.single;
    if (event.modifiers.shift) {
      if (single !== null)
        by = snapAngle(single.at.rot + by, ROTATE_STEP) - single.at.rot;
      else by = snapAngle(by, ROTATE_STEP);
    }
    d.by = by;
    const cos = Math.cos(by);
    const sin = Math.sin(by);
    const changes: Record<ElementId, { x?: number; y?: number; rot: number }> = {};
    for (const { id, at } of d.items) {
      if (single !== null) {
        changes[id] = { rot: at.rot + by };
        continue;
      }
      const cx = at.worldX + at.w / 2 - d.pivot.x;
      const cy = at.worldY + at.h / 2 - d.pivot.y;
      const nx = cx * cos - cy * sin;
      const ny = cx * sin + cy * cos;
      changes[id] = { x: at.x + nx - cx, y: at.y + ny - cy, rot: at.rot + by };
    }
    d.gesture.preview(changes);
  };

  const hover = (event: ToolPointerEvent): void => {
    if (onPadlock(event.world)) {
      setCursor("pointer");
      return;
    }
    const f = frame();
    if (f !== null && ownHandleUnder(f, event.world) >= 0) {
      setCursor("move");
      return;
    }
    if (f !== null) {
      const handle = handleUnder(f, event.world);
      if (handle !== null) {
        setCursor(handle.kind === "rotate" ? "grab" : resizeCursor(handle, f.box.rot));
        return;
      }
    }
    // What a press here would drag (pointerDown): the selection, an element
    // or a frame by its name show "move"; the canvas, which a drag moves,
    // "grab" ("grabbing" while it is dragged).
    const hit = services().scene.elementAt(event.world, PICK / zoom());
    const inside = f !== null && f.move && insideBox(f.box, event.world);
    let moves: boolean;
    if (nameUnder(event.world, hit) !== null) moves = true;
    else if (hit === null) moves = inside;
    else if (isFrame(resolver(), hit) && !(f?.ids.includes(hit) ?? false)) moves = inside;
    else moves = true;
    setCursor(moves ? "move" : "grab");
  };

  /** Follows the pointer during a drag. */
  const follow = (d: Drag, event: ToolPointerEvent): void => {
    lastEvent = event;
    switch (d.kind) {
      case "band":
        d.current = event.world;
        session.requestOverlay();
        return;
      case "pan":
        panTo(d, event);
        return;
      case "move":
        moveTo(d, event);
        return;
      case "corner":
        scaleTo(d, event);
        return;
      case "side": {
        const args = snappedResize(
          d.space,
          d.frame,
          d.handle.u,
          d.handle.v,
          movedBy(d.space, event),
          event,
        );
        d.result = args;
        d.gesture.preview(resizePreview(args));
        return;
      }
      case "rotate":
        rotateTo(d, event);
        return;
      case "own":
        d.handle.move(event);
        session.requestOverlay();
        return;
      case "part": {
        const far = Math.hypot(
          event.screen.x - d.start.screen.x,
          event.screen.y - d.start.screen.y,
        );
        if (!d.moving && far < slop(d.start)) return;
        d.moving = true;
        d.part.to(event);
        session.requestOverlay();
        return;
      }
    }
  };

  /**
   * A modifier was pressed or let go during a drag: the drag follows the
   * pointer again with it (Mod turns the guides off and on), without waiting
   * for the pointer to move.
   */
  const followModifiers = (modifiers: ToolPointerEvent["modifiers"]): void => {
    const d = drag;
    if (d === null || lastEvent === null || d.kind === "pan" || d.kind === "band") return;
    follow(d, { ...lastEvent, modifiers });
  };

  // -------------------------------------------------------------------------
  // The handler
  // -------------------------------------------------------------------------

  return {
    pointerDown(event) {
      if (event.button !== 0) return;
      if (drag !== null) endDrag(true);
      // The padlock: a press on it unlocks; a press elsewhere hides it.
      if (onPadlock(event.world)) {
        const id = padlock!.id;
        padlock = null;
        if (session.run(BASICS.unlock, { ids: [id] }).ok) services().selection.set([id]);
        session.requestOverlay();
        return;
      }
      hidePadlock();
      const s = services();
      const selection = s.selection.get();
      const f = frame();
      // A handle comes first, also with Shift (a free resize from a corner);
      // the element's own before the box's.
      if (f !== null && f.own !== null) {
        const index = ownHandleUnder(f, event.world);
        if (index >= 0) {
          drag = {
            kind: "own",
            start: event,
            handle: f.own.handles.drag(session, f.own.id, index, event),
          };
          return;
        }
      }
      if (f !== null) {
        const handle = handleUnder(f, event.world);
        if (handle !== null) {
          startHandle(event, f, handle);
          return;
        }
      }
      const found = s.scene.elementAt(event.world, PICK / zoom());
      // A frame's name above it is a handle: it takes the frame, whatever
      // else is behind it (an element on top of the name wins).
      const name = nameUnder(event.world, found);
      const hit = name ?? found;
      /** The press is on a frame's background (not its name, nor an element in it). */
      const background = hit !== null && name === null && isFrame(resolver(), hit);
      if (event.modifiers.shift) {
        // On a frame's background, a drag draws a band among what is in the
        // frame, adding to the selection; a click adds or removes the frame.
        if (background) {
          drag = {
            kind: "band",
            start: event,
            current: event.world,
            add: true,
            within: hit,
          };
          return;
        }
        // One more part of the element that is selected, where it has any.
        const element = selectedPickable(session);
        if (element !== null && element.id === hit) {
          pickUnder(session, element, event, true);
          return;
        }
        if (hit !== null) {
          s.selection.set(
            selection.includes(hit)
              ? selection.filter((id) => id !== hit)
              : [...selection, hit],
          );
          return;
        }
        drag = { kind: "band", start: event, current: event.world, add: true };
        return;
      }
      const already = hit !== null && selection.includes(hit);
      const inside = f !== null && f.move && insideBox(f.box, event.world);
      if (background && !already) {
        // Between the elements of a selection, on the background of a frame
        // they are in, the selection is moved, as on the canvas. Elsewhere on
        // the background of a frame that is not selected, a drag moves the
        // canvas and a click selects the frame.
        if (inside) startMove(event, f.ids, null);
        else startPan(event, hit);
        return;
      }
      // A name on the map that is selected, picked before: it is moved, not the map.
      if (already && name === null) {
        const part = dragPicked(session, event);
        if (part !== null) {
          drag = { kind: "part", start: event, part, moving: false };
          return;
        }
      }
      if (hit !== null) {
        const ids = already ? selection : [hit];
        if (!already) s.selection.set(ids);
        if (session.isEnabled(BASICS.move, { ids: [...ids], dx: 1, dy: 0 }))
          startMove(
            event,
            ids,
            already && selection.length > 1 ? hit : null,
            already && selection.length === 1 && name === null,
          );
        return;
      }
      if (inside) {
        startMove(event, f.ids, null);
        return;
      }
      startPan(event, null);
    },

    pointerMove(event) {
      const d = drag;
      if (d === null) {
        hover(event);
        return;
      }
      follow(d, event);
    },

    pointerUp(event) {
      const d = drag;
      if (d === null) return;
      // Where the pointer was let go counts, also without a move event there;
      // a handle pressed and let go without moving changes nothing.
      const far = Math.hypot(
        event.screen.x - d.start.screen.x,
        event.screen.y - d.start.screen.y,
      );
      const still = far < (d.kind === "band" && d.held ? slop(d.start) : CLICK_SLOP);
      // A click on a part that is picked leaves it picked, alone.
      if (d.kind === "part" && !d.moving) {
        endDrag(true);
        const element = selectedPickable(session);
        if (element !== null) pickUnder(session, element, d.start, false);
        hover(event);
        return;
      }
      if (still && d.kind !== "band" && d.kind !== "move" && d.kind !== "pan") {
        endDrag(true);
        hover(event);
        return;
      }
      follow(d, event);
      drag = null;
      guides = null;
      lastEvent = null;
      unhold(d);
      session.requestOverlay();
      switch (d.kind) {
        case "pan":
          // A click: on a locked element it shows the padlock; on a frame's
          // background it selects the frame; on empty canvas it clears the
          // selection.
          if (!d.moving && !showPadlock(d.start.world))
            services().selection.set(d.frame !== null ? [d.frame] : []);
          break;
        case "band": {
          const s = services();
          // A press held still and let go without a drag is a click.
          if (still && d.held === true) {
            if (!showPadlock(d.start.world))
              s.selection.set(d.within !== undefined ? [d.within] : []);
            return;
          }
          // A Shift-click on a frame's background adds or removes the frame.
          // A click on empty canvas is not a band: it would select what only
          // the bounding box of a turned or round element covers.
          if (still) {
            const id = d.within;
            // One more country of the map that is selected, or one less.
            const element = selectedPickable(session);
            if (element !== null && id === (element.frame ?? element.id)) {
              pickUnder(session, element, d.start, true);
              return;
            }
            if (id !== undefined) {
              const now = s.selection.get();
              s.selection.set(
                now.includes(id) ? now.filter((other) => other !== id) : [...now, id],
              );
            }
            return;
          }
          const r = resolver();
          const rect = bandRect(d.start.world, event.world);
          const found = (
            d.within === undefined
              ? s.scene.elementsIn(rect, "touching")
              : r.logicalChildren(d.within).filter((id) => {
                  const b = s.scene.bounds(id);
                  return b !== null && touches(rect, b);
                })
          )
            // Backgrounds count as empty canvas (docs/adr/0021).
            .filter((id) => !r.isLocked(id) && !isBackground(env(), id));
          s.selection.set(d.add ? [...new Set([...s.selection.get(), ...found])] : found);
          return;
        }
        case "move":
          if (d.gesture === null) {
            if (d.clicked !== null) services().selection.set([d.clicked]);
            const element = d.picks ? selectedPickable(session) : null;
            if (element !== null) pickUnder(session, element, d.start, false);
            return;
          }
          d.gesture.commit(BASICS.move, {
            ids: [...d.ids],
            dx: d.offset.x,
            dy: d.offset.y,
            ...(d.target !== undefined ? { target: d.target } : {}),
          });
          break;
        case "corner":
          if (d.result === null) d.gesture.cancel();
          else if (d.result.kind === "scale")
            d.gesture.commit(BASICS.scale, {
              ids: [...d.frame.ids],
              anchor: d.result.anchor,
              factor: d.result.factor,
            });
          else d.gesture.commit(BASICS.resize, resizeArgs(d.result.args));
          break;
        case "side":
          if (d.result === null) d.gesture.cancel();
          else d.gesture.commit(BASICS.resize, resizeArgs(d.result));
          break;
        case "own":
          d.handle.end(event);
          break;
        case "part":
          d.part.end();
          break;
        case "rotate":
          if (d.by === 0) d.gesture.cancel();
          else
            d.gesture.commit(
              BASICS.rotate,
              d.frame.single !== null
                ? { ids: [...d.frame.ids], by: d.by }
                : { ids: [...d.frame.ids], by: d.by, about: d.pivot },
            );
          break;
      }
      hover(event);
    },

    pointerCancel() {
      endDrag(true);
    },

    keyDown(event) {
      if (modifierKey(event.key)) {
        followModifiers(event.modifiers);
        return false;
      }
      if (event.key === "Escape") {
        if (drag !== null) {
          endDrag(true);
          return true;
        }
        if (padlockAt() !== null) {
          hidePadlock();
          return true;
        }
        if (dropPicked(session)) return true;
        if (services().selection.get().length > 0) {
          services().selection.set([]);
          return true;
        }
        return false;
      }
      if (event.key === "Delete" || event.key === "Backspace")
        return drag === null && removePicked(session);
      // Enter while the padlock is shown unlocks, as a click on it does
      // (docs/adr/0026).
      if (event.key === "Enter" && drag === null && padlockAt() !== null) {
        const id = padlock!.id;
        padlock = null;
        if (session.run(BASICS.unlock, { ids: [id] }).ok) services().selection.set([id]);
        session.requestOverlay();
        return true;
      }
      if (drag !== null || event.modifiers.mod || event.modifiers.alt) return false;
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const arrow = arrows[event.key];
      const ids = services().selection.get();
      if (arrow === undefined || ids.length === 0) return false;
      const step = (NUDGE * (event.modifiers.shift ? 10 : 1)) / zoom();
      if (nudgePicked(session, arrow[0] * step, arrow[1] * step)) return true;
      session.run(BASICS.move, {
        ids: [...ids],
        dx: arrow[0] * step,
        dy: arrow[1] * step,
      });
      return true;
    },

    keyUp(event) {
      if (modifierKey(event.key)) followModifiers(event.modifiers);
      return false;
    },

    drawOverlay(ctx, inSpace) {
      const k = zoom();
      const px = 1 / k;
      if (drag !== null && guides !== null) {
        const shown = guides;
        contextIn(ctx, inSpace, services().scene, shown.space, (c) =>
          drawGuides(c, shown.list, k),
        );
      }
      const lock = padlockAt();
      if (lock !== null) drawPadlock(ctx, lock, px);
      if (drag?.kind === "band") {
        // A finger held still: a ring around it shows the band is ready.
        if (drag.held === true) {
          const at = drag.start.world;
          const ring = ctx.createPath();
          ring.arc(at.x, at.y, HOLD_RING * px, 0, 2 * Math.PI);
          ctx.fill(ring, "rgba(37, 99, 235, 0.12)");
          ctx.stroke(ring, { color: COLOR, width: 2 * px });
        }
        const r = bandRect(drag.start.world, drag.current);
        const path = ctx.createPath();
        path.rect(r.x, r.y, r.w, r.h);
        ctx.fill(path, "rgba(37, 99, 235, 0.08)");
        ctx.stroke(path, { color: COLOR, width: px, dash: [4 * px, 4 * px] });
        return;
      }
      // The frame a drop would move the selection into.
      if (drag?.kind === "move" && drag.target !== undefined && drag.target !== null) {
        const box = drag.plan === null ? null : dropBox(drag.plan, drag.target);
        if (box !== null) {
          const path = ctx.createPath();
          path.rect(box.x, box.y, box.w, box.h);
          ctx.stroke(path, { color: COLOR, width: 2 * px });
        }
      }
      if (drag?.kind === "own") {
        drag.handle.drawOverlay?.(ctx, inSpace);
        return;
      }
      // While a handle or the selection is dragged, the editor's outline
      // follows the preview; the handles come back when it ends.
      if (drag !== null && (drag.kind !== "move" || drag.gesture !== null)) return;
      const f = frame();
      if (f === null) return;
      drawPicked(session, ctx, inSpace);
      const box = f.box;
      if (f.ids.length > 1 || f.single === null) {
        const outline = ctx.createPath();
        CORNERS.forEach((corner, i) => {
          const at = handlePoint(box, corner, 0);
          if (i === 0) outline.moveTo(at.x, at.y);
          else outline.lineTo(at.x, at.y);
        });
        outline.closePath();
        ctx.stroke(outline, { color: COLOR, width: px, dash: [3 * px, 3 * px] });
      }
      const handles = handlesOf(f);
      const half = HANDLE_SIZE / 2 / k;
      const around = handleFrame(f);
      for (const handle of handles) {
        const at = handlePoint(around, handle, ROTATE_LIFT / k);
        const path = ctx.createPath();
        if (handle.kind === "rotate") {
          const top = handlePoint(around, { kind: "side", u: 0, v: -1 }, 0);
          const stem = ctx.createPath();
          stem.moveTo(top.x, top.y);
          stem.lineTo(at.x, at.y);
          ctx.stroke(stem, { color: COLOR, width: px });
          path.arc(at.x, at.y, half, 0, 2 * Math.PI);
        } else {
          path.rect(at.x - half, at.y - half, 2 * half, 2 * half);
        }
        ctx.fill(path, HANDLE_FILL);
        ctx.stroke(path, { color: COLOR, width: 1.5 * px });
      }
      // The element's own handles (a line's ends): discs.
      for (const at of f.own?.points ?? []) {
        const path = ctx.createPath();
        path.arc(at.x, at.y, half * 1.2, 0, 2 * Math.PI);
        ctx.fill(path, HANDLE_FILL);
        ctx.stroke(path, { color: COLOR, width: 1.5 * px });
      }
    },

    ownsPress(event) {
      if (event.button !== 0) return false;
      if (onPadlock(event.world)) return true;
      const f = frame();
      if (f === null) return false;
      if (handleUnder(f, event.world) !== null || ownHandleUnder(f, event.world) >= 0)
        return true;
      // A name on a map that was just picked: the second press may be a drag of it.
      if (isOnMovable(session, event)) return true;
      // Between the selection's elements, where a drag moves the selection.
      if (!f.move || !insideBox(f.box, event.world)) return false;
      const found = services().scene.elementAt(event.world, PICK / zoom());
      return found === null && nameUnder(event.world, found) === null;
    },

    dismiss() {
      hidePadlock();
    },

    stop() {
      padlock = null;
      unhold(drag);
      if (drag?.kind === "own") drag.handle.cancel();
      else if (drag?.kind === "part") drag.part.cancel();
      else if (drag !== null && drag.kind !== "band" && drag.kind !== "pan")
        drag.gesture?.cancel();
      drag = null;
      doc.off("update", bump);
    },
  } satisfies ToolHandler & {
    drawOverlay(
      ctx: DrawContext,
      inSpace?: (space: ElementId | null) => DrawContext,
    ): void;
  };
}

/** Whether a key is a modifier, whose press or release changes what a drag does. */
function modifierKey(key: string): boolean {
  return key === "Control" || key === "Meta" || key === "Shift" || key === "Alt";
}

/** The padlock: a white disc with a closed padlock in it, `px` root units to a CSS pixel. */
function drawPadlock(ctx: DrawContext, at: Point, px: number): void {
  const disc = ctx.createPath();
  disc.arc(at.x, at.y, PADLOCK_RADIUS * px, 0, 2 * Math.PI);
  ctx.fill(disc, HANDLE_FILL);
  ctx.stroke(disc, { color: COLOR, width: 1.5 * px });
  // The body, 12 by 9, and the shackle above it, on a 2 px stroke.
  const body = ctx.createPath();
  body.rect(at.x - 6 * px, at.y - 1 * px, 12 * px, 9 * px);
  ctx.fill(body, PADLOCK_INK);
  const shackle = ctx.createPath();
  shackle.moveTo(at.x - 3.5 * px, at.y - 1 * px);
  shackle.lineTo(at.x - 3.5 * px, at.y - 4 * px);
  shackle.arc(at.x, at.y - 4 * px, 3.5 * px, Math.PI, 0);
  shackle.lineTo(at.x + 3.5 * px, at.y - 1 * px);
  ctx.stroke(shackle, { color: PADLOCK_INK, width: 2 * px, cap: "round" });
}
