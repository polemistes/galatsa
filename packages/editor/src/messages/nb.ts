// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the editor (namespace "editor"). Keys must match en.ts; `pnpm check`
// compares them.

export default {
  "canvas.label": "Lerret",
  "file.type": "Galatsa-presentasjon",
  "document.untitled": "Presentasjon uten navn",
  "action.saveAsFile": "Lagre som fil",
  "action.close": "Lukk presentasjonen",
  "action.dismissNotice": "Fjern meldingen",
  "status.opening": "Åpner …",
  "status.closing": "Lukker presentasjonen …",
  "status.closed": "Presentasjonen er lukket.",
  "status.savingFile": "Lagrer som fil …",
  "status.savingFileProgress": "Lagrer som fil … {percent} %",
  "action.cancelSave": "Avbryt lagringen",
  "status.openingFile": "Åpner «{name}» … {percent} %",
  "action.cancelOpen": "Avbryt åpningen",
  "status.notStored": "Ikke lagret – lagre som fil",
  "status.noStorage":
    "Nettleserens lager kan ikke brukes. Arbeidet ditt lagres ikke automatisk; lagre presentasjonen som fil.",
  "close.heading": "Ikke alt er lagret",
  "close.detail":
    "Noen endringer er ikke lagret i nettleseren ennå. Lagre presentasjonen som fil før du lukker, så mister du ingenting.",
  "close.anyway": "Lukk uten å lagre",
  "close.keepOpen": "La den være åpen",
  "conflict.heading": "Fila er endret et annet sted",
  "conflict.detail":
    "«{name}» er endret siden den ble åpnet eller sist lagret her, kanskje i et annet vindu eller et annet program. Lagrer du til den nå, forsvinner de endringene.",
  "conflict.overwrite": "Overskriv fila",
  "conflict.cancel": "Ikke lagre nå",
  "unload.warning": "Noen endringer er ikke lagret ennå.",
  "recovery.deleteConfirm": "Ja, slett presentasjonen",
  "recovery.discardConfirm": "Velg fila og forkast endringene",
  "recovery.discardNoFile": "Fila ble ikke valgt. Ingenting er forkastet.",
  "recovery.otherDocument":
    "«{name}» er en annen presentasjon. Ingenting er forkastet. Velg fila presentasjonen sist ble lagret til.",
  "problems.heading": "Noe ble ikke lastet",
  "menu.label": "Handlinger",
  "menu.cut": "Klipp ut",
  "menu.copy": "Kopier",
  "menu.paste": "Lim inn",
  "paste.tooLarge":
    "Det er for mye på utklippstavla til å lime inn på én gang. Kopier færre elementer og prøv igjen.",
  "paste.otherVersion":
    "Dette ble kopiert fra en annen versjon av Galatsa og kan ikke limes inn her.",
  "paste.damaged":
    "Innholdet på utklippstavla kunne ikke limes inn fordi det er skadet eller ufullstendig.",
  "import.clipboardName": "Innlimt bildefil {number}",
  "import.choose": "Sett inn fra fil …",
  "import.unsupported":
    "«{name}» kan ikke settes inn: ingen del av programmet leser filer av den typen.",
  "present.failed": "Presentasjonen kunne ikke starte.",
  "import.failed": "«{name}» kunne ikke settes inn.",
  "import.outOfMemory":
    "«{name}» ble ikke satt inn: maskina har ikke nok minne til å lese hele fila. Lukk andre programmer og prøv igjen.",
  "import.storeFull":
    "«{name}» ble satt inn, men lagringsplassen er full, så Galatsa kan ikke ta vare på den automatisk. Lagre presentasjonen som fil, og frigjør plass.",
  "import.tooMany": "Bare de første {count} filene ble satt inn.",
  "import.workFailed": "Det lot seg ikke gjøre.",
  "import.running": "Arbeider …",
  "import.progress": "Hvor langt innsettingen har kommet",
  "import.cancel": "Avbryt",
  "import.report.heading": "Det som ikke ble med",
  "import.report.intro":
    "Dette ble utelatt eller gjort om til noe som ligner, da fila ble satt inn:",
  "import.report.count": "({count} ganger)",
  "import.report.close": "Lukk",
  "paste.assetsMissing":
    "{count, plural, one {# bildefil} other {# bildefiler}} i det som ble limt inn, finnes ikke i dette programmet. De vises som manglende og lagres ikke med presentasjonen; sett dem inn fra filene sine.",
  "panels.label": "Paneler",
  "nav.zoomIn": "Zoom inn",
  "nav.zoomOut": "Zoom ut",
  "nav.actualSize": "Faktisk størrelse",
  "nav.viewAll": "Vis alt",
  "nav.viewSelection": "Vis utvalget",
  "nav.panLeft": "Flytt utsnittet til venstre",
  "nav.panRight": "Flytt utsnittet til høyre",
  "nav.panUp": "Flytt utsnittet opp",
  "nav.panDown": "Flytt utsnittet ned",
  "toolbar.label": "Verktøylinje",
  "toolbar.tooltip": "{label} ({shortcut})",
  "toolbar.insertFile": "Sett inn fra fil …",
  "toolbar.insert": "Sett inn",
  "toolbar.insertFileMenu": "Fra fil …",
  "toolbar.more": "Mer",
  "toolbar.moreTools": "Flere verktøy som «{name}»",
  "toolbar.open": "Åpne en presentasjonsfil …",
  "toolbar.save": "Lagre som fil …",
  "toolbar.saveTo": "Lagre i «{name}»",
  "toolbar.saveAs": "Lagre som ny fil …",
  "toolbar.language": "Språk",
  "language.nb": "Norsk",
  "language.en": "English",
  "key.ctrl": "Ctrl",
  "key.alt": "Alt",
  "key.shift": "Skift",
  "key.meta": "Meta",
  "key.delete": "Delete",
  "key.backspace": "Tilbaketast",
  "key.enter": "Enter",
  "key.escape": "Esc",
  "key.space": "Mellomrom",
  "key.left": "Pil venstre",
  "key.right": "Pil høyre",
  "key.up": "Pil opp",
  "key.down": "Pil ned",
  "key.tab": "Tab",
  "open.heading": "Åpne en annen presentasjon?",
  "open.detail":
    "Denne presentasjonen har endringer som ikke er lagret til en fil. Lagre den som fil først hvis du vil kunne åpne den igjen senere.",
  "open.downloaded":
    "Presentasjonen ble lastet ned {when, time, short}. Har du tatt vare på den nedlastede fila, er arbeidet ditt i den.",
  "open.withoutSaving": "Åpne uten å lagre",
  "open.choose": "Velg fil …",
  "open.cancel": "Avbryt",
  "properties.label": "Egenskaper",
  "properties.count": "{count} valgt",
  "properties.mixed": "Ulike verdier",
  "properties.none": "Ingen",
  "properties.hint": "Velg noe på lerretet for å se og endre egenskapene.",
  "frames.rename": "Gi ramma nytt navn …",
  "frames.panel": "Navn på ramma",
  "frames.name": "Rammens navn",
  "frames.save": "Lagre",
  "frames.cancel": "Avbryt",
  "frames.close": "Lukk",
  "frames.none": "Velg én ramme for å gi den nytt navn.",
  // Brukerens innstillinger, og zoomknappene på lerretet.
  "settings.open": "Innstillinger",
  "settings.heading": "Innstillinger",
  "settings.close": "Lukk",
  "settings.mode": "Modus",
  "settings.mode.quick": "Hurtig",
  "settings.mode.quick.detail":
    "De grunnleggende verktøyene og innstillingene: nok til de fleste presentasjoner.",
  "settings.mode.advanced": "Avansert",
  "settings.mode.advanced.detail":
    "Alle verktøy og innstillinger. Det du setter her, gjelder også i hurtigmodus; bare knappene skjules.",
  "menu.mode": "Modus",
  "mode.advanced": "Avansert modus",
  "mode.advanced.short": "Avansert",
  "mode.advanced.description":
    "Vis alle verktøy, kommandoer og innstillinger, eller bare de grunnleggende",
  "settings.navigation": "Navigering",
  "settings.navigation.mouse": "Mus",
  "settings.navigation.mouse.detail":
    "Hjulet zoomer. Dra i lerretet for å flytte det, eller hold Skift og vri på hjulet for å flytte det sidelengs.",
  "settings.navigation.trackpad": "Styreflate",
  "settings.navigation.trackpad.detail":
    "To fingre flytter lerretet, og knip zoomer. Med mus flytter hjulet lerretet, og Ctrl + hjul zoomer.",
  "settings.maps": "Kartdata",
  "settings.maps.detail":
    "Galatsa henter de fineste kartdataene når et kart trenger dem, og tar vare på dem. Vil du kunne lage kart over hvilket som helst sted uten nett, kan du hente alle nå: {all} MB.",
  "settings.maps.here": "{here} MB av dem er her allerede.",
  "settings.maps.all":
    "Alle kartdata er på denne maskina ({all} MB). Du kan lage kart over hvilket som helst sted uten nett.",
  "settings.maps.keep": "Ta vare på alle kartdata på denne maskina",
  "settings.maps.progress": "Hvor mye av kartdataene som er hentet",
  "settings.maps.cancel": "Avbryt",
  "settings.maps.remove": "Fjern",
  "settings.maps.remove.detail":
    "Kartene i presentasjonene dine blir som de er. Dataene hentes på nytt når et kart trenger dem.",
  "settings.maps.network":
    "Ikke alle ble hentet, for nettet svarte ikke. Galatsa fortsetter når det virker igjen.",
  "settings.maps.room": "Ikke alle ble hentet, for nettleseren har ikke plass til mer.",
  "settings.fetched": "Hentet fra {name}",
  "settings.fetched.detail":
    "{size} MB som er hentet til kart, ligger på denne maskina, så det ikke må lastes ned igjen når du endrer kartene. Kartene i presentasjonene dine blir som de er om du fjerner det.",
  "settings.fetched.remove": "Fjern",
  "about.heading": "Om Galatsa",
  "about.version": "Versjon {version}.",
  "about.license":
    "Galatsa er fri programvare under GPL-3.0-or-later. Kildekoden ligger her:",
  "about.maps": "Kartdata",
  "about.maps.detail":
    "Takk til dem som har laget disse dataene og gitt dem fritt til alle. Grensene i omstridte områder, og en del av navnene, er satt sammen av oss.",
  "about.fonts": "Skrifter",
  "settings.motion": "Bevegelse",
  "settings.motion.system": "Følg systemet",
  "settings.motion.reduce": "Alltid bevegelsesfri",
  "settings.motion.allow": "Tillat bevegelse",
  "settings.motion.detail":
    "Bevegelsesfri: kameraet flyr ikke mellom bildene, men toner over fra det ene til det neste.",
  "zoom.label": "Zoom",
  "zoom.navigation": "Navigering: {choice}",
  // Sidepanelene og presentasjonsmenyen (docs/adr/0018).
  "panels.resize": "Endre bredden: {name}",
  "panels.unfold": "Vis panelet: {name}",
  "present.label": "Presenter",
  "present.menu": "Flere måter å presentere på",
  "open.pickFailed": "Filvelgeren kunne ikke åpnes.",
  "open.readFailed": "Fila kunne ikke leses.",
  "properties.tooMany":
    "Over {limit} elementer er valgt: velg færre for å se og endre egenskapene.",
  "properties.noFields": "Det som er valgt, har ingen egenskaper å endre her.",

  // Empty canvas and the toolbar over the selection (F1-26).
  "canvasMenu.newFrame": "Ny ramme her",
  "selectionBar.label": "Verktøy for utvalget",
  "selectionBar.colorOf": "Farge: {field}",
  "textBar.label": "Tekstformat",

  // Colours and the canvas's background (F1-27).
  "colors.label": "Fargevelger: {field}",
  "colors.palette": "Presentasjonens farger",
  "colors.paletteColor": "Palettfarge {number}",
  "colors.editPalette": "Endre paletten",
  "colors.editPalette.hint":
    "Velg en farge i paletten, og endre den med fargefeltet under. Det som alt har fått en farge, endres ikke.",
  "colors.editPalette.done": "Ferdig",
  "colors.shade": "Metning og lyshet",
  "colors.shade.value": "metning {saturation} %, lyshet {value} %",
  "colors.hue": "Fargetone",
  "colors.transparency": "Gjennomsiktighet",
  "colors.hex": "Fargekode",
  "colors.none": "Ingen",
  "colors.kind": "Fyll",
  "colors.kind.solid": "Én farge",
  "colors.kind.linear": "Rett fargeovergang",
  "colors.kind.radial": "Rund fargeovergang",
  "colors.from": "Fra",
  "colors.to": "Til",
  "colors.from.radial": "Midten",
  "colors.to.radial": "Kanten",
  "colors.angle": "Vinkel",
  "colors.angle.unit": "grader",
  "colors.mixed": "Ulike farger",
  "colors.linear": "rett fargeovergang fra {from} til {to}, {angle} grader",
  "colors.radial": "rund fargeovergang fra {from} i midten til {to} i kanten",
  "colors.close": "Lukk",
  "colors.kind.pattern": "Mønster",
  "colors.from.pattern": "Farge",
  "colors.to.pattern": "Bakgrunn",
  "colors.pattern": "Mønster",
  "colors.pattern.stripes": "Striper",
  "colors.pattern.dots": "Prikker",
  "colors.pattern.grid": "Rutenett",
  "colors.pattern.hatch": "Skravur",
  "colors.pattern.scale": "Avstand",
  "colors.pattern.noBackground": "Ingen bakgrunn",
  "colors.pattern.value": "{pattern} i {color} over {background}",
  "colors.follows": "Følger palettfarge {number}",
  "colors.detach": "Løs fra paletten",
  "colors.followed": "palettfarge {number} ({color})",
  "palette.set": "Endre en farge i paletten",
  "palette.set.step": "endring av paletten",
  "background.change": "Endre bakgrunn …",
  "background.change.description": "Endre lerretets bakgrunn",
  guides: "Hjelpelinjer",
  "guides.description":
    "Vis hjelpelinjer og fest til andre elementer når du flytter, endrer størrelse eller tegner. Hold Ctrl (Cmd på Mac) mens du drar for å slå dem av et øyeblikk.",
  rulers: "Linjaler",
  "rulers.description":
    "Vis linjaler langs kanten av lerretet, med målene i ramma du ser på. Dra fra en linjal for å lage en hjelpelinje som elementer fester seg til, og dra den tilbake for å fjerne den.",
  grid: "Rutenett",
  "grid.description":
    "Vis et rutenett som elementer fester seg til. Rutenettet blir finere når du zoomer inn.",
  "guide.horizontal": "Ny vannrett hjelpelinje",
  "guide.vertical": "Ny loddrett hjelpelinje",
  "guide.add.step": "ny hjelpelinje",
  "guide.move": "Flytt hjelpelinja",
  "guide.move.step": "flytting av hjelpelinja",
  "guide.remove": "Fjern hjelpelinja",
  "guide.remove.step": "fjerning av hjelpelinja",
  "guides.clear": "Fjern hjelpelinjene her",
  "guides.clear.description":
    "Fjern hjelpelinjene som er dratt ut fra linjalene, i ramma eller på lerretet",
  "guides.clear.step": "fjerning av hjelpelinjer",
  "background.set": "Endre bakgrunnen",
  "background.set.step": "endring av bakgrunnen",
  "background.heading": "Bakgrunn",
  "background.fill": "Lerretets bakgrunn",
  "background.fill.detail":
    "Fyller hele skjermen bak alt annet, uansett hvor langt inn eller ut du zoomer, også i presentasjonen. Velger du Ingen, blir bakgrunnen hvit.",
  "background.images": "Bakgrunnsbilder",
  "background.images.detail":
    "Bildefiler brukt som bakgrunn zoomer og flyttes med lerretet, men kan ikke velges der. Høyreklikk på en bildefil og velg «Bruk som bakgrunn» for å legge den til.",
  "background.images.none": "Ingen bildefiler er brukt som bakgrunn.",
  "background.image.onCanvas": "På lerretet",
  "background.image.inFrame": "I ramma «{name}»",
  "background.image.unnamed": "Bildefil {number}",
  "background.detach": "Løs fra bakgrunnen",
  "background.detach.step": "løsning av bildefila fra bakgrunnen",
  "background.delete": "Slett",
  "background.choose": "Velg bildefil …",
  "background.add": "Legg til bakgrunnsbilde",
  "background.add.step": "nytt bakgrunnsbilde",
  "background.add.notImage":
    "«{name}» er ikke en bildefil, så den ble ikke brukt som bakgrunn.",
  "background.close": "Lukk",
  "background.lockedFrame":
    "Det går ikke: ramma «{name}» er låst. Lås den opp først (høyreklikk på ramma og velg «Lås opp»).",
  "background.refused": "Det kunne ikke gjøres.",
  // Panels of fields (docs/adr/0023)
  "panel.close": "Lukk",
  "properties.unknown": "En annen verdi",

  // Frame styles: the heading of a frame's properties.
  "properties.frame": "Ramme",

  // The editor shell (docs/adr/0026): the command search, unlocking
  // everything, and the fields for position, size and rotation.
  "search.open": "Søk etter kommando",
  "search.open.description": "Finn en kommando ved å skrive en del av navnet",
  "search.label": "Kommandosøk",
  "search.placeholder": "Skriv en del av navnet på en kommando",
  "search.none": "Ingen kommando har et navn som ligner.",
  "search.tool": "Verktøy",
  "search.unavailable": "Ikke tilgjengelig nå",
  "shell.save": "Lagre",
  "shell.save.description": "Lagre i presentasjonens fil, eller velg en",
  "shell.unlockAll": "Lås opp alt",
  "shell.unlockAll.description": "Lås opp alle låste elementer i presentasjonen",
  "placement.set": "Endre plassering eller størrelse",
  "placement.heading": "Plassering og størrelse",
  "placement.x": "X",
  "placement.y": "Y",
  "placement.w": "Bredde",
  "placement.h": "Høyde",
  "placement.rotation": "Rotasjon",
  "placement.degrees": "°",
  "placement.locked": "Låst: lås opp for å endre plassering eller størrelse.",

  // Names of more keys, for the quick guide.
  "key.pageUp": "Page Up",
  "key.pageDown": "Page Down",
  "key.home": "Home",
  "key.end": "End",

  // The quick guide (docs/adr/0029). Placeholders in {} are keys, which the
  // program fills in from its keyboard map, or names of buttons and settings.
  "guide.open": "Kort veiledning",
  "guide.open.description": "Les om lerretet, stier, presentasjon og verktøyene",
  "guide.heading": "Kort veiledning",
  "guide.intro":
    "Galatsa er et lerret uten kanter. Du legger innholdet der du vil, og lager en sti av bilder. Når du presenterer, flyr kameraet fra bilde til bilde langs stien. De tre første delene er det grunnleggende. Resten forteller om verktøyene, og kan leses når du trenger dem.",
  "guide.close": "Lukk",
  "guide.canvas": "Lerretet",
  "guide.canvas.navigation.mouse":
    "Navigering er satt til «{choice}». Bruker du styreflate, velg «{other}» under {settings} eller med knappen nede til høyre på lerretet.",
  "guide.canvas.navigation.trackpad":
    "Navigering er satt til «{choice}». Bruker du mus, velg «{other}» under {settings} eller med knappen nede til høyre på lerretet.",
  "guide.canvas.pan.mouse":
    "Flytt lerretet: dra på et tomt sted, eller hold {space} og dra.",
  "guide.canvas.zoom.mouse":
    "Zoom: rull med hjulet. Hold {shift} og rull for å flytte lerretet sidelengs.",
  "guide.canvas.pan.trackpad":
    "Flytt lerretet: dra med to fingre på styreflaten, eller dra på et tomt sted.",
  "guide.canvas.zoom.trackpad":
    "Zoom: knip med to fingre, eller hold {mod} og dra med to fingre.",
  "guide.canvas.zoomKeys":
    "Med tastene: {zoomIn} zoomer inn, {zoomOut} zoomer ut, og {viewAll} viser alt.",
  "guide.canvas.select":
    "Klikk på noe for å velge det. Hold {shift} og dra over flere elementer for å velge alle sammen.",
  "guide.canvas.text":
    "Tekst: velg Tekst ({tool}) og klikk der teksten skal stå, eller dra for å tegne et tekstfelt. Du kan også dobbeltklikke på et tomt sted. Mens du skriver, står ei verktøylinje over teksten, der du velger stil, skrift, størrelse og farge. Størrelsen gjelder bokstavene du har markert, eller det du skriver videre fra markøren. Et felt du har tegnet, beholder høyden og vokser nedover når teksten trenger mer plass. Klikk utenfor når du er ferdig.",
  "guide.canvas.shapes":
    "Former: velg en form i verktøylinja, og dra på lerretet for å tegne den.",
  "guide.canvas.images":
    "Bildefiler: velg «{fromFile}» i menyen «{insert}», dra fila inn på lerretet, eller lim inn med {paste}.",
  "guide.canvas.frames":
    "Rammer holder innhold sammen. Velg Ramme ({tool}) og dra rundt det som skal være med. Du kan også høyreklikke på noe du har valgt, og velge «Lag ramme rundt».",
  "guide.canvas.undo": "Angre med {undo}, og gjør om med {redo}.",
  "guide.canvas.search": "Finn en kommando med {search}: skriv en del av navnet.",
  "guide.paths": "Stier",
  "guide.paths.what":
    "En sti er bildene i den rekkefølgen de vises når du presenterer. Et bilde viser en del av lerretet: en ramme, et element eller et utsnitt.",
  "guide.paths.fromView":
    "Lag et bilde av det du ser: trykk «Bilde fra utsnittet» nederst i stipanelet, eller høyreklikk på et tomt sted og velg «Legg utsnittet til i stien».",
  "guide.paths.fromSelection":
    "Lag bilder av rammer og elementer: velg dem, og trykk «Legg til i stien» på verktøylinja over det du har valgt.",
  "guide.paths.editPath":
    "Eller velg Rediger sti ({tool}), og klikk på rammer og elementer i den rekkefølgen de skal vises. Trykk «Ferdig» til slutt.",
  "guide.paths.panel":
    "Stipanelet til venstre viser bildene i stien. {toggle} viser og skjuler det.",
  "guide.paths.order":
    "Endre rekkefølgen: dra et bilde opp eller ned i stipanelet. Med tastaturet: gå til bildet med Tab og piltastene, og trykk {up} eller {down}.",
  "guide.paths.slide":
    "Velg et bilde i stipanelet for å endre navnet, notatene og farten inn til bildet. De står i egenskapspanelet til høyre.",
  "guide.present": "Presentasjon",
  "guide.present.start":
    "Start med «{present}» øverst til høyre, eller {start}. {fromHere} starter fra bildet som er valgt i stipanelet.",
  "guide.present.notes":
    "Vil du se notatene dine mens du presenterer, velg «Presenter med notatvindu» i menyen ved siden av «{present}».",
  "guide.present.next": "Neste: {next}, eller klikk med musen. Forrige: {previous}.",
  "guide.present.roam":
    "Du kan gå utenfor stien når som helst: dra, zoom eller rull for å vise noe annet. Stien venter der du var.",
  "guide.present.back":
    "{back} går tilbake til bildet du var på. «Neste» går videre derfra.",
  "guide.present.overview":
    "{overview} viser alt innholdet. Trykk en gang til for å komme tilbake.",
  "guide.present.exit":
    "Avslutt med {exit}. I fullskjerm går det første trykket ut av fullskjerm, og det neste avslutter.",
  // The parts on the tools (F3-20). Names in {} are buttons and menus, as
  // the interface names them; the rest are keys.
  "guide.contents": "Innhold",
  "guide.advanced": "Hurtig og avansert modus",
  "guide.advanced.what":
    "Galatsa har to modus. Hurtigmodus viser de grunnleggende verktøyene, og det er nok til de fleste presentasjoner. Avansert modus viser alle verktøy og innstillinger.",
  "guide.advanced.switch":
    "Bytt modus med knappen «{advanced}» ved siden av knappen for {settings} i verktøylinja. Du kan også velge modus under {settings}, eller søke etter den i kommandosøket. Galatsa husker valget.",
  "guide.advanced.keep":
    "Det du har satt i avansert modus, blir stående når du går tilbake til hurtigmodus. Bare knappene skjules.",
  "guide.advanced.insert":
    "Det du setter inn sjeldnere, som tabeller, grafer og filer, ligger i menyen «{insert}» i verktøylinja.",
  "guide.advanced.more":
    "Er vinduet smalt, havner det som ikke får plass, i menyen «{more}» ytterst i verktøylinja.",
  "guide.advanced.panel":
    "I avansert modus kan du folde sammen delene av egenskapspanelet. Klikk på en overskrift for å folde den sammen eller ut igjen.",
  "guide.advanced.transparency":
    "I avansert modus har fargevelgeren en glider for gjennomsiktighet.",
  "guide.tables": "Tabeller og grafer",
  "guide.tables.insert":
    "Tabell: velg «{table}» i menyen «{insert}», og dra en boks på lerretet. Du får en tabell med tre rader og tre kolonner.",
  "guide.tables.type":
    "Dobbeltklikk i en celle og skriv. {tab} går til neste celle. I den siste cella lager {tab} en ny rad.",
  "guide.tables.rows":
    "Høyreklikk i en celle for å sette inn eller slette rader og kolonner. «{headerRow}» slår du på i egenskapspanelet.",
  "guide.tables.paste":
    "Kopier celler i et regneark, og lim dem inn i en celle: tabellen vokser når det trengs. Limer du dem inn på et tomt sted, blir de en ny tabell. En CSV-fil blir også en tabell når du setter den inn.",
  "guide.tables.merge":
    "I avansert modus kan du slå sammen celler: dra over cellene, høyreklikk og velg «{merge}». «{split}» deler dem igjen.",
  "guide.tables.chart":
    "Graf: velg «{chart}» i menyen «{insert}», og dra en boks. Under «{kind}» i egenskapspanelet velger du søyler, linjer eller kake.",
  "guide.tables.sheet":
    "Tallene skriver du i «{sheet}» under egenskapspanelet. Der kan du også lime inn tall fra et regneark, eller velge «{csv}».",
  "guide.tables.fromTable":
    "Har du en tabell med tall, høyreklikk på den og velg «{fromTable}». Grafen får en kopi av tallene, og endres ikke når tabellen endres.",
  "guide.drawing": "Bildefiler, former og tegning",
  "guide.drawing.adjust":
    "Velg en bildefil for å endre lysstyrke, kontrast og farger, eller for å gi den en maske, for eksempel en sirkel. Det gjør du i egenskapspanelet. I hurtigmodus finner du svart-hvitt og de runde maskene, i avansert modus alt. «{reset}» setter alt tilbake. Selve fila blir aldri endret.",
  "guide.drawing.crop":
    "«{crop}» ({tool}) velger hvilken del av bildefila som vises. Hold {shift} for å beholde forholdet mellom bredde og høyde, og dra i bildefila for å flytte den under utsnittet.",
  "guide.drawing.shapes":
    "I avansert modus er formene samlet bak én knapp, som viser den du brukte sist. Pila ved siden av viser alle formene, også blokkpil, stjerne, mangekant, parallellogram, kryss og sky.",
  "guide.drawing.pen":
    "Frie former (avansert modus): velg «{pen}» ({tool}). Klikk for et hjørne, og dra for en kurve. Klikk på det første punktet for å lukke formen.",
  "guide.drawing.points":
    "Med «{points}» ({tool}) flytter du punktene i en form. Klikk på en kant for å legge til et punkt. Du kan også dobbeltklikke på en fri form. Brukt på en annen form, gjør verktøyet den om til en fri form først.",
  "guide.drawing.connect":
    "Linjer og piler kan festes til elementer: slipp enden på et element, så følger linja med når elementet flyttes. Hold {mod} når du slipper, hvis enden ikke skal festes.",
  "guide.drawing.elbow":
    "«{elbow}» ({tool}) i avansert modus går i rette vinkler mellom to elementer.",
  "guide.drawing.sweep":
    "«{sweep}» ({tool}) er smal bak og bred foran. Dra fra start til slutt, og hold {alt} hvis den skal bøye den andre veien. Med håndtaket midt på pila bøyer du den mer eller mindre etterpå.",
  "guide.drawing.front":
    "«{front}» ({tool}) i avansert modus er en linje med trekanter eller halvsirkler på den ene sida. Dra for en rett linje, eller klikk for hvert punkt og trykk {enter} til slutt. «{side}» i egenskapspanelet flytter tennene til den andre sida.",
  "guide.drawing.freehand":
    "Tegn for hånd med «{pen}» ({penKey}), «{highlighter}» ({highlighterKey}) og «{eraser}» ({eraserKey}). De ligger bak samme knapp i verktøylinja. Farge og bredde velger du i panelet «{panel}» til høyre. Viskelæret fjerner hele strøk.",
  "guide.drawing.pressure":
    "Med en penn på et tegnebrett blir streken tykkere når du trykker hardere. Da flytter en finger lerretet i stedet for å tegne.",
  // Maps. {…} are buttons, choices and layers as the map's panel names them.
  "guide.maps": "Kart",
  "guide.maps.insert":
    "Velg «{map}» i menyen «{insert}». Skriv et land, en by, et hav eller et fjell, og trykk {enter}. Kartet kommer midt på lerretet. Vil du bestemme plassen selv, dra først på lerretet der kartet skal være, finn stedet, og trykk «{done}».",
  "guide.maps.view":
    "Skal kartet vise noe annet, velg det og trykk «{changeView}» i panelet til høyre. Søk etter et sted, eller dra i kartet for å flytte det og rull for å zoome. Små steder finnes ikke i søket: søk etter noe i nærheten, og zoom inn. Trykk «{done}» til slutt. Det du har lagt på kartet, følger med til rett sted.",
  "guide.maps.look":
    "Under «{theme}» velger du mellom fire utseender. Under «{layers}» slår du av og på skog, elver, veier, grenser og annet, og endrer fargene. «{relief}» og «{heights}» viser fjellene.",
  "guide.maps.colour":
    "Klikk på et land i kartet, og velg en farge i panelet. Hold {shift} for å velge flere land. Krysser du av for «{byCountry}» under «{layers}», får alle landene farger.",
  "guide.maps.disputed":
    "Noen grenser er omstridt. Kartet følger dem FN anerkjenner, til du velger noe annet under «{borders}». Valget kommer fram når kartet viser et omstridt område. Klikk på området for å se hvem som styrer det og hvem som gjør krav på det, og for å endre bare det.",
  "guide.maps.names":
    "Klikk på et navn i kartet for å flytte det, skrive det om eller skjule det. Under «{names}» velger du hva som skal ha navn, hvor mange byer som vises, og språket.",
  "guide.mapPlaces": "Steder og områder på kartet",
  "guide.mapPlaces.place":
    "Trykk «{addPlace}» i panelet til kartet. Søk etter en by, så havner den der den er. Eller klikk på kartet der stedet er, skriv navnet, og klikk utenfor når du er ferdig.",
  "guide.mapPlaces.symbol":
    "Et nytt sted får en prikk. I lista ved siden av søket velger du et annet symbol, for eksempel et slag, en festning eller en havn. Med «{file}» nederst i lista bruker du din egen bildefil. Du kan også bytte symbol etterpå, i egenskapspanelet.",
  "guide.mapPlaces.size":
    "Velg stedet og dra i håndtaket ved symbolet for å gjøre det større. Symboler og navn blir også større på skjermen når kameraet flyr nærmere. Vil du ikke det, velg stedet og kryss av for «{holds}» i egenskapspanelet i avansert modus.",
  "guide.mapPlaces.territory":
    "Klikk på et land i kartet, og hold {shift} og klikk på flere hvis du vil. Trykk «{makeArea}». Da får du ett område oppå kartet, uten grenser inni. Velg området for å gi det en farge eller for å bruke «{writeName}». Skal området lages av provinser, slå på «{provinces}» under «{layers}» i avansert modus først.",
  "guide.mapPlaces.draw":
    "Med «{drawArea}» tegner du et område selv. Klikk for hvert hjørne, og klikk på det første punktet når du er ferdig.",
  "guide.mapPlaces.follow":
    "Setter du to punkter på samme grense, kyst eller elv, følger streken linja mellom dem. Det gjelder linjene som vises på kartet, og på et kart med detaljer også de større veiene. {tab} gir en annen vei eller en rett strek. Hold {mod} for å sette et punkt fritt. Ta bort krysset ved «{follow}» over lerretet hvis du bare vil ha rette streker.",
  "guide.campaign": "Et felttog på kartet, steg for steg",
  "guide.campaign.map":
    "Sett inn kartet, og velg et utsnitt med plass til alt som skal skje. Slå av veier, byer og dagens grenser hvis de forstyrrer.",
  "guide.campaign.battles":
    "Sett inn stedene med «{addPlace}», med symbolet «{battle}» der det var slag. Trykk {enter} etter navnet for å skrive datoen på linja under.",
  "guide.campaign.arrows":
    "Tegn bevegelsene med «{sweep}» ({tool}): dra fra ett sted til et annet. Pila fester seg til stedene, og følger med når du flytter dem. Dra i håndtaket midt på pila for å bøye den. Ligger pila over symbolet, klikk på navnet for å velge stedet.",
  "guide.campaign.front":
    "En front tegner du med «{front}» ({tool}) i avansert modus. Klikk der den gikk, for eksempel langs ei grense eller ei elv, og trykk {enter} til slutt.",
  "guide.campaign.area":
    "Vis hvem som hadde hva, med områder: «{makeArea}» eller «{drawArea}».",
  "guide.campaign.slide":
    "Velg kartet, og trykk «{addToPath}» på verktøylinja over det. Nå er kartet et bilde i stien.",
  "guide.campaign.steps":
    "Klikk på det som skal komme fram først, hold {shift}, og klikk på resten i tur og orden. Trykk «{oneAtATime}» på verktøylinja over det du har valgt. Når du presenterer, kommer det fram én ting for hvert trykk på «neste». Rekkefølgen står under bildet i stipanelet, og der kan du dra tingene opp og ned.",
  "guide.campaign.closer":
    "Skal kameraet gå nærmere et sted på kartet, zoom inn dit og trykk «{fromView}» nederst i stipanelet.",
  "guide.mapData": "Kartfiler, detaljer og kilder",
  "guide.mapData.files":
    "Gamle grenser følger ikke med Galatsa, men du kan hente dem i en kartfil. Dra fila inn på kartet, eller velg «{fromFile}» i menyen «{insert}». Velg år og hva som skal være med, og trykk «{insertButton}». Grensene blir områder, som du kan gi andre farger og bruke «{oneAtATime}» på.",
  "guide.mapData.where":
    "{cliopatria} har stater og riker fra 3400 f.Kr. til 2024 i én fil. {basemaps} har én fil for hvert av mange årstall, for eksempel «world_1914.geojson». Klikk på fila på nettsiden, og trykk på knappen «Download raw file». Du trenger ikke pakke ut en zip-fil. Gamle grenser er usikre, så sammenlign med andre kilder.",
  "guide.mapData.terms":
    "Les vilkårene der du henter fila. Skriv hvem som har laget den, i feltet «{credit}» når du setter den inn, så står det på kartet. Cliopatria krever det. For historical-basemaps er det uklart hva vilkårene betyr for kart du viser fram.",
  "guide.mapData.tracks":
    "Du kan også sette inn en tur fra en turklokke (GPX), steder og linjer fra Google Earth (KML eller KMZ), og en Shapefile i en zip-fil. Sier Galatsa at stedene ikke er oppgitt i grader, er fila ofte i UTM. Da må den lagres på nytt i et kartprogram, med lengdegrader og breddegrader (WGS 84).",
  "guide.mapData.details":
    "Viser kartet en by, et dalføre eller et annet område på mindre enn omtrent 290 km, kan du trykke «{details}» i panelet til kartet. Kryss av for det du vil ha: veier, vann, skog, byområder og stedsnavn fra OpenStreetMap, og finere høyder, så fjellene blir skarpe. Trykk «{start}».",
  "guide.mapData.heights":
    "Viser kartet et større område, heter knappen «{fetch}». Du får bruk for den når kartet viser mindre enn omtrent 400 km, for da blir fjellene uskarpe.",
  "guide.mapData.fetched":
    "Ingenting blir hentet før du trykker «{start}». Detaljene kommer fra tjenesten OpenFreeMap og høydene fra Mapterhorn. De får se hvilket område kartet viser, og nettadressen til maskina. Etterpå er alt en del av kartet, så de som ser presentasjonen, trenger ikke nett. Får kartet et nytt utsnitt, åpner du «{again}» i panelet og henter på nytt.",
  "guide.mapData.borders":
    "Du velger grenser og farger land på et kart med detaljer som på andre kart. Grensene er fra OpenStreetMap, i omstridte områder slik de sto der 1. november 2026. Har vi ikke nøyaktige nok linjer for et område, står det i panelet. «{makeArea}» gir deg bare den delen av landet som er med på kartet.",
  "guide.mapData.notes":
    "Slå på «{scale}» og «{credit}» under «{layers}» for å få dem i et hjørne av kartet. Har du hentet detaljer eller finere høyder, kommer kilden på kartet av seg selv. La den stå der når andre ser kartet: lisensen til OpenStreetMap krever det.",
  "guide.mapData.data":
    "Grenser, byer og veier er fra {naturalEarth}, slik de var våren 2022. Alle kan bruke dataene fritt. De andre kildene står i «{about}» under {settings}.",
  "guide.mapData.offline":
    "Kart du har laget, trenger aldri nett. Du kan også lage kart uten nett. Bruker du Galatsa i nettleseren, blir de fineste kartdataene hentet første gang et kart trenger dem. Vil du ha alle klare på forhånd, velg «{keep}» under {settings}.",
  // An example, under the part of the guide it belongs to: a picture, this and a button.
  "guide.example":
    "{title}. {about} Eksempelet åpnes som en egen presentasjon. Den du har åpen nå, blir liggende i Mine presentasjoner.",
  "guide.text": "Tekst, skrifter og farger",
  "guide.text.styles":
    "Tekststiler: velg en tekst og trykk «{editStyle}» i egenskapspanelet. Da åpnes «{panel}». Endrer du en stil der, endres alle tekster som bruker den.",
  "guide.text.newStyle":
    "I avansert modus kan du lage egne stiler der med «{newStyle}», og gi dem navn.",
  "guide.text.paragraphs":
    "Hvert avsnitt kan ha sin egen stil. Sett markøren i avsnittet, og velg stil i verktøylinja over teksten.",
  "guide.text.format":
    "Mens du skriver, gir {underline} understreking. Høyreklikk i teksten for stil, fet, kursiv, understreking, lister og lenke.",
  "guide.text.links":
    "Lenker: marker noen ord mens du skriver, og trykk {link}. Skriv en nettadresse, eller velg et bilde i presentasjonen. Når du presenterer, går et klikk på lenka dit.",
  "guide.text.linkElements":
    "Også en form eller en bildefil kan være en lenke: høyreklikk på den og velg «{linkMenu}».",
  "guide.text.fonts":
    "Egne skrifter: dra en skriftfil (TTF, OTF eller WOFF) inn på lerretet. Skriften følger med presentasjonen, og står først i skriftvelgeren. I avansert modus finner du også «{addFont}» i «{panel}».",
  "guide.text.fontFiles":
    "«{files}» under {export} viser skriftene, hvor de brukes, og lisensen deres. Sjekk lisensen før du deler en presentasjon med en skrift du har kjøpt.",
  "guide.text.palette":
    "En farge du velger fra paletten, følger paletten: endrer du palettfargen, endres alt som bruker den. «{detach}» i fargevelgeren gjør den til en vanlig farge.",
  "guide.text.patterns":
    "I avansert modus kan du velge «{pattern}» som fyll i fargevelgeren: striper, prikker, rutenett eller skravur. Streken kan også være stiplet eller prikket.",
  "guide.layout": "Linjaler og tekststørrelser",
  "guide.layout.rulers":
    "I avansert modus står det linjaler langs kanten av lerretet. De viser målene i ramma du ser på.",
  "guide.layout.guides":
    "Dra fra en linjal for å lage en hjelpelinje. Elementer fester seg til den, og den følger ramma. Dra den tilbake til linjalen for å fjerne den.",
  "guide.layout.grid":
    "Høyreklikk på et tomt sted på lerretet for å slå «{rulers}» av eller på, eller for å slå på «{grid}».",
  "guide.layout.onScreen":
    "Velg en tekst, så viser «{onScreen}» i egenskapspanelet hvor stor teksten blir i hvert bilde. Størrelsen står som punkt i PowerPoint.",
  "guide.layout.textSizes":
    "I avansert modus viser «{textSizes}» under «{more}» i stipanelet om titler og andre tekster har ulik størrelse i ulike bilder. «{equalize}» gjør dem like.",
  "guide.media": "Video og lyd",
  "guide.media.insert":
    "Sett inn en video eller en lydfil slik du setter inn en bildefil: med «{fromFile}» i menyen «{insert}», ved å dra fila inn på lerretet, eller ved å lime den inn.",
  "guide.media.formats":
    "MP4-video med H.264 kan spilles nesten overalt. Kan ikke denne maskina spille fila, sier Galatsa fra.",
  "guide.media.play":
    "Velg videoen, og velg i egenskapspanelet om den skal starte «{arrival}» eller «{click}». Der kan du også spille den av mens du arbeider.",
  "guide.media.present":
    "Når du presenterer, spiller og pauser du med {media} eller med et klikk på videoen. Et klikk på videoen går ikke til neste bilde.",
  "guide.media.more":
    "I avansert modus kan du klippe start og slutt, gjenta, endre lydstyrken og velge stillbildet. Der kan du også la lyden spille videre over de neste bildene, som bakgrunnslyd.",
  "guide.media.beside":
    "Video gjør presentasjonsfila stor, og hver lagring skriver hele fila på nytt. I «{files}» under {export} kan du velge å legge bildefiler, video, lyd og skrifter i en mappe ved siden av fila. Da går lagring raskt. Galatsa spør også selv når en lagring har tatt lang tid.",
  "guide.media.copy":
    "Viktig: ligger mediene i en mappe ved siden av fila, må du kopiere fila og mappa sammen. Kopierer du bare presentasjonsfila, for eksempel til en minnepinne, mangler video og lyd når du skal presentere. «{pack}» lager én fil med alt i, som er trygg å sende og flytte.",
  "guide.media.missing":
    "Mangler mappa når du åpner presentasjonen, sier Galatsa hvilke filer som mangler, og viser stillbilder der. Trykk «{pointOut}» for å vise Galatsa hvor mappa er.",
  "guide.media.browsers":
    "Mappa ved siden av fila finnes i appen, og i Chrome og Edge. Firefox og Safari lagrer alltid alt i én fil.",
  "guide.import": "Fra andre programmer",
  "guide.import.slides":
    "PowerPoint og PDF: sett inn fila slik du setter inn en bildefil. Hvert lysbilde eller hver side blir en ramme, og du får en sti gjennom dem. Etterpå får du vite hva som ikke kunne tas med.",
  "guide.import.pptx":
    "Fra PowerPoint kommer tekst, bildefiler, former, tabeller, farger og notater med. Animasjoner og overganger kommer ikke med. Grafer og SmartArt blir merkede bokser, så du ser hva som manglet.",
  "guide.import.old":
    "En eldre PowerPoint-fil (.ppt) må først lagres som .pptx, i PowerPoint eller LibreOffice.",
  "guide.import.svg":
    "En SVG-tegning settes inn som bildefil. Høyreklikk på den og velg «{toShapes}», så kan du endre hver del for seg.",
  "guide.prezi": "Fra Prezi",
  "guide.prezi.what":
    "Galatsa kan ikke lese Prezi-filer direkte. Men Prezi kan lagre en presentasjon som PowerPoint-fil («Download PPTX») og som PDF, med et betalt abonnement (PDF krever Plus eller høyere). Begge kan settes inn i Galatsa.",
  "guide.prezi.order":
    "Prøv PowerPoint-fila først. Hvert lysbilde blir en ramme, og du får en sti gjennom dem. Ser det ikke riktig ut, prøv PDF-fila: da blir hver side en bildefil i en ramme. Den ser ut som i Prezi, men teksten kan ikke endres.",
  "guide.share.media":
    "Video og lyd blir med i HTML-fila. Er de store, legges de i en mappe ved siden av HTML-fila. Da må du sende og flytte hele mappa.",
  "guide.share": "Ta med og del",
  "guide.share.html":
    "{export} gir presentasjonen som én HTML-fil. Den spilles av i en hvilken som helst nettleser, uten Galatsa og uten nett.",
  "guide.share.formats":
    "Der finnes også PDF, bildefiler (PNG og JPG) og SVG-tegninger av ett bilde, en hel sti, det som er valgt, eller hele lerretet.",
  "guide.share.copy":
    "En kopi til deling gjør bildefilene mindre, så fila blir lettere å sende.",
  "guide.share.file":
    "{save} lagrer presentasjonen som en .galatsa-fil, som kan åpnes igjen her eller på en annen maskin.",
  "guide.library": "Mine presentasjoner",
  "guide.library.start":
    "{library} viser alle presentasjonene som er lagret her, med søk, mapper og merkelapper.",
  "guide.library.templates":
    "{templateSave} gjør en presentasjon til en mal. Under {templates} lager du en ny presentasjon fra den.",
  "guide.library.versions":
    "Galatsa tar vare på tidligere utgaver mens du arbeider. I {versions} kan du se på en, åpne den som kopi eller gjenopprette den.",
  "guide.library.reusables":
    "I {reusables} tar du vare på elementer og rammer du bruker ofte, og drar dem inn i hvilken som helst presentasjon. Der kan du også hente fra en annen presentasjon.",
  "guide.app": "Appen",
  "guide.app.what":
    "Skrivebordsappen for Linux, Windows og macOS lagrer presentasjonene som filer og i en bibliotekmappe, og åpner en .galatsa-fil med dobbeltklikk.",
  "guide.app.screens":
    "Med to skjermer går presentasjonen til den andre skjermen av seg selv når du trykker {present}, og notatene åpnes på skjermen du sitter ved. Under {screen} i notatene bytter du skjerm.",
  "guide.app.screenName": "Publikums skjerm",
  "guide.app.portable":
    "Den bærbare utgaven kan ligge på en minnepinne. Den har presentasjonene i mappa ved siden av programmet, og lar ingenting ligge igjen på maskina.",
  // Between keys that do the same thing: "A, B or C".
  "guide.and": ", ",
  "guide.or": " eller ",
  "guide.offer.label": "Tips",
  "guide.offer":
    "Ny i Galatsa? Les en kort veiledning om lerretet, stier og presentasjon.",
  "guide.offer.open": "Les veiledningen",
  "guide.offer.dismiss": "Ikke vis igjen",
  "export.open": "Eksporter …",
  "export.open.description":
    "Lagre presentasjonen, eller en del av den, i et annet filformat",
  "export.menu": "Eksporter",
  "export.heading": "Eksporter",
  "export.format": "Format",
  "export.what": "Hva som skal med",
  "export.scope.stop": "Ett bilde",
  "export.scope.route": "Alle bildene i en sti",
  "export.scope.selection": "Det som er valgt",
  "export.scope.canvas": "Hele lerretet",
  "export.route": "Sti",
  "export.route.untitled": "Sti {n}",
  "export.slide": "Bilde",
  "export.slide.untitled": "{number}",
  "export.slide.named": "{number}. {name}",
  "export.options": "Valg for formatet",
  "export.fileName": "Filnavn",
  "export.start": "Eksporter",
  "export.cancel": "Avbryt",
  "export.close": "Lukk",
  "export.running": "Eksporterer …",
  "export.progress": "Hvor langt eksporten har kommet",
  "export.ready": "Fila «{name}» er klar ({size}).",
  "export.ready.save": "Velg hvor den skal lagres.",
  "export.save": "Lagre …",
  "export.back": "Tilbake",
  "export.saving": "Lagrer …",
  "export.saved": "Eksportert til «{name}».",
  "export.failed": "Eksporten mislyktes. Ingen fil ble lagret.",
  "export.gone": "Det som skulle eksporteres, finnes ikke lenger. Velg på nytt.",
  "export.saveFailed": "Fila «{name}» kunne ikke lagres.",
  "export.empty": "Eksporten ga ingen fil.",
  "export.none": "Ingen formater kan eksportere i denne modusen.",
  "export.unavailable.slides":
    "Presentasjonen har ingen bilder i en sti ennå. Legg til et bilde i stipanelet først.",
  "export.unavailable": "Dette formatet har ingenting å eksportere ennå.",
  "export.name.slide": "{title} – bilde {number}",
  "export.name.slideNamed": "{title} – {number} {name}",
  "export.name.route": "{title} – {name}",
  "export.size.bytes": "{size} byte",
  "export.size.kb": "{size} kB",
  "export.size.mb": "{size} MB",
  "export.ready.files": "De {count} filene til «{name}» er klare ({size}).",
  "export.ready.saveFiles": "Velg hvor de skal lagres.",
  "export.savedFolder": "Eksporterte {count} filer til mappa «{name}».",
  "export.fileType.zip": "ZIP-fil",
  "export.zipTooLarge":
    "Filene er til sammen for store for en ZIP-fil (høyst 4 GB). Eksporter færre eller mindre bildefiler.",
  "search.exporter": "Eksport",
  // Finished presentations that come with the program (docs/adr/0091).
  "examples.heading": "Eksempler",
  "examples.open": "Åpne eksempelet",
  "examples.openNamed": "Åpne «{name}»",
  "examples.absent":
    "Eksempelet kunne ikke hentes. Første gang det åpnes i nettleseren, må du være på nett.",
  "library.open": "Mine presentasjoner",
  "library.heading": "Mine presentasjoner",
  "library.new": "Ny presentasjon",
  "library.openFile": "Åpne en presentasjonsfil …",
  "library.search": "Søk etter navn",
  "library.searchNone": "Ingen presentasjoner passer til «{query}».",
  "library.empty": "Det er ingen lagrede presentasjoner ennå.",
  "library.loading": "Henter presentasjonene …",
  "library.listFailed": "De lagrede presentasjonene kunne ikke leses.",
  "library.changed": "Endret {when, date, medium} klokka {when, time, short}",
  "library.file.none": "Bare i nettleseren – ikke lagret som fil",
  "library.file.saved": "Lagret i «{name}»",
  "library.file.unsaved": "Har endringer som ikke er lagret i «{name}»",
  "library.file.downloaded":
    "Lastet ned som «{name}» {when, date, medium} – ikke lagret som fil",
  "library.openElsewhere": "Åpen i en annen fane",
  "library.openPresentation": "Åpne «{name}»",
  "library.noThumbnail": "Ingen miniatyr ennå",
  "library.rename": "Gi nytt navn",
  "library.renameLabel": "Nytt navn på «{name}»",
  "library.renameSave": "Lagre navnet",
  "library.renameCancel": "Avbryt",
  "library.renameFailed": "«{name}» kunne ikke få nytt navn.",
  "library.duplicate": "Dupliser",
  "library.copyTitle": "{name} (kopi)",
  "library.templates": "Maler",
  "library.templateNew": "Ny presentasjon fra malen",
  "library.templateEdit": "Endre malen «{name}»",
  "library.templateEditShort": "Endre",
  "library.templateSave": "Lagre som mal",
  "library.templateSaved": "«{name}» er lagret som mal. Den ligger under Maler.",
  "library.templateFailed": "«{name}» kunne ikke lagres som mal.",
  "library.templateNewFailed": "Kunne ikke lage en ny presentasjon fra «{name}».",
  "library.filters": "Vis",
  "library.folder": "Mappe",
  "library.folderAll": "Alle",
  "library.folderNone": "Uten mappe",
  "library.tags": "Merkelapper",
  "library.tagsLabel": "Merkelapper (skilt med komma)",
  "library.file": "Mappe og merkelapper …",
  "library.fileSave": "Lagre",
  "library.fileFailed": "Mappe og merkelapper for «{name}» kunne ikke lagres.",
  "library.duplicateFailed": "«{name}» kunne ikke dupliseres.",
  "library.delete": "Slett",
  "library.deleteOpen": "«{name}» er åpen i en annen fane. Lukk den der først.",
  "library.deleteHeading": "Slette «{name}»?",
  "library.deleteDetail":
    "Presentasjonen slettes fra nettleseren, og den er ikke lagret som fil noe sted. Dette kan ikke angres.",
  "library.deleteDetailFile":
    "Presentasjonen slettes fra nettleseren. Dette kan ikke angres. Fila «{file}» på maskina di blir ikke rørt.",
  "library.deleteDetailUnsaved":
    "Presentasjonen slettes fra nettleseren, med endringene som ikke er lagret i «{file}». Dette kan ikke angres. Selve fila blir ikke rørt.",
  "library.deleteConfirm": "Slett",
  "library.deleteCancel": "Avbryt",
  "library.deleteFailed": "«{name}» ble ikke slettet.",
  "library.openFailed": "«{name}» kunne ikke åpnes.",
  "library.recent": "Nylig åpnede filer",
  "library.recentAt": "Åpnet eller lagret {when, date, medium}",
  "library.recentRemove": "Fjern «{name}» fra lista",
  "library.persist.ask":
    "Nettleseren kan slette presentasjonene som er lagret her, hvis den får dårlig plass. Lagre de viktige som filer, eller be nettleseren om å beholde dem.",
  "library.persist.button": "Be nettleseren beholde dem",
  "library.persist.refused":
    "Nettleseren lovet ikke å beholde dem. Lagre de viktige presentasjonene som filer.",
  "library.persist.granted":
    "Nettleseren har lovet å beholde presentasjonene som er lagret her.",
  "reusables.open": "Gjengangere …",
  "reusables.open.description":
    "Elementer og rammer du bruker ofte, til å dra inn i en hvilken som helst presentasjon",
  "reusables.title": "Gjengangere",
  "reusables.explain":
    "Velg elementer eller rammer og ta vare på dem her. Dra en gjenganger inn på lerretet, eller sett den inn. Bildefilene følger med.",
  "reusables.name": "Navn",
  "reusables.keep": "Ta vare på utvalget",
  "reusables.kept": "«{name}» er tatt vare på.",
  "reusables.keepFailed": "Utvalget kunne ikke tas vare på.",
  "reusables.unnamed": "Uten navn",
  "reusables.loading": "Henter gjengangerne …",
  "reusables.empty": "Ingen gjengangere ennå.",
  "reusables.drag": "Dra inn på lerretet",
  "reusables.insert": "Sett inn",
  "reusables.insertFailed": "Gjengangeren kunne ikke settes inn.",
  "reusables.rename": "Gi nytt navn",
  "reusables.renameLabel": "Nytt navn på «{name}»",
  "reusables.renameSave": "Lagre",
  "reusables.delete": "Slett",
  "reusables.deleteFailed": "Gjengangeren kunne ikke slettes.",
  "reusables.close": "Lukk",
  "takeFrom.open": "Hent fra en annen presentasjon …",
  "takeFrom.open.description":
    "Kopier rammer og elementer fra en annen presentasjon uten å åpne den",
  "takeFrom.title": "Hent fra en annen presentasjon",
  "takeFrom.choose": "Velg presentasjonen du vil hente fra.",
  "takeFrom.loading": "Henter presentasjonene …",
  "takeFrom.none": "Det finnes ingen andre presentasjoner her.",
  "takeFrom.from": "Fra «{name}».",
  "takeFrom.another": "Velg en annen",
  "takeFrom.empty": "Presentasjonen er tom.",
  "takeFrom.unreadable": "Presentasjonen kunne ikke leses.",
  "takeFrom.failed": "Det valgte kunne ikke settes inn.",
  "takeFrom.insert":
    "{count, plural, =0 {Sett inn} one {Sett inn # del} other {Sett inn # deler}}",
  "takeFrom.cancel": "Avbryt",
  "versions.open": "Versjonshistorikk …",
  "versions.open.description":
    "Tidligere utgaver av presentasjonen: se på en, åpne den som kopi, eller gjenopprett den",
  "versions.title": "Versjonshistorikk",
  "versions.explain":
    "Galatsa tar vare på en utgave av presentasjonen omtrent hvert tiende minutt mens du arbeider, og når du lukker den. Eldre utgaver tynnes ut. Utgaver du gir navn, blir alltid liggende. Utgavene ligger ved siden av presentasjonen her, ikke i fila du deler.",
  "versions.name.label": "Ta vare på presentasjonen slik den er nå, med et navn",
  "versions.name.placeholder": "For eksempel «Før møtet»",
  "versions.save": "Ta vare på utgaven",
  "versions.saved": "Utgaven «{name}» er tatt vare på.",
  "versions.loading": "Henter utgavene …",
  "versions.empty": "Det finnes ingen tidligere utgaver ennå.",
  "versions.kind.auto": "Tatt vare på automatisk",
  "versions.kind.restore": "Slik den var før utgaven fra {when} ble gjenopprettet",
  "versions.kind.restoreUnknown": "Slik den var før en gjenoppretting",
  "versions.show": "Vis",
  "versions.copy": "Åpne som kopi",
  "versions.copy.title": "{title} (utgaven fra {when})",
  "versions.copy.failed": "Kopien kunne ikke lages.",
  "versions.unreadable": "Denne utgaven kunne ikke leses. Den kan være skadet.",
  "versions.restore": "Gjenopprett …",
  "versions.restore.explain":
    "Presentasjonen blir slik den var {when}. Galatsa tar vare på presentasjonen slik den er nå først, og du kan angre.",
  "versions.restore.confirm": "Gjenopprett",
  "versions.restore.cancel": "Avbryt",
  "versions.restored":
    "Presentasjonen er slik den var {when}. Utgaven fra like før ligger øverst i lista.",
  "versions.failed": "Det gikk ikke. Presentasjonen er ikke endret.",
  "versions.close": "Lukk",
  "assets.open": "Filer i presentasjonen …",
  "assets.open.description":
    "Se hva som tar plass i fila, og rydd bort det som ikke brukes",
  "assets.title": "Filer i presentasjonen",
  "assets.empty": "Presentasjonen har ingen bildefiler eller skrifter.",
  "assets.total": "{count, plural, one {# fil} other {# filer}}, {size} til sammen.",
  "assets.column.name": "Fil",
  "assets.column.size": "Størrelse",
  "assets.column.pixels": "Punkter",
  "assets.column.used": "Vises av",
  "assets.used": "{count, plural, =0 {brukes ikke} one {# element} other {# elementer}}",
  "assets.unnamed": "Uten navn",
  "assets.tidy": "Rydd …",
  "assets.tidy.explain":
    "Rydding fjerner slettet innhold og bildefiler som ingenting bruker, for godt. Det kan ikke angres, og angring glemmer det som kom før.",
  "assets.tidy.confirm": "Rydd",
  "assets.tidy.cancel": "Avbryt",
  "assets.tidy.done":
    "{assets, plural, =0 {Ingen bildefiler} one {# bildefil} other {# bildefiler}} og {elements, plural, =0 {ingen slettede elementer} one {# slettet element} other {# slettede elementer}} ble fjernet.",
  "assets.close": "Lukk",
  "assets.media": "Video og lyd",
  "assets.media.total":
    "{count, plural, one {# video- eller lydfil} other {# video- og lydfiler}}, {size} til sammen.",
  "assets.place": "Hvor mediefilene ligger",
  "assets.media.one": "Alt i én fil",
  "assets.media.one.detail":
    "Bildefiler, video, lyd og skrifter ligger i presentasjonsfila. Fila er lett å sende og flytte, men hver lagring skriver hele fila på nytt.",
  "assets.media.beside": "I en mappe ved siden av fila",
  "assets.media.beside.detail":
    "Bildefiler, video, lyd og skrifter ligger i mappa «{folder}» ved siden av presentasjonsfila. Fila har de forminskede utgavene av bildefilene. Lagring går raskt, men fila og mappa må flyttes og sendes sammen.",
  "assets.media.besideNew":
    "Bildefiler, video, lyd og skrifter legges i en mappe ved siden av presentasjonsfila. Fila beholder de forminskede utgavene av bildefilene. Lagring går raskt, men fila og mappa må flyttes og sendes sammen.",
  "assets.media.browserOnly":
    "Denne nettleseren kan bare lagre presentasjonen som én fil. I appen eller i Chrome og Edge kan mediefilene ligge i en mappe ved siden av fila.",
  "assets.media.pack": "Pakk til én fil …",
  "assets.media.small":
    "Valget «Liten» ved eksport gjør bare bildefiler mindre. Video og lyd blir med i full størrelse.",
  "media.packedName": "{name} (én fil)",
  "media.offer":
    "Lagringen tok {seconds} sekunder. Vil du legge bildefiler, video, lyd og skrifter i en mappe ved siden av fila? Da går lagring raskt, men fila og mappa må flyttes og sendes sammen.",
  "media.offer.yes": "Legg dem i en mappe",
  "media.offer.no": "Nei takk",
  "media.goOn": "Fortsett uten dem",
  "media.checking": "Kontrollerer mediene … {percent} %",
  "media.cancelCheck": "Avbryt kontrollen",
  "assets.fontFile": "{name} ({face})",
  "assets.face.regular": "vanlig",
  "assets.face.bold": "fet",
  "assets.face.italic": "kursiv",
  "assets.face.boldItalic": "fet kursiv",
  "assets.fonts": "Skrifter",
  "assets.fontUsed":
    "{count, plural, =0 {brukes ikke} one {brukt i # element} other {brukt i # elementer}}",
  "assets.fontLicense": "Lisens",
  "assets.fontNoLicense": "Skriftfila sier ikke noe om lisensen.",
  "assets.fontRemove": "Fjern skriften",
  "fonts.missing":
    "Tekst i presentasjonen bruker en skrift som presentasjonen ikke har. Den vises med Noto Sans og er merket med rød strek. Legg til skriften i avansert modus (Tekststiler, «Legg til skrift …»).",
  "fonts.missingNamed":
    "Skriften «{name}» mangler eller kan ikke leses. Tekst i den vises med Noto Sans og er merket med rød strek.",
};
