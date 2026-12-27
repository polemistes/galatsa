// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext, Script } from "node:vm";
import { describe, expect, it } from "vitest";
import en from "../src/messages/en.ts";
import nb from "../src/messages/nb.ts";
import { MANIFEST_LOCALES, manifestFile, webManifest, workerCode } from "./plugin.ts";

const ICON_DIR = join(import.meta.dirname, "..", "icons");

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(bytes: Buffer): string {
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe("the service worker's code", () => {
  it("is a classic script that starts the worker with the files and the version", async () => {
    const code = await workerCode({
      version: "abc",
      files: ["index.html", "a.js"],
      maps: [],
      whenUsed: [],
    });
    expect(() => new Script(code)).not.toThrow();
    expect(code).not.toMatch(/^\s*(import|export)\b/m);
    const listeners: string[] = [];
    const self = {
      registration: { scope: "https://example.test/galatsa/" },
      caches: {},
      clients: { claim: () => Promise.resolve() },
      fetch: () => Promise.reject(new Error("no network")),
      skipWaiting: () => Promise.resolve(),
      addEventListener: (type: string) => listeners.push(type),
    };
    runInNewContext(code, { self, URL, Request, Response });
    expect(listeners.sort()).toEqual(["activate", "fetch", "install", "message"]);
  });
});

describe("the web app manifest", () => {
  it("has a manifest per interface language, with the text of its message file", () => {
    expect(MANIFEST_LOCALES.sort()).toEqual(["en", "nb"]);
    for (const [locale, text] of [
      ["nb", nb],
      ["en", en],
    ] as const) {
      const manifest = webManifest(locale);
      expect(manifestFile(locale)).toBe(`manifest.${locale}.webmanifest`);
      expect(manifest).toMatchObject({
        name: text["app.name"],
        short_name: text["app.shortName"],
        description: text["app.description"],
        lang: locale,
        start_url: "./",
        scope: "./",
        display: "standalone",
      });
      // No id: it would resolve against the origin's root, which GitHub Pages
      // shares between all of a user's sites; the start address is the id.
      expect(manifest).not.toHaveProperty("id");
    }
  });

  it("lists icons that exist, in the sizes it says, with a maskable one", () => {
    const icons = webManifest("en")["icons"] as {
      src: string;
      sizes: string;
      type: string;
      purpose: string;
    }[];
    for (const icon of icons) {
      const bytes = readFileSync(join(ICON_DIR, icon.src.replace(/^icons\//, "")));
      if (icon.type === "image/png") expect(pngSize(bytes)).toBe(icon.sizes);
      else expect(bytes.toString("utf8")).toContain("<svg");
    }
    const sizes = icons.filter((i) => i.purpose === "any").map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(
      true,
    );
    expect(pngSize(readFileSync(join(ICON_DIR, "galatsa-180.png")))).toBe("180x180");
  });
});
