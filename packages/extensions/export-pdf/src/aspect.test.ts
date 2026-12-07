// SPDX-License-Identifier: GPL-3.0-or-later

// The PDF's pages have the presentation's screen format (the routes
// extension's setting "galatsa.routes.screenFormat"), 16:9 unless set.

import type { DocumentSnapshot } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { aspectOf } from "./index.ts";

const withSettings = (settings: Record<string, unknown>) =>
  ({ settings }) as unknown as DocumentSnapshot;

describe("the pages' shape", () => {
  it("follows the screen format the routes extension stores", () => {
    expect(aspectOf(withSettings({ "galatsa.routes.screenFormat": "4:3" }))).toBe(4 / 3);
    expect(aspectOf(withSettings({ "galatsa.routes.screenFormat": "16:10" }))).toBe(1.6);
    expect(aspectOf(withSettings({}))).toBe(16 / 9);
  });
});
