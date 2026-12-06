// SPDX-License-Identifier: GPL-3.0-or-later

// The files pdf.js reads while it draws a PDF's pages, for the PDF importer
// (packages/extensions/pdf, docs/adr/0054-import-svg-and-pdf.md): the
// character maps of East Asian text, the standard fonts a PDF may use
// without carrying them, the decoders of JPEG 2000 and JBIG2 images and the
// colour profiles. They are served from the program itself, under pdfjs/,
// so that importing a PDF needs no network and the service worker keeps
// them; their licences go into the build under licenses/pdfjs/.
//
// Not included: the JavaScript engine pdf.js uses to run scripts in a PDF
// (wasm/quickjs-eval.*). The program never runs them.

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

/** Where the files are served, under the page's own folder. */
export const PDF_RESOURCE_DIR = "pdfjs";

const require = createRequire(import.meta.url);

/** The folder of the installed pdfjs-dist. */
function packageDir(): string {
  return dirname(require.resolve("pdfjs-dist/package.json"));
}

/** A file to serve, by its path under pdfjs-dist and under pdfjs/ (the same). */
const KEEP: readonly {
  readonly dir: string;
  readonly keep: (name: string) => boolean;
}[] = [
  { dir: "cmaps", keep: (name) => name.endsWith(".bcmap") },
  { dir: "standard_fonts", keep: (name) => /\.(pfb|ttf)$/.test(name) },
  {
    dir: "wasm",
    keep: (name) =>
      /^(openjpeg|jbig2)(\.wasm|_nowasm_fallback\.js)$/.test(name) ||
      name === "qcms_bg.wasm",
  },
  { dir: "iccs", keep: (name) => name.endsWith(".icc") },
];

/** The licences of what is served, and of pdf.js itself. */
function licenseFiles(root: string): string[] {
  const out = ["LICENSE"];
  for (const { dir } of KEEP)
    for (const name of readdirSync(join(root, dir)))
      if (name.startsWith("LICENSE") && !name.includes("QUICKJS"))
        out.push(`${dir}/${name}`);
  return out.sort();
}

/** The files served under pdfjs/, as paths under pdfjs-dist. */
export function pdfResourceFiles(root = packageDir()): string[] {
  const out: string[] = [];
  for (const { dir, keep } of KEEP)
    for (const name of readdirSync(join(root, dir)))
      if (keep(name)) out.push(`${dir}/${name}`);
  return out.sort();
}

const TYPES: { readonly [ext: string]: string } = {
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".js": "text/javascript",
  ".icc": "application/vnd.iccprofile",
};

export function pdfResources(): Plugin {
  const root = packageDir();
  const served = new Set(pdfResourceFiles(root));
  return {
    name: "galatsa-pdf-resources",
    // The development server serves them at the same paths.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const prefix = `/${PDF_RESOURCE_DIR}/`;
        const path = url.pathname.startsWith(prefix)
          ? url.pathname.slice(prefix.length)
          : null;
        if (path === null || !served.has(path)) return next();
        const ext = path.slice(path.lastIndexOf("."));
        res.setHeader("Content-Type", TYPES[ext] ?? "application/octet-stream");
        res.end(readFileSync(join(root, path)));
      });
    },
    generateBundle() {
      for (const path of served)
        this.emitFile({
          type: "asset",
          fileName: `${PDF_RESOURCE_DIR}/${path}`,
          source: readFileSync(join(root, path)),
        });
      for (const path of licenseFiles(root))
        this.emitFile({
          type: "asset",
          fileName: `licenses/pdfjs/${path.replaceAll("/", "-")}.txt`,
          source: readFileSync(join(root, path), "utf8"),
        });
    },
  };
}
