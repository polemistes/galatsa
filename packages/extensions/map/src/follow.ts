// SPDX-License-Identifier: GPL-3.0-or-later

// What lies on a map follows the world (docs/adr/0082-places-and-pins.md): two
// pieces of work after every command, in its undo step.
//
// `keepPinned` runs first, before the ends of lines are put on what they are
// fastened to (docs/adr/0063): what the command did not itself move on a map
// belongs where its pin says, whatever was done to the map, to its frame, or by
// another user. So a map that shows another part of the world writes the places of
// what lies on it and never the pins, and what another user moved meanwhile is not
// lost: the pin says where it was moved to.
//
// `writePins` runs last: what is new on a map, was moved on it, or has no pin,
// is pinned where it is now; what no longer lies on a map loses its pin.

import type { ElementId, Point } from "@galatsa/core";
import {
  edit,
  moveElement,
  resizeElement,
  roots,
  rotateElement,
  setExt,
} from "@galatsa/core/ydoc";
import {
  updateElementData,
  type AfterCommand,
  type CommandContext,
  type ElementPreview,
  type ElementsThen,
} from "@galatsa/extension-api/editing";
import * as Y from "yjs";
import type { MapView } from "./model.ts";
import { MAP_TYPE } from "./model.ts";
import {
  anchorOf,
  elementsNow,
  followPins,
  heldBy,
  itemsOn,
  liesOn,
  mapFrameAround,
  mapFrameOf,
  mapIn,
  middleIn,
  onMap,
  pinAt,
  pinOn,
  type Followed,
  type MapInFrame,
  type OnMap,
} from "./on-map.ts";
import { PIN_SLOT, planeOf, writePin, type MapPlane, type Pin } from "./pin.ts";

// ---------------------------------------------------------------------------
// Which maps
// ---------------------------------------------------------------------------

/**
 * Documents changed by another user, or by an undo, since their maps were last
 * looked over: what lies on any of them may be elsewhere than its pin says, and
 * the next command, whatever it is, puts it right.
 */
const unchecked = new WeakMap<Y.Doc, { isDue: boolean }>();

function checksOf(doc: Y.Doc): { isDue: boolean } {
  let checks = unchecked.get(doc);
  if (checks === undefined) {
    // One that was opened a moment ago may have been saved so.
    unchecked.set(doc, (checks = { isDue: true }));
    const due = checks;
    doc.on("afterTransaction", (change: Y.Transaction) => {
      if (change.changed.size === 0) return;
      if (!change.local || change.origin instanceof Y.UndoManager) due.isDue = true;
    });
  }
  return checks;
}

/** What a command did something to, and what is in it. */
function within(
  { resolver: r }: ElementsThen,
  touched: Iterable<ElementId>,
): Set<ElementId> {
  const out = new Set<ElementId>();
  for (const id of touched) {
    const type = r.get(id)?.type;
    if (type === undefined) continue;
    out.add(id);
    // Without its map, a frame is a frame like others.
    const inside = type === MAP_TYPE ? r.parentOf(id) : r.isContainer(id) ? id : null;
    if (inside !== null) for (const found of r.descendants(inside)) out.add(found);
  }
  return out;
}

/** Whether an element refers to one of `ids`: a line that is fastened to it. */
function refersTo(doc: Y.Doc, id: ElementId, ids: ReadonlySet<ElementId>): boolean {
  const refs: unknown = roots(doc).elements.get(id)?.get("refs");
  if (!(refs instanceof Y.Map) || refs.size === 0) return false;
  return [...refs.keys()].some((ref) => ids.has(ref));
}

/** The frames whose maps a command may have done something to. */
function framesTouched(
  { doc }: CommandContext,
  state: ElementsThen,
  touched: Iterable<ElementId>,
): Set<ElementId> {
  const { resolver: r } = state;
  const frames = new Set<ElementId>();
  const seen = new Set<ElementId | null>();
  const add = (frame: ElementId | null): void => {
    if (frame !== null && mapIn(state, frame) !== null) frames.add(frame);
  };
  for (const id of touched) {
    if (r.get(id) === undefined) continue;
    if (r.isContainer(id)) add(id);
    const parent = r.parentOf(id);
    if (seen.has(parent)) continue;
    seen.add(parent);
    add(parent);
    add(mapFrameAround(state, id));
  }
  if (checksOf(doc).isDue)
    for (const [id, element] of roots(doc).elements)
      if (element.get("type") === MAP_TYPE) add(r.parentOf(id));
  return frames;
}

// ---------------------------------------------------------------------------
// What a command moved
// ---------------------------------------------------------------------------

/** Whether two views lay the globe out on the same plane, whatever part of it they show. */
function samePlane(a: MapView, b: MapView): boolean {
  const flat = ({ projection, center, turn, parallels }: MapView): string =>
    JSON.stringify([projection, center, turn, parallels]);
  return flat(a) === flat(b);
}

/** A point of a frame as one of the plane its map's globe is laid out on, in radii. */
function onPlane({ view, box }: MapInFrame, { x, y }: Point): Point {
  const scale = view.width / box.w;
  return {
    x: view.offset[0] + (x - box.x - box.w / 2) * scale,
    y: view.offset[1] + (y - box.y - box.h / 2) * scale,
  };
}

/** The points that say where an element is. */
function spotsOf(item: OnMap): Point[] {
  const { points } = item;
  if (points === null) return [anchorOf(item, item.isTop ? "top" : "middle")];
  return points.runs.flatMap((run) =>
    run.flatMap((point) => [
      point,
      ...(point.in === undefined ? [] : [point.in]),
      ...(point.out === undefined ? [] : [point.out]),
    ]),
  );
}

function sameSpots(a: readonly Point[], b: readonly Point[], size: number): boolean {
  const same = (p: number, q: number): boolean =>
    Math.abs(p - q) <= 1e-9 * size + 1e-12 * Math.max(Math.abs(p), Math.abs(q));
  return (
    a.length === b.length &&
    a.every(({ x, y }, i) => same(x, b[i]!.x) && same(y, b[i]!.y))
  );
}

/**
 * Whether points are where they were on a map: at the same place in its frame, or
 * at the same place on the globe's plane, as when a side of the frame was dragged
 * or all of it scaled.
 */
function areStill(
  was: MapInFrame,
  now: MapInFrame,
  from: readonly Point[],
  to: readonly Point[],
): boolean {
  if (sameSpots(from, to, now.box.w)) return true;
  return (
    samePlane(was.view, now.view) &&
    sameSpots(
      from.map((spot) => onPlane(was, spot)),
      to.map((spot) => onPlane(now, spot)),
      now.view.width,
    )
  );
}

/**
 * Whether an element has another size beside the map it lies on. A town does not
 * move because its symbol is made larger, by a handle at a corner, by a number, or
 * with others that are selected: it grows about its middle.
 */
function isResized(
  was: MapInFrame,
  now: MapInFrame,
  before: OnMap,
  after: OnMap,
): boolean {
  const differs = (a: number, b: number): boolean =>
    Math.abs(a / was.box.w - b / now.box.w) > 1e-9 * (b / now.box.w);
  return differs(before.place.w, after.place.w) || differs(before.place.h, after.place.h);
}

/** One map with what lies on it, before and after a command. */
class Looked {
  readonly map: MapInFrame;
  /** The map its frame showed before; null where it had none, as when all of it was copied. */
  readonly was: MapInFrame | null;
  readonly #ctx: CommandContext;
  readonly #now: ElementsThen;
  readonly #before: ElementsThen;
  readonly #touched: ReadonlySet<ElementId>;

  constructor(
    ctx: CommandContext,
    now: ElementsThen,
    before: ElementsThen,
    touched: ReadonlySet<ElementId>,
    map: MapInFrame,
  ) {
    this.#ctx = ctx;
    this.#now = now;
    this.#before = before;
    this.#touched = touched;
    this.map = map;
    this.was = mapIn(before, map.frame);
  }

  /** The map shows something else, or its frame has another size. */
  get isChanged(): boolean {
    const { map, was } = this;
    if (was === null) return false;
    const { x, y, w, h } = map.box;
    const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * w;
    return !(
      samePlane(map.view, was.view) &&
      map.view.width === was.view.width &&
      map.view.offset.every((n, i) => n === was.view.offset[i]) &&
      same(x, was.box.x) &&
      same(y, was.box.y) &&
      same(w, was.box.w) &&
      same(h, was.box.h)
    );
  }

  /** The element as it lay on the map before; null where it did not. */
  before(id: ElementId): OnMap | null {
    const { frame } = this.map;
    return this.was === null || mapFrameOf(this.#before, id) !== frame
      ? null
      : onMap(this.#ctx, this.#before, id, frame);
  }

  /** Whether the command left an element where it was on the map. */
  isStill(item: OnMap): boolean {
    const { was, map } = this;
    // It came with the map: a copy.
    if (was === null) return true;
    if (!this.#isTouched(item.id)) return true;
    const before = this.before(item.id);
    if (before === null) return false;
    return (
      (item.isPlace && isResized(was, map, before, item)) ||
      areStill(was, map, spotsOf(before), spotsOf(item))
    );
  }

  /**
   * Whether the command moved an element on the map, or fastened a line in it
   * otherwise: `byCommand` is what it did something to.
   */
  isMoved(id: ElementId, byCommand: ReadonlySet<ElementId>): boolean {
    const { was, map } = this;
    if (was === null || !isWithinAny(this.#now, id, byCommand, map.frame)) return false;
    const [from, to] = [this.#before, this.#now].map((state) =>
      middleIn(state, id, map.frame),
    );
    if (!from || !to || !areStill(was, map, [from], [to])) return true;
    const [before, now] = [this.before(id), onMap(this.#ctx, this.#now, id, map.frame)];
    if (before === null || now === null) return false;
    const ends = ({ points }: OnMap): string => JSON.stringify(points?.fastenedTo);
    return (
      ends(before) !== ends(now) || !areStill(was, map, spotsOf(before), spotsOf(now))
    );
  }

  #isTouched(id: ElementId): boolean {
    return isWithinAny(this.#now, id, this.#touched, this.map.frame);
  }
}

/** Whether an element, or something it is in below `frame`, is one of `ids`. */
function isWithinAny(
  { resolver: r }: ElementsThen,
  id: ElementId,
  ids: ReadonlySet<ElementId>,
  frame: ElementId,
): boolean {
  for (let at: ElementId | null = id; at !== null && at !== frame; at = r.parentOf(at))
    if (ids.has(at)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// The work
// ---------------------------------------------------------------------------

/** Writes where an element belongs; one that cannot be written so is left where it is. */
function write(ctx: CommandContext, id: ElementId, to: Followed): void {
  const { doc } = ctx;
  if (to.data !== null && Object.keys(to.data).length > 0)
    try {
      updateElementData(ctx, id, to.data);
    } catch {
      return;
    }
  const element = roots(doc).elements.get(id)!;
  const size = element.get("size") as { w: number; h: number };
  if (size.w !== to.w || size.h !== to.h) resizeElement(doc, id, to.w, to.h);
  if ((element.get("rot") ?? 0) !== to.rot) rotateElement(doc, id, to.rot);
  moveElement(doc, id, to.x, to.y);
}

const writePinOf = (ctx: CommandContext, id: ElementId, pin: Pin): void =>
  setExt(ctx.doc, id, PIN_SLOT, writePin(pin));

/**
 * The pin of an element where it is, for `pinAt`. An end that is fastened to
 * something `isMoved` says no to keeps the pin it has.
 */
function pinned(
  state: ElementsThen,
  item: OnMap,
  { box, frame }: MapInFrame,
  plane: MapPlane,
  old: Pin | null,
  isMoved: (id: ElementId) => boolean = () => true,
): Pin {
  return pinAt(item, plane, box, old, heldBy(state, item), (id) =>
    old === null || isMoved(id) ? middleIn(state, id, frame) : null,
  );
}

/**
 * An end whose element was deleted stays where it is (docs/adr/0063), and is not
 * drawn to the middle of what is gone: its pin as if it had been written there.
 */
function withLooseEnds(state: ElementsThen, item: OnMap, pin: Pin, plane: MapPlane): Pin {
  const { points } = item;
  if (!("runs" in pin) || points?.fastenedTo === undefined) return pin;
  const held = heldBy(state, item);
  const isLoose = points.fastenedTo.map((id, end) => id !== null && held[end] === null);
  if (!isLoose.includes(true)) return pin;
  const runs = pin.runs.map((run) => [...run]);
  for (const end of [0, 1] as const) {
    if (!isLoose[end]) continue;
    const run = runs.at(end === 0 ? 0 : -1)!;
    const now = points.runs.at(end === 0 ? 0 : -1)!.at(end === 0 ? 0 : -1)!;
    const at = plane.toGeo(now);
    const i = end === 0 ? 0 : run.length - 1;
    if (at !== null) run[i] = { ...run[i], at };
  }
  return { form: pin.form, runs };
}

/**
 * What was put where its pin says after a command, by the elements before it:
 * its pin need not be looked at again.
 */
const settled = new WeakMap<ElementsThen, Set<ElementId>>();

/**
 * What to look at on a map after a command: all of it where the map shows
 * something else, or where it is not known that all stands where it should;
 * else only what the command did something to.
 */
function toLookAt(
  ctx: CommandContext,
  now: ElementsThen,
  looked: Looked,
  touched: ReadonlySet<ElementId>,
): ElementId[] {
  const { frame } = looked.map;
  if (looked.isChanged || looked.was === null || checksOf(ctx.doc).isDue)
    return liesOn(now, frame);
  const { resolver: r } = now;
  const depth = (id: ElementId): number => {
    let steps = 0;
    for (let at = r.parentOf(id); at !== null; at = r.parentOf(at)) steps++;
    return steps;
  };
  // Each frame before what is in it.
  return [...within(now, touched)]
    .filter((id) => r.get(id)?.size !== undefined && mapFrameOf(now, id) === frame)
    .map((id) => [id, depth(id)] as const)
    .sort(([, a], [, b]) => a - b)
    .map(([id]) => id);
}

export const keepPinned: AfterCommand = {
  name: "keep-pinned",
  stage: "first",
  run(ctx, moved, edited, { before }) {
    const now = elementsNow(ctx);
    const touched = new Set([...moved, ...edited]);
    const done = new Set<ElementId>();
    settled.set(before, done);
    for (const frame of framesTouched(ctx, now, touched)) {
      const map = mapIn(now, frame)!;
      const plane = planeOf(map);
      if (plane === null) continue;
      const looked = new Looked(ctx, now, before, touched, map);
      const { was, isChanged } = looked;
      const from = isChanged && was !== null ? planeOf(was) : null;
      const fresh = new Map<ElementId, Pin>();
      const pinOf = (item: OnMap): Pin | null => {
        if (!looked.isStill(item)) return null;
        const pin = pinOn(now, item.id);
        if (pin !== null) return isChanged ? pin : withLooseEnds(now, item, pin, plane);
        // Never pinned, and the map shows something else now: where it was before.
        if (from === null) return null;
        const old = looked.before(item.id);
        if (old === null) return null;
        const made = pinned(before, old, was!, from, null);
        fresh.set(item.id, made);
        return made;
      };
      const items = itemsOn(ctx, now, toLookAt(ctx, now, looked, touched), frame);
      const to = followPins(now, map, plane, items, pinOf, done);
      if (to.size === 0 && fresh.size === 0) continue;
      edit(ctx.doc, () => {
        for (const [id, pin] of fresh) writePinOf(ctx, id, pin);
        for (const [id, place] of to) write(ctx, id, place);
      });
    }
  },
};

export const writePins: AfterCommand = {
  name: "write-pins",
  stage: "last",
  run(ctx, moved, edited, command) {
    const { doc } = ctx;
    const now = elementsNow(ctx);
    const { before } = command;
    const byCommand = new Set([...command.moved, ...command.edited]);
    const touched = new Set([...moved, ...edited]);
    // What was fastened to something that was deleted is pinned where it stands.
    const gone = new Set([...byCommand].filter((id) => now.resolver.isGone(id)));
    if (gone.size > 0)
      for (const id of now.resolver.ids()) if (refersTo(doc, id, gone)) touched.add(id);
    const done = settled.get(before);
    const pins = new Map<ElementId, Pin | null>();
    for (const frame of framesTouched(ctx, now, touched)) {
      const map = mapIn(now, frame)!;
      const plane = planeOf(map);
      if (plane === null) continue;
      const looked = new Looked(ctx, now, before, touched, map);
      const isMoved = (id: ElementId): boolean => looked.isMoved(id, byCommand);
      for (const id of toLookAt(ctx, now, looked, touched)) {
        if (done?.has(id) === true) continue;
        const old = pinOn(now, id);
        if (old?.form === "off") continue;
        const item = onMap(ctx, now, id, frame);
        if (item === null) continue;
        // One off the Earth stays there, whatever the map comes to show under it.
        if (old?.form === "away" && looked.isStill(item)) continue;
        const known = old?.form === "away" ? null : old;
        const pin = pinned(
          now,
          item,
          map,
          plane,
          known,
          isMoved(id) ? undefined : isMoved,
        );
        if (old === null || JSON.stringify(pin) !== JSON.stringify(old))
          pins.set(id, pin);
      }
    }
    // What has a pin and lies on no map any more.
    for (const id of within(now, touched))
      if (now.ext(id, PIN_SLOT) !== null && !now.resolver.isGone(id))
        if (mapFrameOf(now, id) === null) pins.set(id, null);
    checksOf(doc).isDue = false;
    if (pins.size === 0) return;
    edit(doc, () => {
      for (const [id, pin] of pins)
        if (pin === null) setExt(doc, id, PIN_SLOT, null);
        else writePinOf(ctx, id, pin);
    });
    settle(ctx, pins);
  },
};

/**
 * Close to a pole the numbers of a place are too coarse for a map of a few
 * kilometres: an element is then moved by the little it takes to be just where its
 * new pin says.
 */
function settle(ctx: CommandContext, pins: ReadonlyMap<ElementId, Pin | null>): void {
  const now = elementsNow(ctx);
  const frames = new Map<ElementId, ElementId[]>();
  for (const [id, pin] of pins) {
    const frame = pin === null ? null : mapFrameOf(now, id);
    if (frame !== null) frames.set(frame, [...(frames.get(frame) ?? []), id]);
  }
  for (const [frame, ids] of frames) {
    const map = mapIn(now, frame)!;
    const plane = planeOf(map)!;
    const items = itemsOn(ctx, now, ids, frame);
    const to = followPins(now, map, plane, items, ({ id }) => pins.get(id) ?? null);
    if (to.size > 0)
      edit(ctx.doc, () => {
        for (const [id, place] of to) write(ctx, id, place);
      });
  }
}

// ---------------------------------------------------------------------------
// While it is chosen what a map shows
// ---------------------------------------------------------------------------

/** What lies on a map, to be drawn where it goes while the map is made to show something else. */
export class Riders {
  readonly #map: MapInFrame | null;
  readonly #state: ElementsThen;
  readonly #items: ReadonlyMap<ElementId, OnMap>;
  readonly #pins = new Map<ElementId, Pin>();

  constructor(env: Pick<CommandContext, "doc" | "extensions">, map: ElementId) {
    const state = elementsNow(env);
    const frame = state.resolver.parentOf(map);
    const found = frame === null ? null : mapIn(state, frame);
    this.#state = state;
    this.#map = found?.id === map ? found : null;
    const plane = this.#map === null ? null : planeOf(this.#map);
    this.#items =
      this.#map === null || plane === null
        ? new Map()
        : itemsOn(env, state, liesOn(state, this.#map.frame), this.#map.frame);
    for (const [id, item] of this.#items) {
      const pin = pinOn(state, id) ?? pinned(state, item, this.#map!, plane!, null);
      this.#pins.set(id, pin);
    }
  }

  /** Where each is drawn when the map shows `view`. */
  under(view: MapView): { [id: ElementId]: ElementPreview } {
    const out: { [id: ElementId]: ElementPreview } = {};
    if (this.#map === null || this.#items.size === 0) return out;
    const plane = planeOf({ view, box: this.#map.box });
    if (plane === null) return out;
    const pins = this.#pins;
    const to = followPins(this.#state, this.#map, plane, this.#items, ({ id }) =>
      pins.get(id)!,
    );
    for (const [id, { data, ...place }] of to)
      out[id] = data === null ? { x: place.x, y: place.y } : { ...place, data };
    return out;
  }
}
