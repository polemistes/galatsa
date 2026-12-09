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
    "Noen fargevarianter i «{name}» ble ikke forstått, og fargene har temaets grunnfarge (lysbilde {slides}).",
  "notice.image-format":
    "Bildefiler i formatene {formats} i «{name}» kan ikke vises i Galatsa. De står som merkede bokser med filnavnet (lysbilde {slides}).",
  "notice.shapes-unknown":
    "Former i «{name}» som Galatsa ikke har, ble tegnet som rektangler: {shapes} (lysbilde {slides}).",
  "notice.left-out.charts":
    "Grafer i «{name}» ble ikke tatt med. De står som merkede bokser med navnet sitt (lysbilde {slides}).",
  "notice.left-out.diagrams":
    "SmartArt-grafikk i «{name}» ble ikke tatt med. Den står som merkede bokser med navnet sitt (lysbilde {slides}).",
  "notice.left-out.objects":
    "Innebygde objekter i «{name}» ble satt inn som bildefilene som viser dem, eller som merkede bokser der fila ikke har noen slik bildefil (lysbilde {slides}).",
  "notice.left-out.media":
    "Video og lyd i «{name}» ble ikke tatt med. Stillbildet som vises før avspilling, er med (lysbilde {slides}).",
  "notice.left-out.animations":
    "Animasjoner i «{name}» ble ikke tatt med (lysbilde {slides}).",
  "notice.left-out.transitions":
    "Overgangene mellom lysbildene i «{name}» ble ikke tatt med (lysbilde {slides}).",
  "notice.left-out.flipped":
    "Speilvendte grupper, tekstbokser og bildefiler i «{name}» ble satt inn uten speilvending (lysbilde {slides}).",
  "notice.left-out.linked":
    "Bildefiler som «{name}» bare lenker til, ble ikke tatt med (lysbilde {slides}).",
  "notice.left-out.vertical":
    "Loddrett tekst i «{name}» ble satt inn vannrett (lysbilde {slides}).",
  "notice.left-out.no-place":
    "Elementer i «{name}» uten plass på lysbildet ble ikke tatt med (lysbilde {slides}).",
  "notice.left-out.masks":
    "Bildefiler beskåret til en form i «{name}» ble satt inn som rektangler (lysbilde {slides}).",
  "notice.left-out.effects":
    "Skygger, gløding og 3D-effekter i «{name}» ble ikke tatt med (lysbilde {slides}).",
  "notice.left-out.table-style":
    "Tabeller i «{name}» bruker en tabellstil som ikke finnes i fila, og ble satt inn uten stilens farger (lysbilde {slides}).",
  "notice.left-out.table-borders":
    "Tabeller i «{name}» med kantlinjer i ulike farger eller tykkelser fikk én kantlinje hver (lysbilde {slides}).",
  "notice.left-out.table-cut":
    "Tabeller i «{name}» med mer enn {limit} celler fikk bare de første radene (lysbilde {slides}).",
  "notice.left-out.picture-fill":
    "Former fylt med en bildefil i «{name}» ble satt inn uten bildefila (lysbilde {slides}).",
  "notice.left-out.pattern-fill":
    "Mønstre i «{name}» ble satt inn som én farge (lysbilde {slides}).",
  "notice.left-out.gradient-stops":
    "Fargeoverganger med mer enn to farger i «{name}» fikk den første og den siste fargen (lysbilde {slides}).",
  "notice.left-out.dashes":
    "Stiplede linjer i «{name}» ble satt inn som hele linjer (lysbilde {slides}).",
};
