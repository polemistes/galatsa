// SPDX-License-Identifier: GPL-3.0-or-later

// The web edition as an installable program that works without a network
// (docs/adr/0027). A Vite plugin that adds to the build:
//
// - a web app manifest per interface language (manifest.nb.webmanifest,
//   manifest.en.webmanifest), its name and description from the web app's
//   message files; the page links the one of its language (src/offline.ts);
// - the icons (icons/*.svg and the PNGs drawn from them, see
//   tests/e2e/render-icons.ts);
// - sw.js, the service worker (src/service-worker.ts), with the list of files
//   it keeps and their version, and the lists of the map data and the
//   examples that are fetched when they are needed.
//
// The development server serves the manifests and icons too, but no service
// worker is registered there.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transformWithOxc, type HtmlTagDescriptor, type Plugin } from "vite";
import en from "../src/messages/en.ts";
import nb from "../src/messages/nb.ts";
import {
  exampleFiles,
  mapFiles,
  precacheFiles,
  precacheVersion,
  type BundleItem,
} from "./precache.ts";

const APP_DIR = join(import.meta.dirname, "..");
const ICON_DIR = join(APP_DIR, "icons");
const WORKER_SOURCE = join(APP_DIR, "src", "service-worker.ts");

/** The service worker's file, at the root of the site, so that its scope is the whole site. */
export const WORKER_FILE = "sw.js";

/**
 * The fine map data there is, with sizes: what the settings can keep on the
 * machine (src/kept-maps.ts).
 */
export const MAP_LIST = "fine-maps.json";

/** The page's background (index.html) and the colour of the icon. */
const BACKGROUND = "#f1f5f9";
const THEME = "#1e3a8a";

/** The icons, as served under icons/, with what the manifest says of them. */
const ICONS = [
  { file: "galatsa.svg", type: "image/svg+xml", sizes: "any", purpose: "any" },
  { file: "galatsa-192.png", type: "image/png", sizes: "192x192", purpose: "any" },
  { file: "galatsa-512.png", type: "image/png", sizes: "512x512", purpose: "any" },
  {
    file: "galatsa-maskable-512.png",
    type: "image/png",
    sizes: "512x512",
    purpose: "maskable",
  },
] as const;
/** Apple's home screen icon, linked from the page (not in the manifest). */
const APPLE_ICON = "galatsa-180.png";
const ICON_FILES = [...ICONS.map((icon) => icon.file), APPLE_ICON];

const MESSAGES = { nb, en } as const;
export type ManifestLocale = keyof typeof MESSAGES;
export const MANIFEST_LOCALES = Object.keys(MESSAGES) as ManifestLocale[];

/** The manifest's file for a language. */
export function manifestFile(locale: ManifestLocale): string {
  return `manifest.${locale}.webmanifest`;
}

/** The web app manifest in one language. Paths are relative to the manifest, at the site's root. */
export function webManifest(locale: ManifestLocale): Record<string, unknown> {
  const text = MESSAGES[locale];
  return {
    name: text["app.name"],
    short_name: text["app.shortName"],
    description: text["app.description"],
    lang: locale,
    dir: "ltr",
    // No "id": the program's id is then its start address, the site's folder,
    // the same whatever the language. ("./" as id would resolve against the
    // origin's root, which GitHub Pages shares between all of a user's sites.)
    start_url: "./",
    scope: "./",
    display: "standalone",
    background_color: BACKGROUND,
    theme_color: THEME,
    icons: ICONS.map((icon) => ({
      src: `icons/${icon.file}`,
      type: icon.type,
      sizes: icon.sizes,
      purpose: icon.purpose,
    })),
  };
}

/** The tags the page gets: the manifest (English until the page knows its language), icons, colour. */
function headTags(): HtmlTagDescriptor[] {
  return [
    {
      tag: "link",
      attrs: { rel: "manifest", href: `./${manifestFile("en")}` },
      injectTo: "head",
    },
    {
      tag: "link",
      attrs: { rel: "icon", href: "./icons/galatsa.svg", type: "image/svg+xml" },
      injectTo: "head",
    },
    {
      tag: "link",
      attrs: { rel: "apple-touch-icon", href: `./icons/${APPLE_ICON}` },
      injectTo: "head",
    },
    { tag: "meta", attrs: { name: "theme-color", content: THEME }, injectTo: "head" },
  ];
}

/** The service worker's code: its types stripped, its exports made plain, and started. */
export async function workerCode(precache: {
  version: string;
  files: readonly string[];
  maps: readonly string[];
  whenUsed: readonly string[];
}): Promise<string> {
  const source = readFileSync(WORKER_SOURCE, "utf8");
  const { code } = await transformWithOxc(source, WORKER_SOURCE, { lang: "ts" });
  // A classic script (Firefox and Safari do not all run module workers):
  // nothing is imported, and the exports are only for the unit tests.
  const plain = code.replace(/^export (?=(?:async )?function |const |let |class )/gm, "");
  if (/^\s*(?:import|export)\b/m.test(plain))
    throw new Error(
      "src/service-worker.ts must not import, and export only declarations",
    );
  return `${plain}
installServiceWorker(
  {
    scopeUrl: self.registration.scope,
    caches: self.caches,
    fetch: (request) => self.fetch(request),
    skipWaiting: () => self.skipWaiting(),
    claimClients: () => self.clients.claim(),
    on: (type, listener) => self.addEventListener(type, listener),
  },
  ${JSON.stringify(precache)},
);
`;
}

/** The plugin; `leaveOut` names modules whose chunks are not kept for use without a network. */
export function offline(options: { leaveOut: (moduleId: string) => boolean }): Plugin {
  const icon = (file: string) => readFileSync(join(ICON_DIR, file));
  return {
    name: "galatsa-offline",
    transformIndexHtml: {
      order: "post",
      handler: () => headTags(),
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0] ?? "";
        const locale = MANIFEST_LOCALES.find((l) => path === `/${manifestFile(l)}`);
        if (locale !== undefined) {
          res.setHeader("Content-Type", "application/manifest+json");
          res.end(JSON.stringify(webManifest(locale), null, 2));
          return;
        }
        const file = ICON_FILES.find((f) => path === `/icons/${f}`);
        if (file !== undefined) {
          res.setHeader(
            "Content-Type",
            file.endsWith(".svg") ? "image/svg+xml" : "image/png",
          );
          res.end(icon(file));
          return;
        }
        next();
      });
    },
    generateBundle: {
      order: "post",
      async handler(_options, bundle) {
        const added: Record<string, BundleItem> = {};
        const add = (fileName: string, source: string | Uint8Array): void => {
          this.emitFile({ type: "asset", fileName, source });
          added[fileName] = { type: "asset", fileName, source };
        };
        for (const locale of MANIFEST_LOCALES)
          add(manifestFile(locale), `${JSON.stringify(webManifest(locale), null, 2)}\n`);
        for (const file of ICON_FILES) add(`icons/${file}`, icon(file));
        // Emitted files may or may not show in `bundle` before this hook
        // ends, so the list is made of both.
        const all = { ...(bundle as unknown as Record<string, BundleItem>), ...added };
        const { coarse, fine } = mapFiles(all);
        const maps = coarse.map(({ file }) => file);
        const whenUsed = [...fine.map(({ file }) => file), ...exampleFiles(all)];
        add(MAP_LIST, `${JSON.stringify(fine)}\n`);
        all[MAP_LIST] = added[MAP_LIST]!;
        const files = precacheFiles(all, {
          leaveOut: options.leaveOut,
          skip: [WORKER_FILE],
        });
        const version = precacheVersion(all, files, [...maps, ...whenUsed]);
        this.emitFile({
          type: "asset",
          fileName: WORKER_FILE,
          source: await workerCode({ version, files, maps, whenUsed }),
        });
      },
    },
  };
}
