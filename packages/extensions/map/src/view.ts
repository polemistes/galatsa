// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// @galatsa/extension-map/view: the viewing part of the map extension, what the
// renderer and the player need to draw maps. A map carries its own piece of the
// map data (cut.ts), projected already, so nothing here projects anything or
// reads the world's data. See docs/adr/0073-the-map-element.md.

import {
  EXTENSION_API_VERSION,
  defineElementView,
  defineViewExtension,
  fillUsesPalette,
  isPaletteColor,
  messageKey,
  type Fill,
  type Label,
} from "@galatsa/extension-api";
import type { BundleKey } from "@galatsa/i18n";
import { drawMap } from "./draw.ts";
import { nameTexts } from "./draw-names.ts";
import { mapText } from "./text.ts";
import { mapMessages } from "./messages/index.ts";
import { MAP_EXTENSION, readMap, type MapModel } from "./model.ts";
import { placeView } from "./place.ts";

export * from "./cut.ts";
export * from "./model.ts";
export {
  closeness,
  drawMap,
  layersOf,
  lineUnit,
  mapScene,
  placeCut,
  placingOf,
  shownAs,
  type MapScene,
  type Placed,
  type Shown,
} from "./draw.ts";
export { namesOn, type NamesOnMap } from "./names-on-map.ts";
export type { MapName, MapTown, NamePlan } from "./place-names.ts";
export {
  PLACE_TYPE,
  SIDES,
  namePlace,
  nameText,
  placeView,
  readPlace,
  sideNear,
  type PlaceModel,
  type Side,
} from "./place.ts";
export { SYMBOLS, symbolOf, type PlaceSymbol } from "./symbols.ts";
export { THEMES, themeOf, type LineLayer, type MapTheme } from "./theme.ts";
export { mapMessages } from "./messages/index.ts";

export function mapLabel(key: BundleKey<typeof mapMessages>): Label {
  return messageKey(mapMessages, key);
}

/** The settings of the palette's colours. */
const PALETTE_SETTINGS = "core.palette.";

/** Whether a map has a colour of the presentation's palette. */
function usesPalette(model: MapModel): boolean {
  for (const { fill } of model.areas.values()) if (fillUsesPalette(fill)) return true;
  const layers = Object.values(model.layers) as { fill?: Fill; color?: string }[];
  return layers.some(
    ({ fill, color }) => fillUsesPalette(fill ?? null) || isPaletteColor(color),
  );
}

export const mapView = defineElementView<MapModel>({
  name: "map",
  label: mapLabel("name"),
  typeVersion: 1,
  read: (data, _typeVersion, report) => readMap(data, report),
  // Drawn again when the palette changes.
  settings: [PALETTE_SETTINGS],
  settingsOf: (model) => (usesPalette(model) ? [PALETTE_SETTINGS] : []),
  assets: (model) =>
    [model.cut, model.relief, model.heights].flatMap((made) =>
      made === null ? [] : [made.asset],
    ),
  draw: drawMap,
  text: mapText,
  texts: nameTexts,
});

export const mapViewExtension = defineViewExtension({
  id: MAP_EXTENSION,
  version: "0.0.0",
  api: EXTENSION_API_VERSION,
  messages: [mapMessages],
  elementTypes: [mapView, placeView],
});
