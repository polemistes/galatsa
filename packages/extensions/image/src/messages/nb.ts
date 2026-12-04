// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the image extension (namespace "galatsa.image"). Keys ending in
// ".step" name the undo step a command makes, as in "Angre ny bildefil". An
// image inserted from a file is a "bildefil": "bilde" is a slide in a path
// (docs/terminology.md).

export default {
  name: "Bildefil",
  insert: "Sett inn bildefil",
  "insert.step": "ny bildefil",
  "set-style": "Endre bildefil",
  "set-style.step": "endring av bildefil",
  opacity: "Dekkevne",
  brightness: "Lysstyrke",
  contrast: "Kontrast",
  saturation: "Metning",
  filter: "Filter",
  "filter.none": "Ingen",
  "filter.grayscale": "Svart-hvitt",
  "filter.sepia": "Sepia",
  tint: "Fargetone",
  mask: "Maske",
  "mask.none": "Ingen",
  "mask.rect": "Avrundet rektangel",
  "mask.ellipse": "Ellipse",
  "mask.triangle": "Trekant",
  "mask.speech-bubble": "Snakkeboble",
  "mask-radius": "Avrunding",
  "section.adjustments": "Justeringer",
  "section.mask": "Maske",
  "reset-adjustments": "Tilbakestill justeringer",
  "reset-adjustments.step": "tilbakestilling av justeringer",
  crop: "Beskjær bildefila",
  "crop.step": "beskjæring",
  "crop-reset": "Vis hele bildefila",
  "crop-reset.step": "visning av hele bildefila",
  "crop-tool": "Beskjær",
  "use-as-background": "Bruk som bakgrunn",
  "use-as-background.step": "bakgrunnsbilde",
  missing: "Bildefila mangler",
  files: "Bildefiler",
  "file-type.png": "PNG-bildefil",
  "file-type.jpeg": "JPEG-bildefil",
  "file-type.webp": "WebP-bildefil",
  "file-type.svg": "SVG-bildefil",
  "notice.size-unknown":
    "«{name}» kunne ikke leses som en bildefil, så den ble ikke satt inn.",
  "notice.not-image": "«{name}» er ikke en bildefil programmet kan lese.",
};
