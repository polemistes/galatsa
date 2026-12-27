// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-map: maps, with their editing part. A map is one element
// that carries its own piece of the map data, so it needs neither the data nor
// a network once it is made (docs/adr/0073-the-map-element.md). The user gets
// it as a frame that the map fills, and chooses what it shows with a tool
// (docs/adr/0074-inserting-a-map.md). A viewer imports
// "@galatsa/extension-map/view"; what makes the piece of data is
// "@galatsa/extension-map/make", which loads the projections.

import {
  FRAME_TYPE,
  Resolver,
  type DataValue,
  type ElementData,
  type ElementId,
} from "@galatsa/core";
import { setExt, yLookup } from "@galatsa/core/ydoc";
import {
  BACKGROUND_SLOT,
  defineEditExtension,
  defineElementEditing,
  fillFrame,
  isBackground,
  type AfterCommand,
  type EditExtension,
  type PanelContent,
} from "@galatsa/extension-api/editing";
import { SHAPE_EXTENSION } from "@galatsa/extension-shape/view";
import { TEXT_EXTENSION } from "@galatsa/extension-text/view";
import { areaLook } from "./area-look.ts";
import { areaCommands, drawAreaTool } from "./areas-make.ts";
import { areasTool } from "./areas-tool.ts";
import {
  FILE_TOOL,
  MAP_COMMANDS,
  NEW_MAP_TOOL,
  PLACE_TOOL,
  VIEW_TOOL,
  mapCommands,
} from "./commands.ts";
import FilePanel from "./FilePanel.svelte";
import { chooseFile, fileTool, mapFileImporter } from "./files/importer.ts";
import { insertFile } from "./files/insert.ts";
import { cutAsset, heightsAsset, reliefAsset } from "./derive.ts";
import { heightCommands } from "./fine-heights.ts";
import { viewFilling } from "./fit.ts";
import { canFollow, followLines } from "./following.ts";
import FollowPanel from "./FollowPanel.svelte";
import { keepPinned, writePins } from "./follow.ts";
import { linesOnMap } from "./lines-on-map.ts";
import MapPanel from "./MapPanel.svelte";
import { selectedMaps } from "./map-panel.ts";
import { nameCommands } from "./name-commands.ts";
import { mapPicking } from "./name-parts.ts";
import { MAP_TYPE } from "./model.ts";
import { pinCommands } from "./pin-commands.ts";
import { hasPlaces, placeCommands, placeEditing } from "./place-commands.ts";
import { placeTool } from "./place-tool.ts";
import PlacePanel from "./PlacePanel.svelte";
import SymbolPanel from "./SymbolPanel.svelte";
import { styleCommands } from "./style.ts";
import { updateCommands } from "./update.ts";
import { dropHiddenTerrain } from "./terrain.ts";
import { newMapTool, viewTool } from "./tools.ts";
import { mapLabel, mapView, mapViewExtension } from "./view.ts";
import ViewPanel from "./ViewPanel.svelte";
import { ensureDraft } from "./workshop.ts";

export * from "./view.ts";
export {
  AREAS_TOOL,
  DRAW_AREA_TOOL,
  FILE_TOOL,
  MAP_COMMANDS,
  NEW_MAP_TOOL,
  PLACE_TOOL,
  VIEW_TOOL,
  mapOf,
  type InsertMapArgs,
  type MakeMapArgs,
  type NewMapArgs,
  type SetViewArgs,
} from "./commands.ts";
export type {
  ColourAreasArgs,
  PlaceAreasArgs,
  SetLayerArgs,
  SetRecognitionArgs,
  SetThemeArgs,
} from "./style.ts";
export type { InsertAreaArgs } from "./areas-make.ts";
export type { InsertFileArgs } from "./files/insert.ts";
export { cutLanguages } from "./derive.ts";
export { mapDataIsInstalled } from "./coarser.ts";
export { fetchedHeights } from "./fine-heights.ts";
export { viewFilling } from "./fit.ts";
export { newMapData } from "./new-map.ts";
export { PIN_SLOT } from "./pin.ts";
export type {
  AddPlaceArgs,
  InsertPlaceArgs,
  PutNameArgs,
  SetSymbolArgs,
} from "./place-commands.ts";

export const mapEditing = defineElementEditing(mapView, {
  assetLabel: (model, asset) =>
    model.cut?.asset === asset
      ? mapLabel("data")
      : model.heights?.asset === asset
        ? mapLabel("data.heights")
        : model.relief?.asset === asset
          ? mapLabel("data.relief")
          : undefined,
  derived: [cutAsset, reliefAsset, heightsAsset],
  fillsFrame: {
    fill(model, box, frame): ElementData {
      const view = viewFilling(model.view, box, frame);
      // So that the new part is not a sea while the side is dragged.
      ensureDraft(view, frame.h / frame.w, { beside: true });
      return { view: view as unknown as DataValue };
    },
  },
  picking: mapPicking,
  areaLook,
  linesOn: linesOnMap,
});

/**
 * After a command: a map has all of the frame it is in, whatever changed the
 * size of either, and what lies on it stays where it is; and a map whose frame
 * was removed, but not what was in it, is an element like others, which can be
 * selected.
 */
const keepFilled: AfterCommand = {
  name: "keep-filled",
  // What lies on the map follows it (follow.ts), and lines what they are fastened to.
  stage: "first",
  run(ctx, moved, edited) {
    const r = new Resolver(yLookup(ctx.doc));
    const maps = new Set<ElementId>();
    for (const id of [...moved, ...edited]) {
      const type = r.get(id)?.type;
      if (type === MAP_TYPE) maps.add(id);
      else if (type === FRAME_TYPE)
        for (const child of r.children(id))
          if (r.get(child)?.type === MAP_TYPE) maps.add(child);
    }
    for (const id of maps) {
      if (r.isGone(id) || !isBackground(ctx, id)) continue;
      const parent = r.parentOf(id);
      const isInFrame =
        parent !== null && r.get(parent)?.type === FRAME_TYPE && !r.isGone(parent);
      if (isInFrame) fillFrame(ctx, id, r);
      else setExt(ctx.doc, id, BACKGROUND_SLOT, null);
    }
  },
};

/**
 * A panel, for the editor's Svelte binding of custom panels. Its props are
 * written out in this package (view-panel.ts), which cannot depend on the
 * editor; so the binding's type, which the editor adds, is not known here.
 */
const svelte = (view: unknown): PanelContent =>
  ({ kind: "custom", binding: "svelte", view }) as unknown as PanelContent;

export const mapExtension: EditExtension = defineEditExtension({
  view: mapViewExtension,
  // Bold and italic are the text extension's words, and an area on a map is a shape.
  dependencies: [{ id: TEXT_EXTENSION }, { id: SHAPE_EXTENSION }],
  contributes: {
    elementTypes: [mapEditing, placeEditing],
    commands: [
      ...mapCommands,
      ...styleCommands,
      ...nameCommands,
      ...updateCommands,
      ...heightCommands,
      ...placeCommands,
      ...pinCommands,
      ...areaCommands,
      followLines,
      chooseFile,
      insertFile,
    ],
    afterCommands: [keepFilled, keepPinned, dropHiddenTerrain, writePins],
    importers: [mapFileImporter],
    tools: [newMapTool, placeTool, viewTool, areasTool, drawAreaTool, fileTool],
    panels: [
      {
        name: "map",
        label: mapLabel("name"),
        quick: true,
        location: "side",
        side: "end",
        first: true,
        visible: (ctx) => {
          const tool = ctx.services.tools.current();
          return (
            tool !== NEW_MAP_TOOL && tool !== VIEW_TOOL && selectedMaps(ctx).length > 0
          );
        },
        content: svelte(MapPanel),
        commands: [
          MAP_COMMANDS.changeView,
          MAP_COMMANDS.pickAreas,
          MAP_COMMANDS.setTheme,
          MAP_COMMANDS.setLayer,
          MAP_COMMANDS.colourAreas,
          MAP_COMMANDS.clearAreas,
          MAP_COMMANDS.placeAreas,
          MAP_COMMANDS.setRecognition,
          MAP_COMMANDS.setLayers,
          MAP_COMMANDS.moveNames,
          MAP_COMMANDS.hideNames,
          MAP_COMMANDS.rename,
          MAP_COMMANDS.resetNames,
          MAP_COMMANDS.setLanguage,
          MAP_COMMANDS.updateData,
          MAP_COMMANDS.fetchHeights,
          MAP_COMMANDS.useHeights,
          MAP_COMMANDS.ownPlaces,
          MAP_COMMANDS.makeArea,
          MAP_COMMANDS.drawArea,
        ],
      },
      {
        name: "symbol",
        label: mapLabel("place.symbol"),
        quick: true,
        location: "side",
        side: "end",
        first: true,
        visible: hasPlaces,
        content: svelte(SymbolPanel),
        commands: [MAP_COMMANDS.setSymbol],
      },
      {
        name: "place",
        label: mapLabel("place.panel"),
        quick: true,
        location: "floating",
        visible: (ctx) => ctx.services.tools.current() === PLACE_TOOL,
        content: svelte(PlacePanel),
        commands: [MAP_COMMANDS.addPlace],
      },
      {
        name: "follow",
        label: mapLabel("follow"),
        quick: true,
        location: "floating",
        visible: canFollow,
        content: svelte(FollowPanel),
        commands: [MAP_COMMANDS.followLines],
      },
      {
        name: "file",
        label: mapLabel("file.panel"),
        quick: true,
        location: "floating",
        visible: (ctx) => ctx.services.tools.current() === FILE_TOOL,
        content: svelte(FilePanel),
        commands: [MAP_COMMANDS.insertFile],
      },
      {
        name: "view",
        label: mapLabel("panel.label"),
        quick: true,
        location: "floating",
        visible: (ctx) => {
          const tool = ctx.services.tools.current();
          return tool === NEW_MAP_TOOL || tool === VIEW_TOOL;
        },
        content: svelte(ViewPanel),
        commands: [MAP_COMMANDS.new, MAP_COMMANDS.setView],
      },
    ],
  },
});
