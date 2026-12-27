// SPDX-License-Identifier: GPL-3.0-or-later

// Makes an area of its own of countries, disputed areas, provinces and lakes
// (docs/adr/0084-areas-on-a-map.md): one shape, from the world's data and not from
// what the map shows of it, so that it is whole when the map comes to show more.
// Runs in the worker (worker.ts), and in the tests in Node.

import { shownAs } from "../draw.ts";
import type { MapWindow, Placing } from "../model.ts";
import { projectionOf } from "./project.ts";
import { joined, thinned, withPoints } from "./rings.ts";
import type {
  AreaShape,
  AreaShapes,
  AreaSource,
  Position,
  SourceItem,
} from "./source.ts";

/** Areas as a map of details has them (docs/adr/0090-fine-borders.md): what there is of them on it. */
export interface AreasOnMap {
  readonly view: MapWindow;
  /** The height of the map divided by its width. */
  readonly aspect: number;
  readonly areas: readonly (Pick<
    SourceItem,
    "id" | "class" | "placements" | "country"
  > & {
    /** x and y in turn, in widths of the map; the last point is not the first again. */
    readonly rings: readonly Float64Array[];
  })[];
}

/** They as shapes on the globe, to make an area of. */
export function onGlobe({ view, aspect, areas }: AreasOnMap): AreaSource {
  const project = projectionOf(view, aspect, Infinity);
  const places = (ring: Float64Array): Position[] => {
    const out: Position[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const place = project.invert?.([ring[i]!, ring[i + 1]!]);
      if (place?.every(Number.isFinite)) out.push([place[0], place[1]]);
    }
    return out;
  };
  const land = areas.map(({ rings, ...facts }) => ({
    ...facts,
    rings: () => rings.map(places).filter((ring) => ring.length > 2),
  }));
  const shapes: AreaShapes = { land, provinces: [], lakes: [], coarser: false };
  return { shapes: () => Promise.resolve(shapes) };
}

export interface AreaRequest {
  /** Of these, and not of the world's data. */
  readonly onMap?: AreasOnMap;
  /** Countries, disputed areas, provinces and lakes, by their ids. */
  readonly ids: readonly string[];
  /** Whose borders the map follows, and the user's own choices: what is a part of a country there is a part of its area. */
  readonly recognition: string;
  readonly disputed: readonly (readonly [id: string, placing: Placing])[];
  /** Areas that have a colour of their own on the map, and so are not picked with the country they are shown as part of. */
  readonly apart: readonly string[];
  /** The most points the shape may have. */
  readonly most: number;
}

export interface MadeArea {
  /** In degrees, the area on the right of the way; the last place is not the first again. */
  readonly rings: readonly (readonly Position[])[];
  /** How far the outline is from the data's at the most, in radii of the globe: points had to be left out. */
  readonly off: number;
}

/** The shapes that are asked for, in groups that lie beside each other. */
function chosen(
  { ids, recognition, disputed, apart }: AreaRequest,
  { land, provinces, lakes }: AreaShapes,
): AreaShape[][] {
  const wanted = new Set(ids);
  const model = { recognition, disputed: new Map(disputed) };
  const isApart = new Set(apart);
  /** As the line round what is picked goes (../areas.ts). */
  const isAsked = (area: AreaShape): boolean => {
    const { id = "" } = area;
    const { as } = shownAs(model, area);
    return wanted.has(id)
      ? !id.startsWith("c:") || as === id
      : wanted.has(as) && !isApart.has(id);
  };
  const areas = land.filter(isAsked);
  const covered = new Set(areas.map(({ id }) => id));
  return [
    areas,
    // A province of a country that is there is there already.
    provinces.filter((province) => !covered.has(province.in)),
    [...lakes],
  ];
}

/** Makes the area; null where the data has none of it. */
export async function makeArea(
  request: AreaRequest,
  source: AreaSource,
): Promise<(MadeArea & Pick<AreaShapes, "coarser">) | null> {
  const { onMap } = request;
  const from = onMap === undefined ? source : onGlobe(onMap);
  const shapes = await from.shapes(request.ids);
  const groups = chosen(request, shapes);
  if (groups.every((group) => group.length === 0)) return null;
  const rings = joined(
    groups.map((group) => group.flatMap((shape) => shape.rings())),
  ).map(withPoints);
  if (rings.length === 0) return null;
  return { ...thinned(rings, request.most), coarser: shapes.coarser };
}
