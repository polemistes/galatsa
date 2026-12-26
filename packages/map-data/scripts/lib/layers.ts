// SPDX-License-Identifier: GPL-3.0-or-later

// Makes the layers of the map from the source files, at the three levels.
//
// The two coarser levels are made from the finest one, not from Natural Earth's own
// coarser files: every disputed area is then an area of its own at every level (theirs
// has none at 1:110m, and puts Crimea in Russia there), the ids are the same, and a map
// that goes from one level to the next while its view is chosen does not jump.

import { type Box, boxOf, joinBoxes } from "./boxes.ts";
import { Points } from "./grid.ts";
import { areaOfLabel, type Land, provinceOfLabel } from "./land.ts";
import { type Feature, number } from "./natural-earth.ts";
import {
  joinLines,
  keepStraight,
  ringArcs,
  ringSize,
  ringsOf,
  thinRings,
  unitedRings,
} from "./shapes.ts";
import { squareKilometres, thin } from "./thin.ts";
import {
  type Arc,
  joinArcs,
  type PolygonRefs,
  polygonsOf,
  ringMeasure,
  ringPoints,
} from "./topology.ts";
import type { Item, LayerFile } from "./write.ts";

export interface Level {
  readonly name: "10m" | "50m" | "110m";
  /** Points whose triangle is under this many square kilometres go. */
  readonly points: number;
  /** Islands, lakes and other pieces under this many square kilometres go. */
  readonly pieces: number;
  /** How far, in kilometres, a line may bend away from the source's straight one. */
  readonly straight: number;
  /** The highest rank that is in a layer; without a value here, everything is. */
  readonly ranks: Readonly<Record<string, number>>;
}

/**
 * The points left out are about two pixels wide on a map as large as the level is meant
 * for: 2 500 km and up for 1:50m, the whole world for 1:110m. The ranks are where Natural
 * Earth's own coarser files stop, but for roads and railways, which those do not have.
 */
export const LEVELS: readonly Level[] = [
  // Pieces of a hundredth are splinters, too thin to have an inside.
  { name: "10m", points: 0, pieces: 0.01, straight: 0.1, ranks: {} },
  {
    name: "50m",
    points: 6,
    pieces: 8,
    straight: 1,
    ranks: {
      lakes: 5,
      ice: 5,
      seas: 5.7,
      regions: 5.3,
      rivers: 5,
      places: 5.6,
      urban: 5,
      roads: 4,
      rail: 4,
    },
  },
  {
    name: "110m",
    points: 250,
    pieces: 800,
    straight: 6,
    ranks: { lakes: 2, ice: 2.1, seas: 2, regions: 2, rivers: 2.1, places: 4 },
  },
];

const highest = (level: Level, layer: string): number => level.ranks[layer] ?? Infinity;

type Draft = Omit<LayerFile, "data">;

// ---------------------------------------------------------------------------------------
// Land and provinces

export interface LandDetails {
  readonly rank: (area: string) => number;
  readonly tint: (area: string) => number;
  readonly provinceRank: (province: string) => number;
  /** The country an area is part of unless the user chooses otherwise, or itself. */
  readonly partOf: (area: string) => string;
  readonly extra: Readonly<Record<string, unknown>>;
}

/** The land at one level, and the provinces where the level has them. */
export function landLayers(land: Land, level: Level, details: LandDetails): Draft[] {
  const { points } = land;
  const withProvinces = level.name !== "110m";
  let arcs: Arc[] = withProvinces
    ? land.arcs.map((arc) => ({ ...arc }))
    : joinArcs(points, land.arcs, areaOfLabel);
  if (level.points > 0) {
    arcs = withoutSmallIslands(points, arcs, level.pieces);
    const thinned = thin(
      points,
      arcs.map((arc) => arc.points),
      level.points,
    );
    arcs = arcs.map((arc, index) => ({ ...arc, points: thinned[index]! }));
  }
  arcs = arcs.map((arc) => ({
    ...arc,
    points: keepStraight(points, arc.points, level.straight),
  }));

  const coast = joinArcs(points, arcs, areaOfLabel);
  const areaPolygons = polygonsOf(points, coast, areaOfLabel);
  const items: Item[] = land.areas.map((id, index) => ({
    id,
    class: id.startsWith("d:") ? "disputed" : "country",
    rank: details.rank(id),
    tint: details.tint(id),
    polygons: areaPolygons.get(index)!,
    box: boxOfPolygons(points, coast, areaPolygons.get(index)!),
  }));
  const areaId = (label: number): string | undefined =>
    label < 0 ? undefined : land.areas[areaOfLabel(label)];
  for (const [index, arc] of coast.entries()) {
    const ends = [areaId(arc.left), areaId(arc.right)] as const;
    items.push({
      class: ends.includes(undefined) ? "coast" : mainKind(arc),
      rank: 0,
      lines: [index],
      box: boxOf(points, arc.points),
      between: ends,
    });
  }
  const drafts: Draft[] = [
    {
      layer: "land",
      level: level.name,
      classes: [
        ["country", "area"],
        ["disputed", "area"],
        ["coast", "line"],
        ["border", "line"],
        ["ceasefire", "line"],
        ["unsettled", "line"],
      ],
      items,
      arcs: coast.map((arc) => arc.points),
      points,
      extra: details.extra,
    },
  ];
  if (!withProvinces) return drafts;

  const provincePolygons = polygonsOf(points, arcs, provinceOfLabel);
  const provinceItems: Item[] = [];
  for (const [index, { id, area }] of land.provinces.entries()) {
    const polygons = provincePolygons.get(index);
    // A province of small islands only is gone at the coarser level.
    if (!polygons) continue;
    provinceItems.push({
      id,
      class: "province",
      rank: details.provinceRank(id),
      in: land.areas[area]!,
      polygons,
      box: boxOfPolygons(points, arcs, polygons),
    });
  }
  const known = new Set(provinceItems.map((item) => item.id));
  const provinceId = (label: number): string | undefined => {
    const id = label < 0 ? undefined : land.provinces[provinceOfLabel(label)]?.id;
    return known.has(id) ? id : undefined;
  };
  for (const [index, arc] of arcs.entries()) {
    // Lines between provinces of one country: the others are borders or coast already.
    // The one between Donetsk and Luhansk is both, for who has them otherwise.
    if (arc.left < 0 || arc.right < 0) continue;
    if (provinceOfLabel(arc.left) === provinceOfLabel(arc.right)) continue;
    const [left, right] = [arc.left, arc.right].map((label) =>
      details.partOf(land.areas[areaOfLabel(label)]!),
    );
    if (left !== right) continue;
    provinceItems.push({
      class: "province-border",
      rank: 0,
      in: land.areas[areaOfLabel(arc.left)]!,
      lines: [index],
      box: boxOf(points, arc.points),
      between: [provinceId(arc.left), provinceId(arc.right)],
    });
  }
  drafts.push({
    layer: "provinces",
    level: level.name,
    classes: [
      ["province", "area"],
      ["province-border", "line"],
    ],
    items: provinceItems,
    arcs: arcs.map((arc) => arc.points),
    points,
    refs: [...provinceItems.flatMap((item) => item.id ?? []), ...land.areas],
  });
  return drafts;
}

/** The kind most of a border has. */
function mainKind(arc: Arc): string {
  const [first] = [...(arc.kinds ?? [])].sort((a, b) => b[1] - a[1]);
  return first?.[0] ?? "border";
}

/** Leaves out islands, but for the largest piece of each area and of each province. */
function withoutSmallIslands(points: Points, arcs: readonly Arc[], limit: number): Arc[] {
  const largest = new Map<number, number>();
  const size = (arc: Arc): number =>
    squareKilometres(ringMeasure(points, arc.points).area, points.ys[arc.points[0]!]!);
  const island = (arc: Arc): boolean =>
    arc.points[0] === arc.points.at(-1) && (arc.left < 0 || arc.right < 0);
  const land = (arc: Arc): number => Math.max(arc.left, arc.right);
  for (const arc of arcs) {
    const area = areaOfLabel(land(arc));
    if (area < 0) continue;
    const mine = island(arc) ? size(arc) : Infinity;
    if (mine > (largest.get(area) ?? 0)) largest.set(area, mine);
  }
  return arcs.filter(
    (arc) =>
      !island(arc) ||
      size(arc) >= limit ||
      size(arc) === largest.get(areaOfLabel(land(arc))),
  );
}

function boxOfPolygons(
  points: Points,
  arcs: readonly Arc[],
  polygons: readonly PolygonRefs[],
): Box {
  return joinBoxes(
    polygons.map((polygon) => boxOf(points, ringPoints(arcs, polygon[0]!))),
  );
}

// ---------------------------------------------------------------------------------------
// Areas by themselves

export interface AreaLayer {
  readonly layer: string;
  readonly features: readonly Feature[];
  readonly id?: (feature: Feature) => string | undefined;
  /** Features with the same text here lie side by side and become one, without lines. */
  readonly unite?: (feature: Feature) => string | undefined;
  readonly class: (feature: Feature) => string;
  readonly rank: (feature: Feature) => number;
  /** Seas and regions are only where a name goes: they are never drawn. */
  readonly forNames?: boolean;
}

export function areaLayer(source: AreaLayer, level: Level): Draft {
  const points = new Points(0);
  const groups = new Map<string, Feature[]>();
  for (const [index, feature] of source.features.entries()) {
    if (source.rank(feature) > highest(level, source.layer)) continue;
    const key = source.id?.(feature) ?? source.unite?.(feature) ?? String(index);
    const group = groups.get(key);
    if (group) group.push(feature);
    else groups.set(key, [feature]);
  }
  const limits = source.forNames
    ? { points: Math.max(level.points, 25), pieces: Math.max(level.pieces, 25) }
    : level;
  const arcs: Arc[] = [];
  const items: Item[] = [];
  for (const features of groups.values()) {
    const first = features[0]!;
    const id = source.id?.(first);
    const all =
      features.length > 1 && source.unite?.(first) !== undefined
        ? unitedRings(points, features)
        : features.flatMap((feature) => ringsOf(points, feature));
    const largest = Math.max(...all.map((ring) => ringSize(points, ring)));
    let rings = all;
    if (limits.pieces > 0) {
      const whole = rings.filter((ring) => ringSize(points, ring) === largest);
      const rest = rings.filter((ring) => ringSize(points, ring) !== largest);
      rings = [
        // Something with an id stays, however small.
        ...thinRings(points, whole, limits.points, id === undefined ? limits.pieces : 0),
        ...thinRings(points, rest, limits.points, limits.pieces),
      ];
    }
    if (rings.length === 0) continue;
    const straight = rings.map((ring) => keepStraight(points, ring, level.straight));
    const before = arcs.length;
    const own = ringArcs(straight, 0);
    arcs.push(...own);
    const polygons = polygonsOf(points, own, (label) => label)
      .get(0)!
      .map((polygon) => polygon.map((ring) => ring.map((ref) => shift(ref, before))));
    items.push({
      ...(id === undefined ? {} : { id }),
      class: source.class(first),
      rank: Math.min(...features.map(source.rank)),
      polygons,
      box: boxOfPolygons(points, arcs, polygons),
    });
  }
  items.sort((a, b) => a.rank - b.rank);
  return {
    layer: source.layer,
    level: level.name,
    classes: [...new Set(source.features.map(source.class))]
      .sort()
      .map((name) => [name, "area"] as const),
    items,
    arcs: arcs.map((arc) => arc.points),
    points,
  };
}

const shift = (ref: number, by: number): number => (ref >= 0 ? ref + by : ref - by);

// ---------------------------------------------------------------------------------------
// Lines

export interface LineLayer {
  readonly layer: string;
  readonly features: readonly Feature[];
  readonly id?: (feature: Feature) => string | undefined;
  readonly class: (feature: Feature) => string;
  readonly rank: (feature: Feature) => number;
}

export function lineLayer(source: LineLayer, level: Level): Draft {
  const points = new Points(0);
  const kinds = new Map<string, { id?: string; class: string; rank: number }>();
  const pieces = source.features
    .filter((feature) => source.rank(feature) <= highest(level, source.layer))
    .map((feature) => {
      const id = source.id?.(feature);
      const kind = { class: source.class(feature), rank: source.rank(feature) };
      const group = [id ?? "", kind.class, kind.rank].join("\n");
      kinds.set(group, { ...(id === undefined ? {} : { id }), ...kind });
      return { feature, group };
    });
  const arcs: number[][] = [];
  const items: Item[] = [];
  for (const [group, list] of joinLines(points, pieces)) {
    if (list.length === 0) continue;
    const kind = kinds.get(group)!;
    const thinned = level.points > 0 ? thin(points, list, level.points) : list;
    const numbers = thinned.map((line) => {
      arcs.push(line);
      return arcs.length - 1;
    });
    // A river is one thing however many arms it has; roads have no name to hold them.
    const parts = kind.id === undefined ? numbers.map((n) => [n]) : [numbers];
    for (const lines of parts) {
      items.push({
        ...kind,
        lines,
        box: joinBoxes(lines.map((n) => boxOf(points, arcs[n]!))),
      });
    }
  }
  items.sort((a, b) => a.rank - b.rank);
  return {
    layer: source.layer,
    level: level.name,
    classes: [...new Set(source.features.map(source.class))]
      .sort()
      .map((name) => [name, "line"] as const),
    items,
    arcs,
    points,
  };
}

// ---------------------------------------------------------------------------------------
// Places

export interface PlaceLayer {
  readonly features: readonly Feature[];
  readonly id: (feature: Feature) => string;
  readonly class: (feature: Feature) => string;
  readonly rank: (feature: Feature) => number;
  /** The area a place lies in. */
  readonly in: (feature: Feature) => string | undefined;
}

export function placeLayer(
  source: PlaceLayer,
  areas: readonly string[],
  level: Level,
): Draft {
  const points = new Points(0);
  const items = source.features
    .filter((feature) => source.rank(feature) <= highest(level, "places"))
    .map((feature): Item => {
      const [longitude, latitude] = feature.coordinates as [number, number];
      const area = source.in(feature);
      return {
        id: source.id(feature),
        class: source.class(feature),
        rank: source.rank(feature),
        at: points.add((longitude * 1e7) / 360, (latitude * 1e7) / 360),
        ...(area === undefined ? {} : { in: area }),
        population: Math.max(0, Math.round(number(feature, "pop_max") ?? 0)),
      };
    })
    .sort((a, b) => a.rank - b.rank || b.population! - a.population!);
  return {
    layer: "places",
    level: level.name,
    classes: [...new Set(source.features.map(source.class))]
      .sort()
      .map((name) => [name, "point"] as const),
    items,
    arcs: [],
    points,
    refs: areas,
  };
}
