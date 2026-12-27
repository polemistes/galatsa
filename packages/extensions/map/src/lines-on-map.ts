// SPDX-License-Identifier: GPL-3.0-or-later

// The lines and places of a map as what is drawn on it goes to and along
// (`ElementTypeEditing.linesOn`, docs/adr/0085-following-lines-on-a-map.md): the
// borders, coasts, shores and rivers it shows, the towns on it, and the places the
// user has put there. The lines are not the map's own piece of the data but the
// world's, in full, so that what follows one lies on it also when the map comes to
// show less of the world. The worker reads them once, and all else is worked out here.
// A map of fetched details has its own lines followed (lines-of-details.ts).

import type { Point, Rect } from "@galatsa/core";
import type {
  LineSpot,
  LinesOn,
  LinesUse,
  LineWay,
} from "@galatsa/extension-api/editing";
import { cutOfMap } from "./areas.ts";
import { zoomOf } from "./cut.ts";
import { lineUnit, layersOf } from "./draw.ts";
import { linesText } from "./coarser.ts";
import { isFollowing, noteFollowing, type Following } from "./following.ts";
import { LineNet, type Lens, type NetSpot, type NetWay } from "./line-net.ts";
import { OwnGlobe, linesOfDetails } from "./lines-of-details.ts";
import { nearLongitude, type FlatLines } from "./make/lines.ts";
import { boundsOf } from "./make/project.ts";
import type { LineKind, LinesRequest } from "./make/source.ts";
import { isMadeFor, type MapModel } from "./model.ts";
import { namesOn } from "./names-on-map.ts";
import { anchorOf, elementsNow, liesOn, onMap } from "./on-map.ts";
import { planeOf, type Geo, type MapPlane } from "./pin.ts";
import { isIn } from "./place.ts";
import { themeOf } from "./theme.ts";
import { mapMaker } from "./workshop.ts";

// ---------------------------------------------------------------------------
// The lines, read once
// ---------------------------------------------------------------------------

interface Read {
  /** Null while they are read, and when they cannot be. */
  net: LineNet | null;
  hasFailed: boolean;
  readonly done: Promise<void>;
}

/** The lines of the last maps drawn on, some 10 MB each. */
const reads = new Map<string, Read>();
const KEPT = 2;

/** For tests: the lines are read again. */
export const forgetLines = (): void => reads.clear();

/** Which lines a map shows. The coast is always the edge of the land. */
function linesOf(model: MapModel, aspect: number): LinesRequest {
  const theme = themeOf(model.theme);
  const look = layersOf(model, theme);
  const { view } = model;
  const rankOf = (layer: "lakes" | "rivers"): number | null => {
    const { on, rank = 0 } = look[layer] as {
      readonly on: boolean;
      readonly rank?: number;
    };
    return on ? zoomOf(view.width) + (theme.ranks[layer] ?? 0) + rank : null;
  };
  return {
    // The same as for the map's own data: so the files are those that are there already.
    box: boundsOf(view, aspect),
    recognition: model.recognition,
    disputed: [...model.disputed],
    // Without lines, countries of a colour each have a border that is seen as well.
    borders: look.borders.on || look.land.by === "country",
    provinces: look.provinces.on,
    lakes: rankOf("lakes"),
    rivers: rankOf("rivers"),
  };
}

/** `name` is a word for the same lines; `request` is asked for when they are not here. */
function read(
  name: string,
  request: () => LinesRequest | FlatLines,
  { ctx, changed }: LinesUse,
): Read {
  const known = reads.get(name);
  if (known !== undefined && !known.hasFailed) {
    // Also for one that is being read for somebody else.
    if (known.net === null) void known.done.then(changed);
    reads.delete(name);
    reads.set(name, known);
    return known;
  }
  const one: Read = {
    net: null,
    hasFailed: false,
    done: mapMaker()
      .lines(request())
      .then(
        ({ coarser, ...lines }) => {
          one.net = new LineNet(lines);
          if (coarser !== false) {
            const { language, notices } = ctx.services;
            const { message, values } = linesText((key) => language.t(key), coarser);
            notices.show(message, values);
          }
        },
        () => {
          one.hasFailed = true;
        },
      ),
  };
  void one.done.then(changed);
  reads.set(name, one);
  for (const oldest of reads.keys()) {
    if (reads.size <= KEPT) break;
    reads.delete(oldest);
  }
  return one;
}

// ---------------------------------------------------------------------------
// On the map
// ---------------------------------------------------------------------------

interface MapSpot extends LineSpot {
  readonly net?: NetSpot;
}

/**
 * How far, in radii of the globe (2 km), the lines of a map of the coarser data are
 * from the world's: one that is flown close to shows them apart, and what is pointed
 * at is the one that is seen.
 */
const COARSER = 2 / 6371;
/** Maps wider than this many radii are made of the coarser data (make/world.ts). */
const FINEST_WIDTH = 1;
/** A step on the globe this many times as long on the map as it should be goes over the edge of the world. */
const TORN = 50;

/** So many of the nearest lines are looked among: between islands there are very many. */
const MOST = 8;

/** `Math.hypot` takes many times as long, and a coast has tens of thousands of points. */
const hypot = (a: Point, b: Point): number =>
  Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);

/** A line of the world as the map has it. */
interface DrawnLine {
  /** Null for a point the map cannot show: the far side of the globe. */
  readonly points: readonly (Point | null)[];
  /** The sides, by their first points, that go over the edge of the world. */
  readonly torn: ReadonlySet<number>;
}

const isShore = (kind: LineKind): boolean => kind === "coast" || kind === "lake";

/**
 * A shape is not closed by going back over what is drawn. Where the shortest way does,
 * it goes on round an island or a lake when what is left of it is no more than this
 * many times what is drawn; else straight.
 */
const REST = 4;

const overDrawn = (points: readonly Point[], used: ReadonlySet<Point>): boolean =>
  points.filter((point) => used.has(point)).length > points.length / 2;

/** How far apart two places near each other are. */
function degreesBetween([ax, ay]: Geo, [bx, by]: Geo): number {
  const wide = Math.cos((((ay + by) / 2) * Math.PI) / 180);
  return Math.hypot((nearLongitude(bx, ax) - ax) * wide, by - ay);
}

/** The lines and places of a map. Points are in the space of its frame. */
export class LinesOfMap implements LinesOn {
  readonly #model: MapModel;
  readonly #box: Rect;
  readonly #use: LinesUse;
  readonly #plane: Pick<MapPlane, "toMap" | "toGeo">;
  /** How wide the map is on the globe of its lines, in radii. */
  readonly #width: number;
  /** Null while the map's own data is read, where its lines are followed. */
  #read: Read | null = null;
  readonly #drawn = new Map<number, DrawnLine>();
  #isClosed = false;
  #places: { readonly at: Point; readonly box: Rect | null }[] | null = null;

  constructor(model: MapModel, box: Rect, use: LinesUse, plane: MapPlane) {
    [this.#model, this.#box] = [model, box];
    this.#use = {
      ...use,
      changed: () => {
        if (this.#isClosed) return;
        this.#note();
        use.changed();
      },
    };
    // The details of the map are drawn, and have lines that can be followed.
    const isDetailed =
      model.cut?.level !== undefined && isMadeFor(model.cut, model.view, box);
    if (isDetailed) {
      const globe = new OwnGlobe(box.h / box.w);
      this.#plane = {
        toMap: (place) => globe.toMap(place, box),
        toGeo: (point) => globe.toGeo(point, box),
      };
      this.#width = (globe.width * Math.PI) / 180;
      this.#readOwn();
    } else {
      this.#plane = plane;
      this.#width = model.view.width;
      const request = linesOf(model, box.h / box.w);
      this.#read = read(JSON.stringify(request), () => request, this.#use);
    }
    this.#note();
  }

  /** The lines of the map's own data, as soon as that is read: it is, where the map is seen. */
  #readOwn(): Read | null {
    if (this.#read !== null) return this.#read;
    const { ctx } = this.#use;
    const cut = cutOfMap(this.#model, ctx.services.decoded);
    if (cut === null) return null;
    const { theme, layers, recognition, disputed } = this.#model;
    const name = JSON.stringify([
      this.#model.cut!.asset,
      theme,
      layers,
      recognition,
      [...disputed],
    ]);
    this.#read = read(name, () => linesOfDetails(this.#model, cut), this.#use);
    return this.#read;
  }

  #note(is: Following = "ready"): void {
    const { net = null, hasFailed = false } = this.#read ?? {};
    noteFollowing(net !== null ? is : hasFailed ? "failed" : "reading");
  }

  near(at: Point, reach: number): readonly MapSpot[] {
    const { net = null } = this.#readOwn() ?? {};
    this.#note();
    if (!(reach > 0)) return [];
    const spots: (MapSpot & { readonly far: number })[] = [];
    for (const place of this.#placesNow()) {
      const far = place.box !== null && isIn(place.box, at) ? 0 : hypot(place.at, at);
      if (far <= reach) spots.push({ kind: "place", at: place.at, far });
    }
    const place = this.#plane.toGeo(at);
    const lens = place === null ? null : this.#lensAt(place, at, reach);
    if (isFollowing() && net !== null && place !== null && lens !== null) {
      const width = this.#width;
      const off = width > FINEST_WIDTH ? (COARSER / width) * this.#box.w : 0;
      for (const spot of net.near(place, lens, Math.max(reach, off)).slice(0, MOST)) {
        const on = this.#plane.toMap(spot.place);
        if (on !== null) spots.push({ kind: "line", at: on, far: spot.far, net: spot });
      }
    }
    return spots.sort((a, b) => a.far - b.far);
  }

  /** What a degree east and one north are on the map at a place. */
  #lensAt([x, y]: Geo, at: Point, reach: number): Lens | null {
    // A tenth of the reach: small, and not lost in the numbers.
    const width = this.#width;
    const step = Math.min(0.5, ((reach / this.#box.w) * width * 180) / Math.PI / 10);
    const north = y + step > 90 ? -step : step;
    const [e, n] = [
      this.#plane.toMap([x + step > 180 ? x + step - 360 : x + step, y]),
      this.#plane.toMap([x, y + north]),
    ];
    if (e === null || n === null || !(step > 0)) return null;
    return {
      east: [(e.x - at.x) / step, (e.y - at.y) / step],
      north: [(n.x - at.x) / north, (n.y - at.y) / north],
    };
  }

  /** The towns the map shows, and the user's own places on it. */
  #placesNow(): readonly { readonly at: Point; readonly box: Rect | null }[] {
    if (this.#places !== null) return this.#places;
    const { ctx, frame } = this.#use;
    const cut = cutOfMap(this.#model, ctx.services.decoded);
    const { x, y } = this.#box;
    const unit = lineUnit(this.#box);
    const towns = cut === null ? [] : namesOn(this.#model, cut, this.#box).towns;
    const state = elementsNow(ctx);
    const own = liesOn(state, frame).flatMap((id) => {
      const item = onMap(ctx, state, id, frame);
      if (item?.isPlace !== true) return [];
      return [{ at: anchorOf(item, "middle"), box: item.place }];
    });
    const places = [
      ...own,
      ...towns.map((town) => ({
        at: { x: x + town.x * unit, y: y + town.y * unit },
        box: null,
      })),
    ];
    // The towns come with the map's data.
    if (cut !== null) this.#places = places;
    return places;
  }

  way(
    from: readonly MapSpot[],
    to: readonly MapSpot[],
    turn: number,
    drawn?: readonly (readonly Point[])[],
  ): LineWay | null {
    const { net = null } = this.#read ?? {};
    const found = net === null ? null : this.#wayOver(net, from, to, turn, drawn);
    if (found !== null) this.#note(found.points === null ? "straight" : "along");
    return found;
  }

  #wayOver(
    net: LineNet,
    from: readonly MapSpot[],
    to: readonly MapSpot[],
    turn: number,
    drawn?: readonly (readonly Point[])[],
  ): LineWay | null {
    const pairs = to.flatMap((b) =>
      from.flatMap((a) =>
        a.net === undefined || b.net === undefined
          ? []
          : [{ from: a, to: b, a: a.net, b: b.net }],
      ),
    );
    // On the same kind of line before any other: near a coast there is often a border too.
    pairs.sort((p, q) => Number(p.a.kind !== p.b.kind) - Number(q.a.kind !== q.b.kind));
    for (const { from: start, to: end, a, b } of pairs) {
      const shown = (way: NetWay | null): Point[] | null =>
        way === null ? null : this.#pointsOf(net, way, start.at, end.at);
      const points = shown(net.way(a, b));
      if (points === null) continue;
      const found = { from: start, to: end };
      const used = new Set(drawn?.flat());
      const isBack = overDrawn(points, used);
      const isRound = a.kind === b.kind && isShore(a.kind);
      // Most of the time there is nothing to choose between: it is asked for with each move.
      if (turn === 0 && !isBack) return { ...found, points };
      const all = net.ways(a, b);
      const isLeft = (way: NetWay): boolean => way.length <= REST * all[0]!.length;
      if (turn === 0 && !(isRound && all.slice(1).some(isLeft))) return null;
      const rest = all.flatMap((way) => {
        const one = shown(way);
        return one === null || overDrawn(one, used) ? [] : [{ way, points: one }];
      });
      const others = rest.map((one) => one.points);
      const goesOn = !isBack || (isRound && rest.length > 0 && isLeft(rest[0]!.way));
      // After the last of them the straight line, and then the first again.
      const choices = goesOn ? [...others, null] : [null, ...others];
      const wanted = choices[turn % choices.length]!;
      return wanted === null ? null : { ...found, points: wanted };
    }
    const [a, b] = [from[0], to[0]];
    if (a?.net === undefined || b?.net === undefined) return null;
    return { from: a, to: b, points: null };
  }

  /** The points of a way between its two ends; null where the map cannot show it in one piece. */
  #pointsOf(
    net: LineNet,
    { stretches }: NetWay,
    start: Point,
    end: Point,
  ): Point[] | null {
    const same = 1e-9 * this.#box.w;
    const out: Point[] = [];
    let last = start;
    const add = (point: Point | null | undefined): boolean => {
      if (point == null) return false;
      if (hypot(point, last) > same) out.push(point);
      last = point;
      return true;
    };
    for (const [n, { line, from, to }] of stretches.entries()) {
      const { points, torn } = this.#lineOnMap(net, line);
      const isOn = to >= from;
      if (torn.size > 0)
        for (let i = Math.floor(Math.min(from, to)); i < Math.max(from, to); i++)
          if (torn.has(i)) return null;
      // From the first point after the one end up to the last before the other.
      let i = isOn ? Math.floor(from) + 1 : Math.ceil(from) - 1;
      for (; isOn ? i < to : i > to; i += isOn ? 1 : -1) if (!add(points[i])) return null;
      // Where it goes on along another line: the place they meet in.
      if (n < stretches.length - 1 && !add(points[to])) return null;
    }
    if (out.length > 0 && hypot(out.at(-1)!, end) <= same) out.pop();
    return out;
  }

  #lineOnMap(net: LineNet, line: number): DrawnLine {
    const known = this.#drawn.get(line);
    if (known !== undefined) return known;
    const points: (Point | null)[] = [];
    const torn = new Set<number>();
    /** The map's units for a degree. */
    const scale = ((this.#box.w / this.#width) * Math.PI) / 180;
    let before: { readonly place: Geo; readonly at: Point | null } | null = null;
    for (let i = 0; i < net.count(line); i++) {
      const place = net.placeAt(line, i);
      const at = this.#plane.toMap(place);
      points.push(at);
      if (before?.at != null && at !== null) {
        const far = degreesBetween(before.place, place);
        const drawn = hypot(before.at, at);
        if (drawn > this.#box.w / 50 && drawn > TORN * scale * far) torn.add(i - 1);
      }
      before = { place, at };
    }
    const drawn = { points, torn };
    this.#drawn.set(line, drawn);
    return drawn;
  }

  close(): void {
    this.#isClosed = true;
    noteFollowing("ready");
  }
}

/** The lines and places of a map; null for one this version cannot place things on. */
export function linesOnMap(model: MapModel, box: Rect, use: LinesUse): LinesOn | null {
  const plane = planeOf({ view: model.view, box });
  return plane === null ? null : new LinesOfMap(model, box, use, plane);
}
