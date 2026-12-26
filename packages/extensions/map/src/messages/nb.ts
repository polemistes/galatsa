// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the map extension (namespace "galatsa.map"). Keys ending in ".step"
// name the undo step a command makes, as in "Angre nytt kart".

export default {
  name: "Kart",
  insert: "Sett inn kart",
  "insert.step": "nytt kart",
  "insert.failed": "Kartet kunne ikke settes inn her",
  data: "Kartdata for {name}",
  "data.relief": "Skyggerelieff for {name}",
  "data.heights": "Høydefarger for {name}",
  missing: "Dataene til dette kartet mangler",
  coarser:
    "Kartet er tegnet med grovere linjer, for du er uten nett. Endre utsnittet litt når du er på nett igjen, så blir det fint.",
  terrain: "Terreng",
  "terrain.relief": "Skyggerelieff",
  "terrain.relief.strength": "Styrke på skyggene",
  "terrain.heights": "Høydefarger",
  "terrain.heights.strength": "Styrke på høydefargene",
  "terrain.forest": "Skog",
  "terrain.set": "Endre terrenget på kartet",
  "terrain.set.step": "endring av terrenget",
  "terrain.coarser":
    "Fjellene er tegnet grovere, for du er uten nett. Endre utsnittet litt når du er på nett igjen, så blir de fine.",
  text: "Kart",
  "text.named": "Kart: {name}",
  "text.places": "{map}. Viser {places}.",
  tool: "Kart",
  "tool.description": "Kart over et hvilket som helst sted i verden",
  "change-view": "Endre utsnitt",
  "change-view.step": "endring av utsnitt",
  "change-view.failed": "Utsnittet kunne ikke endres. Ramma kan være låst.",

  "panel.label": "Kartets utsnitt",
  "panel.search": "Søk etter et sted",
  "panel.placeholder": "Land, by, hav, fjell …",
  "panel.hint.new":
    "Skriv et sted og trykk Enter, velg under, eller dra på lerretet der kartet skal være.",
  "panel.hint.view":
    "Dra i kartet for å flytte det, rull for å zoome. Enter når du er ferdig, Escape for å angre.",
  "panel.hint.terrain": "Fjellene blir uskarpe når kartet viser mindre enn 400 km.",
  "panel.quick": "Velg en del av verden",
  "panel.done": "Ferdig",
  "panel.cancel": "Avbryt",
  "panel.zoomIn": "Zoom inn",
  "panel.zoomOut": "Zoom ut",
  "panel.none": "Fant ikke «{text}»",
  "panel.failed": "Kartdataene kunne ikke leses. Prøv igjen.",
  "panel.found":
    "{count, plural, one {# sted funnet} other {# steder funnet}}. Bruk piltastene.",
  "panel.projection": "Projeksjon",
  "panel.turn": "Vri kartet",
  "panel.turn.degrees": "{degrees}°",
  "panel.turn.reset": "Nord opp",

  "quick.world": "Verden",
  "quick.europe": "Europa",
  "quick.nordic": "Norden",
  "quick.africa": "Afrika",
  "quick.asia": "Asia",
  "quick.north-america": "Nord-Amerika",
  "quick.south-america": "Sør-Amerika",
  "quick.oceania": "Oseania",
  "quick.antarctica": "Antarktis",

  "kind.part": "del av verden",
  "kind.country": "land",
  "kind.area": "område",
  "kind.region": "landskap",
  "kind.province": "provins",
  "kind.town": "by",
  "kind.sea": "hav",
  "kind.lake": "innsjø",
  "kind.river": "elv",
  "kind.in": "{kind} i {place}",

  "projection.auto": "Automatisk",
  "projection.equal-area": "Flatetro",
  "projection.world": "Hele verden",
  "projection.conformal": "Vinkeltro",
  "projection.mercator": "Mercator",
  "projection.globe": "Globus",
  "projection.auto.about":
    "Programmet velger: flatetro for alt opp til en halvkule, og en egen for hele verden.",
  "projection.equal-area.about":
    "Alle land får riktig størrelse i forhold til hverandre. Best for de fleste kart.",
  "projection.world.about":
    "Hele jorda på ett kart, med riktig størrelse på landene og runde kanter.",
  "projection.conformal.about":
    "Riktig form på små områder. Brukes i atlas for land som er brede fra øst til vest.",
  "projection.mercator.about":
    "Nord er rett opp overalt, som på nettkart. Land langt mot nord og sør blir altfor store.",
  "projection.globe.about": "Jorda sett utenfra, som fra verdensrommet.",
};
