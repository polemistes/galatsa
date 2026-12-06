// SPDX-License-Identifier: GPL-3.0-or-later

// Which of the program's three font families stands in for a font named in
// a PowerPoint file (docs/adr/0055). The program has no fonts of its own
// beyond the three (docs/adr/0011); custom fonts come in F3-15. Names are
// matched without case, by the start of the name, so that "Times New Roman
// PS" is a serif font. A name in neither list is sans-serif.

import type { Family } from "@galatsa/extension-text";

const SERIF = [
  "times",
  "georgia",
  "cambria",
  "garamond",
  "book antiqua",
  "palatino",
  "baskerville",
  "bodoni",
  "century schoolbook",
  "constantia",
  "didot",
  "goudy",
  "liberation serif",
  "dejavu serif",
  "noto serif",
  "source serif",
  "pt serif",
  "merriweather",
  "minion",
  "caslon",
  "sabon",
  "charter",
  "bookman",
  "rockwell",
  "lora",
  "playfair",
  "crimson",
  "libre baskerville",
  "big caslon",
  "high tower",
  "perpetua",
  "sylfaen",
];

const MONO = [
  "courier",
  "consolas",
  "lucida console",
  "lucida sans typewriter",
  "menlo",
  "monaco",
  "andale mono",
  "dejavu sans mono",
  "liberation mono",
  "noto sans mono",
  "noto mono",
  "source code",
  "fira mono",
  "fira code",
  "jetbrains mono",
  "cascadia",
  "inconsolata",
  "ubuntu mono",
  "roboto mono",
  "sf mono",
  "ocr a",
];

/** The family that stands in for a font name. */
export function familyOf(name: string): Family {
  const key = name.trim().toLowerCase();
  if (MONO.some((prefix) => key.startsWith(prefix))) return "mono";
  if (SERIF.some((prefix) => key.startsWith(prefix))) return "serif";
  return "sans";
}
