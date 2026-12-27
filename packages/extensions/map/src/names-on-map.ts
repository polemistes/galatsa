// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Which names a map has (docs/adr/0080-names-on-a-map.md): what its layers show, in
// the order it gets room (place-names.ts), how large it is written, and in which
// letters. And the names as they are drawn, and what is at a point.

import type { ElementBox } from "@galatsa/extension-api";
import type { Point } from "@galatsa/core";
import { isSmallArea, nameIn, zoomOf, type CutItem, type MapCut } from "./cut.ts";
import { layersOf, lineUnit, placeCut, shownAs, type Placed } from "./draw.ts";
import { CELL, WATER, fillCells, groundOf, type Ground, type Spot } from "./ground.ts";
import type { NameFace } from "./letters.ts";
import { OWN_LANGUAGES, type LayerName, type LayerSet, type MapModel } from "./model.ts";
import { notesOn } from "./notes.ts";
import {
  NameRoom,
  acrossOf,
  isOnGlobe,
  type MapName,
  type NameBox,
  type NameLayer,
  type NamePlan,
  type Wish,
} from "./place-names.ts";
import { themeOf } from "./theme.ts";

/** The smallest a country's, a sea's and a town's name is written, in line units. */
const SMALLEST = 16;

/** A landscape with this much room, as a share of the map, is on all sides of it. */
const ALL_OF_IT = 0.35;

/**
 * How far the towns are from each other, in line units, but for the capitals: spread
 * over the land as in an atlas, and not in heaps where many live.
 */
const TOWNS_APART = 70;

/** Continents are named on maps up to this scale (`zoomOf`): half the globe wide, or more. */
const CONTINENTS = 5;

/** How much less important a capital may be than the other towns there are: doublings of the scale. */
const MORE_CAPITALS = 1;

/**
 * The sizes names are written in, in line units. A few, as in an atlas: how important
 * something is can be seen, and a browser makes each letter in each of them once.
 */
const SIZES = [37, 28, 21, SMALLEST, 14] as const;

/** The sizes from `largest` down to `least`, `times` as large as the map's own. */
function sizesFrom(largest: number, least: number, times: number): number[] {
  const most = Math.max(largest, least);
  return SIZES.filter((size) => size <= most && size >= least).map(
    (size) => size * times,
  );
}

/** As Math.hypot, whose last decimals are each browser's own. */
const far = (dx: number, dy: number): number => Math.sqrt(dx * dx + dy * dy);

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** A map's shape, and the box its names are placed on: as large as 1 920 by 1 080, whatever its shape. */
function sheetOf(box: Pick<ElementBox, "w" | "h">): {
  w: number;
  h: number;
  aspect: number;
} {
  // So that a map made larger by a corner, whose numbers differ in the last place, is the same.
  const aspect = Number((box.h / box.w).toPrecision(6));
  const w = Math.sqrt((1920 * 1080) / aspect);
  return { w, h: w * aspect, aspect };
}

/** The most important first; in the data's order where they are alike. */
const byRank = (a: CutItem, b: CutItem): number => a.rank - b.rank;

/** What there is to write on a map, the first to get room first. */
function wishesOf(
  model: MapModel,
  cut: MapCut,
  look: LayerSet,
  at: Placed,
  { w, h }: { readonly w: number; readonly h: number },
  ground: Ground,
): Wish[] {
  const theme = themeOf(model.theme);
  const zoom = zoomOf(cut.projection.width);
  const all = (layer: string): readonly CutItem[] => cut.layers.get(layer) ?? [];
  const limit = (layer: LayerName, chosen = 0): number =>
    zoom + (theme.ranks[layer] ?? 0) + chosen;
  const isIn = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x <= w && y <= h && isOnGlobe(ground, x, y);
  const place = (item: CutItem): readonly [number, number] => [
    (item.at?.[0] ?? 0) * at.k + at.dx,
    (item.at?.[1] ?? 0) * at.k + at.dy,
  ];
  const kept = OWN_LANGUAGES.filter((language) => cut.languages.includes(language));
  /** The names there are, told apart in the same language whatever the map's is. */
  const taken = new Set<string | undefined>();
  /** The words of a wish; null for something without a name. */
  const words = (
    { id, names }: CutItem,
    layer: NameLayer,
    face: NameFace,
  ): Pick<Wish, "id" | "layer" | "face" | "names" | "text"> | null => {
    const text = nameIn(names, cut.languages, model.language);
    if (id === undefined || text === "") return null;
    const own = kept.map((language) => nameIn(names, cut.languages, language));
    return { id, layer, face, text, names: own.length === 0 ? [text] : own };
  };

  const wishes: Wish[] = [];
  const later: Wish[] = [];

  // Countries, and disputed areas that stand by themselves: one name for all that is
  // shown as one, on its largest piece.
  const byId = new Map(all("land").map((item) => [item.id, item]));
  const groups = new Map<
    string,
    { item: CutItem; marked: boolean; areas: Set<number> }
  >();
  ground.land.forEach((item, i) => {
    const { as, marked } = shownAs(model, item);
    const group = groups.get(as);
    if (group === undefined)
      groups.set(as, { item: byId.get(as) ?? item, marked, areas: new Set([i]) });
    else group.areas.add(i);
  });
  // All of a small area in one country: its name would be across a town and say nothing.
  const isInOne = isSmallArea(cut.projection) && groups.size === 1;
  if (look.countryNames.on && !isInOne) {
    const { size } = look.countryNames;
    /** The disputed areas that are named as the country they are when they stand alone. */
    const named = new Set(
      [...groups.values()].flatMap(({ item }) => {
        const own = item.country === undefined ? undefined : byId.get(item.country);
        return own !== undefined && own.names?.[0] === item.names?.[0]
          ? [item.country]
          : [];
      }),
    );
    const found: { wish: Wish; across: number }[] = [];
    for (const { item, marked, areas } of groups.values()) {
      const said = words(item, "countryNames", marked ? "sans" : "sans-bold");
      if (said === null) continue;
      if (
        item.country !== undefined &&
        named.has(item.country) &&
        byId.get(item.country)?.names?.[0] !== item.names?.[0]
      )
        continue;
      const across = acrossOf(ground, areas);
      const isTiny = across < 1.6 * SMALLEST;
      // Of a large country there is only a rock in the sea here.
      if (isTiny && item.rank < 3.5) continue;
      // What is small, and far from the country it belongs to, on a map with room for it.
      const isFar = isTiny && item.placements !== undefined && !marked;
      const most = limit("countryNames") + (isTiny ? (isFar ? -2 : 0) : 1);
      if (item.rank > most) continue;
      let spot: Spot | null = null;
      for (const area of areas) {
        const one = ground.spots[area]!;
        if (one !== null && (spot === null || one.w + one.h > spot.w + spot.h))
          spot = one;
      }
      if (spot === null) continue;
      const largest = clamp(0.2 * across, SMALLEST, marked ? 24 : 38);
      taken.add(said.names[0]);
      found.push({
        across: isTiny ? 0 : across,
        wish: {
          ...said,
          sizes: sizesFrom(largest, SMALLEST, size),
          room: { kind: "area", ground, areas, spot, most: 0.5 },
        },
      });
    }
    found.sort((a, b) => b.across - a.across);
    for (const { wish, across } of found) (across > 0 ? wishes : later).push(wish);
  }

  if (look.seaNames.on) {
    const { size } = look.seaNames;
    const seas = all("seas").filter((item) => item.rank <= limit("seaNames"));
    for (const item of [...seas].sort(
      (a, b) => a.rank - b.rank || (b.room ?? 0) - (a.room ?? 0),
    )) {
      const said = words(item, "seaNames", "serif-italic");
      const [x, y] = place(item);
      if (said === null || !isIn(x, y)) continue;
      const room = (item.room ?? 0) * at.k;
      wishes.push({
        ...said,
        sizes: sizesFrom(clamp(0.3 * room, SMALLEST, 38), SMALLEST, size),
        room: { kind: "water", x, y, room: Math.min(room, 260) },
      });
    }
  }

  if (look.places.on) {
    const { rank, capitals, size: symbolSize } = look.places;
    const { on, size } = look.placeNames;
    const most = limit("places", rank);
    // As many as a map at twice the scale would have are twice as near each other.
    const apart = Math.round((8 * TOWNS_APART) / 2 ** rank) / 8;
    const towns: { item: CutItem; isCapital: boolean }[] = [];
    for (const item of all("places")) {
      if (item.kind !== "point") continue;
      const isCapital = item.class === "capital" || item.class === "capital-alt";
      if (item.rank > most + (capitals && isCapital ? MORE_CAPITALS : 0)) continue;
      towns.push({ item, isCapital: isCapital && capitals });
    }
    towns.sort(
      (a, b) => Number(b.isCapital) - Number(a.isCapital) || byRank(a.item, b.item),
    );
    for (const { item, isCapital } of towns) {
      const said = words(item, "placeNames", "sans");
      const [x, y] = place(item);
      if (said === null || !isIn(x, y)) continue;
      // How much more important it is than the least a map of this scale has.
      const above = Math.round(clamp(zoom + 0.5 - item.rank, 0, 4) * 2) / 2;
      const radius = (isCapital ? 4.2 : 2.6 + 0.4 * above) * symbolSize;
      (item.rank <= most ? wishes : later).push({
        ...said,
        sizes: [(isCapital || above >= 2 ? 18 : SMALLEST) * size],
        room: {
          kind: "town",
          x,
          y,
          radius,
          symbol: isCapital ? "capital" : "town",
          apart: isCapital ? 0 : apart,
        },
        ...(on ? {} : { isSilent: true }),
      });
      if (on) taken.add(said.names[0]);
    }
  }
  wishes.push(...later);

  if (look.regionNames.on) {
    const { size } = look.regionNames;
    const regions = all("regions").filter(({ rank, class: kind }) =>
      // The continents go across all there is, so their names are for a map without the countries'.
      kind === "continent"
        ? !look.countryNames.on && zoom < CONTINENTS
        : rank <= limit("regionNames"),
    );
    for (const item of [...regions].sort(byRank)) {
      const said = words(item, "regionNames", "sans-italic");
      const [x, y] = place(item);
      if (said === null || !isIn(x, y) || taken.has(said.names[0])) continue;
      const room = (item.room ?? 0) * at.k;
      // The whole map lies in it: no name for a part of it.
      if (room > ALL_OF_IT * Math.min(w, h)) continue;
      wishes.push({
        ...said,
        sizes: sizesFrom(
          clamp(0.24 * room, SMALLEST, item.class === "continent" ? 38 : 24),
          SMALLEST,
          size,
        ),
        room: { kind: "about", x, y, room: Math.min(room, 200) },
      });
    }
  }
  if (look.lakeNames.on) {
    const { size } = look.lakeNames;
    const lakes = all("lakes").filter((item) => item.rank <= limit("lakeNames"));
    const seen = new Set<string | undefined>();
    for (const item of [...lakes].sort(byRank)) {
      const said = words(item, "lakeNames", "serif-italic");
      const spot = spotOn(item, at, w, h);
      if (said === null || spot === null || seen.has(said.names[0])) continue;
      if (spot.w + spot.h < 5) continue;
      seen.add(said.names[0]);
      wishes.push({
        ...said,
        sizes: sizesFrom(clamp(0.2 * Math.min(spot.w, 2 * spot.h), 14, 23), 14, size),
        room: { kind: "beside", spots: [spot], isRoomy: true },
      });
    }
  }
  if (look.provinceNames.on) {
    const { size } = look.provinceNames;
    const provinces = groundOf(all("provinces"), cut, at, w, h);
    const found: { wish: Wish; across: number }[] = [];
    provinces.land.forEach((item, i) => {
      const said = words(item, "provinceNames", "sans");
      if (said === null) return;
      const areas = new Set([i]);
      const across = acrossOf(provinces, areas);
      if (across < 2 * SMALLEST) return;
      found.push({
        across,
        wish: {
          ...said,
          sizes: sizesFrom(clamp(0.16 * across, 14, 20), 14, size),
          room: { kind: "area", ground: provinces, areas, spot: null, most: 0.3 },
        },
      });
    });
    found.sort((a, b) => b.across - a.across);
    wishes.push(...found.map(({ wish }) => wish));
  }
  if (look.riverNames.on) {
    const { size } = look.riverNames;
    const seen = new Set<string | undefined>();
    const rivers = all("rivers").filter((item) => item.rank <= limit("riverNames"));
    for (const item of [...rivers].sort(byRank)) {
      if (item.class === "lake-centerline") continue;
      const said = words(item, "riverNames", "serif-italic");
      if (said === null || seen.has(said.names[0])) continue;
      const spots = spotsAlong(item, cut, at, w, h);
      if (spots.length === 0) continue;
      seen.add(said.names[0]);
      wishes.push({
        ...said,
        sizes: [14 * size],
        room: { kind: "beside", spots, isRoomy: false },
      });
    }
  }
  return wishes;
}

/**
 * Where a lake is on the map: its largest piece. A map of fetched details has the names
 * of its lakes as points, with the room there is about them (make/details.ts).
 */
function spotOn(
  { parts, at: point, room = 0 }: CutItem,
  { k, dx, dy }: Placed,
  w: number,
  h: number,
): Spot | null {
  if (point !== undefined) {
    const [x, y] = [point[0] * k + dx, point[1] * k + dy];
    if (x < 0 || y < 0 || x > w || y > h) return null;
    return { x, y, w: 2 * room * k, h: 2 * room * k };
  }
  let best: Spot | null = null;
  for (const { box } of parts) {
    const spot = {
      x: ((box[0] + box[2]) / 2) * k + dx,
      y: ((box[1] + box[3]) / 2) * k + dy,
      w: (box[2] - box[0]) * k,
      h: (box[3] - box[1]) * k,
    };
    if (spot.x < 0 || spot.y < 0 || spot.x > w || spot.y > h) continue;
    if (best === null || spot.w + spot.h > best.w + best.h) best = spot;
  }
  return best;
}

/** Places along a river to write its name beside: along its longest part on the map. */
function spotsAlong(
  { parts }: CutItem,
  { arcs }: Pick<MapCut, "arcs">,
  { k, dx, dy }: Placed,
  w: number,
  h: number,
): Spot[] {
  let longest: { readonly length: number; readonly points: readonly number[] } | null =
    null;
  for (const { arcs: refs } of parts) {
    let points: number[] = [];
    let length = 0;
    const end = (): void => {
      if (longest === null || length > longest.length) longest = { length, points };
      points = [];
      length = 0;
    };
    for (const ref of refs) {
      const back = ref < 0;
      const { points: from, start, count } = arcs.at(-1, back ? ~ref : ref);
      for (let n = 0; n < count; n++) {
        const i = 2 * (start + (back ? count - 1 - n : n));
        const x = from[i]! * k + dx;
        const y = from[i + 1]! * k + dy;
        if (x < 0 || y < 0 || x > w || y > h) {
          end();
          continue;
        }
        const last = points.length - 2;
        if (last >= 0) length += far(x - points[last]!, y - points[last + 1]!);
        points.push(x, y);
      }
    }
    end();
  }
  const found = longest as {
    readonly length: number;
    readonly points: readonly number[];
  } | null;
  if (found === null || found.length < 60) return [];
  const { points, length } = found;
  return [0.5, 0.35, 0.65, 0.2, 0.8].map((share) => {
    let left = share * length;
    let i = 0;
    for (; i + 3 < points.length - 2; i += 2) {
      const step = far(points[i + 2]! - points[i]!, points[i + 3]! - points[i + 1]!);
      if (left <= step) break;
      left -= step;
    }
    return { x: points[i]!, y: points[i + 1]!, w: 2, h: 2 };
  });
}

// ---------------------------------------------------------------------------
// Kept
// ---------------------------------------------------------------------------

const NAME_LAYERS = [
  "places",
  "countryNames",
  "provinceNames",
  "seaNames",
  "regionNames",
  "riverNames",
  "lakeNames",
  "placeNames",
] as const satisfies readonly LayerName[];

interface Kept {
  readonly key: string;
  readonly room: NameRoom;
}

/** What a name stands on, all of it on nothing but water, or most of it on something. */
export type Under = "open sea" | "sea" | "lake" | "ice" | CutItem | null;

/** What the squares of a map show over the land, where it is not the land itself. */
const [ICE, LAKE] = [1, 2];

interface Sheet {
  readonly key: string;
  readonly ground: Ground;
  readonly surface: Uint8Array;
}

/** The names on a map, and what each of them, and each town, stands on. */
export interface NamesOnMap extends NamePlan {
  under(box: NameBox): Under;
}

/** The rooms of the last looks of a cut: finding room takes some milliseconds, and a drag of a name asks for each picture. */
const rooms = new WeakMap<MapCut, Kept[]>();
const sheets = new WeakMap<MapCut, Sheet>();
const plans = new WeakMap<MapModel, { cut: MapCut; aspect: number; plan: NamesOnMap }>();
const KEPT = 4;

const NOTHING: NamesOnMap = { names: [], towns: [], under: () => null };

/** The names on a map, in line units: the same for a map of any size. */
export function namesOn(
  model: MapModel,
  cut: MapCut,
  box: Pick<ElementBox, "w" | "h">,
): NamesOnMap {
  const { w, h, aspect } = sheetOf(box);
  // A strip with no room for a word, or no box at all.
  if (!(Math.min(w, h) > SMALLEST)) return NOTHING;
  const known = plans.get(model);
  if (known?.cut === cut && known.aspect === aspect) return known.plan;
  const at = placeCut(model.view, cut, { w, h });
  const look = layersOf(model, themeOf(model.theme));
  const where = [aspect, at.k, at.dx, at.dy].map((n) => n.toPrecision(9)).join(" ");
  const key = JSON.stringify([
    where,
    model.theme,
    model.language,
    model.recognition,
    [...model.disputed].sort(([a], [b]) => (a < b ? -1 : 1)),
    NAME_LAYERS.map((layer) => look[layer]),
  ]);
  const list = rooms.get(cut) ?? [];
  let kept = list.find((one) => one.key === key);
  let sheet = sheets.get(cut);
  if (sheet?.key !== where) {
    const ground = groundOf(cut.layers.get("land") ?? [], cut, at, w, h);
    sheet = { key: where, ground, surface: surfaceOf(cut, at, ground) };
    sheets.set(cut, sheet);
  }
  const { ground, surface } = sheet;
  if (kept === undefined) {
    const wishes = wishesOf(model, cut, look, at, { w, h }, ground);
    kept = { key, room: new NameRoom(w, h, ground, wishes) };
  }
  rooms.set(cut, [kept, ...list.filter((one) => one !== kept)].slice(0, KEPT));
  const shows = { ice: look.ice.on, lakes: look.lakes.on };
  const plan: NamesOnMap = {
    ...kept.room.plan(
      model.names,
      notesOn(model, cut, at.k, { w, h }).map((note) => note.box),
    ),
    under: (part) => underOf(part, ground, surface, shows),
  };
  plans.set(model, { cut, aspect, plan });
  return plan;
}

/** Where there is ice and lakes. */
function surfaceOf(cut: MapCut, at: Placed, { cols, rows }: Ground): Uint8Array {
  const surface = new Uint8Array(cols * rows);
  for (const [layer, kind] of [
    ["ice", ICE],
    ["lakes", LAKE],
  ] as const)
    for (const item of cut.layers.get(layer) ?? [])
      fillCells(item, cut, at, cols, rows, (from, to) =>
        surface.fill(kind, from, to + 1),
      );
  return surface;
}

/** What a box stands on: most of it, from a few squares along its middle. */
function underOf(
  [x0, y0, x1, y1]: NameBox,
  { cols, rows, owner, land }: Ground,
  surface: Uint8Array,
  shows: { readonly ice: boolean; readonly lakes: boolean },
): Under {
  const [c0, c1] = [x0, x1].map((x) => clamp(Math.floor(x / CELL), 0, cols - 1));
  const [r0, r1] = [y0, y1].map((y) => clamp(Math.floor(y / CELL), 0, rows - 1));
  let isOpen = true;
  for (let r = r0!; r <= r1! && isOpen; r++)
    for (let c = c0!; c <= c1! && isOpen; c++) isOpen = owner[r * cols + c] === WATER;
  if (isOpen) return "open sea";
  const row = clamp(Math.floor((y0 + y1) / 2 / CELL), 0, rows - 1);
  const found = [0.5, 0.1, 0.3, 0.7, 0.9].map((share): Under => {
    const col = clamp(Math.floor((x0 + share * (x1 - x0)) / CELL), 0, cols - 1);
    const at = row * cols + col;
    if (surface[at] === ICE && shows.ice) return "ice";
    if (surface[at] === LAKE && shows.lakes) return "lake";
    const area = owner[at]!;
    return area >= 0 ? land[area]! : area === WATER ? "sea" : null;
  });
  const count = (under: Under): number => found.filter((one) => one === under).length;
  return found.reduce((best, one) => (count(one) > count(best) ? one : best));
}

/** The name at a point of the map's box, or the town whose symbol is there; null where there is none. */
export function nameAt(
  { names, towns }: NamePlan,
  box: Pick<ElementBox, "w" | "h">,
  point: Point,
  reach: number,
): string | null {
  const unit = lineUnit(box);
  const [x, y] = [point.x / unit, point.y / unit];
  const near = Math.min(reach / unit, 6);
  let best: { readonly name: MapName; readonly far: number } | null = null;
  for (const name of names) {
    const [x0, y0, x1, y1] = name.box;
    const far = Math.max(x0 - x, x - x1, y0 - y, y - y1, 0);
    if (far <= near && far < (best?.far ?? Infinity)) best = { name, far };
  }
  if (best !== null) return best.name.id;
  const town = towns.find(
    (one) => Math.hypot(one.x - x, one.y - y) <= Math.max(one.radius, near),
  );
  return town?.id ?? null;
}
