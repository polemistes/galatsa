// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the player (namespace "player"). The keys keep the names in the
// code (route, stop); the text uses the words of the interface (sti, bilde),
// see docs/terminology.md.

export default {
  label: "Presentasjon",
  next: "Neste",
  previous: "Forrige",
  back: "Tilbake til bildet",
  overview: "Oversikt",
  stops: "Bilder og stier",
  position: "{number} av {count}",
  "position.none": "Ingen bilder",
  "stop.numbered": "Bilde {number}",
  route: "Sti",
  "route.numbered": "Sti {number}",
  laser: "Laserpeker",
  motion: "Bevegelsesfri modus",
  notes: "Notater",
  fullscreen: "Fullskjerm",
  "fullscreen.back": "Tilbake til fullskjerm",
  exit: "Avslutt",
  close: "Lukk",
  "with-key": "{label} ({key})",
  "key.backspace": "Tilbaketast",
  "key.backspace.mac": "slett",
  "key.escape": "Esc",
  "status.paused": "Stien er på pause. {key} går tilbake til bildet.",
  "status.motion.on": "Bevegelsesfri modus er på",
  "status.motion.off": "Bevegelsesfri modus er av",
  "status.motion.system":
    "Bevegelsesfri modus er på fordi systemet ber om redusert bevegelse. {key} slår den av.",
  "status.laser.on": "Laserpekeren er på",
  "status.laser.off": "Laserpekeren er av",
  "status.goto": "Gå til bilde {number}: trykk Enter",
  "notes.title": "Notater for presentasjonen",
  "notes.none": "Ingen notater til dette bildet.",
  "notes.next": "Neste: {name}",
  "notes.next.build": "Neste: element {number} av {count} på dette bildet",
  "notes.now": "Vises nå",
  "notes.builds":
    "{count, plural, one {Vises nå: {number} av # element} other {Vises nå: {number} av # elementer}}",
  "notes.last": "Dette er det siste bildet.",
  "notes.paused": "På pause, utenfor stien",
  "notes.clock": "Klokken er",
  "notes.elapsed": "Tid brukt",
  "notes.reset": "Nullstill tiden",
  "notes.blocked":
    "Nettleseren åpnet ikke et eget vindu, så notatene vises her. Tillat popup-vinduer for å få dem i et eget vindu.",
};
