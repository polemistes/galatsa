// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { WIDTHS_FILE, widthsSource } from "./letter-widths.ts";

it("maps find room for their names by the widths of the fonts that are installed", async () => {
  expect(
    readFileSync(WIDTHS_FILE, "utf8"),
    "run `node scripts/letter-widths.ts`",
  ).toBe(await widthsSource());
});
