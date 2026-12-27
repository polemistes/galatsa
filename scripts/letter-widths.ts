// SPDX-License-Identifier: GPL-3.0-or-later

// Writes how wide the letters of the program's fonts are, for the names on maps
// (lib/letter-widths.ts, docs/adr/0080-names-on-a-map.md). To be run when the fonts are
// updated; a test says when it is needed:
//
//   node scripts/letter-widths.ts

import { writeFileSync } from "node:fs";
import { WIDTHS_FILE, widthsSource } from "./lib/letter-widths.ts";

writeFileSync(WIDTHS_FILE, await widthsSource());
