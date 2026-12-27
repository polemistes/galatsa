// SPDX-License-Identifier: GPL-3.0-or-later

// Builds the map data (data/*.gmd) from open sources. docs/adr/0072-the-map-data-package.md
// says what comes from where and why, and 0075 the same of forest and heights.
//
//   node scripts/build-data.ts                   build all but forest, heights and outlines
//   node scripts/build-data.ts forest heights    build those; or one of them, or "base"
//                                                for the rest too
//   node scripts/build-data.ts outlines          build the fine outlines of disputed areas,
//                                                which are OpenStreetMap's (docs/adr/0090)
//
//   --check           build, and compare with the files there
//   --refresh-names   ask Wikidata for all names again first
//   --accept-ids      let new ids into sources/ids.tsv
//   --refresh-cover   only fetch the land cover again and write its checksums, for when
//                     another year is chosen in sources/sources.json
//   --refresh-outlines  only ask OpenStreetMap again and write the checksums, for when
//                     another date or other relations are chosen in sources/outlines.json
//
// The same sources give the same bytes: the order is fixed, no time is written, and the
// packing is done by a library with a fixed version. Source files are fetched the first
// time a part needs them and kept in downloads/, which git ignores: 236 MB for the base,
// 77 MB for the forest, 466 MB for the heights and 6 MB for the outlines. The forest is cut along the land and
// the lakes in data/, and the heights follow that coast, so they are built after those.

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type MapLayer, openLayer } from "../src/layer.ts";
import { type AreasFile, buildFiles } from "./lib/build.ts";
import type { Box } from "./lib/boxes.ts";
import { boxAround, partAddresses } from "./lib/divide.ts";
import { digest, Downloads, type SourceCollection } from "./lib/download.ts";
import { buildForest } from "./lib/forest.ts";
import {
  heightAddresses,
  heightFiles,
  landHeights,
  type WaterLevelsFile,
} from "./lib/heights.ts";
import { checkIds, readIds, writeIds } from "./lib/ids.ts";
import { type CoverCollection, findRows, getRow, readColours } from "./lib/land-cover.ts";
import { askOsm, osmGetter, readOsm } from "./lib/osm.ts";
import { outlinesLayer, type OutlinesFile } from "./lib/outlines.ts";
import { readHeightTiff } from "./lib/tiff.ts";
import { fetchLabels, type Labels, readLabels } from "./lib/wikidata.ts";
import { writeLayer } from "./lib/write.ts";

const root = join(import.meta.dirname, "..");
const sources = join(root, "sources");
const data = join(root, "data");
const options = new Set(process.argv.slice(2).filter((word) => word.startsWith("--")));
const PARTS = ["base", "forest", "heights", "outlines"] as const;
type Part = (typeof PARTS)[number];
const asked = process.argv.slice(2).filter((word) => !word.startsWith("--"));
for (const word of asked) {
  if (!PARTS.some((part) => part === word))
    throw new Error(`There is no part "${word}".`);
}
const isAsked = (part: Part): boolean =>
  asked.length === 0 ? part === "base" : asked.includes(part);
/** The part a data file belongs to. */
const partOf = (name: string): Part =>
  name.startsWith("forest-")
    ? "forest"
    : name.startsWith("heights-")
      ? "heights"
      : name.startsWith("outlines-")
        ? "outlines"
        : "base";

const read = async <T>(name: string): Promise<T> =>
  JSON.parse(await readFile(join(sources, name), "utf8")) as T;

const collections = await read<{
  naturalEarth: SourceCollection;
  landCoverColours: SourceCollection;
  landCover: CoverCollection;
  heights: SourceCollection;
  outlines: SourceCollection;
}>("sources.json");
const outlines = await read<OutlinesFile>("outlines.json");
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

if (options.has("--refresh-outlines")) {
  const files = [];
  for (const query of outlines.queries) {
    const bytes = await askOsm(collections.outlines.address, query);
    const file = { name: query.name, bytes: bytes.length, sha256: digest(bytes) };
    await mkdir(join(folder, file.sha256.slice(0, 16)), { recursive: true });
    await writeFile(join(folder, file.sha256.slice(0, 16), file.name), bytes);
    files.push(file);
  }
  await writeFile(
    join(sources, "sources.json"),
    `${JSON.stringify({ ...collections, outlines: { ...collections.outlines, files } }, null, 2)}\n`,
  );
  process.exit(0);
}

const isCheck = options.has("--check");
const differing: string[] = [];

/** The data files there are, those in folders with the folder's name. */
const filesThere = async (): Promise<string[]> =>
  (await readdir(data, { recursive: true }).catch(() => []))
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".gmd"))
    .sort();

/** Writes a file, or compares it with the one that is there. */
async function put(path: string, content: Uint8Array | string): Promise<void> {
  const bytes = typeof content === "string" ? Buffer.from(content) : content;
  if (isCheck) {
    const there = await readFile(path).catch(() => undefined);
    if (!there?.equals(bytes)) differing.push(path);
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

/** Writes the files of a part, and removes those it no longer has. */
async function putPart(
  part: Part,
  files: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  for (const [name, bytes] of files) await put(join(data, name), bytes);
  for (const name of await filesThere()) {
    if (partOf(name) !== part || files.has(name)) continue;
    if (isCheck) differing.push(join(data, name));
    else await rm(join(data, name));
  }
  const size = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
  console.log(`${part}: ${files.size} files, ${(size / 1e6).toFixed(1)} MB`);
}

/** One of the layers in data/, which is built already. */
async function layer(name: string): Promise<MapLayer> {
  const opened = await openLayer(await readFile(join(data, `${name}.gmd`)));
  if (!opened.ok) throw new Error(`${name}.gmd: ${opened.problem}`);
  return opened.value;
}

if (isAsked("base")) {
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
    ownNames: () => readFile(join(sources, "own-names.tsv"), "utf8"),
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
  await putPart("base", files);
  if (!isCheck) await writeIds(idsPath, ids);
}

if (isAsked("forest")) {
  const [table] = collections.landCoverColours.files;
  const colours = new Downloads(folder, collections.landCoverColours);
  const files = await buildForest({
    downloads: new Downloads(
      folder,
      collections.landCover,
      getRow(collections.landCover),
    ),
    cover: collections.landCover,
    classes: readColours(await colours.text(table!.name)),
    layer,
  });
  await putPart("forest", files);
}

if (isAsked("heights")) {
  const [file] = collections.heights.files;
  const source = new Downloads(folder, collections.heights);
  const heights = landHeights(
    readHeightTiff(await source.bytes(file!.name)),
    {
      land: await layer("land-10m"),
      lakes: await layer("lakes-10m"),
      seas: await layer("seas-10m"),
    },
    (await read<WaterLevelsFile>("water-levels.json")).waters,
  );
  const files = heightFiles(heights);
  await putPart("heights", files);
  await put(join(root, "src", "height-files.ts"), heightAddresses(files.keys()));
}

if (isAsked("outlines")) {
  const { queries } = outlines;
  const kept = new Downloads(
    folder,
    collections.outlines,
    osmGetter(queries, collections.outlines),
  );
  const { disputed } = await read<AreasFile>("areas.json");
  const boxed = disputed.flatMap(({ id, from: { cut } }) =>
    cut?.boxes === undefined ? [] : [{ id, boxes: cut.boxes }],
  );
  const layer = outlinesLayer(outlines, await readOsm(queries, kept), boxed);
  const data = `osm-${collections.outlines.version}`;
  await putPart(
    "outlines",
    new Map([["outlines-10m.gmd", writeLayer({ data, ...layer })]]),
  );
}

const manifest: Record<string, { bytes: number; sha256: string }> = {};
const boxes = new Map<string, Box>();
for (const name of await filesThere()) {
  const bytes = await readFile(join(data, name));
  manifest[name] = { bytes: bytes.length, sha256: digest(bytes) };
  if (name.includes("/") && partOf(name) !== "heights")
    boxes.set(name, boxAround(await layer(name.slice(0, -".gmd".length))));
}
await put(join(root, "src", "layer-parts.ts"), partAddresses(boxes));
await put(join(data, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
if (differing.length > 0) {
  console.error(`Not the same: ${differing.join(", ")}`);
  process.exit(1);
}
if (isCheck) console.log("What was built now is what is there, byte for byte.");
