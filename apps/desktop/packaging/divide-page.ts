// SPDX-License-Identifier: GPL-3.0-or-later

// Divides the web edition's build for the desktop app
// (docs/adr/0081-map-data-in-the-editions.md): the page with all that is always
// in the program (dist/page), and the fine map data (dist/maps), which lies
// beside the program: with it on Windows, on macOS and in the portable editions,
// in a package of its own on Linux. Run by Tauri before it builds the program.

import { cpSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

const DESKTOP = join(import.meta.dirname, "..");
const WEB = join(DESKTOP, "../web/dist");
const OUT = join(DESKTOP, "dist");

rmSync(OUT, { recursive: true, force: true });
cpSync(WEB, join(OUT, "page"), { recursive: true });
mkdirSync(join(OUT, "maps"));
// The list the web edition's build makes (apps/web/offline/plugin.ts).
const list = join(OUT, "page", "fine-maps.json");
const fine = JSON.parse(readFileSync(list, "utf8")) as { file: string }[];
if (fine.length === 0) throw new Error("The web edition's build has no fine map data");
for (const { file } of fine)
  renameSync(join(OUT, "page", file), join(OUT, "maps", basename(file)));
// They are for a page on a server.
for (const name of ["fine-maps.json", "sw.js"]) rmSync(join(OUT, "page", name));
console.log(`${fine.length} files of fine map data beside the program`);
