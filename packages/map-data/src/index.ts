// SPDX-License-Identifier: GPL-3.0-or-later

// Reads the map data: for the part of the editor that makes maps, in a worker or not.
// The addresses of the files are in "@galatsa/map-data/files".

export { DETAIL_SOURCES, DETAILS_FROM, type DetailSource } from "./details.ts";
export { DATA_SET, isOlderData, STEPS } from "./format.ts";
export { Heights, HeightTile, openHeights } from "./heights.ts";
export {
  type ArcRef,
  type DegreeBox,
  type MapGeometry,
  type MapItem,
  MapLayer,
  openLayer,
  type Position,
} from "./layer.ts";
export {
  foldName,
  MapLanguages,
  MapNames,
  type NameEntry,
  nameIn,
  type NameLanguage,
  openLanguages,
  openNames,
  type SearchOptions,
  searchNames,
} from "./names.ts";
export {
  COPERNICUS,
  HEIGHT_MAKERS,
  HEIGHT_MAKERS_PAGE,
  type HeightMaker,
} from "./height-makers.ts";
export { MAP_DATA_SOURCES, type MapDataSource } from "./sources.ts";
export {
  DEFAULT_RECOGNITION,
  disagreements,
  isDisagreedOn,
  isPlacing,
  type Placing,
  placingOf,
  type Recognition,
  type Shown,
  shownAs,
  type Standing,
  type Standings,
  standings,
} from "./standings.ts";
export type { MapDataProblem, Result } from "./unpack.ts";
