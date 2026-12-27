// SPDX-License-Identifier: GPL-3.0-or-later

import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { MAPTERHORN } from "./service.ts";

describe("the service heights are fetched from", () => {
  it("is asked for a tile by its address alone", () => {
    expect(MAPTERHORN.address({ z: 11, x: 1077, y: 574 })).toBe(
      "https://tiles.mapterhorn.com/11/1077/574.webp",
    );
  });

  it("is the only one the desktop app lets the page ask, beside the app itself", async () => {
    const { app } = JSON.parse(
      await readFile(
        new URL("../../../../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url),
        "utf8",
      ),
    ) as { app: { security: { csp: Record<string, string> } } };
    const { csp } = app.security;
    const addresses = Object.values(csp).flatMap(
      (value) => value.match(/https?:\/\/\S+|\*/g) ?? [],
    );
    const elsewhere = addresses.filter(
      (address) => !/^http:\/\/(?:ipc\.localhost|127\.0\.0\.1:\*)$/.test(address),
    );
    expect(elsewhere).toEqual([`https://${MAPTERHORN.host}`]);
    expect(csp["connect-src"]).toContain(`https://${MAPTERHORN.host}`);
  });
});
