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
  coarser: "The map is drawn with coarser lines. {why}",
  "coarser.offline":
    "You are offline. Once you are online again, choose “Get finer map data” in the map’s panel.",
  "coarser.not-installed":
    "The fine map data is not on this machine. On Linux it is in the package galatsa-map-data.",
  "coarser.old-page":
    "The site has a newer version of Galatsa. Load the page again to get the fine map data.",
  "terrain.blurred": "The mountains are blurred when the map shows less than 400 km.",
  "terrain.coarser": "The mountains are drawn from coarser heights. {why}",
  text: "Map",
  "text.named": "Map: {name}",
  "text.places": "{map}. Shows {places}.",
  tool: "Map",
  "tool.description": "A map of any place in the world",
  update: "Update the map data",
  "update.finer": "Get finer map data",
  "update.step": "update of map data",
  "update.older":
    "The map is made of older map data than Galatsa has now. Your colours, borders and names stay as they are.",
  "update.coarse": "The map is made of coarse map data.",
  "update.coarser":
    "The map has not been changed: the fine map data was not to be had. {why}",
  "change-view": `Change the ${AREA}`,
  "change-view.step": `change of ${AREA}`,
  "change-view.failed": `The ${AREA} could not be changed. The frame may be locked.`,

  // The map's own panel: countries and territories, colour sets, borders and layers.
  "areas.tool": "Colour countries",
  "areas.tool.description":
    "Click countries and territories on the map and give them colours. With Shift you pick more, and a drag picks all it passes.",
  "areas.find": "Choose a country or territory on the map",
  "areas.find.none": "Choose a country or territory …",
  "areas.several": "{count, plural, one {# chosen} other {# chosen}}",
  "areas.countries": "Countries",
  "areas.disputed": "Disputed territories",
  "areas.provinces": "Provinces",
  "areas.hint": "Or click it on the map. Hold Shift to choose more.",
  "areas.hint.tool":
    "Click countries and territories on the map, or drag over them. Escape when you are done.",
  "areas.palette": "Colour {number} of the palette",
  "areas.colour": "Colour",
  "areas.colour.step": "colour on the map",
  "areas.clear": "Back to the colour set",
  "areas.whole": "Choose all of {name}",

  theme: "Colour set",
  "theme.step": "change of colour set",
  "theme.reset": "Back to the colours of the set",
  "theme.atlas": "Atlas",
  "theme.political": "Political",
  "theme.plain": "Simple",
  "theme.dark": "Dark",

  layers: "Layers",
  "layers.step": "change of a layer",
  "layers.colour": "Colour of {layer}",
  "layers.more": "More about {layer}",
  "layers.reset": "Back to the colour set: {layer}",
  "layers.width": "Width",
  "layers.dash": "Line",
  "layers.dash.solid": "Solid",
  "layers.dash.dash": "Dashed",
  "layers.dash.dot": "Dotted",
  "layers.rank": "Fewer or more",
  "layers.strength": "Strength",
  "layers.by": "A colour for each country",
  "layer.sea": "Sea",
  "layer.land": "Land",
  "layer.heights": "Height colours",
  "layer.forest": "Forest",
  "layer.urban": "Built-up land",
  "layer.ice": "Glaciers",
  "layer.relief": "Shaded relief",
  "layer.lakes": "Lakes",
  "layer.rivers": "Rivers",
  "layer.roads": "Roads",
  "layer.rail": "Railways",
  "layer.ferries": "Ferries",
  "layer.provinces": "Provinces",
  "layer.borders": "Borders",
  "layer.disputed": "Disputed borders",
  "layer.coast": "Coast",
  "layer.grid": "Grid",

  borders: "Borders",
  "borders.step": "change of borders",
  "borders.set": "Borders as recognized by",
  "borders.changed": "{set} – with your changes",
  "borders.others": "Countries that are not listed",
  "borders.same": "As the UN here: {sets}.",
  "borders.parties": "The parties to the conflicts",
  "borders.countries": "Other countries",
  "borders.unknown":
    "We did not find sources for what these hold about all of them, so they are not listed: {sets}.",
  "borders.own": "Your changes: {names}.",
  "borders.own.drop": "Remove your changes",
  "borders.mark": "Show every disputed territory hatched",
  "borders.about": "Here they do not agree on:",
  "borders.all": "{count, plural, one {and # more} other {and # more}}",
  "borders.fewer": "show fewer",
  "borders.more": "{names} and {count} more",
  "borders.shown": "Show it as",
  "borders.of": "part of {country}",
  "borders.alone": "a territory of its own",
  "borders.marked": "disputed (hatched)",
  "borders.as": "according to {sets}",
  "borders.self": "its own authorities",
  "borders.held": "Held by {names}.",
  "borders.held.none": "Nobody holds it.",
  "borders.claimed": "Claimed by {names}.",
  "borders.claimed.none": "Nobody claims it.",
  "borders.no-source":
    "We found no source for what {set} holds about this territory. The map follows the UN here.",

  "panel.label": "What the map shows",
  "panel.search": "Search for a place",
  "panel.placeholder": "Country, town, sea, mountains …",
  "panel.hint.new":
    "Type a place and press Enter, choose below, or drag on the canvas where the map is to be.",
  "panel.hint.view":
    "Drag the map to move it, scroll to zoom. Enter when you are done, Escape to undo.",
  "panel.quick": "Choose a part of the world",
  "panel.done": "Done",
  "panel.cancel": "Cancel",
  "panel.zoomIn": "Zoom in",
  "panel.zoomOut": "Zoom out",
  "panel.none": "Could not find “{text}”",
  "panel.failed": "The map data could not be read. Try again.",
  "panel.coarser": "The map will be drawn with coarser lines. {why}",
  "panel.coarser.any":
    "Maps of countries and smaller places will be drawn with coarser lines. {why}",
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
