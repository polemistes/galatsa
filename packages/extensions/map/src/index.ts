// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-map: maps, with their editing part
// (docs/adr/0073-the-map-element.md). A map is one element that carries its own
// piece of the map data, so it needs neither the data nor a network once it is
// made. A viewer imports "@galatsa/extension-map/view"; what makes the piece
// of data is "@galatsa/extension-map/make", which loads the projections.

import {
  defineEditExtension,
  defineElementEditing,
  type EditExtension,
} from "@galatsa/extension-api/editing";
import { mapCommands } from "./commands.ts";
import { mapLabel, mapView, mapViewExtension } from "./view.ts";

export * from "./view.ts";
export {
  MAP_COMMANDS,
  cutLanguages,
  newMapData,
  type InsertMapArgs,
  type MakeMapArgs,
} from "./commands.ts";
export { CutMaker } from "./make/client.ts";
export type { CutRequest } from "./make/cut.ts";

export const mapEditing = defineElementEditing(mapView, {
  assetLabel: (model, asset) =>
    model.cut?.asset === asset || model.heights?.asset === asset
      ? mapLabel("data")
      : undefined,
});

export const mapExtension: EditExtension = defineEditExtension({
  view: mapViewExtension,
  contributes: {
    elementTypes: [mapEditing],
    commands: mapCommands,
  },
});
