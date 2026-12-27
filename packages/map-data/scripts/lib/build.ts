// SPDX-License-Identifier: GPL-3.0-or-later

// From the source files to the data files: which layers there are, what goes into them,
// and what our own files in sources/ change.

import { SOURCE_SET } from "../../src/format.ts";
import { foldName } from "../../src/names.ts";
import {
  DEFAULT_RECOGNITION,
  type Placing,
  type Recognition,
  type Standing,
} from "../../src/standings.ts";
import { AreaFinder, type Place, ViewBoxes } from "./finding.ts";
import { joinBoxes } from "./boxes.ts";
import { putLayer } from "./divide.ts";
import { POLE, toSteps, wrap } from "./grid.ts";
import type { KnownId } from "./ids.ts";
import {
  areaOfLabel,
  type BorderKind,
  divideLand,
  type Land,
  type LandParts,
} from "./land.ts";
import {
  type AreaLayer,
  areaLayer,
  landLayers,
  LEVELS,
  lineLayer,
  placeLayer,
} from "./layers.ts";
import {
  leaveOutPoints,
  movePlaces,
  type PlacePosition,
  type SeaPoints,
} from "./moves.ts";
import { type Named, namesFiles } from "./names-files.ts";
import { type Names, namesOf, type OwnName } from "./names.ts";
import { checkOwnNames, ownNamesById, parseOwnNames } from "./own-names.ts";
import { type Feature, number, polygons, readFeatures, text } from "./natural-earth.ts";
import { riverIds } from "./rivers.ts";
import type { Labels } from "./wikidata.ts";
import type { LayerFile } from "./write.ts";

// ---------------------------------------------------------------------------------------
// Our own files

interface Source {
  readonly title: string;
  readonly url: string;
}

/** How one set of borders has an area, and where that is written. */
interface PlacementSource {
  readonly as: Placing;
  readonly note: string;
  readonly sources: readonly Source[];
  /** The day the sources were read. */
  readonly read: string;
}

export interface AreasFile {
  /** The sets of borders that are filled in; the first is the default. */
  readonly recognitions: readonly Recognition[];
  /** Areas that have been divided since an earlier edition. */
  readonly replaced: Readonly<Record<string, readonly string[]>>;
  readonly disputed: readonly {
    readonly id: string;
    readonly from: LandParts;
    readonly names: { nb: string; nn: string; en: string; source: string };
    /** By the id of the set. For one without an entry, no source was found. */
    readonly placements: Readonly<Record<string, PlacementSource>>;
    readonly controlledBy: readonly string[];
    readonly claimedBy: readonly string[];
    readonly country?: string;
    readonly note: string;
    readonly sources: readonly Source[];
  }[];
  readonly territories: readonly {
    readonly id: string;
    readonly of: string;
    /** When missing, an area of its own in every set. */
    readonly placements?: Readonly<Record<string, PlacementSource>>;
  }[];
  readonly land: readonly ({
    readonly area: string;
    /** For a country that Natural Earth has no names for. */
    readonly names?: { nb: string; nn: string; en: string };
  } & LandParts)[];
  readonly borders: {
    readonly lines: readonly {
      readonly between: readonly [readonly string[], readonly string[]];
      readonly kind: BorderKind;
    }[];
  };
}

export interface NamesFile {
  /** Countries that have no land but disputed areas. */
  readonly landless: readonly {
    readonly id: string;
    readonly nb: string;
    readonly nn: string;
    readonly en: string;
  }[];
  /** Things that Natural Earth has given the Wikidata item of something else. */
  readonly wrongWikidata: readonly { readonly id: string }[];
}

export interface FixesFile {
  /** Provinces that have become one, which has an id of our own. */
  readonly mergedProvinces: readonly {
    readonly id: string;
    readonly codes: readonly string[];
    readonly nb: string;
    readonly nn: string;
    readonly en: string;
  }[];
  readonly placeClasses: readonly { readonly id: string; readonly class: string }[];
  /** Towns that Natural Earth has in the wrong place. */
  readonly placePositions: readonly PlacePosition[];
  /** Seas that Natural Earth has going into another water. */
  readonly seaPoints: readonly SeaPoints[];
}

export interface BuildSources {
  /** The text of a file of Natural Earth's. */
  readonly text: (name: string) => Promise<string>;
  readonly labels: (ids: readonly string[]) => Promise<ReadonlyMap<string, Labels>>;
  /** One of our own files. */
  readonly read: <T>(name: string) => Promise<T>;
  /** Our own list of names; see own-names.ts. */
  readonly ownNames: () => Promise<string>;
}

export interface Built {
  readonly files: Map<string, Uint8Array>;
  readonly ids: KnownId[];
  readonly notes: readonly string[];
}

// ---------------------------------------------------------------------------------------

const rankOf =
  (key: string, missing: number) =>
  (feature: Feature): number =>
    number(feature, key) ?? missing;

/** Ids made of Natural Earth's own lasting number. */
const idOf =
  (prefix: string) =>
  (feature: Feature): string =>
    `${prefix}:${text(feature, "ne_id")}`;
const placeId = idOf("p");

/** What each prefix's rank is taken from, and what it is when that is missing. */
const RANKS: Readonly<Record<string, (feature: Feature) => number>> = {
  c: rankOf("min_label", 5),
  s: rankOf("min_zoom", 10),
  p: rankOf("min_zoom", 7),
  l: rankOf("min_zoom", 7),
  r: rankOf("min_zoom", 7),
  m: rankOf("min_label", 7),
  g: rankOf("min_label", 6),
};
const DISPUTED_RANK = 5;

export async function buildFiles(sources: BuildSources): Promise<Built> {
  const load = async (name: string): Promise<Feature[]> =>
    readFeatures(await sources.text(`ne_10m_${name}.geojson`));
  const areas = await sources.read<AreasFile>("areas.json");
  const notNames = await sources.read<NamesFile>("names.json");
  const ownNames = parseOwnNames(await sources.ownNames());
  const fixes = await sources.read<FixesFile>("fixes.json");

  const countries = await load("admin_0_countries");
  const provinces = await load("admin_1_states_provinces");
  const places = movePlaces(
    await load("populated_places"),
    fixes.placePositions,
    placeId,
  );
  const allSeas = leaveOutPoints(
    await load("geography_marine_polys"),
    fixes.seaPoints,
    idOf("m"),
  );
  const seas = allSeas.filter(
    // This layer is only for names, so what has none is left out; and the mouths of
    // great rivers, which are in the layer of rivers.
    (sea) => text(sea, "name") !== "" && text(sea, "featurecla") !== "river",
  );
  const regions = await load("geography_regions_polys");
  const lakes = [
    ...(await load("lakes")),
    ...(await load("lakes_europe")),
    ...(await load("lakes_north_america")),
    ...(await load("lakes_australia")),
  ];
  const riverSources = [
    ...(await load("rivers_lake_centerlines")).map((feature) => ({
      feature,
      main: true,
    })),
    ...(await load("rivers_europe")).map((feature) => ({ feature, main: false })),
    ...(await load("rivers_north_america")).map((feature) => ({ feature, main: false })),
    ...(await load("rivers_australia")).map((feature) => ({ feature, main: false })),
  ];
  const rivers = riverSources.map(({ feature }) => feature);
  const roads = await load("roads");
  const rail = await load("railroads");
  const urban = await load("urban_areas");
  const ice = [
    ...(await load("glaciated_areas")),
    ...(await load("antarctic_ice_shelves_polys")),
  ];

  // Land
  const mergedInto = new Map(
    fixes.mergedProvinces.flatMap(({ id, codes }) =>
      codes.map((code) => [code, id] as const),
    ),
  );
  const provinceId = (province: Feature): string | undefined =>
    mergedInto.get(text(province, "adm1_code")) ??
    // A few pieces are not provinces: they have no name.
    (text(province, "name") === "" ? undefined : idOf("s")(province));
  const parts = new Map<string, LandParts>();
  for (const { area, ...from } of areas.land) parts.set(area, from);
  for (const { id, from } of areas.disputed) parts.set(id, from);
  const placedByDefault = new Map(
    areas.disputed.map(({ id, placements }) => [id, placements[DEFAULT_RECOGNITION]!.as]),
  );
  const partOf = (area: string): string => {
    const placing = placedByDefault.get(area);
    return placing?.startsWith("of:") ? placing.slice(3) : area;
  };
  const land = divideLand({
    countries,
    disputedAreas: await load("admin_0_disputed_areas"),
    provinces,
    boundaryLines: [
      ...(await load("admin_0_boundary_lines_land")),
      ...(await load("admin_0_boundary_lines_disputed_areas")),
    ],
    parts,
    provinceId,
    partOf,
    borderKind: (one, other) =>
      areas.borders.lines.find(
        ({ between: [a, b] }) =>
          (a.includes(one) && b.includes(other)) ||
          (a.includes(other) && b.includes(one)),
      )?.kind,
  });

  const countryOf = new Map<string, Feature>();
  for (const country of countries) {
    const id = `c:${text(country, "iso_a3_eh")}`;
    // A few bases and islands share the code of the state they belong to.
    const isTheState =
      text(country, "type") !== "Lease" && text(country, "scalerank") === "";
    if (!countryOf.has(id) || (isTheState && text(country, "adm0_a3") === id.slice(2))) {
      countryOf.set(id, country);
    }
  }
  // Things without a feature of their own get one with only the names we give them.
  const named = (from: Feature, en: string): Feature => ({
    ...from,
    properties: { name: en, min_zoom: from.properties["min_zoom"] },
  });
  for (const { area, names } of areas.land) {
    if (names && !countryOf.has(area))
      countryOf.set(area, named(countries[0]!, names.en));
  }
  const provinceOf = new Map<string, Feature>();
  const merged = new Map(
    fixes.mergedProvinces.map((province) => [province.id, province]),
  );
  for (const province of provinces) {
    const id = provinceId(province);
    if (id === undefined || provinceOf.has(id)) continue;
    const one = merged.get(id);
    provinceOf.set(id, one ? named(province, one.en) : province);
  }
  const areaRank = (id: string): number => {
    const country = countryOf.get(id);
    return country && id.startsWith("c:") ? RANKS["c"]!(country) : DISPUTED_RANK;
  };
  const tints = tintsOf(
    land,
    (id) => {
      const country = countryOf.get(id);
      return country ? (number(country, "mapcolor7") ?? 1) - 1 : 0;
    },
    new Map(
      areas.disputed.map(({ id, placements }) => [
        id,
        Object.values(placements).flatMap(({ as }) =>
          as.startsWith("of:") ? [as.slice(3)] : [],
        ),
      ]),
    ),
  );

  // The layers
  const files = new Map<string, Uint8Array>();
  const present = new Set<string>();
  /** Ids the two coarser levels have; their names are in a file with those. */
  const coarse = new Set<string>();
  const write = (file: Omit<LayerFile, "data">): void => {
    putLayer(files, { data: SOURCE_SET, ...file });
    for (const { id } of file.items) {
      if (id === undefined) continue;
      present.add(id);
      if (file.level !== "10m") coarse.add(id);
    }
  };
  const riverIdOf = riverIds(riverSources);
  const finder = new AreaFinder(land);
  const placeIn = new Map(places.map((place) => [place, finder.at(position(place))]));
  const fixedClass = new Map(fixes.placeClasses.map((fix) => [fix.id, fix.class]));
  const isFerry = (road: Feature): boolean => /ferry/i.test(text(road, "type"));

  const areaLayers: readonly AreaLayer[] = [
    {
      layer: "lakes",
      features: lakes,
      id: idOf("l"),
      class: lakeClass,
      rank: RANKS["l"]!,
    },
    {
      layer: "ice",
      features: ice,
      class: (area) =>
        /shelf/i.test(text(area, "featurecla")) ? "ice-shelf" : "glacier",
      // The ice on Antarctica comes in three pieces that meet at the pole.
      unite: (area) => (reachesSouthPole(area) ? "south-pole" : undefined),
      rank: rankOf("min_zoom", 5),
    },
    {
      layer: "seas",
      features: seas,
      id: idOf("m"),
      class: (sea) => text(sea, "featurecla").toLowerCase(),
      rank: RANKS["m"]!,
      forNames: true,
    },
    {
      layer: "regions",
      features: regions,
      id: idOf("g"),
      class: regionClass,
      rank: RANKS["g"]!,
      forNames: true,
    },
  ];
  for (const level of LEVELS) {
    const extra = { standings: standingsOf(areas) };
    const details = {
      rank: areaRank,
      tint: (id: string) => tints.get(id)!,
      provinceRank: (id: string) => RANKS["s"]!(provinceOf.get(id)!),
      partOf,
      extra,
    };
    for (const file of landLayers(land, level, details)) write(file);
    for (const source of areaLayers) write(areaLayer(source, level));
    write(
      lineLayer(
        {
          layer: "rivers",
          features: rivers,
          id: (river) => riverIdOf.get(river),
          class: riverClass,
          rank: RANKS["r"]!,
        },
        level,
      ),
    );
    write(
      placeLayer(
        {
          features: places,
          id: placeId,
          class: (place) => fixedClass.get(placeId(place)) ?? placeClass(place),
          rank: RANKS["p"]!,
          in: (place) => placeIn.get(place),
        },
        land.areas,
        level,
      ),
    );
    // What a map of the whole world has no room for.
    if (level.name === "110m") continue;
    write(
      areaLayer(
        {
          layer: "urban",
          features: urban,
          class: () => "urban",
          rank: rankOf("min_zoom", 7),
        },
        level,
      ),
    );
    write(
      lineLayer(
        {
          layer: "roads",
          features: roads.filter((road) => !isFerry(road)),
          class: roadClass,
          rank: rankOf("min_zoom", 7),
        },
        level,
      ),
    );
    write(
      lineLayer(
        {
          layer: "ferries",
          features: roads.filter(isFerry),
          class: () => "ferry",
          rank: rankOf("min_zoom", 7),
        },
        level,
      ),
    );
    write(
      lineLayer(
        {
          layer: "rail",
          features: rail,
          class: () => "rail",
          // Railways have no zoom of their own, only an order from 4 to 10.
          rank: rankOf("scalerank", 10),
        },
        level,
      ),
    );
  }

  // Names and ids
  const things = new Map<string, Feature[]>();
  const addThings = (
    features: readonly Feature[],
    id: (feature: Feature) => string | undefined,
  ): void => {
    for (const feature of features) {
      const own = id(feature);
      if (own === undefined || !present.has(own)) continue;
      const list = things.get(own);
      if (list) list.push(feature);
      else things.set(own, [feature]);
    }
  };
  for (const [id, country] of countryOf) addThings([country], () => id);
  for (const [id, province] of provinceOf) addThings([province], () => id);
  addThings(places, placeId);
  addThings(lakes, idOf("l"));
  addThings(seas, idOf("m"));
  addThings(regions, idOf("g"));
  addThings(rivers, (river) => riverIdOf.get(river));

  const wrong = new Set(notNames.wrongWikidata.map(({ id }) => id));
  const itemOf = (id: string, features: readonly Feature[]): string =>
    wrong.has(id)
      ? ""
      : (features
          .map((feature) => text(feature, "wikidataid"))
          .find((item) => /^Q\d+$/.test(item)) ?? "");
  const items = new Map([...things].map(([id, features]) => [id, itemOf(id, features)]));
  const labels = await sources.labels([
    ...new Set([...items.values()].filter((item) => item !== "")),
  ]);
  const shared = sharedItems(items);
  for (const [id, item] of items) {
    // Natural Earth has given many municipalities the item of the one they have become
    // part of. The names are only those of the one that is called so.
    if (!id.startsWith("s:") || !shared.has(item)) continue;
    const name = foldName(text(things.get(id)![0]!, "name"));
    const called = Object.values(labels.get(item) ?? {}).map(foldName);
    if (!called.some((label) => label.includes(name))) items.set(id, "");
  }

  const own = new Map<string, OwnName>([
    ...ownNamesById(ownNames),
    ...fixes.mergedProvinces.map((province) => [province.id, province] as const),
    ...areas.land.flatMap(({ area, names }) =>
      names ? [[area, { id: area, ...names }] as const] : [],
    ),
  ]);
  const boxes = new ViewBoxes(land);
  /** A country with what is part of it by the default set: Ukraine with Crimea. */
  const wholeOf = (country: string): string[] =>
    land.areas.filter((area) => partOf(area) === country);
  const entries: Named[] = [];
  const notNeeded: string[] = [];
  const ids: KnownId[] = areas.recognitions
    // The set of a single state has the state's own id, which is given out below.
    .filter(({ id }) => !id.startsWith("c:"))
    .map(({ id, names }) => ({ id, name: names.en, wikidata: "" }));
  for (const [id, features] of things) {
    const kind = id[0]!;
    const feature = features[0]!;
    const wikidata = items.get(id)!;
    const isOther = wikidata === "" && text(feature, "wikidataid") !== "";
    const names = namesOf(feature, labels.get(wikidata), own.get(id), isOther);
    const lines = ownNames.filter((line) => line.id === id);
    notNeeded.push(...checkOwnNames(lines, feature, labels.get(wikidata), isOther));
    ids.push({ id, name: names.en || whereIs(feature), wikidata });
    if (names.en === "") continue;
    const inside =
      kind === "p"
        ? placeIn.get(feature)
        : kind === "s"
          ? land.areas[land.provinces.find((province) => province.id === id)!.area]
          : undefined;
    const population = kind === "p" ? number(feature, "pop_max") : undefined;
    entries.push({
      id,
      names,
      rank: Math.min(...features.map(RANKS[kind]!)),
      ...(kind === "p"
        ? { at: position(feature) }
        : { box: kind === "c" ? boxes.ofAreas(wholeOf(id)) : boxes.of(features) }),
      ...(inside === undefined ? {} : { in: inside }),
      ...(population === undefined ? {} : { population }),
    });
  }
  const plain = (names: { nb: string; nn: string; en: string }): Names => ({
    nb: names.nb,
    ...(names.nn === names.nb ? {} : { nn: names.nn }),
    en: names.en,
    also: [],
    others: {},
  });
  for (const { id, names } of areas.disputed) {
    ids.push({ id, name: names.en, wikidata: "" });
    entries.push({
      id,
      names: plain(names),
      rank: DISPUTED_RANK,
      box: boxes.ofAreas([id]),
    });
  }
  for (const country of notNames.landless) {
    const its = areas.disputed.filter((area) => area.country === country.id);
    if (its.length === 0) throw new Error(`${country.id} has no disputed area.`);
    const natural = countries.find(
      (feature) => `c:${text(feature, "iso_a3_eh")}` === country.id,
    );
    const others = natural ? namesOf(natural, undefined, undefined).others : {};
    coarse.add(country.id);
    ids.push({ id: country.id, name: country.en, wikidata: "" });
    entries.push({
      id: country.id,
      names: { ...plain(country), others },
      rank: DISPUTED_RANK,
      box: joinBoxes(its.map((area) => boxes.ofAreas([area.id]))),
    });
  }

  const known = new Set(ids.map(({ id }) => id));
  for (const id of present) if (!known.has(id)) throw new Error(`${id} has no entry.`);
  for (const { id } of [...ownNames, ...notNames.wrongWikidata, ...fixes.placeClasses]) {
    if (!known.has(id))
      throw new Error(`Our own files have ${id}, which the data lacks.`);
  }
  if (notNeeded.length > 0) {
    const list = notNeeded.map((line) => `\n  ${line}`).join("");
    throw new Error(`Lines of own-names.tsv to look at again:${list}`);
  }
  for (const [name, bytes] of namesFiles(entries, coarse, land.areas))
    files.set(name, bytes);
  return { files, ids, notes: land.notes };
}

// ---------------------------------------------------------------------------------------
// Classes

const placeClass = (place: Feature): string => {
  const natural = text(place, "featurecla");
  if (natural === "Admin-0 capital") return "capital";
  if (natural === "Admin-0 capital alt") return "capital-alt";
  if (natural === "Admin-0 region capital") return "territory-capital";
  if (natural.startsWith("Admin-1")) return "province-capital";
  return /station/i.test(natural) ? "station" : "town";
};
const lakeClass = (lake: Feature): string => {
  const natural = text(lake, "featurecla");
  if (/alkaline/i.test(natural)) return "salt-lake";
  if (/reservoir/i.test(natural)) return "reservoir";
  return /intermittent/i.test(natural) ? "intermittent-lake" : "lake";
};
const riverClass = (river: Feature): string => {
  const natural = text(river, "featurecla");
  if (/lake/i.test(natural)) return "lake-centerline";
  if (/intermittent/i.test(natural)) return "intermittent-river";
  return /canal/i.test(natural) ? "canal" : "river";
};
const roadClass = (road: Feature): string => {
  const natural = text(road, "type");
  if (/major|beltway/i.test(natural)) return "major-road";
  if (/secondary|bypass/i.test(natural)) return "secondary-road";
  return /track/i.test(natural) ? "track" : "road";
};
const REGION_CLASSES: Readonly<Record<string, string>> = {
  "Range/mtn": "mountains",
  "Pen/cape": "peninsula",
  "Dragons-be-here": "geoarea",
};
const regionClass = (region: Feature): string => {
  const natural = text(region, "featurecla");
  return REGION_CLASSES[natural] ?? natural.toLowerCase().replaceAll(" ", "-");
};

// ---------------------------------------------------------------------------------------

/** What the layer of land says about the areas that are not simply states. */
export function standingsOf(areas: AreasFile): {
  recognitions: readonly Recognition[];
  areas: Record<string, Standing>;
  replaced: AreasFile["replaced"];
} {
  const sets = areas.recognitions.map(({ id }) => id);
  const placementsOf = (
    id: string,
    placements: Readonly<Record<string, PlacementSource>>,
  ): Record<string, Placing> => {
    for (const set of Object.keys(placements)) {
      if (!sets.includes(set)) throw new Error(`${id} is placed by ${set}, not a set.`);
    }
    return Object.fromEntries(
      sets.flatMap((set) => (placements[set] ? [[set, placements[set].as]] : [])),
    );
  };
  const standings: Record<string, Standing> = {};
  for (const area of areas.disputed) {
    standings[area.id] = {
      placements: placementsOf(area.id, area.placements),
      controlledBy: area.controlledBy,
      claimedBy: area.claimedBy,
      ...(area.country === undefined ? {} : { country: area.country }),
    };
  }
  for (const { id, of, placements } of areas.territories) {
    standings[id] = {
      placements: { [sets[0]!]: "own", ...placementsOf(id, placements ?? {}) },
      controlledBy: [of],
      claimedBy: [],
    };
  }
  return { recognitions: areas.recognitions, areas: standings, replaced: areas.replaced };
}

/** The Wikidata items that more than one province points to. */
function sharedItems(items: ReadonlyMap<string, string>): Set<string> {
  const provinces = [...items].filter(([id]) => id.startsWith("s:"));
  const seen = new Set<string>();
  return new Set(
    provinces.map(([, item]) => item).filter((item) => seen.size === seen.add(item).size),
  );
}

const reachesSouthPole = (area: Feature): boolean =>
  polygons(area).some(([outer]) => outer!.some(([, y]) => Math.round(y) <= -POLE));

/** Where a nameless lake is, so that the list of ids tells it from the others. */
function whereIs(feature: Feature): string {
  let first = feature.coordinates as unknown[];
  while (Array.isArray(first[0])) first = first[0] as unknown[];
  const [x, y] = first as [number, number];
  return `(${x.toFixed(2)}, ${y.toFixed(2)})`;
}

function position(place: Feature): Place {
  const [longitude, latitude] = place.coordinates as [number, number];
  return [wrap(Math.round(toSteps(longitude))), Math.round(toSteps(latitude))];
}

/**
 * A number per area that no neighbour shares, for maps with a colour per country. A
 * disputed area can be shown as part of a neighbour, or of a country far away that a
 * set of borders gives it to, so all those count as neighbours of what lies round it.
 * Natural Earth's own numbers are kept where they do.
 */
export function tintsOf(
  land: Land,
  wanted: (area: string) => number,
  /** By disputed area, the countries that sets of borders make it part of. */
  owners: ReadonlyMap<string, readonly string[]> = new Map(),
): Map<string, number> {
  const neighbours = land.areas.map(() => new Set<number>());
  for (const arc of land.arcs) {
    const a = areaOfLabel(arc.left);
    const b = areaOfLabel(arc.right);
    if (a < 0 || b < 0 || a === b) continue;
    neighbours[a]!.add(b);
    neighbours[b]!.add(a);
  }
  // What each area can be shown as, and then which of those can lie side by side.
  const possible = land.areas.map((id, index) => [
    index,
    ...(owners.get(id) ?? [])
      .map((owner) => land.areas.indexOf(owner))
      // A country with nothing but disputed areas has no colour of its own.
      .filter((owner) => owner !== -1),
  ]);
  const beside = neighbours.map((others) => [...others]);
  const meet = (a: number, b: number): void => {
    if (a === b) return;
    neighbours[a]!.add(b);
    neighbours[b]!.add(a);
  };
  for (const [index, id] of land.areas.entries()) {
    if (!id.startsWith("d:")) continue;
    const round = [...possible[index]!, ...beside[index]!.flatMap((a) => possible[a]!)];
    for (const a of round) for (const b of round) meet(a, b);
  }
  const tints: number[] = [];
  // Those with most neighbours first: they have the least choice.
  const order = [...land.areas.keys()].sort(
    (a, b) => neighbours[b]!.size - neighbours[a]!.size || a - b,
  );
  for (const index of order) {
    const taken = new Set([...neighbours[index]!].map((other) => tints[other]));
    let tint = wanted(land.areas[index]!);
    for (let next = 0; taken.has(tint); next++) tint = next;
    tints[index] = tint;
  }
  return new Map(land.areas.map((id, index) => [id, tints[index]!]));
}
