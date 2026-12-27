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
  "terrain.blurred":
    "The mountains are blurred when the map shows less than 400 km. Choose “Get finer heights” at the top to make them sharp.",
  "terrain.blurred.small":
    "The mountains are blurred when the map shows so little of the globe. The button for details at the top gets finer heights too.",
  "panel.blurred": `The mountains are blurred when the map shows less than 400 km. You can get finer heights once the ${AREA} is chosen.`,
  "terrain.coarser": "The mountains are drawn from coarser heights. {why}",
  "heights.fetch": "Get finer heights …",
  "heights.open": "Finer heights",
  "heights.has": "The heights on this map are from {name}.",
  "heights.own": "Use the heights that come with Galatsa",
  "heights.off":
    "The map shows neither shaded relief nor height colours. Turn one of them on in the list of layers to get finer heights.",
  "heights.wide":
    "This map shows so much of the globe that finer heights would not be seen. They make the mountains sharper on maps that show less than about {kilometres, number} km.",
  "heights.none": "{name} has no heights this close to the poles.",
  "heights.gone":
    "Finer heights have not been fetched for all that the map shows now, so the mountains are drawn from coarser ones.",
  "heights.gone.notice":
    "The mountains are drawn from coarser heights: finer ones have not been fetched for all that the map shows now. You can get them in the map’s panel.",
  // Finer data for one map: details of a small area, and heights. What is fetched, from
  // whom, and what became of it.
  "details.fetch": "Get details for this map …",
  "panel.details": `A map of so small a part of the world can have roads, place names and sharp mountains. You can get them once the ${AREA} is chosen.`,
  "details.open": "Details on this map",
  "details.step": "change of map data",
  "finer.offers": "This can be fetched for the map:",
  "details.offer":
    "Roads, water, forest, built-up land and place names from OpenStreetMap. About {size} MB from {name} ({host}).",
  "details.kept":
    "Roads, water, forest, built-up land and place names from OpenStreetMap. They have been fetched before and are on this computer.",
  "heights.offer":
    "Finer heights, so that the mountains are sharp. About {size} MB from {name} ({host}).",
  "heights.kept":
    "Finer heights, so that the mountains are sharp. They have been fetched before and are on this computer.",
  "finer.sees": `{name} will see which ${AREA} the map shows, that it is Galatsa that asks, and your computer’s address on the network (the IP address). Nothing is fetched before you press “Get”.`,
  "finer.privacy": "What {name} keeps",
  "finer.after":
    "It becomes part of the map, so those who watch the presentation need no network. The source is written in a corner.",
  "details.licence":
    "The licence of OpenStreetMap (ODbL) asks for the source to be on the map when others see it. The rest of the presentation is your own.",
  "finer.start": "Get",
  "finer.use": "Use them",
  "finer.later": "Not now",
  "details.making": "The map is being drawn again …",
  "details.has": "The details on this map are from OpenStreetMap.",
  "details.has.day":
    "The details on this map are from OpenStreetMap as it was on {date}.",
  "details.fewer":
    "The details were fetched when the map showed more of the world. Get them again to have more roads, streets and places.",
  "details.fewer.notice":
    "The details were fetched when the map showed more of the world. You can get them again in the map’s panel, to have more roads and places.",
  "details.gone":
    "Details have not been fetched for all the map shows now, so it is drawn with the coarser map data that comes with Galatsa.",
  "details.gone.notice":
    "The map is drawn more coarsely, since details have not been fetched for all it shows now. You can get them in the map’s panel.",
  "details.own": "Use the map data that comes with Galatsa",
  "details.wide":
    "Maps that show less than about {kilometres, number} km can have roads, streets and place names from OpenStreetMap too.",
  "details.none": "There are no details this close to the poles.",
  "details.disputed":
    "It is disputed who {areas} belongs to. On a map with details the borders are as OpenStreetMap has them. There you cannot choose whose borders the map follows.",
  "details.disputed.notice":
    "It is disputed who {areas} belongs to. On a map with details the borders are as OpenStreetMap has them.",
  "details.areas":
    "Maps with details have no countries and areas that can have a colour each. You can draw areas of your own on the map.",
  "finer.problem.offline":
    "Nothing was fetched. Either you are offline, or {name} does not answer. An ad blocker can be in the way of {host} too. The map is as it was. What came is kept until you try again.",
  "finer.problem.busy":
    "Nothing was fetched, since {name} has too much to do now. The map is as it was. Try again in a little while.",
  "finer.problem.refused":
    "Nothing was fetched, since {name} said no to giving it out. The map is as it was.",
  "finer.problem.missing":
    "Nothing was fetched, since {name} does not have all that the map shows. The map is as it was.",
  "finer.problem.damaged":
    "Nothing was fetched, since some of what {name} sent could not be read. The map is as it was.",
  "finer.problem.too-much":
    "Nothing was fetched, since it was much more than {name} gives out at a time. The map is as it was. Try with a map that shows less.",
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
  "areas.lakes": "Lakes",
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
  "layers.corner": "Corner",
  "layers.corner.se": "Bottom right",
  "layers.corner.sw": "Bottom left",
  "layers.corner.ne": "Top right",
  "layers.corner.nw": "Top left",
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
  "layer.scale": "Scale",
  "layer.credit": "Source",
  "scale.uneven":
    "The map shows so much of the Earth that its scale is not the same everywhere, so none is drawn.",
  "credit.elsewhere":
    "The source asks to be named wherever the map is shown. Put this somewhere else: {credit}",

  // Places, and what lies on a map.
  place: "Place",
  "place.insert": "Insert place",
  "place.insert.step": "new place",
  "place.add": "Add a place …",
  "place.own": "Make it a place of its own",
  "place.own.step": "place of its own",
  "place.change": "Change place",
  "place.change.step": "change of place",
  "place.name.move": "Move the place’s name",
  "place.name.move.step": "move of name",
  "place.symbol": "Symbol",
  "place.symbol.set": "Change symbol",
  "place.symbol.set.step": "change of symbol",
  "place.color": "Colour",
  "place.side": "The name is",
  "place.size": "Size of the name",
  "place.textColor": "Colour of the name",
  "place.style": "Text style",
  "place.outline": "Line and details",
  "place.holds": "Keep its size on the screen",
  "place.held": "Height on the screen",
  "place.held.unit": "%",
  "side.e": "To the right",
  "side.ne": "Above to the right",
  "side.n": "Above",
  "side.nw": "Above to the left",
  "side.w": "To the left",
  "side.sw": "Below to the left",
  "side.s": "Below",
  "side.se": "Below to the right",
  "side.none": "Not shown",
  // Symbols, and what else they are looked for by, with commas between.
  "symbol.dot": "Dot",
  "symbol.dot.words": "point, circle, disc",
  "symbol.ring": "Ring",
  "symbol.ring.words": "circle, point",
  "symbol.town": "Town",
  "symbol.town.words": "city, village, houses, settlement",
  "symbol.capital": "Capital",
  "symbol.capital.words": "city, government, star",
  "symbol.star": "Star",
  "symbol.star.words": "favourite, important",
  "symbol.battle": "Battle",
  "symbol.battle.words": "swords, fight, war, combat",
  "symbol.fortress": "Fortress",
  "symbol.fortress.words": "castle, fort, tower, stronghold",
  "symbol.camp": "Camp",
  "symbol.camp.words": "tent, quarters, bivouac",
  "symbol.flag": "Flag",
  "symbol.flag.words": "banner, goal",
  "symbol.harbour": "Harbour",
  "symbol.harbour.words": "harbor, port, anchor, ship, boat, quay",
  "symbol.airport": "Airport",
  "symbol.airport.words": "aeroplane, airplane, plane, flight, airfield",
  "symbol.mine": "Mine",
  "symbol.mine.words": "hammers, ore, mining, quarry",
  "symbol.church": "Church",
  "symbol.church.words": "chapel, cathedral",
  "symbol.monastery": "Monastery",
  "symbol.monastery.words": "convent, abbey, cloister, monks, nuns",
  "symbol.x-mark": "X",
  "symbol.x-mark.words": "cross, mark, spot",
  "symbols.find": "Find a symbol",
  "symbols.none": "Found no symbol called “{text}”",
  "symbols.mixed": "Different symbols",
  "symbols.image": "Own image",
  "symbols.own": "Own symbols",
  "symbols.file": "From an image file …",
  "symbols.notImage":
    "“{name}” cannot be used as a symbol. PNG, SVG, JPEG and WebP files can.",
  "symbols.busy": "Another file is being read. Choose this one again when it is done.",
  "symbols.noSize": "“{name}” was not used: how large the image is, could not be found.",
  "place.tool": "Place",
  "place.tool.description": "Click the map and type the name, or look up a town",
  "place.panel": "New place",
  "place.search": "Find a town",
  "place.search.advanced": "Find a town, or type coordinates",
  "place.hint": "Click the map where the place is to be, and type its name.",
  "place.hint.search":
    "Click the map where the place is to be, and type its name. Or look up a town, and it is put where it is.",
  "place.none": "Found no town called “{text}”",
  "place.added": "{name} was added.",
  "place.outside": `{name} is outside what the map shows. Change the ${AREA} first.`,
  "place.failed": "The place could not be inserted. The map may be locked.",
  "place.coordinates": "{latitude}° {ns}, {longitude}° {ew}",
  "compass.n": "N",
  "compass.s": "S",
  "compass.e": "E",
  "compass.w": "W",
  loosen: "Loosen from the map",
  "loosen.description":
    "Stays where it is in the frame when the map shows something else",
  "loosen.step": "loosening from the map",
  fasten: "Fasten to the map",
  "fasten.description": "Follows its place on Earth when the map shows something else",
  "fasten.step": "fastening to the map",

  // Areas of the user's own.
  "territory.make": "Make a shape of what is chosen",
  "territory.make.of": "Make a shape of {names}",
  "territory.make.description":
    "What you have chosen on the map becomes one shape that you can colour, move and show by itself",
  "territory.step": "shape on the map",
  "territory.draw": "Draw a territory",
  "territory.draw.description":
    "Click for each corner. Click the first point or press Enter when you are done.",
  "territory.none": "The map data does not have the outline of what you chose.",
  "territory.failed": "The shape could not be made: the map data could not be read.",
  "territory.simpler":
    "The outline has a little less detail than the map: a shape can have 10,000 points at the most.",
  "territory.offline":
    "The shape was made of the coarse map data, since you are offline. Make it again when you are online.",
  "territory.coarser": "The shape was made of the coarse map data. {why}",

  // Following the map's lines.
  follow: "Follow the lines on the map",
  "follow.description":
    "What you draw follows borders, coasts and rivers between points on the same line, and roads on a map with details",
  "follow.ready":
    "Put two points on the same border, coast or river to follow it. Hold Ctrl (Cmd on a Mac) to put a point anywhere.",
  "follow.reading": "Getting the lines on the map …",
  "follow.failed": "The lines could not be read. You can draw without following them.",
  "follow.along": "Follows the line. Press Tab for another way or a straight line.",
  "follow.straight": "No line leads here. It will be a straight line.",
  "follow.off": "The lines between the points will be straight.",
  "follow.offline":
    "What you draw follows coarser lines than usual, since you are offline.",
  "follow.coarser": "What you draw follows coarser lines than usual. {why}",

  // Map files.
  "file.name": "Map file",
  "file.step": "insertion of a map file",
  "file.panel": "Insert from a map file",
  "file.reading": "Finding out what is in the file …",
  "file.areas": "{count, plural, one {# territory} other {# territories}}",
  "file.lines": "{count, plural, one {# line} other {# lines}}",
  "file.places": "{count, plural, one {# place} other {# places}}",
  "file.nothing": "Nothing in the file fits what is chosen.",
  "file.nothing.year": "The file has nothing for this year.",
  "file.insert": "Insert",
  "file.cancel": "Cancel",
  "file.year": "Year",
  "file.year.about": "The file goes from {first} to {last}.",
  "file.year.bc": "{year} BCE",
  "file.year.minus": "Write years BCE with a minus sign: −500.",
  "file.field": "Names from",
  "file.field.none": "No names",
  "file.field.examples": "{field}: {examples} …",
  "file.target": "Insert on",
  "file.target.new": "a new map",
  "file.target.about": "Or click the map it is to be on.",
  "file.beside":
    "The map shows nothing of what is in the file, so there will be a new map.",
  "file.beside.chosen": `The map shows nothing of what is in the file. Change the ${AREA} afterwards to see it.`,
  "file.seen": "Only what the map shows ({count} of {all})",
  "file.names": "Write the names in the territories",
  "file.names.about":
    "Where there is room. All of them keep their names in the list of elements.",
  "file.countries": "Hide today’s borders and names of countries on the map",
  "file.wholes":
    "{count, plural, one {Also # territory that is others in the file put together} other {Also # territories that are others in the file put together}}",
  "file.many":
    "It is more than the {most} elements that can be inserted at a time. Choose a year, only what the map shows, or the largest.",
  "file.largest": "Only {most} of them, the largest first",
  "file.which": "Choose which",
  "file.which.all": "All",
  "file.which.none": "None",
  "file.unnamed": "(no name)",
  "file.credit": "Source",
  "file.credit.placeholder": "Who made the file?",
  "file.credit.about":
    "Written at the bottom of the map. Many map files are free to use as long as the source is given. You are responsible for keeping to the terms.",
  "file.busy": "Another file is being read. Try again when it is done.",
  "file.failed": "The rest of the file could not be read. Insert it again.",
  "file.cut":
    "“{name}” ends in the middle of something. What came before has been inserted.",
  "file.layer": "“{name}” has several maps in it. Only “{layer}” has been inserted.",
  "file.nowhere":
    "{count, plural, one {# thing in the file has no place on Earth and was left out.} other {# things in the file have no place on Earth and were left out.}}",
  "file.undrawn":
    "{count, plural, one {# shape covers more than half of the Earth, or has no size, and was left out.} other {# shapes cover more than half of the Earth, or have no size, and were left out.}}",
  "file.left":
    "{count, plural, one {# thing did not come, since there were too many.} other {# things did not come, since there were too many.}}",
  "file.simpler":
    "The outlines have a little less detail than the file, so that the map does not become slow.",
  "file.problem.not-map":
    "“{name}” is not a map that Galatsa can read. GeoJSON, TopoJSON, GPX, KML and Shapefiles are.",
  "file.problem.empty": "“{name}” has nothing with a place on Earth.",
  "file.problem.damaged": "“{name}” is damaged and could not be read.",
  "file.problem.coordinates":
    "The places in “{name}” are not given in degrees. Save the file with longitudes and latitudes (WGS 84, EPSG:4326), and try again.",
  "file.problem.system":
    "The places in “{name}” are given in {system}, which Galatsa cannot read. Save the file with longitudes and latitudes (WGS 84, EPSG:4326), and try again.",
  "file.problem.memory": "There is not enough memory to read “{name}”.",

  // The names on the map.
  names: "Names",
  "names.hint": "Click a name on the map to move it, hide it or write it in another way.",
  "names.find": "Choose a name on the map",
  "names.find.none": "Choose a name …",
  "names.several": "{count, plural, one {# name chosen} other {# names chosen}}",
  "names.text": "Name on the map",
  "names.text.step": "change of a name",
  "names.move": "Move names",
  "names.move.step": "move of names",
  "names.move.hint": "Drag the name to where it is to be, or use the arrow keys.",
  "names.hide": "Hide",
  "names.hide.step": "hiding of names",
  "names.reset": "Back to the map's name and place",
  "names.reset.step": "names as the map has them",
  "names.hidden": "{count, plural, one {# name is hidden.} other {# names are hidden.}}",
  "names.show": "Show all again",
  "names.towns": "How many towns",
  "names.size": "Size",
  "names.capitals": "Capitals by themselves",
  "names.symbols": "Size of the towns' symbols",
  "names.countries": "Countries",
  "names.seas": "Seas",
  "names.places": "Towns",
  "names.placeNames": "Names of the towns",
  "names.regions": "Mountains and landscapes",
  "names.provinces": "Provinces",
  "names.lakes": "Lakes",
  "names.rivers": "Rivers",
  "parts.remove.step": "removal from a map",
  language: "Language",
  "language.step": "change of language",
  "language.offline":
    "The names in this language are not kept on this machine. They come when you are online again.",
  "language.absent": "The names in this language are not to be had. {why}",
  "language.nb": "Norwegian (Bokmål)",
  "language.nn": "Norwegian (Nynorsk)",
  "language.en": "English",
  "language.de": "German",
  "language.el": "Greek",
  "language.es": "Spanish",
  "language.fr": "French",
  "language.hu": "Hungarian",
  "language.id": "Indonesian",
  "language.it": "Italian",
  "language.nl": "Dutch",
  "language.pl": "Polish",
  "language.pt": "Portuguese",
  "language.ru": "Russian",
  "language.sv": "Swedish",
  "language.tr": "Turkish",
  "language.uk": "Ukrainian",
  "language.vi": "Vietnamese",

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

  // Borders on a map with details (docs/adr/0090-fine-borders.md).
  "details.unlined":
    "We do not have exact enough lines for the borders of {areas} on a map with details. There the map shows what the UN has, and not what you have chosen.",
  "territory.part":
    "The shape was made of what the map shows. The rest of it is not to be had in lines as fine.",
} satisfies Record<keyof typeof nb, string>;
