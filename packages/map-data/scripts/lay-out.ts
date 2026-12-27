// SPDX-License-Identifier: GPL-3.0-or-later

// Lays out the fine map data as the desktop app looks for it, for the Linux package
// galatsa-map-data (docs/adr/0081-map-data-in-the-editions.md). Needs Node and nothing
// else, and none of the program's build.
//
//   node packages/map-data/scripts/lay-out.ts <root> <licence folder>
//
// puts the data in <root>/usr/share/galatsa/maps, and where it comes from in
// <root>/usr/share/<licence folder>/map-data.txt.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { builtName, isFine, MAP_DATA_NOTICE } from "../src/editions.ts";

const [root, licences] = process.argv.slice(2);
if (root === undefined || licences === undefined) {
  console.error("Usage: node lay-out.ts <root> <licence folder>");
  process.exit(2);
}
const data = join(import.meta.dirname, "..", "data");
const maps = join(root, "usr/share/galatsa/maps");
const folder = join(root, "usr/share", licences);
mkdirSync(maps, { recursive: true });
mkdirSync(folder, { recursive: true });
const files = readdirSync(data, { recursive: true })
  .map((name) => String(name).replaceAll("\\", "/"))
  .filter((name) => name.endsWith(".gmd") && isFine(name));
for (const name of files) {
  const content = readFileSync(join(data, name));
  writeFileSync(join(maps, builtName(name, content)), content);
}
writeFileSync(join(folder, "map-data.txt"), MAP_DATA_NOTICE);
console.log(`${files.length} files of map data in ${maps}`);
