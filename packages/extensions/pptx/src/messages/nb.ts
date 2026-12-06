// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the PowerPoint importer (namespace "galatsa.pptx").

export default {
  importer: "PowerPoint-filer",
  "file-type": "PowerPoint-presentasjon",
  "file-type.old": "Eldre PowerPoint-presentasjon",
  "notice.damaged": "«{name}» kunne ikke leses som en PowerPoint-fil.",
  "notice.not-pptx": "«{name}» er ikke en PowerPoint-presentasjon.",
  "notice.old-format":
    "«{name}» er en eldre PowerPoint-fil (.ppt) eller er beskyttet med passord. Åpne den i PowerPoint eller LibreOffice, lagre den som .pptx uten passord, og prøv igjen.",
  "notice.empty": "«{name}» har ingen lysbilder.",
  "notice.too-many":
    "«{name}» har {count} lysbilder. Bare de første {limit} ble satt inn, så presentasjonen ikke blir for tung å tegne.",
  "notice.slide-failed": "Lysbilde {slide} i «{name}» kunne ikke leses og ble utelatt.",
  "notice.hidden":
    "Skjulte lysbilder i «{name}» ble satt inn som rammer, men ikke tatt med i stien ({count}).",
  "notice.fonts-sans":
    "Skrifter fra «{name}» som Galatsa ikke har, vises med programmets skrift uten seriffer: {fonts}.",
  "notice.fonts-serif":
    "Skrifter fra «{name}» som Galatsa ikke har, vises med programmets skrift med seriffer: {fonts}.",
  "notice.fonts-mono":
    "Skrifter fra «{name}» som Galatsa ikke har, vises med programmets skrift med fast bredde: {fonts}.",
  "notice.levels": "Lister med flere nivåer i «{name}» ble gjort om til ett nivå.",
  "notice.sizes":
    "Tekstbokser i «{name}» med tekst i ulike størrelser fikk én størrelse hver ({count}).",
  "notice.underline": "Understreking i «{name}» ble ikke tatt med.",
  "notice.colors":
    "Lysere og mørkere varianter av temafargene i «{name}» ble ikke tatt med. Teksten har temaets grunnfarge.",
  "notice.image-format":
    "Bildefiler i formatene {formats} i «{name}» kan ikke vises i Galatsa og ble utelatt.",
  "notice.left-out.shapes":
    "Former i «{name}» ble ikke tatt med ({count}). Teksten i dem er med.",
  "notice.left-out.tables": "Tabeller i «{name}» ble ikke tatt med ({count}).",
  "notice.left-out.charts": "Grafer i «{name}» ble ikke tatt med ({count}).",
  "notice.left-out.diagrams": "SmartArt-grafikk i «{name}» ble ikke tatt med ({count}).",
  "notice.left-out.objects": "Innebygde objekter i «{name}» ble ikke tatt med ({count}).",
  "notice.left-out.media":
    "Video og lyd i «{name}» ble ikke tatt med ({count}). Bildet som vises før avspilling, er med.",
  "notice.left-out.decorations":
    "Det malen tegner på lysbildene i «{name}» (logoer, striper og lignende), ble ikke tatt med.",
  "notice.left-out.flipped":
    "Speilvendte elementer i «{name}» ble satt inn uten speilvending ({count}).",
  "notice.left-out.linked":
    "Bildefiler som «{name}» bare lenker til, ble ikke tatt med ({count}).",
  "notice.left-out.vertical":
    "Loddrett tekst i «{name}» ble satt inn vannrett ({count}).",
  "notice.left-out.no-place":
    "Elementer i «{name}» uten plass på lysbildet ble ikke tatt med ({count}).",
};
