// SPDX-License-Identifier: GPL-3.0-or-later

// Divides the land of the world. Every piece of land belongs to exactly one area: a
// country (`c:`) or a disputed area of our own list (`d:`), and to at most one province
// (`s:`), which lies whole in one area.

import { type Points, STEPS, toSteps } from "./grid.ts";
import { type Feature, lines, polygons, text } from "./natural-earth.ts";
import {
  NONE,
  overlay,
  type Overlay,
  type SourceArea,
  type SourcePolygon,
} from "./overlay.ts";
import { type Arc, arcsOf } from "./topology.ts";
import { squareKilometres } from "./thin.ts";

/** Where the land of an area comes from, by Natural Earth's own codes. */
export interface LandParts {
  /** `BRK_A3` in the layer of disputed areas. */
  readonly disputed?: readonly string[];
  /** `ADM0_A3` in the layer of countries. */
  readonly countries?: readonly string[];
  /** `adm1_code` in the layer of provinces. */
  readonly provinces?: readonly string[];
  /**
   * Only the pieces of a disputed area that lie within a box (west, south, east, north
   * in degrees), by its code: Natural Earth has two islands as one that we have as two.
   */
  readonly within?: Readonly<Record<string, readonly [number, number, number, number]>>;
  /** A piece of a country by lines that are not in Natural Earth. */
  readonly cut?: Cut;
}

/**
 * What lies inside some lines, but only the land of one country: the sea in them stays
 * sea, and where they go through a neighbour nothing happens. Positions in degrees.
 */
export interface Cut {
  readonly country: string;
  /**
   * West, south, east, north, side by side at the most. One that reaches across the date
   * line is two.
   */
  readonly boxes?: readonly (readonly [number, number, number, number])[];
  /** Longitude and latitude; the last point is joined to the first. */
  readonly outline?: readonly (readonly [number, number])[];
}

export interface LandSources {
  readonly countries: readonly Feature[];
  readonly disputedAreas: readonly Feature[];
  readonly provinces: readonly Feature[];
  readonly boundaryLines: readonly Feature[];
  /** Kinds of border by the areas on both sides, before Natural Earth's own. */
  readonly borderKind: (one: string, other: string) => BorderKind | undefined;
  /** Land that is not its country's in Natural Earth: area id to parts, strongest last. */
  readonly parts: ReadonlyMap<string, LandParts>;
  /** The id of a province: its own, or that of the province it is merged into. */
  readonly provinceId: (province: Feature) => string | undefined;
  /** The country an area is part of unless the user chooses otherwise, or itself. */
  readonly partOf: (area: string) => string;
}

/** What kind of border it is; the borders of disputed areas have a kind too. */
export type BorderKind = "border" | "ceasefire" | "unsettled";

export interface Land {
  readonly points: Points;
  /** Their sides are landLabel()s, and those between two areas have their kinds. */
  readonly arcs: readonly Arc[];
  /** Area ids, sorted; the number of an area is its place here. */
  readonly areas: readonly string[];
  /**
   * Province ids, sorted, and the area each lies in: the country, for one that lies in
   * several areas that are part of it.
   */
  readonly provinces: readonly { readonly id: string; readonly area: number }[];
  /** What was changed to make the layers fit, for the log. */
  readonly notes: readonly string[];
}

const PROVINCE_SLOTS = 65_536;
export const landLabel = (area: number, province: number): number =>
  area < 0 ? -1 : area * PROVINCE_SLOTS + province + 1;
export const areaOfLabel = (label: number): number =>
  label < 0 ? -1 : Math.floor(label / PROVINCE_SLOTS);
export const provinceOfLabel = (label: number): number =>
  label < 0 ? -1 : (label % PROVINCE_SLOTS) - 1;

/** A face narrower than this many kilometres is a gap between two layers, not land. */
const GAP_WIDTH = 0.1;

export function divideLand(sources: LandSources): Land {
  const { countries, disputedAreas, provinces } = sources;
  // Which parts of the layers belong to an area other than their country. Only the
  // disputed areas that are used are laid over: the others overlap them.
  const byCountry = new Map<string, string>();
  const byProvince = new Map<string, string>();
  const pieces: SourceArea[] = [];
  const pieceIds: string[] = [];
  /** The country a piece is cut out of; the others take what they cover. */
  const cutFrom: (string | undefined)[] = [];
  for (const [id, parts] of sources.parts) {
    for (const code of parts.countries ?? []) byCountry.set(code, id);
    for (const code of parts.provinces ?? []) byProvince.set(code, id);
    for (const code of parts.disputed ?? []) {
      const area = disputedAreas.find((feature) => text(feature, "brk_a3") === code);
      if (!area) throw new Error(`Natural Earth has no disputed area "${code}".`);
      const box = parts.within?.[code]?.map(toSteps);
      const inside = polygons(area).filter(
        ([outer]) =>
          !box ||
          outer!.every(
            ([x, y]) => x >= box[0]! && y >= box[1]! && x <= box[2]! && y <= box[3]!,
          ),
      );
      if (inside.length === 0) throw new Error(`Nothing of "${code}" is in its box.`);
      pieces.push({ polygons: inside });
      pieceIds.push(id);
      cutFrom.push(undefined);
    }
    if (parts.cut) {
      pieces.push({ polygons: cutPolygons(parts.cut) });
      pieceIds.push(id);
      cutFrom.push(parts.cut.country);
    }
  }
  const missing = (
    codes: Iterable<string>,
    features: readonly Feature[],
    key: string,
  ) => {
    const known = new Set(features.map((feature) => text(feature, key)));
    for (const code of codes) {
      if (!known.has(code)) throw new Error(`Natural Earth has no ${key} "${code}".`);
    }
  };
  missing(byCountry.keys(), countries, "adm0_a3");
  missing(byProvince.keys(), provinces, "adm1_code");

  const toArea = (feature: Feature): SourceArea => ({ polygons: polygons(feature) });
  const faces = overlay([countries.map(toArea), pieces, provinces.map(toArea)]);

  const countryIds = countries.map((country) => {
    const code = text(country, "adm0_a3");
    const own = byCountry.get(code);
    if (own !== undefined) return own;
    const iso = text(country, "iso_a3_eh");
    if (!/^[A-Z]{3}$/.test(iso))
      throw new Error(`"${code}" has no ISO code and no area.`);
    return `c:${iso}`;
  });
  const provinceAreas = provinces.map((p) => byProvince.get(text(p, "adm1_code")));
  const provinceIds = provinces.map(sources.provinceId);
  const countryOfProvince = provinces.map((province) => {
    const code = text(province, "adm0_a3");
    const index = countries.findIndex((country) => text(country, "adm0_a3") === code);
    return index === -1 ? undefined : countryIds[index];
  });

  const notes: string[] = [];
  const areaIds: (string | undefined)[] = [];
  const faceProvinces: (string | undefined)[] = [];
  for (const loop of faces.loops) {
    const [country, laidOver, province] = loop.labels as [number, number, number];
    const cut = laidOver === NONE ? undefined : cutFrom[laidOver];
    // What lies inside the lines of a cut is not land for that.
    const piece = cut === undefined ? laidOver : NONE;
    let area: string | undefined;
    if (country !== NONE) area = countryIds[country];
    else if (piece !== NONE || province !== NONE) {
      // Land that the layer of countries lacks: an island, unless it is a mere gap.
      const size = squareKilometres(
        loop.area,
        faces.points.ys[faces.from[loop.start >> 1]!]!,
      );
      const width = size / ((loop.length * 40_030) / STEPS);
      if (loop.area <= 0 || width >= GAP_WIDTH) {
        area = province !== NONE ? countryOfProvince[province] : undefined;
        area ??= piece !== NONE ? pieceIds[piece] : undefined;
      }
    }
    if (area !== undefined) {
      if (province !== NONE) area = provinceAreas[province] ?? area;
      if (piece !== NONE) area = pieceIds[piece];
      if (cut === area) area = pieceIds[laidOver];
    }
    areaIds.push(area);
    faceProvinces.push(
      area !== undefined && province !== NONE ? provinceIds[province] : undefined,
    );
  }
  joinGaps(faces, areaIds, faceProvinces, notes);

  for (const [index, id] of pieceIds.entries()) {
    if (cutFrom[index] !== undefined && !areaIds.includes(id))
      throw new Error(`${cutFrom[index]} has no land inside the lines of ${id}.`);
  }

  // A province lies in the country that has the most of it; elsewhere it gives way. It
  // keeps what is part of that country unless the user chooses otherwise: Gujarat is
  // whole although Pakistan claims Junagadh. It lies in a disputed area only when all of
  // it does.
  const sizes = new Map<string, Map<string, number>>();
  faces.loops.forEach((loop, index) => {
    const area = areaIds[index];
    const province = faceProvinces[index];
    if (area === undefined || province === undefined) return;
    const size = squareKilometres(
      loop.area,
      faces.points.ys[faces.from[loop.start >> 1]!]!,
    );
    const per = sizes.get(province) ?? new Map<string, number>();
    sizes.set(province, per);
    per.set(area, (per.get(area) ?? 0) + (loop.area > 0 ? size : -size));
  });
  const areas = [...new Set(areaIds.filter((id) => id !== undefined))].sort();
  const home = new Map<string, string>();
  for (const [province, per] of sizes) {
    const countries = new Map<string, number>();
    for (const [area, size] of per) {
      const country = sources.partOf(area);
      countries.set(country, (countries.get(country) ?? 0) + size);
    }
    const [country, whole] = [...countries].sort((a, b) => b[1] - a[1])[0]!;
    // Splinters do not count.
    const [area] = [...per].find(([, size]) => size > whole * 0.99) ?? [];
    home.set(province, area ?? country);
    for (const [area, size] of per) {
      if (sources.partOf(area) !== country && size >= 1) {
        notes.push(
          `${province} lies in ${country}; ${Math.round(size)} km² in ${area} are without a province`,
        );
      }
    }
  }
  const provinceList = [...home.keys()].sort().map((id) => ({
    id,
    area: areas.indexOf(home.get(id)!),
  }));
  const areaNumber = new Map(areas.map((id, index) => [id, index]));
  const provinceNumber = new Map(provinceList.map(({ id }, index) => [id, index]));
  const labels = areaIds.map((area, index) => {
    if (area === undefined) return -1;
    const province = faceProvinces[index];
    const inside =
      province !== undefined &&
      sources.partOf(home.get(province)!) === sources.partOf(area);
    return landLabel(areaNumber.get(area)!, inside ? provinceNumber.get(province)! : -1);
  });

  const count = faces.from.length;
  const left = new Int32Array(count);
  const right = new Int32Array(count);
  for (let s = 0; s < count; s++) {
    left[s] = labels[faces.loopOf[2 * s]!]!;
    right[s] = labels[faces.loopOf[2 * s + 1]!]!;
  }
  const arcs = arcsOf(faces.points, faces.from, faces.to, left, right);
  return {
    points: faces.points,
    arcs: withKinds(faces.points, arcs, areas, sources),
    areas,
    provinces: provinceList,
    notes,
  };
}

/**
 * How near a pole a cut goes, in degrees: 100 metres. There all longitudes are one place,
 * and an area with a corner in it has none of the shapes the rest of the script knows.
 * The country a sector is cut from keeps the ground round the pole itself.
 */
const LAST_LATITUDE = 89.999;

function cutPolygons({ boxes = [], outline }: Cut): SourcePolygon[] {
  const rings = boxes.map(([west, south, east, north]) => [
    [west, south] as const,
    [west, north] as const,
    [east, north] as const,
    [east, south] as const,
  ]);
  return [...rings, ...(outline ? [outline] : [])].map((ring) => [
    [...ring, ring[0]!].map(
      ([x, y]) =>
        [
          toSteps(x),
          toSteps(Math.max(-LAST_LATITUDE, Math.min(LAST_LATITUDE, y))),
        ] as const,
    ),
  ]);
}

/**
 * Thin faces between two layers that do not meet exactly take the area and the province
 * of the neighbour they have the longest side with. The largest face of an area or a
 * province is no gap, however thin: the Vatican is 150 metres by this measure.
 */
function joinGaps(
  faces: Overlay,
  areaIds: (string | undefined)[],
  provinceIds: (string | undefined)[],
  notes: string[],
): void {
  const largest = new Map<string, number>();
  for (const [index, loop] of faces.loops.entries()) {
    for (const id of [areaIds[index], provinceIds[index]]) {
      if (id === undefined) continue;
      const before = largest.get(id);
      if (before === undefined || loop.area > faces.loops[before]!.area) {
        largest.set(id, index);
      }
    }
  }
  for (const [index, loop] of faces.loops.entries()) {
    if (loop.area <= 0) continue;
    if (
      [areaIds[index], provinceIds[index]].some((id) => id && largest.get(id) === index)
    ) {
      continue;
    }
    const y = faces.points.ys[faces.from[loop.start >> 1]!]!;
    const size = squareKilometres(loop.area, y);
    if (size / ((loop.length * 40_030) / STEPS) >= GAP_WIDTH) continue;
    const sides = new Map<number, number>();
    let half = loop.start;
    do {
      const other = faces.loopOf[half ^ 1]!;
      const s = half >> 1;
      const length = Math.hypot(
        faces.points.dx(faces.from[s]!, faces.to[s]!),
        faces.points.dy(faces.from[s]!, faces.to[s]!),
      );
      sides.set(other, (sides.get(other) ?? 0) + length);
      half = faces.next[half]!;
    } while (half !== loop.start);
    const [best] = [...sides].sort((a, b) => b[1] - a[1])[0]!;
    // A thin island is an island.
    if (sides.size === 1 && areaIds[best] === undefined) continue;
    if (areaIds[best] !== areaIds[index] || provinceIds[best] !== provinceIds[index]) {
      if (areaIds[best] !== areaIds[index] && size >= 0.05) {
        notes.push(
          `a gap of ${size.toFixed(2)} km² goes from ${areaIds[index] ?? "the sea"} to ${areaIds[best] ?? "the sea"}`,
        );
      }
      areaIds[index] = areaIds[best];
      provinceIds[index] = provinceIds[best];
    }
  }
}

/** The kinds of each arc between two areas, from Natural Earth's boundary lines. */
function withKinds(
  points: Points,
  arcs: readonly Arc[],
  areas: readonly string[],
  { boundaryLines, borderKind }: LandSources,
): Arc[] {
  const kindOf = new Map<string, BorderKind>();
  const key = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const line of boundaryLines) {
    const kind = borderKindOf(text(line, "featurecla"));
    if (kind === "border") continue;
    for (const part of lines(line)) {
      let previous = points.add(part[0]![0], part[0]![1]);
      for (const [x, y] of part.slice(1)) {
        const point = points.add(x, y);
        kindOf.set(key(previous, point), kind);
        previous = point;
      }
    }
  }
  return arcs.map((arc) => {
    const left = areaOfLabel(arc.left);
    const right = areaOfLabel(arc.right);
    if (left === right || left < 0 || right < 0) return arc;
    const known = borderKind(areas[left]!, areas[right]!);
    const kinds = new Map<BorderKind, number>();
    for (let i = 1; i < arc.points.length; i++) {
      const a = arc.points[i - 1]!;
      const b = arc.points[i]!;
      const kind = known ?? kindOf.get(key(a, b)) ?? "border";
      const length = Math.hypot(points.dx(a, b), points.dy(a, b));
      kinds.set(kind, (kinds.get(kind) ?? 0) + length);
    }
    return { ...arc, kinds };
  });
}

function borderKindOf(natural: string): BorderKind {
  if (/line of control/i.test(natural)) return "ceasefire";
  if (/indefinite|indetermina|disputed/i.test(natural)) return "unsettled";
  return "border";
}
