// SPDX-License-Identifier: GPL-3.0-or-later

// What lies on a map, and where it is to be when the map shows another part of the
// world (docs/adr/0082-places-and-pins.md). Everything here is worked out in the
// space of the map's frame, from a state of the document, and writes nothing:
// follow.ts writes it after a command, and the tool that chooses what a map shows
// (chooser.ts) draws it meanwhile.
//
// On a map lies all that is in its frame, but for what is used as a background.
// A group is what is in it. So is a frame in the map's frame that draws nothing of
// its own and cuts nothing off; one that does is one thing, a card, and what is in
// it stays where it is in it. What is in a frame with a map of its own lies on that.

import {
  FRAME_TYPE,
  GROUP_TYPE,
  Resolver,
  rotatedBounds,
  unionRect,
  type ElementData,
  type ElementId,
  type Point,
  type Rect,
} from "@galatsa/core";
import { roots, valueFromY, yLookup } from "@galatsa/core/ydoc";
import {
  BACKGROUND_SLOT,
  frameDrawsNothing,
  readData,
  readFrameLook,
  type CommandContext,
  type DrawnPoint,
  type DrawnPoints,
  type ElementsThen,
  type PlacedElement,
} from "@galatsa/extension-api/editing";
import * as Y from "yjs";
import { MAP_TYPE, readMap, type MapView } from "./model.ts";
import { PIN_SLOT, readPin, type Geo, type MapPlane, type Pin } from "./pin.ts";
import type { PinnedPoint } from "./pin.ts";
import { PLACE_TYPE } from "./place.ts";

type Env = Pick<CommandContext, "doc" | "extensions">;

/** A slot of an element's `ext`, or null. */
export function extOf(doc: Y.Doc, id: ElementId, slot: string): unknown {
  const ext = roots(doc).elements.get(id)?.get("ext");
  const value: unknown = ext instanceof Y.Map ? ext.get(slot) : undefined;
  return value === undefined ? null : valueFromY(value);
}

/** The document's elements as they are now. */
export function elementsNow({ doc }: Pick<Env, "doc">): ElementsThen {
  return {
    resolver: new Resolver(yLookup(doc)),
    data: (id) => readData({ doc }, id),
    ext: (id, slot) => extOf(doc, id, slot) as never,
  };
}

// ---------------------------------------------------------------------------
// What lies on which map
// ---------------------------------------------------------------------------

/** A map that a frame shows. */
export interface MapInFrame {
  readonly id: ElementId;
  readonly frame: ElementId;
  readonly view: MapView;
  /** Its box, in the frame's space. */
  readonly box: Rect;
}

/** What was found out about the frames of a state, which does not change. */
interface KnownFrames {
  readonly maps: Map<ElementId, MapInFrame | null>;
  readonly cards: Map<ElementId, boolean>;
}
const known = new WeakMap<ElementsThen, KnownFrames>();

function knownOf(state: ElementsThen): KnownFrames {
  let frames = known.get(state);
  if (frames === undefined)
    known.set(state, (frames = { maps: new Map(), cards: new Map() }));
  return frames;
}

function remembered<T>(all: Map<ElementId, T>, id: ElementId, find: () => T): T {
  if (!all.has(id)) all.set(id, find());
  return all.get(id)!;
}

/** The map a frame shows: the backmost there is in it as a background. */
export function mapIn(state: ElementsThen, frame: ElementId): MapInFrame | null {
  return remembered(knownOf(state).maps, frame, () => findMap(state, frame));
}

function findMap(state: ElementsThen, frame: ElementId): MapInFrame | null {
  const { resolver: r } = state;
  if (r.get(frame)?.type !== FRAME_TYPE || r.isGone(frame)) return null;
  for (const id of r.children(frame)) {
    const element = r.get(id);
    if (element?.type !== MAP_TYPE || element.size === undefined || r.isGone(id))
      continue;
    if (state.ext(id, BACKGROUND_SLOT) !== true) continue;
    const { x, y } = r.localPosition(id);
    const { view } = readMap(state.data(id), () => {});
    return { id, frame, view, box: { x, y, ...element.size } };
  }
  return null;
}

/** Whether a frame without a map is a thing of its own: it draws something, or cuts off what is in it. */
function isCard(state: ElementsThen, frame: ElementId): boolean {
  return remembered(knownOf(state).cards, frame, () => {
    const look = readFrameLook(state.data(frame));
    return look.clip || !frameDrawsNothing(look);
  });
}

/** The frame whose map an element lies on by itself; null for none. */
export function mapFrameOf(state: ElementsThen, id: ElementId): ElementId | null {
  const { resolver: r } = state;
  const type = r.get(id)?.type;
  if (type === undefined || type === GROUP_TYPE || r.isGone(id)) return null;
  return state.ext(id, BACKGROUND_SLOT) === true ? null : mapFrameAround(state, id);
}

/** The frame whose map lies under a place in the container of `id`; null for none. */
export function mapFrameAround(state: ElementsThen, id: ElementId): ElementId | null {
  const { resolver: r } = state;
  for (let at = r.parentOf(id); at !== null; at = r.parentOf(at)) {
    if (r.get(at)?.type !== FRAME_TYPE || r.isGone(at)) continue;
    if (mapIn(state, at) !== null) return at;
    if (isCard(state, at)) return null;
  }
  return null;
}

/** All that lies on the map of a frame, each frame before what is in it. */
export function liesOn(state: ElementsThen, frame: ElementId): ElementId[] {
  const { resolver: r } = state;
  const out: ElementId[] = [];
  const visit = (parent: ElementId): void => {
    for (const id of r.children(parent)) {
      const element = r.get(id);
      if (element === undefined || state.ext(id, BACKGROUND_SLOT) === true) continue;
      const isGone = r.isGone(id);
      const isFrame = element.type === FRAME_TYPE;
      if (!isGone && element.size !== undefined) out.push(id);
      if (!r.isContainer(id)) continue;
      if (isFrame && !isGone && (mapIn(state, id) !== null || isCard(state, id)))
        continue;
      visit(id);
    }
  };
  visit(frame);
  return out;
}

/**
 * What an element is on the map it lies on: itself, and what is in a group, or in a
 * frame that draws nothing. Not what lies on a map of its own.
 */
export function liesIn(state: ElementsThen, id: ElementId): ElementId[] {
  const { resolver: r } = state;
  if (r.get(id) === undefined || r.isGone(id)) return [];
  const own = mapFrameOf(state, id);
  if (r.get(id)!.type !== GROUP_TYPE && own === null) return [];
  const frame = own ?? mapFrameAround(state, id);
  const inside = r.isContainer(id) ? r.descendants(id) : [];
  return [id, ...inside].filter(
    (one) =>
      frame !== null &&
      r.get(one)?.size !== undefined &&
      mapFrameOf(state, one) === frame,
  );
}

// ---------------------------------------------------------------------------
// Where an element is
// ---------------------------------------------------------------------------

/** An element on a map, in the space of the map's frame. */
export interface OnMap {
  readonly id: ElementId;
  readonly place: PlacedElement;
  /** The points it is drawn through; null: it is one thing. */
  readonly points: DrawnPoints | null;
  /** Its height follows what is in it: its place is that of its upper edge. */
  readonly isTop: boolean;
  /** A place: where it is does not change with the size of its symbol. */
  readonly isPlace: boolean;
  /** The element with its points elsewhere (`ElementPoints.moveTo`). */
  moved(runs: DrawnPoints["runs"]): { place: PlacedElement; data: ElementData } | null;
}

/** An element as it lies in the space of `frame`; null where it has no box. */
export function onMap(
  env: Env,
  state: ElementsThen,
  id: ElementId,
  frame: ElementId,
): OnMap | null {
  const { resolver: r } = state;
  const element = r.get(id);
  if (element?.size === undefined) return null;
  const place = { ...r.positionIn(id, frame), ...element.size, rot: element.rot ?? 0 };
  const type = env.extensions.elementType(element.type);
  const isPlace = element.type === PLACE_TYPE;
  const drawn = type?.editing?.points;
  // A shape's name grows with it, and does not make it taller.
  const isTop = type?.editing?.fitSize !== undefined && drawn === undefined && !isPlace;
  const none: OnMap = { id, place, points: null, isTop, isPlace, moved: () => null };
  if (type === undefined || drawn === undefined) return none;
  const facts = { type: element.type, typeVersion: versionOf(env, id) };
  if (!env.extensions.capabilities(facts).editContent) return none;
  const data = state.data(id);
  const model = type.view.read(data, facts.typeVersion, () => {});
  const points = drawn.at(model, place, data);
  return points === null || !points.runs.some((run) => run.length > 0)
    ? none
    : { ...none, points, moved: (runs) => drawn.moveTo(model, place, runs) };
}

function versionOf({ doc }: Pick<Env, "doc">, id: ElementId): number {
  const version = roots(doc).elements.get(id)?.get("typeVersion");
  return typeof version === "number" ? version : 1;
}

/** The point of an element's box that its pin says the place of. */
export function anchorOf({ place }: OnMap, edge: "middle" | "top"): Point {
  return { x: place.x + place.w / 2, y: place.y + (edge === "top" ? 0 : place.h / 2) };
}

const middleOf = (rect: Rect): Point => ({
  x: rect.x + rect.w / 2,
  y: rect.y + rect.h / 2,
});
const apart = (a: Point, b: Point): number =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Some elements as they lie in the space of `frame`, each frame before what is in it. */
export function itemsOn(
  env: Env,
  state: ElementsThen,
  ids: readonly ElementId[],
  frame: ElementId,
): Map<ElementId, OnMap> {
  const items = new Map<ElementId, OnMap>();
  for (const id of ids) {
    const item = onMap(env, state, id, frame);
    if (item !== null) items.set(id, item);
  }
  return items;
}

/** An end that follows what it is fastened to, so its pin does not say where it is. */
export type Fastened = readonly [first: ElementId | null, last: ElementId | null];

/** What the ends of an element are fastened to, and is there. */
export function heldBy(state: ElementsThen, { points }: OnMap): Fastened {
  const { resolver: r } = state;
  const one = (id: ElementId | null | undefined): ElementId | null =>
    id != null && r.get(id) !== undefined && !r.isGone(id) ? id : null;
  return [one(points?.fastenedTo?.[0]), one(points?.fastenedTo?.[1])];
}

/** The middle of an element, or of what a group has in it, in the space of a frame. */
export function middleIn(
  { resolver: r }: ElementsThen,
  id: ElementId,
  frame: ElementId,
): Point | null {
  const element = r.get(id);
  if (element === undefined || r.isGone(id)) return null;
  if (element.type === GROUP_TYPE) {
    const bounds = r.boundsIn(id, frame);
    return bounds === null ? null : middleOf(bounds);
  }
  return element.size === undefined
    ? null
    : middleOf({ ...r.positionIn(id, frame), ...element.size });
}

/** Whether the point at `run`, `i` is the first or the last of an element's, which may be fastened. */
export function endAt(
  runs: readonly (readonly unknown[])[],
  run: number,
  i: number,
): 0 | 1 | null {
  if (run === 0 && i === 0) return 0;
  return run === runs.length - 1 && i === runs[run]!.length - 1 ? 1 : null;
}

// ---------------------------------------------------------------------------
// Where pins say that elements are
// ---------------------------------------------------------------------------

/** How far from where its pin says an element may be and count as there, in widths of the map. */
export const SAME = 1e-7;

export function sameDrawn(a: DrawnPoint, b: DrawnPoint, slack: number): boolean {
  const same = (p: Point | undefined, q: Point | undefined): boolean =>
    p === undefined || q === undefined ? p === q : apart(p, q) <= slack;
  return same(a, b) && same(a.in, b.in) && same(a.out, b.out);
}

/** The upright box round an element. */
function around({ place }: OnMap): Rect {
  return rotatedBounds(place, place.rot);
}

/** Whether an element is wholly outside the map, where the frame cuts it off. */
export function isOutside(item: OnMap, box: Rect): boolean {
  const at = around(item);
  return (
    at.x >= box.x + box.w ||
    at.y >= box.y + box.h ||
    at.x + at.w <= box.x ||
    at.y + at.h <= box.y
  );
}

/** Where an element is put that is behind the globe: outside the map, in the direction it lies. */
function parked(item: OnMap, box: Rect, towards: Point): PlacedElement {
  if (isOutside(item, box)) return item.place;
  const from = middleOf(box);
  const [dx, dy] = [towards.x - from.x, towards.y - from.y];
  const far = Math.hypot(dx, dy);
  const [ux, uy] = far > 0 ? [dx / far, dy / far] : [1, 0];
  const bounds = around(item);
  const reach =
    (Math.hypot(box.w, box.h) + Math.hypot(bounds.w, bounds.h)) / 2 + box.w / 100;
  const { place } = item;
  return {
    ...place,
    x: from.x + ux * reach - place.w / 2,
    y: from.y + uy * reach - place.h / 2,
  };
}

/** An element where it belongs. */
interface Put {
  readonly place: PlacedElement;
  readonly data?: ElementData;
}

/** Whether every place of a pin is behind the globe. */
export function isHidden(pin: Pin, plane: MapPlane): boolean {
  if (pin.form === "whole") return plane.toMap(pin.at) === null;
  return (
    "runs" in pin &&
    pin.runs.every((run) => run.every(({ at }) => plane.toMap(at) === null))
  );
}

/**
 * Where an element belongs by its pin; `place` as it is where it is there
 * already. `shifts` is how far the ends move that are fastened to something.
 * Null: the pin does not fit the element, or says nothing of it.
 */
function putByPin(
  item: OnMap,
  pin: Pin,
  plane: MapPlane,
  box: Rect,
  held: Fastened,
  shifts: readonly [Point, Point],
): Put | null {
  const { place } = item;
  const slack = SAME * box.w;
  if (pin.form === "whole") {
    const to = plane.toMap(pin.at);
    if (to === null) return { place: parked(item, box, plane.toEdge(pin.at)) };
    const from = anchorOf(item, pin.edge);
    if (apart(from, to) <= slack) return { place };
    return {
      place: { ...place, x: place.x + to.x - from.x, y: place.y + to.y - from.y },
    };
  }
  if (!("runs" in pin)) return null;
  const { points } = item;
  if (points === null || points.form !== pin.form) return null;
  const isArea = isAreaPin(pin);
  if ((points.isArea ?? false) !== isArea) return null;
  if (!isArea && points.runs.length !== pin.runs.length) return null;
  const isFree = held[0] === null && held[1] === null;
  if (isFree && isHidden(pin, plane))
    return { place: parked(item, box, plane.toEdge(pin.runs[0]![0]!.at)) };
  const drawn = (run: readonly PinnedPoint[], k: number): DrawnPoint[] =>
    run.map((pinned, i): DrawnPoint => {
      const end = endAt(pin.runs, k, i);
      if (end === null || held[end] === null) return plane.toDrawn(pinned);
      // Its own place, with its handles; what it is fastened to moves it.
      const now = points.runs[k]![end === 0 ? 0 : points.runs[k]!.length - 1]!;
      const { x: dx, y: dy } = shifts[end];
      const by = ({ x, y }: Point): Point => ({ x: x + dx, y: y + dy });
      return {
        ...by(now),
        ...(now.in === undefined ? {} : { in: by(now.in) }),
        ...(now.out === undefined ? {} : { out: by(now.out) }),
      };
    });
  const runs = isArea ? areaOn(plane, pin.runs) : pin.runs.map(drawn);
  // One that cannot be drawn so stays where it is, and keeps its pin.
  return sameRuns(runs, points.runs, slack) ? { place } : (item.moved(runs) ?? { place });
}

const isAreaPin = (pin: Pin): boolean => pin.form === "runs" && pin.isArea === true;

/** An area as the map has it, wherever it cuts the world open. */
const areaOn = (
  plane: MapPlane,
  rings: readonly (readonly PinnedPoint[])[],
): (readonly DrawnPoint[])[] => rings.flatMap((ring) => plane.toRings(ring));

const sameRuns = (
  a: readonly (readonly DrawnPoint[])[],
  b: readonly (readonly DrawnPoint[])[],
  slack: number,
): boolean =>
  a.length === b.length &&
  a.every(
    (run, k) =>
      run.length === b[k]!.length &&
      run.every((point, i) => sameDrawn(point, b[k]![i]!, slack)),
  );

/** A change of an element that lies on a map, in the space it is in. */
export interface Followed {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
  readonly data: ElementData | null;
}

/**
 * Where all that lies on a map goes when it is put where the pins say it belongs
 * on `plane`: only what is not there. `pinOf` gives the pins; what has none
 * stays where it is in its container. `fitting` gets what the pins fit, but for
 * lines that are fastened to something, which they may follow further.
 */
export function followPins(
  state: ElementsThen,
  { frame, box }: Pick<MapInFrame, "frame" | "box">,
  plane: MapPlane,
  items: ReadonlyMap<ElementId, OnMap>,
  pinOf: (item: OnMap) => Pin | null,
  fitting?: Set<ElementId>,
): Map<ElementId, Followed> {
  const { resolver: r } = state;
  /** Where what has a pin belongs. */
  const puts = new Map<ElementId, Put>();
  const none: Point = { x: 0, y: 0 };

  /** How far a container, or an element, is moved with those it is in, or by itself. */
  const shiftOf = (id: ElementId): Point => {
    for (
      let at: ElementId | null = id;
      at !== null && at !== frame;
      at = r.parentOf(at)
    ) {
      const put = puts.get(at);
      if (put === undefined) continue;
      const from = items.get(at)!.place;
      return { x: put.place.x - from.x, y: put.place.y - from.y };
    }
    return none;
  };
  /** How far the middle moves of what the end of a line is fastened to. */
  const middleShift = (id: ElementId | null): Point => {
    if (id === null || !r.isWithin(id, frame)) return none;
    if (r.get(id)?.type !== GROUP_TYPE) return shiftOf(id);
    let before: Rect | null = null;
    let after: Rect | null = null;
    for (const member of r.descendants(id)) {
      const element = r.get(member);
      if (element?.size === undefined || r.isGone(member)) continue;
      const by = shiftOf(member);
      const at = { ...r.positionIn(member, frame), ...element.size };
      const was = rotatedBounds(at, element.rot ?? 0);
      const is = { ...was, x: was.x + by.x, y: was.y + by.y };
      before = before === null ? was : unionRect(before, was);
      after = after === null ? is : unionRect(after, is);
    }
    if (before === null || after === null) return none;
    const [from, to] = [middleOf(before), middleOf(after)];
    return { x: to.x - from.x, y: to.y - from.y };
  };
  const put = (item: OnMap, held: Fastened): void => {
    const pin = pinOf(item);
    if (pin === null) return;
    const shifts = [middleShift(held[0]), middleShift(held[1])] as const;
    const found = putByPin(item, pin, plane, box, held, shifts);
    if (found === null) return;
    puts.set(item.id, found);
    if (item.points?.fastenedTo?.some((id) => id !== null) !== true)
      fitting?.add(item.id);
  };
  // Lines last: they follow what they are fastened to.
  const lines: [OnMap, Fastened][] = [];
  for (const item of items.values()) {
    const held = heldBy(state, item);
    if (held[0] === null && held[1] === null) put(item, held);
    else lines.push([item, held]);
  }
  for (const [item, held] of lines) put(item, held);

  const out = new Map<ElementId, Followed>();
  for (const [id, { place, data }] of puts) {
    const was = items.get(id)!.place;
    const parent = r.parentOf(id);
    const by = parent === null || parent === frame ? none : shiftOf(parent);
    const [dx, dy] = [place.x - was.x - by.x, place.y - was.y - by.y];
    // What moves with the frame it is in, and belongs there, is not moved again.
    if (data === undefined && Math.max(Math.abs(dx), Math.abs(dy)) <= SAME * box.w)
      continue;
    const local = r.localPosition(id);
    out.set(id, {
      x: local.x + dx,
      y: local.y + dy,
      w: place.w,
      h: place.h,
      rot: place.rot,
      data: data ?? null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Where elements are pinned
// ---------------------------------------------------------------------------

const farthest = (run: readonly Point[]): number =>
  run.reduce((most, { x, y }) => Math.max(most, Math.abs(x), Math.abs(y)), 0);

/** A place on the map in a word, a ten-millionth of its width across. */
const spotOf = ({ x, y }: Point, { w }: Pick<Rect, "w">): string =>
  `${Math.round(x / (SAME * w))} ${Math.round(y / (SAME * w))}`;

/** The points of pinned rings by where the map has them, to know those again that were not moved. */
function placesOf(
  plane: MapPlane,
  rings: readonly (readonly PinnedPoint[])[],
  box: Pick<Rect, "w">,
): Map<string, Geo> {
  return new Map(
    rings.flat().flatMap(({ at }) => {
      const point = plane.toMap(at);
      return point === null ? [] : [[spotOf(point, box), at] as const];
    }),
  );
}

/**
 * The pin of an element where it is now. What `old` says of a point that has not
 * been moved stays, to the last decimal, and so does what it says of one behind
 * the globe that is still out of sight. `middle` gives the middle of what an end
 * is fastened to; null: what `old` says of the end stays, where it says something.
 */
export function pinAt(
  item: OnMap,
  plane: MapPlane,
  box: Rect,
  old: Pin | null,
  held: Fastened,
  middle: (id: ElementId) => Point | null,
): Pin {
  const { points, isTop } = item;
  const slack = 1e-9 * box.w;
  if (old !== null && isHidden(old, plane) && isOutside(item, box)) return old;
  if (points !== null) {
    const isArea = points.isArea === true;
    let known = old !== null && old.form === points.form && "runs" in old ? old.runs : [];
    /** Where the points of an area that the map cuts in pieces are on Earth, by where they are drawn. */
    let pieces: ReadonlyMap<string, Geo> | null = null;
    if (isArea && old !== null && isAreaPin(old)) {
      const drawn = areaOn(plane, known);
      const reach = Math.max(1, ...points.runs.map(farthest));
      if (sameRuns(drawn, points.runs, slack + 1e-12 * reach)) return old;
      const isWhole =
        drawn.length === known.length &&
        drawn.every((run, k) => run.length === known[k]!.length);
      if (!isWhole) {
        pieces = placesOf(plane, known, box);
        known = [];
      }
    }
    const place = (point: Point, was: Geo | undefined): Geo | null => {
      if (was !== undefined) {
        const at = plane.toMap(was) ?? plane.toEdge(was);
        const far = slack + 1e-12 * Math.max(Math.abs(point.x), Math.abs(point.y));
        if (apart(at, point) <= far) return was;
      }
      return pieces?.get(spotOf(point, box)) ?? plane.toGeo(point);
    };
    const runs = points.runs.map((run, k) =>
      run.map((point, i): PinnedPoint | null => {
        const was = known.length === points.runs.length ? known[k]?.[i] : undefined;
        const end = endAt(points.runs, k, i);
        const on = end === null ? null : held[end];
        const to = on === null ? null : middle(on);
        if (on !== null && to === null && was !== undefined) return was;
        const at = (to === null ? null : place(to, was?.at)) ?? place(point, was?.at);
        const handles = (
          [
            ["in", point.in, was?.in],
            ["out", point.out, was?.out],
          ] as const
        ).map(([name, now, before]) =>
          now === undefined ? {} : { [name]: place(now, before) },
        );
        const pinned = { at, ...handles[0], ...handles[1] };
        return Object.values(pinned).includes(null) ? null : (pinned as PinnedPoint);
      }),
    );
    if (!runs.some((run) => run.includes(null)))
      return points.form === "ends"
        ? { form: "ends", runs: runs as PinnedPoint[][] }
        : {
            form: "runs",
            runs: runs as PinnedPoint[][],
            ...(isArea ? { isArea } : {}),
          };
  }
  const edge = isTop && points === null ? "top" : "middle";
  const anchor = anchorOf(item, edge);
  if (old?.form === "whole" && old.edge === edge) {
    const at = plane.toMap(old.at);
    if (at !== null && apart(at, anchor) <= slack) return old;
  }
  const at = plane.toGeo(anchor);
  return at === null ? { form: "away" } : { form: "whole", at, edge };
}

/** An element's pin as the document has it. */
export function pinOn(state: ElementsThen, id: ElementId): Pin | null {
  return readPin(state.ext(id, PIN_SLOT));
}
