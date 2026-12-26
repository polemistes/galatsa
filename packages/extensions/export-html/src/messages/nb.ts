// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the HTML export (namespace "galatsa.export-html").

export default {
  name: "HTML-eksport",
  presentation: "Presentasjonen som HTML-fil",
  "presentation.description":
    "Lagre hele presentasjonen som én HTML-fil som åpnes i en nettleser, uten Galatsa og uten nett",
  "file-type": "HTML-fil",
  images: "Bildefiler",
  "images.full": "Full kvalitet (originalene)",
  "images.optimized": "Optimalisert (skarpt på store skjermer)",
  "images.small": "Liten (skarpt på en bærbar)",
  media: "Video og lyd",
  "media.auto": "I HTML-fila, eller ved siden av den når de er store",
  "media.page": "I HTML-fila",
  "media.beside": "Ved siden av HTML-fila, i en mappe",
  "notice.media-missing":
    "{count, plural, one {# video- eller lydfil kunne ikke leses. Fila viser stillbildet.} other {# video- og lydfiler kunne ikke leses. Fila viser stillbildene.}}",
  "notice.media-beside":
    "Video og lyd var for store til å legges i HTML-fila, så de ligger ved siden av den i mappa. Send og flytt hele mappa.",
  "notice.missing":
    "{count, plural, one {# utgave av en bildefil kunne ikke leses og mangler i fila.} other {# utgaver av bildefiler kunne ikke leses og mangler i fila.}}",
  "notice.data-missing":
    "{count, plural, one {Dataene til # kart kunne ikke leses. Kartet er tomt i fila.} other {Dataene til # kart kunne ikke leses. Kartene er tomme i fila.}}",
  "notice.no-fonts":
    "Programmets skrifter kunne ikke leses, så fila viser teksten med skriftene til den som ser den.",
};
