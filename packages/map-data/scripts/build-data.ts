// SPDX-License-Identifier: GPL-3.0-or-later

// Builds the map data (data/*.gmd) from open sources. docs/adr/0072-the-map-data-package.md
// says what comes from where and why.
//
//   node scripts/build-data.ts                   build and write the files
//   node scripts/build-data.ts --check           build, and compare with the files there
//   node scripts/build-data.ts --refresh-names   ask Wikidata for all names again first
//   node scripts/build-data.ts --accept-ids      let new ids into sources/ids.tsv
//   node scripts/build-data.ts --refresh-cover   fetch the land cover again and write
//                                                its checksums, for another year
//
// The same sources give the same bytes: the order is fixed, no time is written, and the
// packing is done by a library with a fixed version. Source files are fetched the first
// time and kept in downloads/, which git ignores.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildFiles } from "./lib/build.ts";
import { Downloads, type SourceCollection } from "./lib/download.ts";
import { checkIds, readIds, writeIds } from "./lib/ids.ts";
import { type CoverCollection, findRows, readColours } from "./lib/land-cover.ts";
import { fetchLabels, type Labels, readLabels } from "./lib/wikidata.ts";

const root = join(import.meta.dirname, "..");
const sources = join(root, "sources");
const data = join(root, "data");
const options = new Set(process.argv.slice(2));

const read = async <T>(name: string): Promise<T> =>
  JSON.parse(await readFile(join(sources, name), "utf8")) as T;

const collections = await read<{
  naturalEarth: SourceCollection;
  landCoverColours: SourceCollection;
  landCover: CoverCollection;
}>("sources.json");
const folder = join(root, "downloads");
const downloads = new Downloads(folder, collections.naturalEarth);

if (options.has("--refresh-cover")) {
  const [table] = collections.landCoverColours.files;
  const colours = new Downloads(folder, collections.landCoverColours);
  const files = await findRows(
    collections.landCover.address,
    readColours(await colours.text(table!.name)),
    async (file, bytes) => {
      await mkdir(join(folder, file.sha256.slice(0, 16)), { recursive: true });
      await writeFile(join(folder, file.sha256.slice(0, 16), file.name), bytes);
    },
  );
  const landCover = { ...collections.landCover, files };
  await writeFile(
    join(sources, "sources.json"),
    `${JSON.stringify({ ...collections, landCover }, null, 2)}\n`,
  );
  process.exit(0);
}

const labelsPath = join(sources, "wikidata.tsv");
const labels = options.has("--refresh-names")
  ? new Map<string, Labels>()
  : await readLabels(labelsPath);

const { files, ids, notes } = await buildFiles({
  text: (name) => downloads.text(name),
  labels: async (wanted) => {
    if (wanted.some((id) => !labels.has(id))) {
      const today = new Date().toISOString().slice(0, 10);
      await fetchLabels(wanted, labels, labelsPath, today);
    }
    return labels;
  },
  read,
});
console.log(notes.map((note) => `  note: ${note}`).join("\n"));
console.log(`${ids.length} ids`);

const idsPath = join(sources, "ids.tsv");
const problems = checkIds(await readIds(idsPath), ids, options.has("--accept-ids"));
if (problems.length > 0) {
  console.error("The ids are part of the users' presentations and may not change:");
  for (const problem of problems.slice(0, 50)) console.error(`  ${problem}`);
  console.error(`${problems.length} in all. See docs/adr/0072, "Ids".`);
  process.exit(1);
}

const manifest = Object.fromEntries(
  [...files]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([name, bytes]) => [
      name,
      { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
    ]),
);
const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
for (const [name, { bytes }] of Object.entries(manifest)) {
  console.log(`  ${name.padEnd(24)} ${(bytes / 1024).toFixed(0).padStart(6)} kB`);
}
if (options.has("--check")) {
  const others: string[] = [];
  for (const [name, built] of [
    ...files,
    ["manifest.json", new TextEncoder().encode(manifestText)] as const,
  ]) {
    const there = await readFile(join(data, name)).catch(() => undefined);
    if (!there?.equals(built)) others.push(name);
  }
  if (others.length > 0) {
    console.error(`Not the same in data/: ${others.join(", ")}`);
    process.exit(1);
  }
  console.log("The files built now are the ones in data/, byte for byte.");
} else {
  await mkdir(data, { recursive: true });
  for (const name of existsSync(data) ? await readdir(data) : []) {
    if (name.endsWith(".gmd") && !files.has(name)) await rm(join(data, name));
  }
  for (const [name, bytes] of files) await writeFile(join(data, name), bytes);
  await writeFile(join(data, "manifest.json"), manifestText);
  await writeIds(idsPath, ids);
}
