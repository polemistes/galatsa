// SPDX-License-Identifier: GPL-3.0-or-later

// The commands of the routes extension, over the stop and route operations of
// @galatsa/core (docs/adr/0001, section 6). Each command that changes the
// document is one undo step (docs/adr/0005, section 4.2); jumping to a stop
// and showing the panel change only the camera and the editor. Arguments are
// plain JSON values and are checked in `enabled` as well as in `execute`.
// See docs/adr/0013-routes-and-stops.md.

import {
  ELEMENT_PADDING,
  FRAME_TYPE,
  OVERVIEW_PADDING,
  Resolver,
  defaultElementPadding,
  fitToAspect,
  regionToWorld,
  stopBuilds,
  unionRect,
  viewRegion,
  type ElementId,
  type Rect,
  type Region,
  type RouteEntryId,
  type RouteId,
  type StopId,
  type TextRun,
  stopRegion,
} from "@galatsa/core";
import {
  addRoute,
  addStop,
  edit,
  insertRouteEntry,
  moveRouteEntry,
  removeBuild,
  removeRoute,
  removeRouteEntry,
  removeStop,
  renameRoute,
  setSetting,
  renameStop,
  setStopTransition,
  setBuild,
  setRouteEntryStop,
  setStopView,
  setVisibility,
  stopNotes,
  yLookup,
} from "@galatsa/core/ydoc";
import { messageKey, type Label } from "@galatsa/extension-api";
import {
  defineCommand,
  documentSettings,
  elementFacts,
  fitElementSize,
  readData,
  updateElementData,
  type CommandContext,
  type FollowUpArgs,
} from "@galatsa/extension-api/editing";
import { readText } from "@galatsa/extension-text/view";
import type { BundleKey } from "@galatsa/i18n";
import { jumpTo, type JumpEnvironment } from "./jump.ts";
import { routesMessages } from "./messages/index.ts";
import { ROUTES_EXTENSION } from "./view.ts";
import {
  entryOrder,
  indexAfter,
  innermostArea,
  isLiveRoute,
  isLiveStop,
  moveIndex,
  readRoutes,
  regionOf,
  routeSteps,
  viewOfCamera,
  type StopsAndRoutes,
} from "./model.ts";
import { isStopSpeed, transitionForSpeed, type StopSpeed } from "./speed.ts";
import {
  aspectOf,
  isScreenFormat,
  SCREEN_FORMAT_SETTING,
  screenFormatOf,
  type ScreenFormat,
} from "./format.ts";
import { choose, currentChoice } from "./state.ts";
import { equalizing, scaledTextData, textSizes, type TextSizes } from "./text-sizes.ts";

export { ROUTES_EXTENSION };

/** Command ids. */
export const ROUTES = {
  togglePanel: `${ROUTES_EXTENSION}/toggle-panel`,
  addRoute: `${ROUTES_EXTENSION}/add-route`,
  renameRoute: `${ROUTES_EXTENSION}/rename-route`,
  deleteRoute: `${ROUTES_EXTENSION}/delete-route`,
  addStopFromView: `${ROUTES_EXTENSION}/add-stop-from-view`,
  addStopsFromElements: `${ROUTES_EXTENSION}/add-stops-from-elements`,
  addOverview: `${ROUTES_EXTENSION}/add-overview`,
  pointStopAt: `${ROUTES_EXTENSION}/point-stop-at`,
  setStopArea: `${ROUTES_EXTENSION}/set-stop-area`,
  zoomTo: `${ROUTES_EXTENSION}/zoom-to`,
  editPath: `${ROUTES_EXTENSION}/toggle-path-editing`,
  setNewFramesAsSlides: `${ROUTES_EXTENSION}/set-new-frames-as-slides`,
  newFrameAsSlide: `${ROUTES_EXTENSION}/new-frame-as-slide`,
  addVisit: `${ROUTES_EXTENSION}/add-visit`,
  moveVisit: `${ROUTES_EXTENSION}/move-visit`,
  removeVisit: `${ROUTES_EXTENSION}/remove-visit`,
  deleteStop: `${ROUTES_EXTENSION}/delete-stop`,
  renameStop: `${ROUTES_EXTENSION}/rename-stop`,
  setStopNotes: `${ROUTES_EXTENSION}/set-stop-notes`,
  setStopSpeed: `${ROUTES_EXTENSION}/set-stop-speed`,
  updateStopView: `${ROUTES_EXTENSION}/update-stop-view`,
  copyStopForRoute: `${ROUTES_EXTENSION}/copy-stop-for-route`,
  setVisibility: `${ROUTES_EXTENSION}/set-visibility`,
  showOneAtATime: `${ROUTES_EXTENSION}/show-one-at-a-time`,
  moveBuild: `${ROUTES_EXTENSION}/move-build`,
  removeBuild: `${ROUTES_EXTENSION}/remove-build`,
  goToStop: `${ROUTES_EXTENSION}/go-to-stop`,
  present: `${ROUTES_EXTENSION}/present`,
  presentFromHere: `${ROUTES_EXTENSION}/present-from-here`,
  presentWithNotes: `${ROUTES_EXTENSION}/present-with-notes`,
  setScreenFormat: `${ROUTES_EXTENSION}/set-screen-format`,
  toggleTextSizes: `${ROUTES_EXTENSION}/toggle-text-sizes`,
  equalizeTextSizes: `${ROUTES_EXTENSION}/equalize-text-sizes`,
} as const;

/** The toolbar group of the ways to present: the editor's "Present" button and its menu. */
export const PRESENT_GROUP = "present";

/** The path panel's id. */
export const ROUTES_PANEL = `${ROUTES_EXTENSION}/routes`;

/** The id of the chosen slide's panel, in the properties column. */
export const STOP_PANEL = `${ROUTES_EXTENSION}/slide`;

/** The panel "Text sizes" (docs/adr/0061), in the properties column while open. */
export const TEXT_SIZES_PANEL = `${ROUTES_EXTENSION}/text-sizes`;

/** How large the selected text is on the screen, under its properties (docs/adr/0061). */
export const SCREEN_SIZE_PANEL = `${ROUTES_EXTENSION}/screen-size`;

/** A frame stop shows the frame with this margin, as a share of its larger side. */
export const FRAME_STOP_PADDING = defaultElementPadding(FRAME_TYPE);

/** The tool that edits the path on the canvas (path-tool.ts). */
export const PATH_TOOL = `${ROUTES_EXTENSION}/edit-path`;

/** The command that makes a frame, which a new frame's slide follows (the basics'). */
export const FRAME_COMMAND = "galatsa.basics/frame";

/**
 * The user's setting "New frames become slides" (docs/adr/0020): a frame the
 * user makes is put last in the path shown, in the same undo step. Off unless
 * the user turns it on.
 */
export const NEW_FRAMES_AS_SLIDES_SETTING = `${ROUTES_EXTENSION}.newFramesAsSlides`;

/** Whether the user has turned on "New frames become slides". */
export function newFramesAsSlides(ctx: CommandContext): boolean {
  return ctx.services.settings.get(NEW_FRAMES_AS_SLIDES_SETTING) === true;
}

function label(key: BundleKey<typeof routesMessages>): Label {
  return messageKey(routesMessages, key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const isString = (value: unknown): value is string => typeof value === "string";

/** The document resolved as it is now, for a command that changes it as it goes. */
function freshResolver(ctx: CommandContext): Resolver {
  return new Resolver(yLookup(ctx.doc));
}

function optionalString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

/** The route to add to: the given one (it must be there), or the one shown, or none yet. */
function routeFor(
  ctx: CommandContext,
  sr: StopsAndRoutes,
  given: unknown,
): RouteId | null | undefined {
  if (given !== undefined && given !== null)
    return isLiveRoute(sr, given) ? given : undefined;
  return currentChoice(ctx.doc, sr).route;
}

/** Where a new visit goes: after `after` if given, else after the chosen step, else last. */
function afterFor(
  ctx: CommandContext,
  sr: StopsAndRoutes,
  route: RouteId | null,
  given: unknown,
): RouteEntryId | null {
  if (route === null) return null;
  if (isString(given)) return given;
  const choice = currentChoice(ctx.doc, sr);
  return choice.route === route ? choice.entry : null;
}

/** An entry of a route that is there. */
function isEntryOf(sr: StopsAndRoutes, route: unknown, entry: unknown): boolean {
  return (
    isLiveRoute(sr, route) && isString(entry) && entryOrder(sr, route).includes(entry)
  );
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export interface AddRouteArgs {
  readonly name?: string;
}

const addRouteCommand = defineCommand<AddRouteArgs | undefined, RouteId>({
  name: "add-route",
  label: label("add-route"),
  undoLabel: label("add-route.step"),
  quick: true,
  enabled: (_ctx, args) =>
    args === undefined || (isRecord(args) && optionalString(args.name)),
  execute(ctx, args) {
    const id = addRoute(ctx.doc, args?.name ? { name: args.name } : {});
    choose(ctx.doc, { route: id, entry: null });
    return id;
  },
});

export interface RouteArgs {
  readonly route: RouteId;
}

export interface RenameRouteArgs extends RouteArgs {
  readonly name: string;
}

const renameRouteCommand = defineCommand<RenameRouteArgs, void>({
  name: "rename-route",
  label: label("rename-route"),
  undoLabel: label("rename-route.step"),
  quick: true,
  // Also a removed route: a name typed while another user deleted the route
  // is saved, and the route stays (docs/adr/0001, section 6.5).
  enabled: (ctx, args) =>
    isRecord(args) &&
    isString(args.name) &&
    isString(args.route) &&
    Object.hasOwn(readRoutes(ctx.doc).routes, args.route),
  execute(ctx, { route, name }) {
    renameRoute(ctx.doc, route, name);
  },
});

const deleteRouteCommand = defineCommand<RouteArgs, void>({
  name: "delete-route",
  label: label("delete-route"),
  undoLabel: label("delete-route.step"),
  quick: true,
  enabled: (ctx, args) => isRecord(args) && isLiveRoute(readRoutes(ctx.doc), args.route),
  execute(ctx, { route }) {
    removeRoute(ctx.doc, route);
  },
});

// ---------------------------------------------------------------------------
// Stops and visits
// ---------------------------------------------------------------------------

/** Where a new stop or visit goes. Without `route`, the route shown (a new one if there is none). */
export interface PlaceArgs {
  readonly route?: RouteId;
  /** The new visit comes right after this entry; default: after the chosen step, or last. */
  readonly after?: RouteEntryId;
}

export interface AddedStop {
  readonly route: RouteId;
  readonly stop: StopId;
  readonly entry: RouteEntryId;
}

function placeArgsOk(ctx: CommandContext, args: unknown): boolean {
  if (args === undefined) return true;
  if (!isRecord(args) || !optionalString(args.after)) return false;
  return routeFor(ctx, readRoutes(ctx.doc), args.route) !== undefined;
}

/**
 * The route to add to (made in this step when there is none) and the entry
 * the new visit comes after.
 */
function place(
  ctx: CommandContext,
  args: PlaceArgs | undefined,
): { route: RouteId; after: RouteEntryId | null } {
  const sr = readRoutes(ctx.doc);
  const route = routeFor(ctx, sr, args?.route);
  if (route === undefined) throw new Error("No such route");
  const after = afterFor(ctx, sr, route, args?.after);
  return { route: route ?? addRoute(ctx.doc), after };
}

function visit(
  ctx: CommandContext,
  route: RouteId,
  stop: StopId,
  after: RouteEntryId | null,
): RouteEntryId {
  const sr = readRoutes(ctx.doc);
  const entry = insertRouteEntry(ctx.doc, route, stop, {
    index: indexAfter(sr, route, after),
  });
  choose(ctx.doc, { route, entry });
  return entry;
}

const addStopFromView = defineCommand<PlaceArgs | undefined, AddedStop>({
  name: "add-stop-from-view",
  label: label("add-stop-from-view"),
  undoLabel: label("add-stop-from-view.step"),
  quick: true,
  // In the context menu of empty canvas (docs/adr/0019).
  canvas: { group: "routes", label: label("canvas.add-stop-from-view") },
  enabled: (ctx, args) => placeArgsOk(ctx, args),
  execute(ctx, args) {
    const { route, after } = place(ctx, args);
    const stop = addStop(ctx.doc, { view: viewOfCamera(ctx.doc, ctx.services) });
    return { route, stop, entry: visit(ctx, route, stop, after) };
  },
});

export interface ElementsArgs extends PlaceArgs {
  /** Elements to make slides of; default: the selection. */
  readonly ids?: readonly ElementId[];
}

/**
 * The elements among the ids (or the selection) that the user sees, once
 * each, in that order: a slide can follow any of them (docs/adr/0001,
 * section 6.2).
 */
function elementsOf(ctx: CommandContext, ids: unknown): ElementId[] {
  const list: unknown = ids ?? ctx.services.selection.get();
  if (!Array.isArray(list)) return [];
  const r = new Resolver(yLookup(ctx.doc));
  return [...new Set(list)].filter(
    (id): id is ElementId => isString(id) && r.get(id) !== undefined && !r.isGone(id),
  );
}

/** A view that follows an element, with the margin its type gets (none for a frame). */
function elementView(r: Resolver, element: ElementId) {
  const type = r.get(element)?.type ?? "";
  return { kind: "element" as const, element, padding: defaultElementPadding(type) };
}

/**
 * One slide per element, each following its element (a frame, a group, any
 * element), put in the path one after another: after the chosen step, or
 * where `after` says. In the toolbar and the context menu of the selection
 * (docs/adr/0019, docs/adr/0020).
 */
const addStopsFromElements = defineCommand<ElementsArgs | undefined, AddedStop[]>({
  name: "add-stops-from-elements",
  label: label("add-stops-from-elements"),
  undoLabel: label("add-stops-from-elements.step"),
  quick: true,
  icon: "route-add",
  selectionToolbar: { label: label("selection.add-stops") },
  selectionMenu: { group: "routes", label: label("selection.add-stops") },
  enabled: (ctx, args) =>
    placeArgsOk(ctx, args) &&
    (args?.ids === undefined || Array.isArray(args.ids)) &&
    elementsOf(ctx, args?.ids).length > 0,
  execute(ctx, args) {
    const elements = elementsOf(ctx, args?.ids);
    if (elements.length === 0) throw new Error("No elements");
    const placed = place(ctx, args);
    const route = placed.route;
    let after = placed.after;
    const r = new Resolver(yLookup(ctx.doc));
    const out: AddedStop[] = [];
    for (const element of elements) {
      const stop = addStop(ctx.doc, { view: elementView(r, element) });
      const entry = visit(ctx, route, stop, after);
      after = entry;
      out.push({ route, stop, entry });
    }
    return out;
  },
});

/**
 * A slide that shows all the content of the canvas, worked out each time it
 * is shown (docs/adr/0001, section 6.2), put in the path as a new slide is.
 */
const addOverview = defineCommand<PlaceArgs | undefined, AddedStop>({
  name: "add-overview",
  label: label("add-overview"),
  undoLabel: label("add-overview.step"),
  quick: true,
  enabled: (ctx, args) => placeArgsOk(ctx, args),
  execute(ctx, args) {
    const { route, after } = place(ctx, args);
    const stop = addStop(ctx.doc, {
      view: { kind: "overview", padding: OVERVIEW_PADDING },
    });
    return { route, stop, entry: visit(ctx, route, stop, after) };
  },
});

export interface PointArgs {
  readonly stop: StopId;
  /** The element the slide follows from now on. */
  readonly element: ElementId;
}

/**
 * Makes a slide follow another element (docs/adr/0020). It keeps its name,
 * notes, speed and what it shows and hides; in every path that has it.
 */
const pointStopAt = defineCommand<PointArgs, void>({
  name: "point-stop-at",
  label: label("point-stop-at"),
  undoLabel: label("point-stop-at.step"),
  quick: true,
  enabled: (ctx, args) => {
    if (!stopArgsOk(ctx, args) || !isString((args as PointArgs).element)) return false;
    const { stop, element } = args as PointArgs;
    if (elementsOf(ctx, [element]).length === 0) return false;
    const view = readRoutes(ctx.doc).stops[stop]!.view;
    return !(view.kind === "element" && view.element === element);
  },
  execute(ctx, { stop, element }) {
    setStopView(ctx.doc, stop, elementView(new Resolver(yLookup(ctx.doc)), element));
  },
});

export interface AreaArgs extends StopArgs {
  /** The new rectangle, in the space the slide's area is in now. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Moves a slide that shows a free area, or changes its size (docs/adr/0020):
 * the rectangle is given in the space the area is in now, and lands in the
 * space of the innermost frame that holds all of it.
 */
const setStopArea = defineCommand<AreaArgs, void>({
  name: "set-stop-area",
  label: label("set-stop-rect"),
  undoLabel: label("set-stop-rect.step"),
  quick: true,
  enabled: (ctx, args) => {
    if (!stopArgsOk(ctx, args)) return false;
    const { x, y, w, h, stop } = args as AreaArgs;
    if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n)))
      return false;
    if (!(w > 0) || !(h > 0)) return false;
    return readRoutes(ctx.doc).stops[stop]!.view.kind === "rect";
  },
  execute(ctx, { stop, x, y, w, h }) {
    const r = freshResolver(ctx);
    const region = regionOf(ctx.doc, readRoutes(ctx.doc), stop, r);
    if (region === null) throw new Error("The slide shows nothing");
    // Moved into a frame, or out of one, it takes the space of the innermost
    // frame that holds all of it (docs/adr/0001, section 6.2).
    const area = innermostArea(r, region.space, { x, y, w, h });
    setStopView(ctx.doc, stop, { kind: "rect", space: area.space, ...area.rect });
  },
});

export interface ZoomArgs {
  /** The elements to show; default: the selection. */
  readonly ids?: readonly ElementId[];
}

/**
 * Where "Zoom here" takes the camera: one element as a slide that follows
 * it shows it (with the margin its type gets), several in the box around
 * them with the margin of an element.
 */
function zoomRegion(ctx: CommandContext, ids: unknown): Region | null {
  const elements = elementsOf(ctx, ids);
  if (elements.length === 0) return null;
  const r = new Resolver(yLookup(ctx.doc));
  if (elements.length === 1) return viewRegion(r, elementView(r, elements[0]!));
  let box: Rect | null = null;
  for (const id of elements) {
    const b = r.bounds(id);
    if (b !== null) box = box === null ? b : unionRect(box, b);
  }
  if (box === null) return null;
  const margin = Math.max(box.w, box.h) * ELEMENT_PADDING;
  return {
    space: null,
    rect: {
      x: box.x - margin,
      y: box.y - margin,
      w: box.w + 2 * margin,
      h: box.h + 2 * margin,
    },
  };
}

/**
 * Moves the camera to show the selection (or the given elements), in the
 * context menu of the selection (docs/adr/0020). Not an undo step.
 */
const zoomTo = defineCommand<ZoomArgs | undefined, void>({
  name: "zoom-to",
  label: label("zoom-to"),
  quick: true,
  undoable: false,
  selectionMenu: { group: "routes" },
  enabled: (ctx, args) =>
    (args === undefined ||
      (isRecord(args) && (args.ids === undefined || Array.isArray(args.ids)))) &&
    zoomRegion(ctx, args?.ids) !== null,
  execute(ctx, args) {
    const region = zoomRegion(ctx, args?.ids);
    if (region === null) throw new Error("Nothing to show");
    jumpTo(ctx.doc, ctx.services, region, null, { animate: true });
  },
});

/**
 * Starts editing the path on the canvas (the tool of path-tool.ts), or ends
 * it when it runs (docs/adr/0020). Not an undo step.
 */
const togglePathEditing = defineCommand<unknown, void>({
  name: "toggle-path-editing",
  label: label("edit-path"),
  quick: true,
  undoable: false,
  active: (ctx) => ctx.services.tools.current() === PATH_TOOL,
  execute(ctx) {
    const tools = ctx.services.tools;
    if (tools.current() === PATH_TOOL) {
      tools.pickDefault();
      return;
    }
    if (!tools.pick(PATH_TOOL)) throw new Error("The path tool is not offered");
  },
});

/** Turns "New frames become slides" on or off: a setting of the user's, not an undo step. */
const setNewFramesAsSlides = defineCommand<{ readonly on: boolean }, void>({
  name: "set-new-frames-as-slides",
  label: label("new-frames-as-slides"),
  quick: true,
  undoable: false,
  active: (ctx) => newFramesAsSlides(ctx),
  enabled: (_ctx, args) => isRecord(args) && typeof args.on === "boolean",
  execute(ctx, { on }) {
    ctx.services.settings.set(NEW_FRAMES_AS_SLIDES_SETTING, on);
  },
});

/**
 * With "New frames become slides" on, a frame the user makes (the frame
 * tool, "New frame here", a frame around the selection) is put last in the
 * path shown, a new path if there is none, in the frame's own undo step
 * (docs/adr/0020). A short message says so.
 */
const newFrameAsSlide = defineCommand<FollowUpArgs, AddedStop>({
  name: "new-frame-as-slide",
  label: label("new-frame-as-slide"),
  quick: true,
  follows: FRAME_COMMAND,
  enabled: (ctx, args) => {
    if (!newFramesAsSlides(ctx) || !isRecord(args)) return false;
    const frame = args.result;
    if (!isString(frame)) return false;
    const r = new Resolver(yLookup(ctx.doc));
    return r.get(frame)?.type === FRAME_TYPE && !r.isGone(frame);
  },
  execute(ctx, { result }) {
    const frame = result as ElementId;
    const shown = currentChoice(ctx.doc, readRoutes(ctx.doc)).route;
    const route = shown ?? addRoute(ctx.doc);
    const steps = routeSteps(readRoutes(ctx.doc), route);
    const last = steps[steps.length - 1]?.entry ?? null;
    const stop = addStop(ctx.doc, {
      view: elementView(new Resolver(yLookup(ctx.doc)), frame),
    });
    const entry = visit(ctx, route, stop, last);
    ctx.services.notices.show(label("new-frame-as-slide.done"));
    return { route, stop, entry };
  },
});

export interface VisitArgs extends PlaceArgs {
  readonly stop: StopId;
}

/** Adds a visit to a stop that exists: the stop is then shared by the routes that visit it. */
const addVisit = defineCommand<VisitArgs, AddedStop>({
  name: "add-visit",
  label: label("add-visit"),
  undoLabel: label("add-visit.step"),
  quick: true,
  enabled: (ctx, args) =>
    isRecord(args) &&
    placeArgsOk(ctx, args) &&
    isLiveStop(readRoutes(ctx.doc), args.stop),
  execute(ctx, args) {
    const { route, after } = place(ctx, args);
    return { route, stop: args.stop, entry: visit(ctx, route, args.stop, after) };
  },
});

export interface EntryArgs {
  readonly route: RouteId;
  readonly entry: RouteEntryId;
}

export interface MoveVisitArgs extends EntryArgs {
  /** The step it becomes, counted from 0 among the steps the route plays. */
  readonly index: number;
}

const moveVisit = defineCommand<MoveVisitArgs, void>({
  name: "move-visit",
  label: label("move-visit"),
  undoLabel: label("move-visit.step"),
  quick: true,
  enabled: (ctx, args) =>
    isRecord(args) &&
    Number.isInteger(args.index) &&
    (args.index as number) >= 0 &&
    isEntryOf(readRoutes(ctx.doc), args.route, args.entry),
  execute(ctx, { route, entry, index }) {
    const sr = readRoutes(ctx.doc);
    const steps = routeSteps(sr, route);
    const from = steps.findIndex((step) => step.entry === entry);
    // Past the end is the end: a move there from the end changes nothing.
    const to = Math.min(index, Math.max(0, steps.length - 1));
    if (from === to) return;
    moveRouteEntry(ctx.doc, route, entry, moveIndex(sr, route, entry, to));
  },
});

const removeVisit = defineCommand<EntryArgs, void>({
  name: "remove-visit",
  label: label("remove-visit"),
  undoLabel: label("remove-visit.step"),
  quick: true,
  enabled: (ctx, args) =>
    isRecord(args) && isEntryOf(readRoutes(ctx.doc), args.route, args.entry),
  execute(ctx, { route, entry }) {
    removeRouteEntry(ctx.doc, route, entry);
  },
});

export interface StopArgs {
  readonly stop: StopId;
}

const stopArgsOk = (ctx: CommandContext, args: unknown): boolean =>
  isRecord(args) && isLiveStop(readRoutes(ctx.doc), args.stop);

/**
 * A stop that exists, also one that is removed: a name or notes the user
 * typed while another user deleted the stop are still saved, and, as for
 * every edit made without knowing of a delete, the stop then stays
 * (docs/adr/0001, section 6.5). The panel offers nothing else for a removed stop.
 */
const stopRecordOk = (ctx: CommandContext, args: unknown): boolean =>
  isRecord(args) &&
  isString(args.stop) &&
  Object.hasOwn(readRoutes(ctx.doc).stops, args.stop);

/** True for the first half of a UTF-16 surrogate pair. */
const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
/** True for the second half of a UTF-16 surrogate pair. */
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/**
 * The part of `old` that differs from `text`: the lengths of their common
 * beginning and end, in UTF-16 code units (the units of a Y.Text), never
 * splitting a surrogate pair (an emoji): half a pair would be stored as U+FFFD.
 */
export function textChange(old: string, text: string): { start: number; end: number } {
  const max = Math.min(old.length, text.length);
  let start = 0;
  while (start < max && old.charCodeAt(start) === text.charCodeAt(start)) start++;
  if (start > 0 && isHigh(old.charCodeAt(start - 1))) start--;
  let end = 0;
  while (
    end < max - start &&
    old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)
  )
    end++;
  if (end > 0 && isLow(old.charCodeAt(old.length - end))) end--;
  return { start, end };
}

/**
 * Deletes a stop. It disappears from every route that visits it, until an
 * undo brings it back (docs/adr/0001, section 6.3). The warning when routes
 * use it is the panel's: the command does what it is told.
 */
const deleteStop = defineCommand<StopArgs, void>({
  name: "delete-stop",
  label: label("delete-stop"),
  undoLabel: label("delete-stop.step"),
  quick: true,
  enabled: stopArgsOk,
  execute(ctx, { stop }) {
    removeStop(ctx.doc, stop);
  },
});

export interface RenameStopArgs extends StopArgs {
  readonly name: string;
}

const renameStopCommand = defineCommand<RenameStopArgs, void>({
  name: "rename-stop",
  label: label("rename-stop"),
  undoLabel: label("rename-stop.step"),
  quick: true,
  enabled: (ctx, args) =>
    stopRecordOk(ctx, args) && isString((args as RenameStopArgs).name),
  execute(ctx, { stop, name }) {
    renameStop(ctx.doc, stop, name);
  },
});

export interface NotesArgs extends StopArgs {
  readonly text: string;
}

/**
 * Replaces the stop's notes with plain text, changing only the part that
 * differs, so formatting elsewhere and a concurrent edit elsewhere in the
 * notes are kept. Notes that hold embedded objects, which plain text cannot
 * show, are replaced whole.
 */
const setStopNotes = defineCommand<NotesArgs, void>({
  name: "set-stop-notes",
  label: label("set-stop-notes"),
  undoLabel: label("set-stop-notes.step"),
  quick: true,
  enabled: (ctx, args) => stopRecordOk(ctx, args) && isString((args as NotesArgs).text),
  execute(ctx, { stop, text }) {
    const notes = stopNotes(ctx.doc, stop);
    const plain = (notes.toDelta() as TextRun[]).every((run) => isString(run.insert));
    const old = plain ? notes.toString() : null;
    if (old === text) return;
    edit(ctx.doc, () => {
      if (old === null) {
        notes.delete(0, notes.length);
        notes.insert(0, text);
        return;
      }
      const { start, end } = textChange(old, text);
      if (old.length - start - end > 0) notes.delete(start, old.length - start - end);
      if (text.length - start - end > 0)
        notes.insert(start, text.slice(start, text.length - end));
    });
  },
});

export interface SpeedArgs extends StopArgs {
  /** How the camera comes into the stop (speed.ts). */
  readonly speed: StopSpeed;
}

/**
 * Sets how the camera comes into a stop: the route's default, a calm, normal
 * or fast flight, or a cross-fade (speed.ts). Stored in the stop's
 * `transition`; one undo step, and none when nothing changes.
 */
const setStopSpeed = defineCommand<SpeedArgs, void>({
  name: "set-stop-speed",
  label: label("set-stop-speed"),
  undoLabel: label("set-stop-speed.step"),
  quick: true,
  enabled: (ctx, args) =>
    stopRecordOk(ctx, args) && isStopSpeed((args as SpeedArgs).speed),
  execute(ctx, { stop, speed }) {
    const transition = transitionForSpeed(speed);
    const old = readRoutes(ctx.doc).stops[stop]!.transition;
    if (JSON.stringify(old) === JSON.stringify(transition)) return;
    edit(ctx.doc, () => setStopTransition(ctx.doc, stop, transition));
  },
});

/** Points the stop at the rectangle the camera shows now. */
const updateStopView = defineCommand<StopArgs, void>({
  name: "update-stop-view",
  label: label("update-stop-view"),
  undoLabel: label("update-stop-view.step"),
  quick: true,
  enabled: stopArgsOk,
  execute(ctx, { stop }) {
    setStopView(ctx.doc, stop, viewOfCamera(ctx.doc, ctx.services));
  },
});

/**
 * Gives one visit a stop of its own: a copy of the stop (view, name, notes,
 * what it shows and hides, transition, ext) takes the visit's place, so a
 * change made for this route no longer changes the others (docs/adr/0001,
 * section 6.3). The visit is pointed at the copy where it stands, so two users
 * doing this at once, or one doing it while another moves the visit, never
 * double it: one of the two writes wins (docs/adr/0013).
 */
const copyStopForRoute = defineCommand<EntryArgs, AddedStop>({
  name: "copy-stop-for-route",
  label: label("copy-stop-for-route"),
  undoLabel: label("copy-stop-for-route.step"),
  quick: true,
  enabled: (ctx, args) => {
    if (!isRecord(args)) return false;
    const sr = readRoutes(ctx.doc);
    if (!isEntryOf(sr, args.route, args.entry)) return false;
    const stop = sr.routes[args.route as RouteId]!.entries[args.entry as string]!.stop;
    return isLiveStop(sr, stop);
  },
  execute(ctx, { route, entry }) {
    const sr = readRoutes(ctx.doc);
    const old = sr.routes[route]!.entries[entry]!.stop;
    const source = sr.stops[old]!;
    const stop = addStop(ctx.doc, {
      view: source.view,
      name: source.name,
      notes: source.notes.delta,
      ext: source.ext,
    });
    for (const [element, change] of Object.entries(source.visibility))
      setVisibility(
        ctx.doc,
        stop,
        element,
        change.action,
        change.ext ? { ext: change.ext } : {},
      );
    for (const element of stopBuilds(source)) {
      const ext = source.builds[element]!.ext;
      setBuild(ctx.doc, stop, element, ext ? { ext } : {});
    }
    if (source.transition !== null) setStopTransition(ctx.doc, stop, source.transition);
    setRouteEntryStop(ctx.doc, route, entry, stop);
    choose(ctx.doc, { route, entry });
    return { route, stop, entry };
  },
});

export interface VisibilityArgs extends StopArgs {
  /** Elements to show or hide on arrival at the stop; default: the selection. */
  readonly ids?: readonly ElementId[];
  /** Null takes the change away. */
  readonly action: "show" | "hide" | null;
}

function visibilityIds(ctx: CommandContext, ids: unknown): ElementId[] {
  const list: unknown = ids ?? ctx.services.selection.get();
  if (!Array.isArray(list) || !list.every(isString)) return [];
  const r = new Resolver(yLookup(ctx.doc));
  return [...new Set(list)].filter((id) => r.get(id) !== undefined);
}

const setVisibilityCommand = defineCommand<VisibilityArgs, void>({
  name: "set-visibility",
  label: label("set-visibility"),
  undoLabel: label("set-visibility.step"),
  quick: true,
  enabled: (ctx, args) =>
    stopArgsOk(ctx, args) &&
    [null, "show", "hide"].includes((args as VisibilityArgs).action) &&
    visibilityIds(ctx, (args as VisibilityArgs).ids).length > 0,
  execute(ctx, { stop, ids, action }) {
    const elements = visibilityIds(ctx, ids);
    if (elements.length === 0) throw new Error("No elements");
    const current = readRoutes(ctx.doc).stops[stop]!.visibility;
    for (const element of elements) {
      const now = Object.hasOwn(current, element) ? current[element]!.action : null;
      if (now !== action) setVisibility(ctx.doc, stop, element, action);
    }
  },
});

// ---------------------------------------------------------------------------
// Elements shown one at a time (docs/adr/0024)
// ---------------------------------------------------------------------------

export interface OneAtATimeArgs {
  /**
   * The slide that shows them one at a time; default: the slide they are in
   * (`slideHolding`): the one that shows the least around them.
   */
  readonly stop?: StopId;
  /** The elements, in the order they are shown; default: the selection, in the order it was made. */
  readonly ids?: readonly ElementId[];
  /**
   * True: shown one at a time; false: shown with the slide again. Default:
   * true unless all of them are shown one at a time already.
   */
  readonly on?: boolean;
}

/** How well a slide holds a set of boxes: all inside what it shows, all touching it, or not. */
type Holding = "inside" | "touching" | null;

function holding(area: Rect, boxes: readonly Rect[]): Holding {
  const inside = (b: Rect): boolean =>
    b.x >= area.x &&
    b.y >= area.y &&
    b.x + b.w <= area.x + area.w &&
    b.y + b.h <= area.y + area.h;
  const touching = (b: Rect): boolean =>
    b.x <= area.x + area.w &&
    area.x <= b.x + b.w &&
    b.y <= area.y + area.h &&
    area.y <= b.y + b.h;
  if (boxes.every(inside)) return "inside";
  return boxes.every(touching) ? "touching" : null;
}

/**
 * The slide a set of elements is in, of the path shown: the slide that shows
 * the least of the canvas (its area in the screen format) among those that
 * hold all of them, and failing that among those that touch all of them.
 * Where several show as much, the chosen slide, else the first in the path.
 * A slide that follows one of the elements is not it: an element is not
 * shown by itself on the slide that is the element. Null when no slide of
 * the path shows them.
 */
export function slideHolding(
  ctx: CommandContext,
  sr: StopsAndRoutes,
  elements: readonly ElementId[],
): StopId | null {
  const choice = currentChoice(ctx.doc, sr);
  if (choice.route === null || elements.length === 0) return null;
  const r = freshResolver(ctx);
  const boxes: Rect[] = [];
  for (const id of elements) {
    const box = r.bounds(id);
    if (box === null) return null;
    boxes.push(box);
  }
  const aspect = aspectOf(screenFormatOf(ctx.doc));
  const steps = routeSteps(sr, choice.route);
  const chosen = steps.find((step) => step.entry === choice.entry)?.stop;
  let best: { stop: StopId; how: Holding; size: number } | null = null;
  for (const { stop } of steps) {
    const view = sr.stops[stop]!.view;
    if (view.kind === "element" && elements.includes(view.element)) continue;
    const region = regionOf(ctx.doc, sr, stop, r);
    if (region === null) continue;
    const area = fitToAspect(regionToWorld(r, region), aspect);
    const how = holding(area, boxes);
    if (how === null) continue;
    const size = area.w * area.h;
    const better =
      best === null ||
      (how === "inside" && best.how !== "inside") ||
      (how === best.how && (size < best.size || (size === best.size && stop === chosen)));
    if (better) best = { stop, how, size };
  }
  return best?.stop ?? null;
}

/** The slide and the elements a command about showing one at a time is for; null when there are none. */
function oneAtATime(
  ctx: CommandContext,
  args: unknown,
): { stop: StopId; elements: ElementId[]; builds: ElementId[] } | null {
  if (args !== undefined && !isRecord(args)) return null;
  const given = args as OneAtATimeArgs | undefined;
  if (given?.ids !== undefined && !Array.isArray(given.ids)) return null;
  if (given?.on !== undefined && typeof given.on !== "boolean") return null;
  const elements = elementsOf(ctx, given?.ids);
  if (elements.length === 0) return null;
  const sr = readRoutes(ctx.doc);
  let stop: StopId | null;
  if (given?.stop !== undefined) stop = isLiveStop(sr, given.stop) ? given.stop : null;
  else stop = slideShowing(ctx, sr, elements) ?? slideHolding(ctx, sr, elements);
  if (stop === null) return null;
  return { stop, elements, builds: stopBuilds(sr.stops[stop]!) };
}

/**
 * The first slide of the path shown that shows all of these elements one at
 * a time already: the slide the command is for then, so that it takes them
 * out where they are, whichever slide shows the least around them.
 */
function slideShowing(
  ctx: CommandContext,
  sr: StopsAndRoutes,
  elements: readonly ElementId[],
): StopId | null {
  const route = currentChoice(ctx.doc, sr).route;
  if (route === null) return null;
  for (const { stop } of routeSteps(sr, route)) {
    const builds = sr.stops[stop]!.builds;
    if (elements.every((id) => Object.hasOwn(builds, id))) return stop;
  }
  return null;
}

/**
 * Shows the selected elements one at a time at the slide they are in: each
 * press of "next" in a presentation shows one more, in the order they were
 * selected, before the path goes on (docs/adr/0024). They are put after
 * those the slide shows one at a time already. Run on elements that a slide
 * of the path all shows one at a time, it shows them with that slide again.
 * One undo step.
 */
const showOneAtATime = defineCommand<OneAtATimeArgs | undefined, StopId>({
  name: "show-one-at-a-time",
  label: label("show-one-at-a-time"),
  undoLabel: label("show-one-at-a-time.step"),
  description: label("show-one-at-a-time.description"),
  quick: true,
  icon: "one-at-a-time",
  selectionToolbar: { label: label("show-one-at-a-time") },
  selectionMenu: { group: "routes" },
  enabled: (ctx, args) => oneAtATime(ctx, args) !== null,
  active: (ctx) => {
    const found = oneAtATime(ctx, undefined);
    return found !== null && found.elements.every((id) => found.builds.includes(id));
  },
  execute(ctx, args) {
    const found = oneAtATime(ctx, args);
    if (found === null) throw new Error("No slide shows these elements");
    const { stop, elements, builds } = found;
    const on = args?.on ?? !elements.every((id) => builds.includes(id));
    for (const element of elements) {
      if (on && !builds.includes(element)) setBuild(ctx.doc, stop, element);
      else if (!on && builds.includes(element)) removeBuild(ctx.doc, stop, element);
    }
    // The slide is the chosen one from now on, so that the path panel shows
    // where the elements went.
    const sr = readRoutes(ctx.doc);
    const choice = currentChoice(ctx.doc, sr);
    const entry =
      choice.route === null
        ? undefined
        : routeSteps(sr, choice.route).find((step) => step.stop === stop)?.entry;
    if (choice.route !== null && entry !== undefined)
      choose(ctx.doc, { route: choice.route, entry });
    return stop;
  },
});

export interface BuildArgs extends StopArgs {
  /** An element the slide shows by itself. */
  readonly element: ElementId;
}

export interface MoveBuildArgs extends BuildArgs {
  /** The place it gets, counted from 0 among the elements the slide's list shows. */
  readonly index: number;
}

/**
 * The elements a slide shows one at a time as its list shows them: those
 * that are there to show (an element that is deleted falls out of the list,
 * and comes back with an undo).
 */
export function listedBuilds(
  doc: CommandContext["doc"],
  sr: StopsAndRoutes,
  stop: StopId,
) {
  const record = Object.hasOwn(sr.stops, stop) ? sr.stops[stop] : undefined;
  if (record === undefined) return [];
  const r = new Resolver(yLookup(doc));
  return stopBuilds(record).filter((id) => r.get(id) !== undefined && !r.isGone(id));
}

function buildArgsOk(ctx: CommandContext, args: unknown): boolean {
  if (!stopArgsOk(ctx, args) || !isString((args as BuildArgs).element)) return false;
  const { stop, element } = args as BuildArgs;
  return Object.hasOwn(readRoutes(ctx.doc).stops[stop]!.builds, element);
}

/** Gives one of the elements a slide shows one at a time another place in that order. One undo step, none where it stays. */
const moveBuild = defineCommand<MoveBuildArgs, void>({
  name: "move-build",
  label: label("move-build"),
  undoLabel: label("move-build.step"),
  quick: true,
  enabled: (ctx, args) =>
    buildArgsOk(ctx, args) &&
    Number.isInteger((args as MoveBuildArgs).index) &&
    (args as MoveBuildArgs).index >= 0,
  execute(ctx, { stop, element, index }) {
    const sr = readRoutes(ctx.doc);
    const all = stopBuilds(sr.stops[stop]!);
    const listed = listedBuilds(ctx.doc, sr, stop);
    const from = listed.indexOf(element);
    const to = Math.min(index, Math.max(0, listed.length - 1));
    if (from === to) return;
    // Among all the slide's builds, also those whose element is gone: before
    // the one that is at that place now among the others.
    const others = all.filter((id) => id !== element);
    const shown = listed.filter((id) => id !== element);
    const at = to >= shown.length ? others.length : others.indexOf(shown[to]!);
    setBuild(ctx.doc, stop, element, { index: at });
  },
});

/** The element is shown with the slide again, not by itself. One undo step. */
const removeBuildCommand = defineCommand<BuildArgs, void>({
  name: "remove-build",
  label: label("remove-build"),
  undoLabel: label("remove-build.step"),
  quick: true,
  enabled: buildArgsOk,
  execute(ctx, { stop, element }) {
    removeBuild(ctx.doc, stop, element);
  },
});

// ---------------------------------------------------------------------------
// The camera and the panel
// ---------------------------------------------------------------------------

export interface GoToArgs extends StopArgs {
  /** Along the stop's transition (default), or at once. */
  readonly animate?: boolean;
  /** For tests: animation frames, clock and comfort settings. */
  readonly environment?: JumpEnvironment;
}

/** Moves the camera to show a stop. Not an undo step: the camera is not document content. */
const goToStop = defineCommand<GoToArgs, void>({
  name: "go-to-stop",
  label: label("go-to-stop"),
  quick: true,
  undoable: false,
  enabled: (ctx, args) => {
    if (!stopArgsOk(ctx, args)) return false;
    return regionOf(ctx.doc, readRoutes(ctx.doc), (args as GoToArgs).stop) !== null;
  },
  execute(ctx, { stop, animate, environment }) {
    const sr = readRoutes(ctx.doc);
    const region = regionOf(ctx.doc, sr, stop);
    if (region === null) throw new Error("The stop shows nothing");
    jumpTo(ctx.doc, ctx.services, region, sr.stops[stop]!.transition, {
      animate: animate ?? true,
      ...(environment ? { environment } : {}),
    });
  },
});

export interface PresentArgs {
  /** The route to play; default the route shown. */
  readonly route?: RouteId | null;
  /** The step to start at (0 is the first); default the first. */
  readonly step?: number;
}

function presentArgsOk(ctx: CommandContext, args: unknown): boolean {
  if (args === undefined || args === null) return true;
  if (!isRecord(args)) return false;
  const { route, step } = args;
  if (route !== undefined && route !== null && !isLiveRoute(readRoutes(ctx.doc), route))
    return false;
  return step === undefined || (typeof step === "number" && Number.isInteger(step));
}

/** Starts presenting through the editor's service; a command that could not start says so. */
function present(
  ctx: CommandContext,
  route: RouteId | null,
  step: number,
  notes = false,
): void {
  const started = ctx.services.presentation.start({
    route,
    step,
    ...(notes ? { notes } : {}),
  });
  if (!started) throw new Error("The presentation did not start");
}

/**
 * Presents the document: the route shown (or the given one), from its first
 * stop (or the given step). Not an undo step. A document without stops is
 * presented too, with the camera free (docs/adr/0015).
 */
const presentCommand = defineCommand<PresentArgs | undefined, void>({
  name: "present",
  label: label("present"),
  // F5, as in other presentation programs. Not Alt with a letter (E10).
  shortcuts: ["F5"],
  quick: true,
  toolbar: PRESENT_GROUP,
  icon: "present",
  undoable: false,
  enabled: (ctx, args) => presentArgsOk(ctx, args) && !ctx.services.presentation.active(),
  execute(ctx, args) {
    const route = args?.route ?? currentChoice(ctx.doc, readRoutes(ctx.doc)).route;
    present(ctx, route, args?.step ?? 0);
  },
});

/**
 * The chosen step as the player counts the steps of a route: it skips stops
 * that show nothing (their frame is missing entirely, docs/adr/0001 section
 * 6.2), so the step is the number of played steps before the chosen one. A
 * chosen step that is skipped starts at the next one; none chosen, the first.
 */
function playedStep(
  ctx: CommandContext,
  sr: StopsAndRoutes,
  route: RouteId | null,
  entry: RouteEntryId | null,
): number {
  if (route === null || entry === null) return 0;
  const steps = routeSteps(sr, route);
  const at = steps.findIndex((s) => s.entry === entry);
  if (at < 0) return 0;
  const resolver = new Resolver(yLookup(ctx.doc));
  let played = 0;
  for (const step of steps.slice(0, at))
    if (
      Object.hasOwn(sr.stops, step.stop) &&
      stopRegion(sr, resolver, step.stop) !== null
    )
      played++;
  return played;
}

/** Presents the route shown from the chosen step (from the start when none is chosen). */
const presentFromHere = defineCommand<unknown, void>({
  name: "present-from-here",
  label: label("present-from-here"),
  shortcuts: ["Shift+F5"],
  quick: true,
  toolbar: PRESENT_GROUP,
  undoable: false,
  enabled: (ctx) => !ctx.services.presentation.active(),
  execute(ctx) {
    const sr = readRoutes(ctx.doc);
    const choice = currentChoice(ctx.doc, sr);
    present(ctx, choice.route, playedStep(ctx, sr, choice.route, choice.entry));
  },
});

/**
 * Presents the route shown from its first slide with the notes window: the
 * window is opened first and full screen asked for after it, since a new
 * window takes the browser out of full screen (docs/adr/0015).
 */
const presentWithNotes = defineCommand<unknown, void>({
  name: "present-with-notes",
  label: label("present-with-notes"),
  quick: true,
  toolbar: PRESENT_GROUP,
  undoable: false,
  enabled: (ctx) => !ctx.services.presentation.active(),
  execute(ctx) {
    const route = currentChoice(ctx.doc, readRoutes(ctx.doc)).route;
    present(ctx, route, 0, true);
  },
});

export interface ScreenFormatArgs {
  readonly format: ScreenFormat;
}

/**
 * Sets the presentation's screen format (format.ts), the shape of the
 * thumbnails. One undo step, and none when it is the format already.
 */
const setScreenFormat = defineCommand<ScreenFormatArgs, void>({
  name: "set-screen-format",
  label: label("set-screen-format"),
  undoLabel: label("set-screen-format.step"),
  quick: true,
  enabled: (_ctx, args) => isRecord(args) && isScreenFormat(args.format),
  execute(ctx, { format }) {
    if (!isScreenFormat(format)) throw new Error("Not a screen format");
    if (screenFormatOf(ctx.doc) === format) return;
    setSetting(ctx.doc, SCREEN_FORMAT_SETTING, format);
  },
});

const toggleTextSizes = defineCommand<unknown, void>({
  name: "toggle-text-sizes",
  label: label("toggle-text-sizes"),
  undoable: false,
  active: (ctx) => ctx.services.panels.isOpen(TEXT_SIZES_PANEL),
  execute(ctx) {
    const panels = ctx.services.panels;
    if (panels.isOpen(TEXT_SIZES_PANEL)) panels.close(TEXT_SIZES_PANEL);
    else panels.open(TEXT_SIZES_PANEL);
  },
});

/** The sizes of the texts of a route (the one shown, without `route`) now. */
export function routeTextSizes(ctx: CommandContext, route?: unknown): TextSizes {
  const sr = readRoutes(ctx.doc);
  const chosen = isLiveRoute(sr, route) ? route : currentChoice(ctx.doc, sr).route;
  return textSizes(
    ctx.doc,
    sr,
    chosen,
    aspectOf(screenFormatOf(ctx.doc)),
    new Resolver(yLookup(ctx.doc)),
  );
}

/** The changes "Make equal" makes to a route's texts now, those it can write. */
function equalizeChanges(
  ctx: CommandContext,
  args: unknown,
): { id: ElementId; data: { fontSize: number } | { scale: number } }[] {
  const route = isRecord(args) ? args.route : undefined;
  const settings = documentSettings(ctx);
  const out: { id: ElementId; data: { fontSize: number } | { scale: number } }[] = [];
  for (const change of equalizing(routeTextSizes(ctx, route)).changes) {
    if (!ctx.extensions.capabilities(elementFacts(ctx, change.id)).editContent) continue;
    const model = readText(readData(ctx, change.id), () => {}, settings);
    const data = scaledTextData(model, change.factor);
    if (data !== null) out.push({ id: change.id, data });
  }
  return out;
}

export interface EqualizeArgs {
  /** Without it, the route shown. */
  readonly route?: RouteId;
}

/**
 * "Make equal" (docs/adr/0061): every text of the route whose style is seen
 * at another size than the style's usual size gets it, where it is seen
 * largest; its own size where it sets one, else its scale. One undo step.
 */
const equalizeTextSizes = defineCommand<EqualizeArgs | undefined, number>({
  name: "equalize-text-sizes",
  label: label("equalize-text-sizes"),
  undoLabel: label("equalize-text-sizes.step"),
  description: label("equalize-text-sizes.description"),
  enabled: (ctx, args) =>
    (args === undefined || (isRecord(args) && optionalString(args.route))) &&
    equalizeChanges(ctx, args).length > 0,
  execute(ctx, args) {
    const changes = equalizeChanges(ctx, args);
    for (const { id, data } of changes) {
      updateElementData(ctx, id, data);
      fitElementSize(ctx, id);
    }
    return changes.length;
  },
});

const togglePanel = defineCommand<unknown, void>({
  name: "toggle-panel",
  label: label("toggle-panel"),
  // Shift and R ("rute", "route"): a plain letter picks a tool, and Alt with a
  // letter opens the browser's menus in Firefox, depending on its language.
  shortcuts: ["Shift+R"],
  quick: true,
  undoable: false,
  icon: "route",
  active: (ctx) => ctx.services.panels.isOpen(ROUTES_PANEL),
  execute(ctx) {
    const panels = ctx.services.panels;
    if (panels.isOpen(ROUTES_PANEL)) panels.close(ROUTES_PANEL);
    else panels.open(ROUTES_PANEL);
  },
});

export const routesCommands = [
  togglePanel,
  addRouteCommand,
  renameRouteCommand,
  deleteRouteCommand,
  addStopFromView,
  addStopsFromElements,
  addOverview,
  pointStopAt,
  setStopArea,
  zoomTo,
  togglePathEditing,
  setNewFramesAsSlides,
  newFrameAsSlide,
  addVisit,
  moveVisit,
  removeVisit,
  deleteStop,
  renameStopCommand,
  setStopNotes,
  setStopSpeed,
  updateStopView,
  copyStopForRoute,
  setVisibilityCommand,
  showOneAtATime,
  moveBuild,
  removeBuildCommand,
  goToStop,
  presentCommand,
  presentFromHere,
  presentWithNotes,
  setScreenFormat,
  toggleTextSizes,
  equalizeTextSizes,
];

/** The commands by id, so the panel can ask whether one would run (as a menu greys out entries). */
export const ROUTES_COMMANDS: ReadonlyMap<string, (typeof routesCommands)[number]> =
  new Map(
    routesCommands.map((command) => [`${ROUTES_EXTENSION}/${command.name}`, command]),
  );

/** Whether a command of this extension would run now with these arguments. */
export function routesCommandEnabled(
  ctx: CommandContext,
  id: string,
  args?: unknown,
): boolean {
  const command = ROUTES_COMMANDS.get(id);
  if (command === undefined) return false;
  try {
    return (
      (command.enabled as ((c: CommandContext, a: unknown) => boolean) | undefined)?.(
        ctx,
        args,
      ) ?? true
    );
  } catch {
    return false;
  }
}
