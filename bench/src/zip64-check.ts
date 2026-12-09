// SPDX-License-Identifier: GPL-3.0-or-later

// Writes Galatsa files that need zip64 to the disk, and checks that Info-ZIP's
// `unzip -t`, 7-Zip's `7z t` and Galatsa's own reader read them (section 9.1
// of docs/adr/0001-document-model-and-file-format.md):
//
// - big.galatsa: a presentation with an asset of more than 4 GiB and one after
//   it, written as the writer plans it, the assets' bytes made a piece at a
//   time (about 4.3 GB on the disk, never in memory): zip64 for the sizes, the
//   offset of an entry, and the directory's offset;
// - many.zip: an archive of more entries than plain zip can count;
// - low.galatsa: a small presentation written with zip64 starting at 1000
//   bytes and three entries, so that every zip64 field is used.
//
// Usage: node --conditions=@galatsa/source bench/src/zip64-check.ts <folder> [--small]
//
// --small leaves out big.galatsa. The folder must have room for it; the files
// are removed at the end.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { crc32 as zlibCrc32 } from "node:zlib";
import type { AssetId } from "@galatsa/core";
import {
  addAsset,
  addElement,
  initDocument,
  setExt,
  toSnapshot,
} from "@galatsa/core/ydoc";
import {
  DEFAULT_ZIP_LIMITS,
  openZipFrom,
  planGalatsaFile,
  planZip,
  readGalatsaFileFrom,
  type FilePlan,
  type RandomAccessSource,
  type Zip64Thresholds,
} from "@galatsa/format";
import * as Y from "yjs";

const folder = process.argv[2];
if (folder === undefined) {
  console.error(
    "Usage: node --conditions=@galatsa/source bench/src/zip64-check.ts <folder> [--small]",
  );
  process.exit(2);
}
const small = process.argv.includes("--small");
mkdirSync(folder, { recursive: true });

const PIECE = 8 * 1024 ** 2;
const failures: string[] = [];
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
}

/** One MiB of noise, from a seed: assets are made of it, with each piece numbered. */
function noise(seed: number): Uint8Array {
  const out = new Uint8Array(1024 ** 2);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < out.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

/** An asset's content, `size` bytes made from a seed, a piece at a time. */
function* content(seed: number, size: number): Generator<Uint8Array> {
  const block = noise(seed);
  const piece = new Uint8Array(PIECE);
  for (let at = 0, n = 0; at < size; at += PIECE, n++) {
    for (let k = 0; k < PIECE; k += block.length) piece.set(block, k);
    new DataView(piece.buffer).setFloat64(0, n, true);
    yield piece.subarray(0, Math.min(PIECE, size - at));
  }
}

interface Asset {
  id: AssetId;
  seed: number;
  size: number;
  crc32: number;
}

function makeAsset(seed: number, size: number): Asset {
  const hash = createHash("sha256");
  let crc = 0;
  for (const piece of content(seed, size)) {
    hash.update(piece);
    crc = zlibCrc32(piece, crc);
  }
  return { id: `sha256-${hash.digest("hex")}`, seed, size, crc32: crc >>> 0 };
}

function presentation(assets: readonly Asset[]): Y.Doc {
  const doc = new Y.Doc();
  initDocument(doc, { id: "zip64" });
  addElement(doc, {
    id: "X",
    type: "galatsa.shapes/shape",
    x: 0,
    y: 0,
    size: { w: 1, h: 1 },
  });
  assets.forEach((asset, i) => {
    addAsset(doc, asset.id, { mediaType: "video/mp4", byteLength: asset.size });
    setExt(doc, "X", `check.media${i}`, asset.id);
  });
  return doc;
}

async function writePlan(
  path: string,
  plan: FilePlan,
  assets: readonly Asset[],
): Promise<number> {
  const file = await open(path, "w");
  let written = 0;
  try {
    for (const part of plan.parts) {
      const pieces =
        part.kind === "bytes"
          ? [part.bytes]
          : content(assets.find((a) => a.id === part.id)!.seed, part.size);
      for (const piece of pieces) {
        await file.write(piece);
        written += piece.length;
      }
    }
  } finally {
    await file.close();
  }
  return written;
}

async function fileSource(
  path: string,
): Promise<{
  source: RandomAccessSource;
  close: () => Promise<void>;
  reads: () => number;
}> {
  const file = await open(path, "r");
  const size = (await file.stat()).size;
  let reads = 0;
  return {
    source: {
      size,
      read: async (start, end) => {
        reads++;
        const out = new Uint8Array(end - start);
        let at = 0;
        while (at < out.length) {
          const { bytesRead } = await file.read(out, at, out.length - at, start + at);
          if (bytesRead === 0) throw new Error("The file ended early");
          at += bytesRead;
        }
        return out;
      },
    },
    close: () => file.close(),
    reads: () => reads,
  };
}

function tool(command: string, args: string[], ok: RegExp, what: string): void {
  const run = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const passed = run.status === 0 && ok.test(output);
  if (!passed) console.log(output.slice(-3000));
  check(passed, what);
}

function others(path: string): void {
  tool("unzip", ["-t", path], /No errors detected/, `unzip -t ${path}`);
  tool("7z", ["t", path], /Everything is Ok/, `7z t ${path}`);
}

/** Reads a presentation back with our reader, and every asset's bytes against its id and CRC-32. */
async function ours(
  path: string,
  doc: Y.Doc,
  assets: readonly Asset[],
  zip64?: Zip64Thresholds,
): Promise<void> {
  const { source, close, reads } = await fileSource(path);
  try {
    const read = await readGalatsaFileFrom(source, {
      limits: { ...DEFAULT_ZIP_LIMITS, ...(zip64 ? { zip64 } : {}) },
    });
    check(
      JSON.stringify(read.snapshot) === JSON.stringify(toSnapshot(doc)),
      `our reader: the document of ${path}`,
    );
    check(read.mergeIdentityKept, `our reader: the merge identity of ${path}`);
    console.log(`     ${reads()} reads for the directory and the small entries`);
    for (const asset of assets) {
      const found = read.assets.get(asset.id);
      if (found?.kind !== "range") {
        check(false, `our reader: ${asset.id.slice(0, 16)} located`);
        continue;
      }
      const hash = createHash("sha256");
      let crc = 0;
      for (let at = found.offset; at < found.offset + found.size; at += PIECE) {
        const piece = await source.read(
          at,
          Math.min(found.offset + found.size, at + PIECE),
        );
        hash.update(piece);
        crc = zlibCrc32(piece, crc);
      }
      check(
        found.size === asset.size &&
          found.crc32 === asset.crc32 &&
          crc >>> 0 === asset.crc32 &&
          `sha256-${hash.digest("hex")}` === asset.id,
        `our reader: the asset of ${asset.size} bytes at ${found.offset}, by its id and CRC-32`,
      );
    }
  } finally {
    await close();
  }
}

async function galatsa(
  name: string,
  sizes: readonly number[],
  zip64?: Zip64Thresholds,
): Promise<void> {
  const path = join(folder!, name);
  const assets = sizes.map((size, i) => makeAsset(i + 1, size));
  const doc = presentation(assets);
  const { plan, warnings } = planGalatsaFile(
    doc,
    (id) => assets.find((a) => a.id === id),
    zip64 ? { limits: { zip64 } } : {},
  );
  check(warnings.length === 0, `${name}: planned without warnings`);
  const written = await writePlan(path, plan, assets);
  check(written === plan.size, `${name}: ${written} bytes written, as planned`);
  others(path);
  await ours(path, doc, assets, zip64);
  rmSync(path);
}

/** An archive of more entries than plain zip can count. */
async function many(): Promise<void> {
  const path = join(folder!, "many.zip");
  const count = 0xffff + 10;
  const entries = Array.from({ length: count }, (_, i) => ({
    name: `e/${i}`,
    data: new Uint8Array([i & 0xff]),
    compress: false,
  }));
  const plan = planZip<never>(entries);
  const file = await open(path, "w");
  for (const part of plan.parts) await file.write(part as Uint8Array);
  await file.close();
  others(path);
  const { source, close } = await fileSource(path);
  try {
    const contents = await openZipFrom(source);
    check(
      contents.entries.size === count &&
        contents.damaged.size === 0 &&
        contents.entries.get("e/300")?.[0] === (300 & 0xff),
      `our reader: ${count} entries in many.zip`,
    );
  } finally {
    await close();
  }
  rmSync(path);
}

await galatsa("low.galatsa", [3000, 2000, 500], { field: 1000, count: 3 });
await many();
if (!small) await galatsa("big.galatsa", [4 * 1024 ** 3 + 3 * 1024 ** 2, 1024 ** 2 + 7]);

if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("All checks passed.");
