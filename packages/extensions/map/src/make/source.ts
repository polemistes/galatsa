// SPDX-License-Identifier: GPL-3.0-or-later

// Where the maker of cuts gets the world's data: a small interface of its own,
// so that the tests can use a world drawn by hand, and so that another source
// can take the place of @galatsa/map-data later.

import type { CutItemData, CutRecognition, CutSource } from "../cut.ts";
import type { Placing } from "../model.ts";
import type { DegreeBox } from "./project.ts";

export type Position = [longitude: number, latitude: number];

/**
 * A shape in degrees, as GeoJSON has it, but with the rings the way round
 * d3-geo wants: outer ones clockwise as seen on a map, holes the other way.
 */
export type SourceGeometry =
  | { readonly type: "MultiPolygon"; readonly coordinates: Position[][][] }
  | { readonly type: "MultiLineString"; readonly coordinates: Position[][] }
  | { readonly type: "Point"; readonly coordinates: Position };

/** An item of a layer: what a cut says of it, with its shape on the globe. */
export interface SourceItem extends Omit<CutItemData, "kind" | "arcs" | "at" | "room"> {
  /** Null for a country that is only referred to. */
  readonly geometry: SourceGeometry | null;
  /**
   * The shape is only where a name goes (a sea, a mountain range): the cut has
   * a point for it, with the room there is.
   */
  readonly nameOnly?: boolean;
}

/** A country or a disputed area, with whether it has a border on land. */
export interface LandItem extends SourceItem {
  readonly hasLandBorder?: boolean;
}

/** How fine data is: Natural Earth's levels, the finest first. */
export type SourceLevel = "10m" | "50m" | "110m";

/** What a layer is asked for. */
export interface LayerRequest {
  /** The rectangle of the globe that is shown. */
  readonly box: DegreeBox;
  /** The width of the view in radii of the globe: how fine the data must be. */
  readonly width: number;
  /**
   * The highest rank of lakes, roads, towns and the like that a map of this
   * view may ever show: the rest need not be given. Land and provinces are
   * given whole.
   */
  readonly rank: number;
  /** The languages of the names, in order. */
  readonly languages: readonly string[];
  /** How fine; default what the width asks for. */
  readonly level?: SourceLevel;
}

export interface MapSource {
  /** The name of the data set ("ne5.1.2-1"). */
  readonly data: string;
  readonly sources: readonly CutSource[];
  /** The sets of borders, with their names in `languages`, the default one first. */
  recognitions(languages: readonly string[]): Promise<readonly CutRecognition[]>;
  /** The layers of a cut, by name, with what is in or near the rectangle, in a fixed order. */
  layers(request: LayerRequest): Promise<ReadonlyMap<string, readonly SourceItem[]>>;
}

/**
 * Why a map is made of coarser data than it should be: there is no network to
 * fetch the fine data over (or the server does not answer), or the fine data is
 * not where the program looks for it, not installed or gone from the site.
 */
export type MissingData = "offline" | "absent";

/** Heights, in metres above the sea; the sea is 0, but so is some of the land. */
export interface HeightField {
  /** How long a cell of the data is, in degrees of latitude. */
  readonly cell: number;
  /** The fine data was not to be had, and why; false where it was, or was not needed. */
  readonly coarser: MissingData | false;
  /** Where they come from, where that is not `HeightSource.heightSources`. */
  readonly sources?: readonly CutSource[];
  at(longitude: number, latitude: number): number;
}

/** What a view's relief and height bands are made from. */
export interface TerrainArea {
  /** The rectangle of the globe that is shown. */
  readonly box: DegreeBox;
  /** The width of the view in radii of the globe. */
  readonly width: number;
}

export interface HeightSource {
  /** The name of the data set. */
  readonly data: string;
  readonly heightSources: readonly CutSource[];
  heights(area: TerrainArea): Promise<HeightField>;
  /** All the land in or near the rectangle, as fine as a cut of the view has it. */
  land(area: TerrainArea): Promise<readonly SourceGeometry[]>;
  /**
   * How much of each pixel of a picture of the view is land, where the map's own land is
   * not `land` (fetched-details.ts); null where it is.
   */
  landCover?(picture: {
    readonly width: number;
    readonly height: number;
  }): Promise<Float32Array | null>;
}

/** The land about a rectangle as the program's own data has it. */
export interface NearbyLand {
  /**
   * The countries and disputed areas in or near it, with their shapes and what a cut says
   * of them, and without a shape those that one of these can be shown as part of.
   */
  readonly land: readonly LandItem[];
  /** The borders there, each with what it lies between and what sort it is. */
  readonly borders: readonly SourceItem[];
}

/** The fine outline of a disputed area: polygons, each an outer ring and its holes. */
export interface FineOutline {
  readonly id: string;
  readonly polygons: readonly (readonly (readonly Position[])[])[];
}

/** What a map of fetched details has from the world's data all the same (fetched-details.ts). */
export interface BesideDetails {
  /** With the names in `languages`, and the areas of `also` wherever they are. */
  landIn(
    area: TerrainArea,
    languages: readonly string[],
    also: ReadonlySet<string>,
  ): Promise<NearbyLand>;
  /** The sets of borders, with their names in `languages`, the default one first. */
  recognitions(languages: readonly string[]): Promise<readonly CutRecognition[]>;
  /**
   * The fine outlines there are of disputed areas in or near a rectangle, and the ids of
   * all there is one of. Rejects where they are not to be had.
   */
  outlinesIn(area: TerrainArea): Promise<{
    readonly outlines: readonly FineOutline[];
    readonly ids: ReadonlySet<string>;
  }>;
  /** The seas and fjords there, the same way. */
  seasIn(area: TerrainArea, languages: readonly string[]): Promise<readonly SourceItem[]>;
}

/** An area of the map data as an area is made of it (area.ts): what it is, and its rings in degrees. */
export interface AreaShape extends Pick<
  SourceItem,
  "id" | "class" | "in" | "placements" | "country"
> {
  /** The outer ones with the area on their right, holes the other way; the last place is not the first again. */
  rings(): Position[][];
}

/** What areas are made of, all from one level of the data. */
export interface AreaShapes {
  /** All the land there is: what is shown as part of a country can lie anywhere. */
  readonly land: readonly AreaShape[];
  /** Those that were asked for. */
  readonly provinces: readonly AreaShape[];
  readonly lakes: readonly AreaShape[];
  /** The finest data was not to be had, and why. */
  readonly coarser: MissingData | false;
}

export interface AreaSource {
  /** The land, and the provinces and lakes with these ids. */
  shapes(ids: readonly string[]): Promise<AreaShapes>;
}

/**
 * What lines a map has that can be followed (docs/adr/0085-following-lines-on-a-map.md);
 * roads on a map of fetched details only.
 */
export type LineKind = "coast" | "border" | "lake" | "river" | "province" | "road";

/** Which lines are asked for: those a map shows, wherever on Earth they go on to. */
export interface LinesRequest {
  /** What the map shows, for the layers that are in files by region. */
  readonly box: DegreeBox;
  /** Whose borders the map follows, and the user's own choices. */
  readonly recognition: string;
  readonly disputed: readonly (readonly [id: string, placing: Placing])[];
  readonly borders: boolean;
  readonly provinces: boolean;
  /** The highest rank of lakes and rivers that are shown; null for none of them. */
  readonly lakes: number | null;
  readonly rivers: number | null;
}

export interface SourceLine {
  readonly kind: LineKind;
  /** It is not seen, and only leads from one line that is to another: a river in a lake. */
  readonly isHidden?: boolean;
  /** One after another; the last is the first again where the line goes round. */
  readonly places: readonly Position[];
}

export interface LineSource {
  /** The lines, of the finest data there is. */
  lines(request: LinesRequest): Promise<{
    readonly lines: readonly SourceLine[];
    /** The finest data was not to be had, and why. */
    readonly coarser: MissingData | false;
  }>;
}
