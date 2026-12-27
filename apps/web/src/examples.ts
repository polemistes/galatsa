// SPDX-License-Identifier: GPL-3.0-or-later

// The finished presentations that come with the program
// (docs/adr/0091-an-example-with-maps.md). The files are made by
// tests/e2e/make-map-example.ts, by the program itself.

import type { Example } from "@galatsa/editor";
import englandEn from "../examples/england-1066.en.galatsa?url";
import englandEnPicture from "../examples/england-1066.en.jpg?url";
import englandNb from "../examples/england-1066.nb.galatsa?url";
import englandNbPicture from "../examples/england-1066.nb.jpg?url";

export const EXAMPLES: readonly Example[] = [
  {
    id: "england-1066",
    title: "web:example.england",
    about: "web:example.england.about",
    part: "campaign",
    files: {
      nb: { file: englandNb, picture: englandNbPicture },
      en: { file: englandEn, picture: englandEnPicture },
    },
  },
];
