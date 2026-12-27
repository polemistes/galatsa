// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Draws a map from its cut (docs/adr/0073-the-map-element.md). What is drawn,
// in which order and in which colours, is worked out once for a map's data and
// its cut (`mapScene`), and each frame then draws the part that is seen, with
// the points that matter at its scale:
//
// - points that matter less than a pixel are left out (`Arcs.at`), and rings
//   smaller than two pixels;
// - rings and lines outside the view are left out, and an arc of a ring that is
//   outside it is drawn as the straight line between its ends: both lie inside
//   the arc's own rectangle, so nothing in the view changes side;
// - many small areas are filled some at a time: Chromium takes far longer for
//   thousands of them in one path (measured, docs/adr/0071).

import {
  dashStyle,
  messageKey,
  type DrawContext,
  type ElementBox,
  type Fill,
  type Path,
  type StrokeDash,
} from "@galatsa/extension-api";
import type { Rect } from "@galatsa/core";
import {
  cutDecoder,
  ENDS_ONLY,
  GRID,
  NEAR,
  isSmallArea,
  zoomOf,
  type Arcs,
  type CutItem,
  type CutPart,
  type GridBox,
  type MapCut,
} from "./cut.ts";
import { draftOf } from "./drafts.ts";
import { drawNames, hasNames } from "./draw-names.ts";
import { mapMessages } from "./messages/index.ts";
import { drawNotes } from "./notes.ts";
import {
  ALL_MARKED,
  DEFAULT_RECOGNITION,
  isMadeFor,
  type LayerName,
  type LayerSet,
  type MapModel,
  type MapWindow,
  type Placing,
} from "./model.ts";
import {
  NEAR_LAYERS,
  ROAD_CLASSES,
  themeOf,
  type LineLayer,
  type MapTheme,
  type RoadClass,
} from "./theme.ts";
import {
  cellsOf,
  drawHeights,
  drawRelief,
  reliefWindow,
  sameProjection,
  type HeightsStep,
  type LandShapes,
  type ReliefStep,
} from "./topography.ts";

/** Rings and lines smaller than this many device pixels both ways are left out. */
const SMALLEST_PX = 2;
/**
 * Lines thinner than this many device pixels have no round joins and ends:
 * they cannot be seen, and Firefox takes three times as long for them.
 */
const ROUND_PX = 3;
/**
 * The forest has thousands of them, and half of a map's points: they are left
 * out sooner, and so are its points, by levels of `Arcs.at` (four pixels' area for
 * one). It cannot be told from all of it at the size of the screen.
 */
const SMALLEST_ROUGH_PX = 4;
const ROUGH_LEVELS = 2;
/**
 * How much of what is drawn as one path must be seen for all of it to be drawn, as a
 * path that is kept from frame to frame, and not only what is seen (`#pathOf`): a
 * browser passes over what is outside the picture faster than it is told of the rest.
 */
const MUCH_SEEN = 0.25;
/** How many small areas are filled at a time. */
const BATCH = 50;
/**
 * How far apart the lines of the hatching over a disputed area are, in line
 * units; and, in device pixels, the least and the most they are apart in the
 * picture. The hatching says that the area is disputed, so it must be seen also
 * on a small map, where the renderer would draw its average colour (under four
 * pixels, docs/adr/0059).
 */
const HATCH = 9;
const HATCH_PX = [7, 56] as const;
const HATCH_ANGLE = 45;
/** The hatching lets the map under it through: names and roads are to be read there too. */
const HATCH_OPACITY = 0.6;
/** How wide rivers are beside a river (null): a stream, and one that runs dry a part of the year. */
const RIVERS = [
  [1, null],
  [0.75, "stream"],
  [0.6, "intermittent-river"],
] as const;
const NARROW: readonly string[] = ["stream", "intermittent-river"];
/** How much wider all of a road is than what is between its edges, in line units. */
const EDGES = 1.3;

// ---------------------------------------------------------------------------
// What is drawn
// ---------------------------------------------------------------------------

export interface FillStep {
  readonly kind: "fill";
  readonly items: readonly CutItem[];
  readonly fill: Fill;
  /** What a gradient spans: the whole map, or the items' own bounds. */
  readonly over: "map" | "items";
  /** Small areas that do not touch: filled some at a time. */
  readonly apart: boolean;
  /** Seen as a texture more than by its shapes: drawn with fewer points and specks. */
  readonly rough?: boolean;
}

type Step =
  | FillStep
  | {
      readonly kind: "hatch";
      readonly items: readonly CutItem[];
      readonly color: string;
    }
  | {
      readonly kind: "line";
      readonly items: readonly CutItem[];
      readonly color: string;
      /** In line units (`lineUnit`). */
      readonly width: number;
      readonly dash: StrokeDash;
      /** Not drawn where it is thinner than this many device pixels: a haze. */
      readonly least?: number;
    }
  | HeightsStep
  | ReliefStep;

export interface MapScene {
  /** The sea where the map goes past the edge of the world; null: all of the box. */
  readonly sea: readonly CutItem[] | null;
  readonly seaFill: Fill;
  readonly steps: readonly Step[];
}

/**
 * The layers' properties, the user's over the theme's. On a map of a small area
 * (`NEAR`) every theme shows the layers that such a map is made of (`NEAR_LAYERS`).
 */
export function layersOf(
  { layers: own, view }: Pick<MapModel, "layers"> & Partial<Pick<MapModel, "view">>,
  theme: MapTheme,
): LayerSet {
  const isNear = view !== undefined && isSmallArea(view);
  const layers: Record<string, unknown> = {};
  for (const [name, values] of Object.entries(theme.layers))
    layers[name] = {
      ...values,
      ...(isNear && NEAR_LAYERS.includes(name as LayerName) ? { on: true } : {}),
      ...own[name as LayerName],
    };
  return layers as LayerSet;
}

/** How an area is shown (`shownAs`). */
export interface Shown {
  /** The country or the area it is part of: the one whose colour it has. */
  readonly as: string;
  /** Whether it is hatched, with a dashed border. */
  readonly marked: boolean;
}

/** Whether an area is disputed: others that have placements are territories far away. */
export const isDisputed = ({ class: kind }: Pick<CutItem, "class">): boolean =>
  kind === "disputed";

/**
 * How an area is placed: the user's choice, else the set's the map follows, else the UN's.
 * Where the map marks every disputed area, that comes in the place of the set's.
 */
export function placingOf(
  model: Pick<MapModel, "disputed" | "recognition">,
  item: Pick<CutItem, "id" | "placements" | "class">,
): Placing | undefined {
  const { id, placements } = item;
  const chosen = id === undefined ? undefined : model.disputed.get(id);
  if (chosen !== undefined) return chosen;
  if (placements === undefined) return undefined;
  if (model.recognition === ALL_MARKED && isDisputed(item)) return "marked";
  for (const set of [model.recognition, DEFAULT_RECOGNITION])
    if (Object.hasOwn(placements, set)) return placements[set];
  return "own";
}

/** What an area is shown as part of, and whether it is marked as disputed. */
export function shownAs(
  model: Pick<MapModel, "disputed" | "recognition">,
  item: Pick<CutItem, "id" | "placements" | "country" | "class">,
): Shown {
  const id = item.id ?? "";
  const placing = placingOf(model, item);
  if (placing === "marked") return { as: id, marked: true };
  if (placing === undefined || placing === "own")
    return { as: item.country ?? id, marked: false };
  return { as: placing.slice(3), marked: false };
}

/** What an area of the land is filled with, shown as part of `as`, and whether the user chose it. */
export function landFill(
  model: Pick<MapModel, "areas" | "layers" | "theme"> & Partial<Pick<MapModel, "view">>,
  item: Pick<CutItem, "id" | "tint">,
  as: string,
  country: Pick<CutItem, "tint"> | undefined,
): { readonly fill: Fill; readonly own: boolean } {
  const chosen = model.areas.get(item.id ?? "") ?? model.areas.get(as);
  if (chosen !== undefined) return { fill: chosen.fill, own: true };
  const theme = themeOf(model.theme);
  const { land } = layersOf(model, theme);
  const { tints } = theme;
  const tint = country?.tint ?? item.tint;
  const fill =
    land.by === "country" && tint !== undefined ? tints[tint % tints.length]! : land.fill;
  return { fill, own: false };
}

/** What is worked out of a list of items, or of a cut, kept for as long as that is. */
const remembered = new WeakMap<object, Map<string, unknown>>();

/**
 * What `make` makes of `of`, made once. A list that is the same is the same object
 * then: the paths of what is drawn are kept by it (`CutPainter.#pathOf`), also when
 * the user drags a colour and the scene is worked out for each step of it.
 */
function once<T>(of: object, what: string, make: () => T): T {
  let known = remembered.get(of);
  if (known === undefined) remembered.set(of, (known = new Map()));
  if (!known.has(what)) known.set(what, make());
  return known.get(what) as T;
}

/** Those of some items that a test lets through: the list itself where that is all of them. */
const only = (
  items: readonly CutItem[],
  what: string,
  fits: (item: CutItem) => boolean,
): readonly CutItem[] =>
  once(items, what, () => (items.every(fits) ? items : items.filter(fits)));

/** The items of a layer there is room for at the map's scale. */
export function itemsShown(
  model: Pick<MapModel, "theme" | "layers" | "view">,
  cut: MapCut,
  layer: LayerName,
): readonly CutItem[] {
  const theme = themeOf(model.theme);
  const { rank = 0 } = layersOf(model, theme)[layer] as { readonly rank?: number };
  const limit = zoomOf(cut.projection.width) + (theme.ranks[layer] ?? 0) + rank;
  return only(cut.layers.get(layer) ?? [], `to ${limit}`, (item) => item.rank <= limit);
}

/**
 * Everything a map draws, bottom first: sea, land, height bands, forest, towns,
 * coast, ice, the relief, the hatching of disputed areas, rivers, the sea where
 * it is areas, lakes, ferries, roads, railways, provinces, borders, the grid.
 */
export function mapScene(model: MapModel, cut: MapCut): MapScene {
  const theme = themeOf(model.theme);
  const look = layersOf(model, theme);
  const steps: Step[] = [];
  const all = (layer: string): readonly CutItem[] => cut.layers.get(layer) ?? [];
  const shown = (layer: LayerName): readonly CutItem[] => itemsShown(model, cut, layer);
  /** Fills areas, those the user gave a fill of their own each by itself, over the rest. */
  const areas = (
    items: readonly CutItem[],
    fill: Fill | null,
    apart: boolean,
    rough = false,
  ): void => {
    const drawn = only(
      items,
      "areas",
      ({ kind, box }) => kind === "area" && box !== null,
    );
    const chosen = drawn.filter(({ id }) => id !== undefined && model.areas.has(id));
    const own = chosen.map((item): Step => ({
      kind: "fill",
      items: [item],
      fill: model.areas.get(item.id!)!.fill,
      over: "items",
      apart: false,
    }));
    const rest =
      own.length === 0 ? drawn : drawn.filter((item) => !chosen.includes(item));
    if (fill !== null && rest.length > 0)
      steps.push({ kind: "fill", items: rest, fill, over: "map", apart, rough });
    steps.push(...own);
  };
  const lines = (
    layer: LineLayer,
    items: readonly CutItem[],
    style: {
      readonly color: string;
      readonly width?: number;
      readonly dash?: StrokeDash;
      readonly least?: number;
    },
  ): void => {
    const kept = only(items, "lines", ({ kind, box }) => kind === "line" && box !== null);
    const width = theme.widths[layer] * (style.width ?? 1);
    if (kept.length > 0 && width > 0)
      steps.push({
        kind: "line",
        items: kept,
        color: style.color,
        width,
        dash: style.dash ?? "solid",
        ...(style.least === undefined ? {} : { least: style.least }),
      });
  };

  // The land: areas of one colour together, so that no line shows between them.
  const land = only(all("land"), "land", (item) => item.kind === "area");
  const byId = new Map(
    land.flatMap((item) => (item.id === undefined ? [] : [[item.id, item]])),
  );
  const standing = new Map<CutItem, Shown>();
  const marked: CutItem[] = [];
  const colours = new Map<string, { fill: Fill; own: boolean; items: CutItem[] }>();
  for (const item of land) {
    const shows = shownAs(model, item);
    standing.set(item, shows);
    if (item.box === null) continue;
    if (shows.marked) marked.push(item);
    const { fill, own } = landFill(model, item, shows.as, byId.get(shows.as));
    // A gradient spans each country by itself, but the whole map as the land's own.
    const key = JSON.stringify([fill, own ? shows.as : ""]);
    const group = colours.get(key);
    if (group === undefined) colours.set(key, { fill, own, items: [item] });
    else group.items.push(item);
  }
  const islands = once(land, "islands", () => islandsOf(land, cut.arcs));
  const parted = (items: readonly CutItem[]): LandShapes => ({
    mainland: items.map((item) => islands.get(item)?.rest ?? item),
    islands: items.flatMap((item) => islands.get(item)?.islands ?? []),
  });
  const plain: FillStep[] = [];
  const chosen: FillStep[] = [];
  for (const { fill, own, items } of colours.values()) {
    const list = own ? chosen : plain;
    const over = own ? "items" : "map";
    // What a gradient spans is one thing, whatever it is drawn in.
    if (own && typeof fill !== "string") {
      list.push({ kind: "fill", items, fill, over, apart: false });
      continue;
    }
    const { mainland, islands: small } = parted(items);
    list.push({ kind: "fill", items: mainland, fill, over, apart: false });
    if (small.length > 0)
      list.push({ kind: "fill", items: small, fill, over, apart: true });
  }
  const shapes = parted(land.filter((item) => item.box !== null));
  const { strength } = look.heights;
  if (look.heights.on && strength > 0 && plain.length > 0)
    steps.push({ kind: "heights", strength, land: shapes, plain });
  else steps.push(...plain);
  // A country the user gave a colour keeps it, over the height bands.
  steps.push(...chosen);

  areas(all("provinces"), null, false);
  // Its pieces lie a little over each other: some at a time only where nothing shows through.
  if (look.forest.on)
    areas(shown("forest"), look.forest.fill, isOpaque(look.forest.fill), true);
  if (look.urban.on) areas(shown("urban"), look.urban.fill, isOpaque(look.urban.fill));
  // Under the ice, which goes on over the sea in Antarctica: over it, the line
  // where the land ends there was one across the white.
  if (look.coast.on) lines("coast", all("coast"), look.coast);
  if (look.ice.on) areas(shown("ice"), look.ice.fill, isOpaque(look.ice.fill));
  if (look.relief.on && look.relief.strength > 0 && land.length > 0)
    steps.push({ kind: "relief", strength: look.relief.strength, land: shapes });
  if (marked.length > 0)
    steps.push({ kind: "hatch", items: marked, color: look.disputed.color });
  // Under all water: of a river that is an area, the line in the middle is not seen.
  if (look.rivers.on)
    for (const [share, kinds] of RIVERS)
      lines(
        "rivers",
        only(shown("rivers"), `rivers ${share}`, ({ class: kind = "river" }) =>
          kinds === null ? !NARROW.includes(kind) : kinds === kind,
        ),
        { ...look.rivers, width: look.rivers.width * share },
      );
  areas(all("ocean"), look.sea.fill, isOpaque(look.sea.fill));
  if (look.lakes.on) areas(shown("lakes"), look.lakes.fill, isOpaque(look.lakes.fill));
  if (look.ferries.on) lines("ferries", shown("ferries"), look.ferries);
  if (look.roads.on)
    for (const { items, ...style } of roadLines(
      shown("roads"),
      theme,
      look.roads,
      model.layers.roads?.color,
      zoomOf(cut.projection.width),
    ))
      lines("roads", items, style);
  if (look.rail.on) lines("rail", shown("rail"), look.rail);
  if (look.provinces.on) lines("provinces", all("provinces"), look.provinces);
  if (look.borders.on) {
    const { plain, broken, disputed } = bordersOf(all("borders"), byId, standing);
    lines("borders", plain, look.borders);
    lines("borders", broken, {
      ...look.borders,
      dash: look.borders.dash === "solid" ? "dash" : look.borders.dash,
    });
    lines("disputed", disputed, { ...look.disputed, width: look.borders.width });
  }
  if (look.grid.on) lines("grid", all("grid"), look.grid);
  return { sea: cut.layers.get("sea") ?? null, seaFill: look.sea.fill, steps };
}

/** Whether nothing shows through a fill, as far as it can be told without the palette. */
function isOpaque(fill: Fill): boolean {
  return typeof fill === "string" && /^(?:#[0-9a-f]{6}|palette:\d+)$/i.test(fill);
}

/** Streets thinner than this many device pixels are left out: a town full of them is a grey haze. */
const LEAST_STREET_PX = 0.4;

/** The class a road is drawn as. */
function roadClass({ class: name }: CutItem): RoadClass {
  if (name === "track") return "street";
  return ROAD_CLASSES.find((one) => one === name) ?? "road";
}

/**
 * How wide roads are on a map of a scale (`zoomOf`), beside those of one 40 km
 * wide: wider on a map of a town, where there is room, down to half on a map of a
 * country.
 */
export function roadScale(zoom: number): number {
  return Math.min(1.6, Math.max(0.55, 2 ** ((zoom - 12.9) / 3)));
}

/**
 * The lines the roads are drawn as, bottom first (docs/adr/0087-drawing-fine-maps.md).
 * On a map with room for it, first the edges of all classes, then what is between
 * them, so that roads are open to each other where they meet; streets have no edge.
 * Else each is one line. So they are too in a colour or dashes of the user's own.
 */
function* roadLines(
  roads: readonly CutItem[],
  { roads: looks }: MapTheme,
  { width, dash }: LayerSet["roads"],
  own: string | undefined,
  zoom: number,
): Generator<{
  readonly items: readonly CutItem[];
  readonly color: string;
  readonly width: number;
  readonly dash: StrokeDash;
  readonly least?: number;
}> {
  const classes = ROAD_CLASSES.map(
    (name) => [name, only(roads, name, (road) => roadClass(road) === name)] as const,
  );
  const scale = roadScale(zoom);
  const hasEdges = zoom >= NEAR && own === undefined && dash === "solid";
  if (hasEdges)
    for (const [name, items] of classes) {
      const { edge, width: share } = looks[name];
      if (edge !== null)
        yield { items, color: edge, width: width * share * scale + EDGES, dash };
    }
  for (const [name, items] of classes) {
    const { color, thin, width: share } = looks[name];
    yield {
      items,
      color: own ?? (hasEdges ? color : thin),
      width: width * share * scale,
      dash,
      ...(name === "street" ? { least: LEAST_STREET_PX } : {}),
    };
  }
}

/** An item with some of its parts only, and their bounds. */
function withParts(item: CutItem, parts: readonly CutPart[], arcs: Arcs): CutItem {
  const box = parts.length === 0 ? null : arcs.bounds(parts.flatMap((part) => part.arcs));
  return { ...item, parts, box };
}

/**
 * The islands of areas that have many: rings no other area shares an edge with,
 * which can then be filled some at a time without a line showing. An area with
 * a hole in it is left whole, since a hole is one only beside the ring round it.
 */
function islandsOf(
  land: readonly CutItem[],
  arcs: Arcs,
): Map<CutItem, { rest: CutItem; islands: CutItem[] }> {
  const uses = new Uint8Array(arcs.length);
  for (const { parts } of land)
    for (const part of parts)
      for (const ref of part.arcs) {
        const arc = ref < 0 ? ~ref : ref;
        if (uses[arc]! < 2) uses[arc]!++;
      }
  const out = new Map<CutItem, { rest: CutItem; islands: CutItem[] }>();
  for (const item of land) {
    if (item.parts.length < BATCH) continue;
    const alone = item.parts.filter((part) =>
      part.arcs.every((ref) => uses[ref < 0 ? ~ref : ref] === 1),
    );
    if (alone.length < BATCH || item.parts.some((part) => arcs.turn(part.arcs) < 0))
      continue;
    const set = new Set(alone);
    const islands: CutItem[] = [];
    for (let i = 0; i < alone.length; i += BATCH)
      islands.push(withParts(item, alone.slice(i, i + BATCH), arcs));
    const rest = item.parts.filter((part) => !set.has(part));
    out.set(item, { rest: withParts(item, rest, arcs), islands });
  }
  return out;
}

/** The borders a map shows, whatever they are drawn as: those between two areas it has as one are not there. */
export function bordersShown(
  model: Pick<MapModel, "disputed" | "recognition">,
  cut: Pick<MapCut, "layers">,
): readonly CutItem[] {
  const land = (cut.layers.get("land") ?? []).filter(({ kind }) => kind === "area");
  const byId = new Map(
    land.flatMap((item) => (item.id === undefined ? [] : [[item.id, item]])),
  );
  const standing = new Map(land.map((item) => [item, shownAs(model, item)]));
  const { plain, broken, disputed } = bordersOf(
    cut.layers.get("borders") ?? [],
    byId,
    standing,
  );
  return [...plain, ...broken, ...disputed];
}

/**
 * The borders as they are drawn: none between two areas shown as one country,
 * dashed about an area marked as disputed, and dashed where the map data says
 * that a line between two countries is not settled (a ceasefire line).
 */
function bordersOf(
  borders: readonly CutItem[],
  byId: ReadonlyMap<string, CutItem>,
  standing: ReadonlyMap<CutItem, Shown>,
): { plain: CutItem[]; broken: CutItem[]; disputed: CutItem[] } {
  const plain: CutItem[] = [];
  const broken: CutItem[] = [];
  const disputed: CutItem[] = [];
  for (const line of borders) {
    const sides = (line.between ?? []).map((id) => {
      const item = id === null ? undefined : byId.get(id);
      return {
        shows: item === undefined ? { as: id, marked: false } : standing.get(item)!,
        placed: item?.placements !== undefined,
      };
    });
    const [a, b] = sides;
    if (a !== undefined && b !== undefined && a.shows.as === b.shows.as) continue;
    if (sides.some(({ shows }) => shows.marked)) disputed.push(line);
    // Once an area has been placed, its borders are borders like others.
    else if (
      line.class !== undefined &&
      line.class !== "border" &&
      !sides.some(({ placed }) => placed)
    )
      broken.push(line);
    else plain.push(line);
  }
  return { plain, broken, disputed };
}

// ---------------------------------------------------------------------------
// Where it is drawn
// ---------------------------------------------------------------------------

/** From the grid's steps to the element's box: `x * k + dx`, `y * k + dy`. */
export interface Placed {
  readonly k: number;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Where the cut goes in the box. The box shows the view; a cut made for
 * another part of the same projection's plane (the map was just made wider,
 * and its new cut is on its way) is drawn where that part is. One of another
 * projection fills the box's width as it did when it was made.
 */
export function placeCut(
  view: MapWindow,
  cut: Pick<MapCut, "projection" | "aspect">,
  box: Pick<ElementBox, "w" | "h">,
): Placed {
  const made = cut.projection;
  const shown = sameProjection(view, made) ? view : made;
  /** The box's units per radius of the globe. */
  const scale = box.w / shown.width;
  const left = made.offset[0] - made.width / 2 - shown.offset[0];
  const top = made.offset[1] - (made.width * cut.aspect) / 2 - shown.offset[1];
  return {
    k: (made.width / GRID) * scale,
    dx: box.w / 2 + left * scale,
    dy: box.h / 2 + top * scale,
  };
}

/**
 * What lines and symbols on a map are measured in: one pixel on a map of
 * 1 920 by 1 080. It follows the map when a corner makes all of it larger, and
 * changes the least when a side shows more of the world.
 */
export function lineUnit(box: Pick<ElementBox, "w" | "h">): number {
  return Math.sqrt(box.w * box.h) / Math.sqrt(1920 * 1080);
}

/**
 * How much thinner lines are drawn when the camera is close: as the square
 * root of how much of the map's height is seen. A border that is two pixels on
 * the whole map is eight, not thirty-two, when the camera has flown in to a
 * sixteenth of it. Measured in the picture's height and not in pixels, so that
 * a large export looks as the screen does.
 */
export function closeness(view: Rect, box: Pick<ElementBox, "w" | "h">): number {
  return Math.sqrt(Math.min(1, view.h / box.h));
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** Rings of any size a batch may have: the small ones are drawn when the camera is near. */
const BATCH_ALL = 400;

/** The larger side of a rectangle. */
const sizeOf = ([x0, y0, x1, y1]: GridBox): number => Math.max(x1 - x0, y1 - y0);

/**
 * Areas in batches, each filled as one path, with some `BATCH` rings that are about as
 * large. The largest areas come first, so that a map seen from far off, without the
 * small ones, has few batches, and those of nothing but specks are not gone through.
 */
const batchesOf = (items: readonly CutItem[]): readonly (readonly CutItem[])[] =>
  once(items, "batches", () => {
    const sorted = items
      .filter(({ box }) => box !== null)
      .sort((a, b) => sizeOf(b.box!) - sizeOf(a.box!));
    const all: CutItem[][] = [];
    let batch: CutItem[] = [];
    let [large, rings] = [BATCH, 0];
    for (const item of sorted) {
      const sizes = item.parts.map((part) => sizeOf(part.box));
      const largest = sizes.reduce((a, b) => Math.max(a, b), 0);
      const own = sizes.filter((size) => size >= largest / 4).length;
      if (large + own > BATCH || rings + sizes.length > BATCH_ALL) {
        all.push((batch = []));
        [large, rings] = [0, 0];
      }
      batch.push(item);
      large += own;
      rings += sizes.length;
    }
    return all;
  });

/** The bounds of some items together; null for none in view. */
const boxOf = (items: readonly CutItem[]): GridBox | null =>
  once(items, "box", () => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { box } of items)
      if (box !== null) {
        x0 = Math.min(x0, box[0]);
        y0 = Math.min(y0, box[1]);
        x1 = Math.max(x1, box[2]);
        y1 = Math.max(y1, box[3]);
      }
    return x0 <= x1 ? [x0, y0, x1, y1] : null;
  });

/** Draws the part of a cut that is seen, at the detail of the screen. */
export class CutPainter {
  readonly #ctx: DrawContext;
  readonly #arcs: Arcs;
  readonly #at: Placed;
  /** What is seen, in the grid's steps. */
  readonly #view: readonly [number, number, number, number];
  /** Grid steps per device pixel. */
  readonly #pixel: number;
  /** The detail of the arcs (`Arcs.at`): what is smaller than a pixel is left out. */
  readonly #level: number;
  /** A pixel at that level, in the grid's steps: what is left out for its size changes only when it does. */
  readonly #step: number;
  /** While a path is made that is kept: all is taken to be seen (`#pathOf`). */
  #isAll = false;

  constructor(ctx: DrawContext, arcs: Arcs, at: Placed) {
    this.#ctx = ctx;
    this.#arcs = arcs;
    this.#at = at;
    const { x, y, w, h } = ctx.view;
    this.#view = [
      (x - at.dx) / at.k,
      (y - at.dy) / at.k,
      (x + w - at.dx) / at.k,
      (y + h - at.dy) / at.k,
    ];
    this.#pixel = 1 / (at.k * ctx.scale);
    this.#level = Math.min(40, Math.max(-1, Math.floor(2 * Math.log2(this.#pixel))));
    this.#step = Math.min(this.#pixel, 2 ** (this.#level / 2));
  }

  /** Whether a rectangle is seen, with `reach` steps to spare. */
  #sees(box: ArrayLike<number>, at: number, reach: number): boolean {
    const [x0, y0, x1, y1] = this.#view;
    return (
      this.#isAll ||
      (box[at]! <= x1 + reach &&
        box[at + 2]! >= x0 - reach &&
        box[at + 1]! <= y1 + reach &&
        box[at + 3]! >= y0 - reach)
    );
  }

  /** Whether so much of a rectangle is seen that all in it can as well be drawn. */
  #seesMuch([x0, y0, x1, y1]: GridBox): boolean {
    const [left, top, right, bottom] = this.#view;
    const wide = Math.min(x1, right) - Math.max(x0, left);
    const tall = Math.min(y1, bottom) - Math.max(y0, top);
    return wide >= 0 && tall >= 0 && wide * tall >= MUCH_SEEN * (x1 - x0) * (y1 - y0);
  }

  #small({ box }: CutPart, pixels = SMALLEST_PX): boolean {
    const least = pixels * this.#step;
    return box[2] - box[0] < least && box[3] - box[1] < least;
  }

  /**
   * One path of some items, made of their parts by `add`; null for none. Where much
   * of them is seen it is all of them, and the same in every frame until the camera
   * is so much nearer that they are drawn with more points: then the renderer keeps it
   * (`DrawContext.keptPath`), and the points are gone through once. `version` says what
   * `add` does with them, beside where the map is and its detail.
   */
  #pathOf(
    items: readonly CutItem[],
    reach: number,
    pixels: number,
    version: string,
    add: (path: Path, part: CutPart) => void,
  ): Path | null {
    const all = boxOf(items);
    if (all === null || !this.#sees(all, 0, reach)) return null;
    if (this.#seesMuch(all)) {
      const { k, dx, dy } = this.#at;
      if (!items.some(({ parts }) => parts.some((part) => !this.#small(part, pixels))))
        return null;
      const now = [version, this.#level, this.#step, k, dx, dy].join(" ");
      return this.#ctx.keptPath(items, now, (path) => {
        this.#isAll = true;
        for (const { parts } of items)
          for (const part of parts) if (!this.#small(part, pixels)) add(path, part);
        this.#isAll = false;
      });
    }
    let path: Path | null = null;
    for (const { box, parts } of items) {
      if (box === null || !this.#sees(box, 0, reach)) continue;
      for (const part of parts)
        if (this.#sees(part.box, 0, reach) && !this.#small(part, pixels))
          add((path ??= this.#ctx.createPath()), part);
    }
    return path;
  }

  /**
   * Adds a ring to a path. It ends where it began, and is not closed: Chromium
   * goes through all of a path each time a ring in it is, which for a thousand
   * rings takes longer than to draw them.
   */
  #ring(path: Path, part: CutPart, level = this.#level): void {
    const { k, dx, dy } = this.#at;
    let first = true;
    for (const ref of part.arcs) {
      const back = ref < 0;
      const arc = back ? ~ref : ref;
      const seen = this.#sees(this.#arcs.boxes, 4 * arc, 0);
      const { points, start, count } = this.#arcs.at(seen ? level : ENDS_ONLY, arc);
      // Each arc begins where the one before ended.
      for (let n = first ? 0 : 1; n < count; n++) {
        const i = 2 * (start + (back ? count - 1 - n : n));
        const x = points[i]! * k + dx;
        const y = points[i + 1]! * k + dy;
        if (first) path.moveTo(x, y);
        else path.lineTo(x, y);
        first = false;
      }
    }
  }

  /** Adds a line to a path: its arcs that are seen, or all of it at full detail. */
  #line(path: Path, part: CutPart, reach: number, whole: boolean): void {
    const { k, dx, dy } = this.#at;
    let lifted = true;
    for (const ref of part.arcs) {
      const back = ref < 0;
      const arc = back ? ~ref : ref;
      if (!whole && !this.#sees(this.#arcs.boxes, 4 * arc, reach)) {
        lifted = true;
        continue;
      }
      const { points, start, count } = this.#arcs.at(whole ? -1 : this.#level, arc);
      for (let n = lifted ? 0 : 1; n < count; n++) {
        const i = 2 * (start + (back ? count - 1 - n : n));
        const x = points[i]! * k + dx;
        const y = points[i + 1]! * k + dy;
        if (lifted) path.moveTo(x, y);
        else path.lineTo(x, y);
        lifted = false;
      }
    }
  }

  /** Fills areas; `apart` in batches (`batchesOf`), `rough` with fewer points and specks. */
  areas(
    items: readonly CutItem[],
    paint: (path: Path) => void,
    apart: boolean,
    rough = false,
  ): void {
    const least = rough ? SMALLEST_ROUGH_PX : SMALLEST_PX;
    const level = rough ? Math.min(40, this.#level + ROUGH_LEVELS) : this.#level;
    for (const batch of apart ? batchesOf(items) : [items]) {
      const path = this.#pathOf(batch, 0, least, `area ${level}`, (to, part) =>
        this.#ring(to, part, level),
      );
      if (path !== null) paint(path);
    }
  }

  /** The outline of all that is seen of some areas, as one path; null for none. */
  outline(items: readonly CutItem[]): Path | null {
    let path: Path | null = null;
    for (const part of this.#seen(items))
      this.#ring((path ??= this.#ctx.createPath()), part);
    return path;
  }

  /** Takes what is inside `items` out of a path it is inside of. */
  without(path: Path, items: readonly CutItem[]): void {
    for (const part of this.#seen(items))
      this.#ring(path, { ...part, arcs: part.arcs.map((ref) => ~ref).reverse() });
  }

  /** All that is seen, as a path. */
  everything(): Path {
    const [x0, y0, x1, y1] = this.#view;
    const { k, dx, dy } = this.#at;
    const path = this.#ctx.createPath();
    path.rect(x0 * k + dx, y0 * k + dy, (x1 - x0) * k, (y1 - y0) * k);
    return path;
  }

  *#seen(items: readonly CutItem[]): Generator<CutPart> {
    for (const { box, parts } of items) {
      if (box === null || !this.#sees(box, 0, 0)) continue;
      for (const part of parts)
        if (this.#sees(part.box, 0, 0) && !this.#small(part)) yield part;
    }
  }

  /**
   * Strokes lines of `width` in the box's units; the dashes are as those of a
   * line `dashed` wide.
   */
  lines(
    items: readonly CutItem[],
    color: string,
    width: number,
    dash: StrokeDash,
    dashed: number,
  ): void {
    // Joins and ends reach half the width beyond the line.
    const reach = width / this.#at.k + this.#pixel;
    // Dashes begin at the start of each line, so a line of dashes is drawn
    // whole and always through the same points: they would creep along it as
    // the camera moves otherwise.
    const whole = dash !== "solid";
    const path = this.#pathOf(items, reach, SMALLEST_PX, `line ${whole}`, (to, part) =>
      this.#line(to, part, reach, whole),
    );
    const round = width * this.#ctx.scale >= ROUND_PX;
    if (path !== null)
      this.#ctx.stroke(path, {
        color,
        width,
        join: round ? "round" : "bevel",
        cap: round && !whole ? "round" : "butt",
        ...dashStyle(dash, dashed),
      });
  }

  /** The bounds of items in the box's units. */
  bounds(items: readonly CutItem[]): Rect {
    const [x0, y0, x1, y1] = boxOf(items) ?? [0, 0, 0, 0];
    const { k, dx, dy } = this.#at;
    return { x: x0 * k + dx, y: y0 * k + dy, w: (x1 - x0) * k, h: (y1 - y0) * k };
  }
}

/** Says in the middle of the map that its data is missing. */
function sayMissing(ctx: DrawContext, box: ElementBox): void {
  if (ctx.detail !== "full") return;
  const fontSize = Math.min(14 / ctx.scale, box.h / 4);
  const text = ctx.layoutText(
    ctx.t(messageKey(mapMessages, "missing")),
    { fontFamily: "sans", fontSize, color: "#3f3a46", align: "center" },
    box.w,
  );
  ctx.drawText(text, 0, (box.h - text.height) / 2);
}

/** The scenes of a map as it was last drawn, by the cuts they are of. */
const scenes = new WeakMap<MapModel, WeakMap<MapCut, MapScene>>();

function sceneOf(model: MapModel, cut: MapCut): MapScene {
  let known = scenes.get(model);
  if (known === undefined) scenes.set(model, (known = new WeakMap()));
  let scene = known.get(cut);
  if (scene === undefined) known.set(cut, (scene = mapScene(model, cut)));
  return scene;
}

/** Where a cut's own window is in the box, in the box's units. */
function windowOf({ k, dx, dy }: Placed, cut: Pick<MapCut, "aspect">): Rect {
  return { x: dx, y: dy, w: GRID * k, h: GRID * cut.aspect * k };
}

/**
 * What a map is drawn from, one over the other: its data; or, until the data
 * for what it shows now is there, a draft of it, if there is one, or the data
 * it had, where that belongs (docs/adr/0074-inserting-a-map.md).
 */
function drawnFrom(
  model: MapModel,
  made: MapCut | null,
  box: ElementBox,
): readonly MapCut[] {
  if (made !== null && isMadeFor(model.cut, model.view, box)) return [made];
  const draft = draftOf(model.view.id);
  if (made === null) return draft === undefined ? [] : [draft.cut];
  if (draft === undefined) return [made];
  if (!sameProjection(model.view, made.projection)) return [draft.cut];
  // All of what is shown is in the data there is, which is better.
  const { x, y, w, h } = windowOf(placeCut(model.view, made, box), made);
  const slack = 1e-6 * box.w;
  const covers =
    x <= slack && y <= slack && x + w >= box.w - slack && y + h >= box.h - slack;
  if (covers) return [made];
  return draft.beside ? [draft.cut, made] : [draft.cut];
}

/** Draws a map in its box. */
export function drawMap(model: MapModel, ctx: DrawContext, box: ElementBox): void {
  const whole = { x: 0, y: 0, w: box.w, h: box.h };
  const frame = ctx.createPath();
  frame.rect(0, 0, box.w, box.h);
  const small = ctx.detail === "box";
  const read =
    model.cut === null || small ? null : ctx.decoded(model.cut.asset, cutDecoder);
  const cuts = small
    ? []
    : drawnFrom(model, read?.state === "ready" ? read.value : null, box);
  if (cuts.length === 0) {
    // Nothing but sea: too small to be anything else, no data yet, or on its way.
    ctx.fill(frame, layersOf(model, themeOf(model.theme)).sea.fill, whole);
    if (read?.state === "missing") sayMissing(ctx, box);
    return;
  }
  ctx.withClip(frame, () => {
    for (const [i, cut] of cuts.entries()) {
      if (i === 0) {
        drawCut(model, ctx, box, cut);
        continue;
      }
      // Over the draft only where the data reaches.
      const { x, y, w, h } = windowOf(placeCut(model.view, cut, box), cut);
      const reach = ctx.createPath();
      reach.rect(x, y, w, h);
      ctx.withClip(reach, () => drawCut(model, ctx, box, cut));
    }
    // The names of the best of them: a draft has none.
    const named = cuts.findLast(hasNames);
    if (named !== undefined) drawNames(model, ctx, box, named);
    const best = cuts[cuts.length - 1]!;
    drawNotes(model, ctx, box, best, placeCut(model.view, best, box).k);
  });
}

/**
 * How far apart the hatching's lines are, in the box's units: doubled or halved
 * until it is hatching in the picture. Every other line is then left out, or one
 * put in between, and the rest keep their place on the map.
 */
export function hatchOf(unit: number, scale: number): number {
  const [least, most] = HATCH_PX;
  let apart = HATCH * unit;
  if (!(apart * scale > 0 && Number.isFinite(apart * scale))) return HATCH;
  while (apart * scale < least) apart *= 2;
  while (apart * scale >= most) apart /= 2;
  return apart;
}

function drawCut(model: MapModel, ctx: DrawContext, box: ElementBox, cut: MapCut): void {
  const whole = { x: 0, y: 0, w: box.w, h: box.h };
  const { sea, seaFill, steps } = sceneOf(model, cut);
  const painter = new CutPainter(ctx, cut.arcs, placeCut(model.view, cut, box));
  const unit = lineUnit(box);
  const thinner = closeness(ctx.view, box);
  if (sea === null) {
    const frame = ctx.createPath();
    frame.rect(0, 0, box.w, box.h);
    ctx.fill(frame, seaFill, whole);
  } else painter.areas(sea, (path) => ctx.fill(path, seaFill, whole), false);
  const fillStep = ({ items, fill, over, apart, rough }: FillStep): void => {
    const spans = over === "map" ? whole : painter.bounds(items);
    painter.areas(items, (path) => ctx.fill(path, fill, spans), apart, rough);
  };
  for (const step of steps)
    switch (step.kind) {
      case "fill":
        fillStep(step);
        break;
      case "hatch": {
        const fill: Fill = {
          kind: "pattern",
          pattern: "hatch",
          color: step.color,
          background: null,
          scale: hatchOf(unit, ctx.scale),
          angle: HATCH_ANGLE,
        };
        // Each by itself: the lines are drawn over all of a path's bounds. They
        // start at the map's corner, so those of two neighbours meet.
        ctx.withOpacity(HATCH_OPACITY, () => {
          for (const item of step.items)
            painter.areas([item], (path) => ctx.fill(path, fill, whole), false);
        });
        break;
      }
      case "heights": {
        const read =
          model.heights === null ? null : ctx.decoded(model.heights.asset, cutDecoder);
        const plain = (): void => step.plain.forEach(fillStep);
        if (
          read?.state !== "ready" ||
          !sameProjection(read.value.projection, cut.projection)
        ) {
          plain();
          break;
        }
        const bands = read.value;
        const at = placeCut(model.view, bands, box);
        const over = new CutPainter(ctx, bands.arcs, at);
        const place = windowOf(at, bands);
        const { heights } = themeOf(model.theme);
        const cells = cellsOf(model.heights);
        const parts = { painter, over, cells, whole, place, plain };
        drawHeights(ctx, bands, heights, step, parts);
        break;
      }
      case "relief": {
        const projection = reliefWindow(model);
        if (model.relief === null || projection === null) break;
        if (!sameProjection(projection, cut.projection)) break;
        const made = { projection, aspect: model.relief.aspect };
        const place = windowOf(placeCut(model.view, made, box), made);
        drawRelief(ctx, model.relief, made, place, step, painter);
        break;
      }
      case "line":
        // Too small for more than land and water.
        if (ctx.detail === "full") {
          const width = step.width * unit;
          if (width * thinner * ctx.scale < (step.least ?? 0)) break;
          // The dashes keep their place on the map while the line gets thinner.
          painter.lines(step.items, step.color, width * thinner, step.dash, width);
        }
        break;
    }
}
