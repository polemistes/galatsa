// SPDX-License-Identifier: GPL-3.0-or-later

// What the desktop app lets its page ask for on the network: the app itself, and
// the services that heights (docs/adr/0088-finer-heights.md) and details of small
// areas (docs/adr/0089-details-for-a-map.md) are fetched from when the user asks,
// with the addresses the map extension has. The page of an exported presentation may ask for nothing
// (packages/player/src/standalone/standalone.test.ts).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");

/** The hosts of the services tiles are fetched from. */
const HOSTS = [
  ...read("packages/extensions/map/src/tiles/service.ts").matchAll(/host: "([^"]+)"/g),
].map(([, host]) => host!);

describe("the desktop app's policy", () => {
  const { app } = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json")) as {
    app: { security: { csp: Record<string, string> } };
  };
  const { csp } = app.security;

  it("lets the page ask the services tiles are fetched from, and nobody else", () => {
    expect(HOSTS).toEqual(["tiles.mapterhorn.com", "tiles.openfreemap.org"]);
    const elsewhere = Object.entries(csp).flatMap(([directive, sources]) =>
      sources
        .split(" ")
        .filter((source) => /^(?:https?|wss?):|\*/.test(source))
        // The app's own: its commands, and media played from the disk.
        .filter((source) => !/^http:\/\/(?:ipc\.localhost|127\.0\.0\.1:\*)$/.test(source))
        .map((source) => `${directive} ${source}`),
    );
    expect(elsewhere).toEqual(HOSTS.map((host) => `connect-src https://${host}`));
  });
});
