// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the map extension (namespace "galatsa.map"). Keys ending in ".step"
// name the undo step a command makes, as in "Undo new map".

import type nb from "./nb.ts";

/** The word for the part of the world a map shows, written once so it can be changed (docs/terminology.md). */
const AREA = "area";

export default {
  name: "Map",
  insert: "Insert map",
  "insert.step": "new map",
  "insert.failed": "The map could not be inserted here",
  data: "Map data for {name}",
  "data.relief": "Shaded relief for {name}",
  "data.heights": "Height colours for {name}",
  missing: "The data of this map is missing",
  coarser: `The map is drawn with coarser lines, as you are offline. Change its ${AREA} a little once you are online again, and it will be fine.`,
  terrain: "Terrain",
  "terrain.relief": "Shaded relief",
  "terrain.relief.strength": "Strength of the shading",
  "terrain.heights": "Height colours",
  "terrain.heights.strength": "Strength of the height colours",
  "terrain.forest": "Forest",
  "terrain.set": "Change the terrain on the map",
  "terrain.set.step": "change of terrain",
  "terrain.coarser": `The mountains are drawn from coarser heights, as you are offline. Change the map's ${AREA} a little once you are online again, and they will be fine.`,
  text: "Map",
  "text.named": "Map: {name}",
  "text.places": "{map}. Shows {places}.",
  tool: "Map",
  "tool.description": "A map of any place in the world",
  "change-view": `Change the ${AREA}`,
  "change-view.step": `change of ${AREA}`,
  "change-view.failed": `The ${AREA} could not be changed. The frame may be locked.`,

  "panel.label": "What the map shows",
  "panel.search": "Search for a place",
  "panel.placeholder": "Country, town, sea, mountains …",
  "panel.hint.new":
    "Type a place and press Enter, choose below, or drag on the canvas where the map is to be.",
  "panel.hint.view":
    "Drag the map to move it, scroll to zoom. Enter when you are done, Escape to undo.",
  "panel.hint.terrain": "The mountains are blurred when the map shows less than 400 km.",
  "panel.quick": "Choose a part of the world",
  "panel.done": "Done",
  "panel.cancel": "Cancel",
  "panel.zoomIn": "Zoom in",
  "panel.zoomOut": "Zoom out",
  "panel.none": "Could not find “{text}”",
  "panel.failed": "The map data could not be read. Try again.",
  "panel.found":
    "{count, plural, one {# place found} other {# places found}}. Use the arrow keys.",
  "panel.projection": "Projection",
  "panel.turn": "Turn the map",
  "panel.turn.degrees": "{degrees}°",
  "panel.turn.reset": "North up",

  "quick.world": "World",
  "quick.europe": "Europe",
  "quick.nordic": "Nordic countries",
  "quick.africa": "Africa",
  "quick.asia": "Asia",
  "quick.north-america": "North America",
  "quick.south-america": "South America",
  "quick.oceania": "Oceania",
  "quick.antarctica": "Antarctica",

  "kind.part": "part of the world",
  "kind.country": "country",
  "kind.area": "region",
  "kind.region": "landscape",
  "kind.province": "province",
  "kind.town": "town",
  "kind.sea": "sea",
  "kind.lake": "lake",
  "kind.river": "river",
  "kind.in": "{kind} in {place}",

  "projection.auto": "Automatic",
  "projection.equal-area": "Equal-area",
  "projection.world": "The whole world",
  "projection.conformal": "Conformal",
  "projection.mercator": "Mercator",
  "projection.globe": "Globe",
  "projection.auto.about":
    "The program chooses: equal-area for anything up to a hemisphere, and one of its own for the whole world.",
  "projection.equal-area.about":
    "Every country has the right size beside the others. Best for most maps.",
  "projection.world.about":
    "All of the Earth on one map, with the right size of the countries and rounded edges.",
  "projection.conformal.about":
    "The right shape of small areas. Used in atlases for countries that are wide from east to west.",
  "projection.mercator.about":
    "North is straight up everywhere, as on web maps. Land far north and south becomes much too large.",
  "projection.globe.about": "The Earth seen from outside, as from space.",
} satisfies Record<keyof typeof nb, string>;
