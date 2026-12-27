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
  coarser: "Kartet er tegnet med grovere linjer. {why}",
  "coarser.offline":
    "Du er uten nett. Når du er på nett igjen, velger du «Hent finere kartdata» i panelet til kartet.",
  "coarser.not-installed":
    "De fine kartdataene er ikke på denne maskina. På Linux ligger de i pakka galatsa-map-data.",
  "coarser.old-page":
    "Nettstedet har fått en nyere versjon av Galatsa. Last sida på nytt for å få de fine kartdataene.",
  "terrain.blurred":
    "Fjellene blir uskarpe når kartet viser mindre enn 400 km. Velg «Hent finere høyder» øverst for å gjøre dem skarpe.",
  "terrain.blurred.small":
    "Fjellene blir uskarpe når kartet viser så lite av jorda. Knappen for detaljer øverst henter finere høyder også.",
  "panel.blurred":
    "Fjellene blir uskarpe når kartet viser mindre enn 400 km. Du kan hente finere høyder når utsnittet er valgt.",
  "terrain.coarser": "Fjellene er tegnet grovere. {why}",
  "heights.fetch": "Hent finere høyder …",
  "heights.open": "Finere høyder",
  "heights.has": "Høydene på dette kartet er hentet fra {name}.",
  "heights.own": "Bruk høydene som følger med Galatsa",
  "heights.off":
    "Kartet viser verken skyggerelieff eller høydefarger. Slå på ett av dem i lista over lag, så kan du hente finere høyder.",
  "heights.wide":
    "Dette kartet viser så mye av jorda at finere høyder ikke ville synes. De gjør fjellene skarpere på kart som viser mindre enn omtrent {kilometres, number} km.",
  "heights.none": "{name} har ikke høyder så nær polene.",
  "heights.gone":
    "Det er ikke hentet finere høyder for alt kartet viser nå, så fjellene er tegnet grovere.",
  "heights.gone.notice":
    "Fjellene er tegnet grovere, for det er ikke hentet finere høyder for alt kartet viser nå. Du kan hente dem i panelet til kartet.",
  // Finer data for one map: details of a small area, and heights. What is fetched, from
  // whom, and what became of it.
  "details.fetch": "Hent detaljer for dette kartet …",
  "panel.details":
    "Kart over et så lite område kan få veier, stedsnavn og skarpe fjell. Du kan hente dem når utsnittet er valgt.",
  "details.open": "Detaljer på dette kartet",
  "details.step": "bytte av kartdata",
  "finer.offers": "Dette kan hentes til kartet:",
  "details.offer":
    "Veier, vann, skog, bebyggelse og stedsnavn fra OpenStreetMap. Omtrent {size} MB fra {name} ({host}).",
  "details.kept":
    "Veier, vann, skog, bebyggelse og stedsnavn fra OpenStreetMap. Det er hentet før og ligger på denne maskina.",
  "heights.offer":
    "Finere høyder, så fjellene blir skarpe. Omtrent {size} MB fra {name} ({host}).",
  "heights.kept":
    "Finere høyder, så fjellene blir skarpe. De er hentet før og ligger på denne maskina.",
  "finer.sees":
    "{name} får se hvilket område kartet viser, at det er Galatsa som spør, og nettadressen til maskina (IP-adressen). Ingenting blir hentet før du trykker på «Hent».",
  "finer.privacy": "Hva {name} tar vare på",
  "finer.after":
    "Det blir en del av kartet, så de som ser presentasjonen, trenger ikke nett. Kilden skrives i et hjørne.",
  "details.licence":
    "Lisensen til OpenStreetMap (ODbL) krever at kilden står på kartet når andre ser det. Resten av presentasjonen er din egen.",
  "finer.start": "Hent",
  "finer.use": "Bruk dem",
  "finer.later": "Ikke nå",
  "details.making": "Kartet blir tegnet på nytt …",
  "details.has": "Detaljene på dette kartet er fra OpenStreetMap.",
  "details.has.day":
    "Detaljene på dette kartet er fra OpenStreetMap, slik det var {date}.",
  "details.fewer":
    "Detaljene ble hentet for et større område enn kartet viser nå. Hent på nytt, så kommer flere veier, gater og steder med.",
  "details.fewer.notice":
    "Detaljene ble hentet for et større område enn kartet viser nå. Du kan hente dem på nytt i panelet til kartet, så kommer flere veier og steder med.",
  "details.gone":
    "Det er ikke hentet detaljer for alt kartet viser nå, så det er tegnet med de grovere kartdataene som følger med Galatsa.",
  "details.gone.notice":
    "Kartet er tegnet grovere, for det er ikke hentet detaljer for alt det viser nå. Du kan hente dem i panelet til kartet.",
  "details.own": "Bruk kartdataene som følger med Galatsa",
  "details.wide":
    "Kart som viser mindre enn omtrent {kilometres, number} km, kan også få veier, gater og stedsnavn fra OpenStreetMap.",
  "details.none": "Det finnes ikke detaljer så nær polene.",
  "details.disputed":
    "Det er omstridt hvem {areas} hører til. På et kart med detaljer er grensene slik OpenStreetMap har dem. Der kan du ikke velge hvem sine grenser kartet skal følge.",
  "details.disputed.notice":
    "Det er omstridt hvem {areas} hører til. På et kart med detaljer er grensene slik OpenStreetMap har dem.",
  "details.areas":
    "Kart med detaljer har ikke land og områder som kan få hver sin farge. Du kan tegne egne områder på kartet.",
  "finer.problem.offline":
    "Ingenting ble hentet. Enten er du uten nett, eller så svarer ikke {name}. En reklameblokkerer kan også sperre for {host}. Kartet er som før. Det som kom, er tatt vare på til du prøver igjen.",
  "finer.problem.busy":
    "Ingenting ble hentet, for {name} har for mye å gjøre nå. Kartet er som før. Prøv igjen om litt.",
  "finer.problem.refused":
    "Ingenting ble hentet, for {name} sa nei til å gi det ut. Kartet er som før.",
  "finer.problem.missing":
    "Ingenting ble hentet, for {name} mangler noe av dette området. Kartet er som før.",
  "finer.problem.damaged":
    "Ingenting ble hentet, for noe av det {name} sendte, kunne ikke leses. Kartet er som før.",
  "finer.problem.too-much":
    "Ingenting ble hentet, for det var mye mer enn det {name} gir ut på en gang. Kartet er som før. Prøv med et mindre utsnitt.",
  text: "Kart",
  "text.named": "Kart: {name}",
  "text.places": "{map}. Viser {places}.",
  tool: "Kart",
  "tool.description": "Kart over et hvilket som helst sted i verden",
  update: "Oppdater kartdata",
  "update.finer": "Hent finere kartdata",
  "update.step": "oppdatering av kartdata",
  "update.older":
    "Kartet er laget av eldre kartdata enn Galatsa har nå. Fargene, grensene og navnene du har valgt, blir som de er.",
  "update.coarse": "Kartet er laget av grove kartdata.",
  "update.coarser":
    "Kartet er ikke endret, for de fine kartdataene kunne ikke hentes. {why}",
  "change-view": "Endre utsnitt",
  "change-view.step": "endring av utsnitt",
  "change-view.failed": "Utsnittet kunne ikke endres. Ramma kan være låst.",

  // The map's own panel: areas, colour sets, borders and layers.
  "areas.tool": "Fargelegg",
  "areas.tool.description":
    "Klikk på land og områder i kartet og gi dem farger. Med Shift velger du flere, og et drag velger alt det går over.",
  "areas.find": "Velg et land eller område på kartet",
  "areas.find.none": "Velg et land eller område …",
  "areas.several": "{count, plural, one {# område valgt} other {# områder valgt}}",
  "areas.countries": "Land",
  "areas.disputed": "Omstridte områder",
  "areas.provinces": "Provinser",
  "areas.lakes": "Innsjøer",
  "areas.hint": "Eller klikk på det i kartet. Hold Shift for å velge flere.",
  "areas.hint.tool":
    "Klikk på land og områder i kartet, eller dra over dem. Escape når du er ferdig.",
  "areas.palette": "Farge {number} i paletten",
  "areas.colour": "Farge",
  "areas.colour.step": "farge på område",
  "areas.clear": "Tilbake til fargesettet",
  "areas.whole": "Velg hele {name}",

  theme: "Fargesett",
  "theme.step": "bytte av fargesett",
  "theme.reset": "Tilbake til fargesettets farger",
  "theme.atlas": "Atlas",
  "theme.political": "Politisk",
  "theme.plain": "Enkel",
  "theme.dark": "Mørk",

  layers: "Lag",
  "layers.step": "endring av lag",
  "layers.colour": "Farge på {layer}",
  "layers.more": "Mer om {layer}",
  "layers.reset": "Tilbake til fargesettet: {layer}",
  "layers.width": "Bredde",
  "layers.dash": "Strek",
  "layers.dash.solid": "Hel",
  "layers.dash.dash": "Stiplet",
  "layers.dash.dot": "Prikket",
  "layers.rank": "Færre eller flere",
  "layers.strength": "Styrke",
  "layers.corner": "Hjørne",
  "layers.corner.se": "Nede til høyre",
  "layers.corner.sw": "Nede til venstre",
  "layers.corner.ne": "Oppe til høyre",
  "layers.corner.nw": "Oppe til venstre",
  "layers.by": "Hvert land sin farge",
  "layer.sea": "Hav",
  "layer.land": "Land",
  "layer.heights": "Høydefarger",
  "layer.forest": "Skog",
  "layer.urban": "Byområder",
  "layer.ice": "Isbreer",
  "layer.relief": "Skyggerelieff",
  "layer.lakes": "Innsjøer",
  "layer.rivers": "Elver",
  "layer.roads": "Veier",
  "layer.rail": "Jernbane",
  "layer.ferries": "Ferger",
  "layer.provinces": "Provinser",
  "layer.borders": "Grenser",
  "layer.disputed": "Omstridte grenser",
  "layer.coast": "Kyst",
  "layer.grid": "Gradnett",
  "layer.scale": "Målestokk",
  "layer.credit": "Kilde",
  "scale.uneven":
    "Kartet viser så mye av jorda at målestokken ikke er den samme overalt. Derfor tegnes den ikke.",
  "credit.elsewhere":
    "Kilden ber om å bli nevnt der kartet vises. Ta med dette et annet sted: {credit}",

  // Places, and what lies on a map.
  place: "Sted",
  "place.insert": "Sett inn sted",
  "place.insert.step": "nytt sted",
  "place.add": "Legg til sted …",
  "place.own": "Gjør om til eget sted",
  "place.own.step": "eget sted av en by",
  "place.change": "Endre sted",
  "place.change.step": "endring av sted",
  "place.name.move": "Flytt navnet på stedet",
  "place.name.move.step": "flytting av navn",
  "place.symbol": "Symbol",
  "place.symbol.set": "Bytt symbol",
  "place.symbol.set.step": "bytte av symbol",
  "place.color": "Farge",
  "place.side": "Navnet står",
  "place.size": "Størrelse på navnet",
  "place.textColor": "Farge på navnet",
  "place.style": "Tekststil",
  "place.outline": "Kant og detaljer",
  "place.holds": "Hold størrelsen på skjermen",
  "place.held": "Høyde på skjermen",
  "place.held.unit": "%",
  "side.e": "Til høyre",
  "side.ne": "Over til høyre",
  "side.n": "Over",
  "side.nw": "Over til venstre",
  "side.w": "Til venstre",
  "side.sw": "Under til venstre",
  "side.s": "Under",
  "side.se": "Under til høyre",
  "side.none": "Vises ikke",
  // Symbols, and what else they are looked for by, with commas between.
  "symbol.dot": "Prikk",
  "symbol.dot.words": "punkt, sirkel",
  "symbol.ring": "Ring",
  "symbol.ring.words": "sirkel, punkt",
  "symbol.town": "By",
  "symbol.town.words": "tettsted, landsby, bygd, hus",
  "symbol.capital": "Hovedstad",
  "symbol.capital.words": "by, regjering, stjerne",
  "symbol.star": "Stjerne",
  "symbol.star.words": "viktig, favoritt",
  "symbol.battle": "Slag",
  "symbol.battle.words": "sverd, kamp, krig, trefning",
  "symbol.fortress": "Festning",
  "symbol.fortress.words": "borg, slott, fort, tårn, skanse",
  "symbol.camp": "Leir",
  "symbol.camp.words": "telt, kvarter",
  "symbol.flag": "Flagg",
  "symbol.flag.words": "fane, mål",
  "symbol.harbour": "Havn",
  "symbol.harbour.words": "hamn, anker, skip, båt, kai",
  "symbol.airport": "Flyplass",
  "symbol.airport.words": "fly, lufthavn",
  "symbol.mine": "Gruve",
  "symbol.mine.words": "hammere, bergverk, malm",
  "symbol.church": "Kirke",
  "symbol.church.words": "kapell, katedral, domkirke",
  "symbol.monastery": "Kloster",
  "symbol.monastery.words": "munker, nonner, abbedi",
  "symbol.x-mark": "Kryss",
  "symbol.x-mark.words": "merke, x",
  "symbols.find": "Finn et symbol",
  "symbols.none": "Fant ikke noe symbol som heter «{text}»",
  "symbols.mixed": "Ulike symboler",
  "symbols.image": "Egen bildefil",
  "symbols.own": "Egne symboler",
  "symbols.file": "Fra en bildefil …",
  "symbols.notImage":
    "«{name}» kan ikke brukes som symbol. Filer av typen PNG, SVG, JPEG og WebP kan.",
  "symbols.busy": "En annen fil leses inn. Velg denne på nytt når det er ferdig.",
  "symbols.noSize":
    "«{name}» ble ikke brukt: størrelsen på bildefila lot seg ikke finne.",
  "place.tool": "Sted",
  "place.tool.description": "Klikk på kartet og skriv navnet, eller søk etter en by",
  "place.panel": "Nytt sted",
  "place.search": "Finn en by",
  "place.search.advanced": "Finn en by, eller skriv koordinater",
  "place.hint": "Klikk på kartet der stedet skal være, og skriv navnet.",
  "place.hint.search":
    "Klikk på kartet der stedet skal være, og skriv navnet. Eller søk etter en by, så havner den der den er.",
  "place.none": "Fant ingen by som heter «{text}»",
  "place.added": "{name} er lagt til.",
  "place.outside": "{name} ligger utenfor det kartet viser. Endre utsnittet først.",
  "place.failed": "Stedet kunne ikke settes inn. Kartet kan være låst.",
  "place.coordinates": "{latitude}° {ns}, {longitude}° {ew}",
  "compass.n": "N",
  "compass.s": "S",
  "compass.e": "Ø",
  "compass.w": "V",
  loosen: "Løsne fra kartet",
  "loosen.description": "Blir stående i ramma når kartet viser noe annet",
  "loosen.step": "løsning fra kartet",
  fasten: "Fest til kartet",
  "fasten.description": "Følger stedet på jorda når kartet viser noe annet",
  "fasten.step": "festing til kartet",

  // Areas of the user's own.
  "territory.make": "Lag område av det valgte",
  "territory.make.of": "Lag område av {names}",
  "territory.make.description":
    "Det du har valgt på kartet, blir ett område som du kan fargelegge, flytte og vise for seg",
  "territory.step": "nytt område",
  "territory.draw": "Tegn område",
  "territory.draw.description":
    "Klikk for hvert hjørne. Klikk på det første punktet eller trykk Enter når du er ferdig.",
  "territory.none": "Kartdataene har ikke omrisset av det du valgte.",
  "territory.failed": "Området kunne ikke lages, for kartdataene kunne ikke leses.",
  "territory.simpler":
    "Omrisset har litt færre detaljer enn kartet, for en form kan ha høyst 10 000 punkter.",
  "territory.offline":
    "Området ble laget av de grove kartdataene, for du er uten nett. Lag det på nytt når du er på nett igjen.",
  "territory.coarser": "Området ble laget av de grove kartdataene. {why}",

  // Following the map's lines.
  follow: "Følg linjene i kartet",
  "follow.description":
    "Det du tegner, følger grenser, kyster og elver mellom punkter på samme linje, og veier på et kart med detaljer",
  "follow.ready":
    "Sett to punkter på samme grense, kyst eller elv for å følge den. Hold Ctrl (Cmd på Mac) for å sette et punkt fritt.",
  "follow.reading": "Henter linjene i kartet …",
  "follow.failed": "Linjene kunne ikke hentes. Du kan tegne uten å følge dem.",
  "follow.along": "Følger linja. Trykk Tab for en annen vei eller en rett strek.",
  "follow.straight": "Ingen linje går hit. Det blir en rett strek.",
  "follow.off": "Det blir rette streker mellom punktene.",
  "follow.offline":
    "Det du tegner, følger grovere linjer enn ellers, for du er uten nett.",
  "follow.coarser": "Det du tegner, følger grovere linjer enn ellers. {why}",

  // Kartfiler.
  "file.name": "Kartfil",
  "file.step": "innsetting av kartfil",
  "file.panel": "Sett inn fra kartfil",
  "file.reading": "Ser etter hva som er i fila …",
  "file.areas": "{count, plural, one {# område} other {# områder}}",
  "file.lines": "{count, plural, one {# linje} other {# linjer}}",
  "file.places": "{count, plural, one {# sted} other {# steder}}",
  "file.nothing": "Ingenting av det som er i fila, passer til valgene.",
  "file.nothing.year": "Fila har ingenting for dette året.",
  "file.insert": "Sett inn",
  "file.cancel": "Avbryt",
  "file.year": "År",
  "file.year.about": "Fila går fra {first} til {last}.",
  "file.year.bc": "{year} f.Kr.",
  "file.year.minus": "Skriv år før Kristus med minus: −500.",
  "file.field": "Navn fra",
  "file.field.none": "Ingen navn",
  "file.field.examples": "{field}: {examples} …",
  "file.target": "Sett inn på",
  "file.target.new": "et nytt kart",
  "file.target.about": "Eller klikk på kartet det skal være på.",
  "file.beside":
    "Kartet viser ikke noe av det som er i fila. Derfor blir det et nytt kart.",
  "file.beside.chosen":
    "Kartet viser ikke noe av det som er i fila. Endre utsnittet etterpå for å se det.",
  "file.seen": "Bare det kartet viser ({count} av {all})",
  "file.names": "Skriv navnene i områdene",
  "file.names.about":
    "Der det er plass. Alle beholder navnet sitt i lista over elementer.",
  "file.countries": "Skjul dagens landegrenser og landnavn på kartet",
  "file.wholes":
    "{count, plural, one {Ta med # område som er satt sammen av andre i fila} other {Ta med # områder som er satt sammen av andre i fila}}",
  "file.many":
    "Det er mer enn de {most} elementene som kan settes inn på én gang. Velg et år, bare det kartet viser, eller de største.",
  "file.largest": "Bare {most} av dem, de største først",
  "file.which": "Velg hvilke",
  "file.which.all": "Alle",
  "file.which.none": "Ingen",
  "file.unnamed": "(uten navn)",
  "file.credit": "Kilde",
  "file.credit.placeholder": "Hvem har laget fila?",
  "file.credit.about":
    "Skrives nederst på kartet. Mange kartfiler er fri til bruk så lenge kilden er nevnt. Du har ansvaret for at vilkårene er fulgt.",
  "file.busy": "En annen fil leses. Prøv igjen når den er ferdig.",
  "file.failed": "Fila kunne ikke leses videre. Sett den inn på nytt.",
  "file.cut": "«{name}» slutter midt i noe. Det som kom før, er satt inn.",
  "file.layer": "«{name}» har flere kart i seg. Bare «{layer}» er satt inn.",
  "file.nowhere":
    "{count, plural, one {# ting i fila har ikke noe sted på jorda og ble ikke med.} other {# ting i fila har ikke noe sted på jorda og ble ikke med.}}",
  "file.undrawn":
    "{count, plural, one {# form dekker mer enn halve jorda eller har ingen utstrekning, og ble ikke med.} other {# former dekker mer enn halve jorda eller har ingen utstrekning, og ble ikke med.}}",
  "file.left":
    "{count, plural, one {# ting ble ikke med, siden det var for mange.} other {# ting ble ikke med, siden det var for mange.}}",
  "file.simpler":
    "Omrissene har litt færre detaljer enn fila, slik at kartet ikke blir tregt.",
  "file.problem.not-map":
    "«{name}» er ikke et kart Galatsa kan lese. GeoJSON, TopoJSON, GPX, KML og Shapefile går bra.",
  "file.problem.empty": "«{name}» har ingenting med et sted på jorda.",
  "file.problem.damaged": "«{name}» er ødelagt og kunne ikke leses.",
  "file.problem.coordinates":
    "Stedene i «{name}» er ikke oppgitt i grader. Lagre fila med lengdegrader og breddegrader (WGS 84, EPSG:4326), og prøv igjen.",
  "file.problem.system":
    "Stedene i «{name}» er oppgitt i {system}, som Galatsa ikke kan lese. Lagre fila med lengdegrader og breddegrader (WGS 84, EPSG:4326), og prøv igjen.",
  "file.problem.memory": "Det er ikke nok minne til å lese «{name}».",

  // The names on the map.
  names: "Navn",
  "names.hint":
    "Klikk på et navn i kartet for å flytte det, skjule det eller skrive det om.",
  "names.find": "Velg et navn på kartet",
  "names.find.none": "Velg et navn …",
  "names.several": "{count, plural, one {# navn valgt} other {# navn valgt}}",
  "names.text": "Navn på kartet",
  "names.text.step": "omskriving av navn",
  "names.move": "Flytt navn",
  "names.move.step": "flytting av navn",
  "names.move.hint": "Dra navnet dit det skal stå, eller bruk piltastene.",
  "names.hide": "Skjul",
  "names.hide.step": "skjuling av navn",
  "names.reset": "Tilbake til kartets navn og plass",
  "names.reset.step": "tilbakestilling av navn",
  "names.hidden": "{count, plural, one {# navn er skjult.} other {# navn er skjult.}}",
  "names.show": "Vis alle igjen",
  "names.towns": "Hvor mange byer",
  "names.size": "Størrelse",
  "names.capitals": "Hovedstader for seg",
  "names.symbols": "Størrelse på bytegnene",
  "names.countries": "Land",
  "names.seas": "Hav",
  "names.places": "Byer",
  "names.placeNames": "Navn på byene",
  "names.regions": "Fjell og landskap",
  "names.provinces": "Provinser",
  "names.lakes": "Innsjøer",
  "names.rivers": "Elver",
  "parts.remove.step": "fjerning fra kart",
  language: "Språk",
  "language.step": "bytte av språk",
  "language.offline":
    "Navnene på dette språket er ikke lagret på denne maskina. De kommer når du er på nett igjen.",
  "language.absent": "Navnene på dette språket kan ikke hentes. {why}",
  "language.nb": "Bokmål",
  "language.nn": "Nynorsk",
  "language.en": "Engelsk",
  "language.de": "Tysk",
  "language.el": "Gresk",
  "language.es": "Spansk",
  "language.fr": "Fransk",
  "language.hu": "Ungarsk",
  "language.id": "Indonesisk",
  "language.it": "Italiensk",
  "language.nl": "Nederlandsk",
  "language.pl": "Polsk",
  "language.pt": "Portugisisk",
  "language.ru": "Russisk",
  "language.sv": "Svensk",
  "language.tr": "Tyrkisk",
  "language.uk": "Ukrainsk",
  "language.vi": "Vietnamesisk",

  borders: "Grenser",
  "borders.step": "endring av grenser",
  "borders.set": "Grenser slik de anerkjennes av",
  "borders.changed": "{set} – med egne endringer",
  "borders.others": "Land som ikke står i lista",
  "borders.same": "Som FN her: {sets}.",
  "borders.parties": "Partene i konfliktene",
  "borders.countries": "Andre land",
  "borders.unknown":
    "Vi fant ikke kilder for hva disse mener om alle områdene, så de står ikke i lista: {sets}.",
  "borders.own": "Egne endringer: {names}.",
  "borders.own.drop": "Fjern egne endringer",
  "borders.mark": "Vis alle omstridte områder skravert",
  "borders.about": "Her er de uenige om:",
  "borders.all": "{count, plural, one {og # til} other {og # til}}",
  "borders.fewer": "vis færre",
  "borders.more": "{names} og {count} til",
  "borders.shown": "Vis området som",
  "borders.of": "del av {country}",
  "borders.alone": "eget område",
  "borders.marked": "omstridt (skravert)",
  "borders.as": "slik {sets} har det",
  "borders.self": "egne myndigheter",
  "borders.held": "Styres av {names}.",
  "borders.held.none": "Ingen styrer området.",
  "borders.claimed": "{names} gjør krav på det.",
  "borders.claimed.none": "Ingen gjør krav på det.",
  "borders.no-source":
    "Vi fant ingen kilde for hva {set} mener om dette området. Kartet følger FN her.",

  "panel.label": "Kartets utsnitt",
  "panel.search": "Søk etter et sted",
  "panel.placeholder": "Land, by, hav, fjell …",
  "panel.hint.new":
    "Skriv et sted og trykk Enter, velg under, eller dra på lerretet der kartet skal være.",
  "panel.hint.view":
    "Dra i kartet for å flytte det, rull for å zoome. Enter når du er ferdig, Escape for å angre.",
  "panel.quick": "Velg en del av verden",
  "panel.done": "Ferdig",
  "panel.cancel": "Avbryt",
  "panel.zoomIn": "Zoom inn",
  "panel.zoomOut": "Zoom ut",
  "panel.none": "Fant ikke «{text}»",
  "panel.failed": "Kartdataene kunne ikke leses. Prøv igjen.",
  "panel.coarser": "Kartet blir tegnet med grovere linjer. {why}",
  "panel.coarser.any":
    "Kart over land og mindre områder blir tegnet med grovere linjer. {why}",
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

  // Borders on a map with details (docs/adr/0090-fine-borders.md).
  "details.unlined":
    "Vi har ikke nøyaktige nok linjer for grensene til {areas} på et kart med detaljer. Der viser kartet det samme som FN, og ikke det du har valgt.",
  "territory.part":
    "Området ble laget av det som er med på kartet. Resten av det finnes ikke i like fine linjer.",
};
